#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local MODE_ARG = (arg and arg[1]) or "get"
local DG_CONFIG_PATH = "/etc/config/device-gateway"
local DG_SYNC_PATH = "/usr/libexec/device-gateway-sync"
local DHCP_CONFIG_PATH = "/etc/config/dhcp"

local function respond(obj)
	io.write(common.json_encode(obj), "\n")
	os.exit(0)
end

local function valid_ipv4(ip)
	if type(ip) ~= "string" then
		return false
	end
	local s = common.trim(ip)
	local a, b, c, d = s:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
	if not a then
		return false
	end
	for _, part in ipairs({ a, b, c, d }) do
		if #part > 3 or (#part > 1 and part:sub(1, 1) == "0") then
			return false
		end
		local n = tonumber(part)
		if not n or n < 0 or n > 255 then
			return false
		end
	end
	return true
end

local function valid_mac(mac)
	if type(mac) ~= "string" then
		return false
	end
	return common.trim(mac):lower():match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") ~= nil
end

local function normalize_mac_list(val)
	local out = {}
	if type(val) == "table" then
		for _, item in ipairs(val) do
			if type(item) == "string" then
				for part in common.trim(item):gmatch("%S+") do
					out[#out + 1] = part:lower()
				end
			end
		end
	elseif type(val) == "string" then
		for part in common.trim(val):gmatch("%S+") do
			out[#out + 1] = part:lower()
		end
	end
	return out
end

local function normalize_dns_list(val)
	local raw = {}
	if type(val) == "table" then
		for _, item in ipairs(val) do
			if type(item) == "string" then raw[#raw + 1] = item end
		end
	elseif type(val) == "string" then
		raw[#raw + 1] = val
	end
	local out = {}
	local seen = {}
	for _, chunk in ipairs(raw) do
		for tok in common.trim(chunk):gmatch("[^%s,]+") do
			if #tok > 0 and not seen[tok] then
				seen[tok] = true
				out[#out + 1] = tok
			end
		end
	end
	return out
end

local function has_device_gateway()
	return common.fs_access(DG_CONFIG_PATH) and common.fs_access(DG_SYNC_PATH, "x")
end

local function get_lan_ip(cfg)
	local addr = cfg:get("network", "lan", "ipaddr")
	if type(addr) == "table" and #addr > 0 then
		addr = addr[1]
	end
	if type(addr) == "string" then
		addr = common.trim(addr):match("^([^/]+)")
		if valid_ipv4(addr) then
			return addr
		end
	end
	return nil
end

local function read_presets(cfg)
	local list = common.arr()
	local map = {}
	cfg:foreach("device-gateway", "gateway_preset", function(s)
		local id = s[".name"]
		local addr = type(s.address) == "string" and common.trim(s.address) or ""
		if id and valid_ipv4(addr) then
			local label = (type(s.label) == "string" and #common.trim(s.label) > 0) and common.trim(s.label) or addr
			local item = common.obj({ id = id, label = label, address = addr })
			list[#list + 1] = item
			map[id] = item
		end
	end)
	return list, map
end

local function find_dg_rule(cfg, mac)
	local found = nil
	cfg:foreach("device-gateway", "rule", function(s)
		if not found and type(s.mac) == "string" and common.trim(s.mac):lower() == mac then
			found = s
		end
	end)
	return found
end

local function find_dhcp_host(cfg, mac)
	local found = nil
	cfg:foreach("dhcp", "host", function(s)
		if not found then
			local macs = normalize_mac_list(s.mac)
			for _, m in ipairs(macs) do
				if m == mac then
					found = {
						section = s,
						sid = s[".name"],
						macs = macs,
						multi_mac = (#macs > 1),
						dg_owned = (s.dg_owner == "device-gateway")
					}
					break
				end
			end
		end
	end)
	return found
end

local function check_ip_conflict(cfg, ip, mac, include_dg)
	local conflict = nil
	cfg:foreach("dhcp", "host", function(s)
		if conflict then return end
		if type(s.ip) ~= "string" or common.trim(s.ip) ~= ip then return end
		local macs = normalize_mac_list(s.mac)
		local is_self = false
		for _, m in ipairs(macs) do
			if m == mac then is_self = true; break end
		end
		if not is_self then
			local who = (type(s.name) == "string" and #common.trim(s.name) > 0) and common.trim(s.name) or (macs[1] or "其他设备")
			conflict = "IP " .. ip .. " 已被静态租约「" .. who .. "」占用"
		end
	end)
	if conflict or not include_dg then
		return conflict
	end
	cfg:foreach("device-gateway", "rule", function(s)
		if conflict then return end
		if s.enabled == "0" then return end
		if type(s.ip) ~= "string" or common.trim(s.ip) ~= ip then return end
		local rmac = type(s.mac) == "string" and common.trim(s.mac):lower() or ""
		if rmac ~= mac then
			local who = (type(s.name) == "string" and #common.trim(s.name) > 0) and common.trim(s.name) or (#rmac > 0 and rmac or "其他规则")
			conflict = "IP " .. ip .. " 已被指定网关规则「" .. who .. "」占用"
		end
	end)
	return conflict
end

local function restore_file(path, content)
	if type(content) == "string" then
		common.writefile(path, content)
	end
end

local req = common.read_stdin_json(8192)
if type(req) ~= "table" or not valid_mac(req.mac) then
	respond(common.obj({ ok = false, error = "缺少有效的 MAC 地址" }))
end

local mac = common.trim(req.mac):lower()
local dg_avail = has_device_gateway()
local config_lock
if MODE_ARG ~= "get" then
	config_lock = common.nixio and common.nixio.open("/var/lock/maofan-network.lock", "w", 384)
	if not config_lock or not config_lock:lock("tlock") then
		respond(common.obj({ ok = false, error = "网络设置正在应用或无法加锁，请稍后重试。" }))
	end
end

local cfg = common.uci_cursor()
if not cfg then
	respond(common.obj({ ok = false, error = "无法读取 UCI 配置" }))
end

if MODE_ARG == "get" then
	local lan_ip = get_lan_ip(cfg)
	local dhcp_entry = find_dhcp_host(cfg, mac)
	local dg_enabled = true
	local presets = common.arr()
	local dg_rule = nil

	if dg_avail then
		dg_enabled = (cfg:get("device-gateway", "main", "enabled") ~= "0")
		presets = read_presets(cfg)
		dg_rule = find_dg_rule(cfg, mac)
	end

	local binding = common.obj({
		bound = false,
		source = "none",
		multi_mac = dhcp_entry and dhcp_entry.multi_mac or false,
		ip = "",
		name = "",
		gateway_mode = "inherit",
		dns_mode = "inherit",
		dns = ""
	})

	if dg_avail and dg_rule and dg_rule.enabled ~= "0" then
		local gw_mode = type(dg_rule.gateway_mode) == "string" and common.trim(dg_rule.gateway_mode) or ""
		if #gw_mode == 0 then
			if type(dg_rule.gateway) == "string" and valid_ipv4(dg_rule.gateway) then
				gw_mode = "gw_" .. common.trim(dg_rule.gateway):gsub("%.", "_")
			else
				gw_mode = "inherit"
			end
		end
		local dns_arr = normalize_dns_list(dg_rule.dns)
		local dns_mode = type(dg_rule.dns_mode) == "string" and common.trim(dg_rule.dns_mode) or ""
		if #dns_mode == 0 then
			dns_mode = #dns_arr > 0 and "custom" or "inherit"
		end

		binding = common.obj({
			bound = true,
			source = "device-gateway",
			multi_mac = dhcp_entry and dhcp_entry.multi_mac or false,
			ip = type(dg_rule.ip) == "string" and common.trim(dg_rule.ip) or "",
			name = type(dg_rule.name) == "string" and common.trim(dg_rule.name) or "",
			gateway_mode = gw_mode,
			dns_mode = dns_mode,
			dns = dns_mode == "custom" and table.concat(dns_arr, ", ") or ""
		})
	elseif dhcp_entry then
		binding = common.obj({
			bound = true,
			source = "dhcp",
			multi_mac = dhcp_entry.multi_mac,
			ip = type(dhcp_entry.section.ip) == "string" and common.trim(dhcp_entry.section.ip) or "",
			name = type(dhcp_entry.section.name) == "string" and common.trim(dhcp_entry.section.name) or "",
			gateway_mode = "inherit",
			dns_mode = "inherit",
			dns = ""
		})
	end

	respond(common.obj({
		ok = true,
		mode = dg_avail and "device-gateway" or "dhcp",
		dg_enabled = dg_enabled,
		lan_ip = lan_ip,
		presets = presets,
		binding = binding
	}))
end

-- MODE_ARG == 'save'
local action = (req.action == "delete") and "delete" or "save"

if action == "delete" then
	local backup_dhcp = common.readfile(DHCP_CONFIG_PATH)
	local backup_dg = dg_avail and common.readfile(DG_CONFIG_PATH) or nil
	local removed_dg = false
	local removed_native_dhcp = false

	if dg_avail then
		local to_del = {}
		cfg:foreach("device-gateway", "rule", function(s)
			if type(s.mac) == "string" and common.trim(s.mac):lower() == mac then
				to_del[#to_del + 1] = s[".name"]
			end
		end)
		for _, sid in ipairs(to_del) do
			cfg:delete("device-gateway", sid)
			removed_dg = true
		end
		if removed_dg and not cfg:commit("device-gateway") then
			restore_file(DG_CONFIG_PATH, backup_dg)
			respond(common.obj({ ok = false, error = "写入指定网关配置失败" }))
		end
	end

	local dhcp_entry = find_dhcp_host(cfg, mac)
	if dhcp_entry and not dhcp_entry.dg_owned then
		if dhcp_entry.multi_mac then
			local remain = {}
			for _, m in ipairs(dhcp_entry.macs) do
				if m ~= mac then remain[#remain + 1] = m end
			end
			if #remain > 0 then
				cfg:set("dhcp", dhcp_entry.sid, "mac", remain)
			else
				cfg:delete("dhcp", dhcp_entry.sid)
			end
		else
			cfg:delete("dhcp", dhcp_entry.sid)
		end
		if not cfg:commit("dhcp") then
			restore_file(DHCP_CONFIG_PATH, backup_dhcp)
			if dg_avail then restore_file(DG_CONFIG_PATH, backup_dg) end
			respond(common.obj({ ok = false, error = "写入 DHCP 配置失败" }))
		end
		removed_native_dhcp = true
	end

	if dg_avail and removed_dg then
		local rc, out = common.run_cmd_status(DG_SYNC_PATH)
		if rc ~= 0 then
			restore_file(DG_CONFIG_PATH, backup_dg)
			restore_file(DHCP_CONFIG_PATH, backup_dhcp)
			respond(common.obj({ ok = false, error = (#out > 0 and out or "同步指定网关规则失败，已恢复原配置") }))
		end
	end
	if removed_native_dhcp then
		common.run_cmd_status("/etc/init.d/dnsmasq reload")
	end

	respond(common.obj({
		ok = true,
		mode = dg_avail and "device-gateway" or "dhcp",
		bound = false,
		message = "已取消静态 IP 绑定，设备将恢复动态获取"
	}))
end

-- action == 'save'
local ip = type(req.ip) == "string" and common.trim(req.ip) or ""
if not valid_ipv4(ip) then
	respond(common.obj({ ok = false, error = "请输入有效的 IPv4 地址（例如 192.168.1.100）" }))
end

local name = common.clean_name(req.name)
local conflict = check_ip_conflict(cfg, ip, mac, dg_avail)
if conflict then
	respond(common.obj({ ok = false, error = conflict }))
end

if dg_avail then
	if cfg:get("device-gateway", "main", "enabled") == "0" then
		respond(common.obj({ ok = false, error = "「指定网关」插件当前已停用，请先到指定网关页面启用后再保存" }))
	end

	local _, presets = read_presets(cfg)
	local gw_mode = type(req.gateway_mode) == "string" and common.trim(req.gateway_mode) or "inherit"
	if #gw_mode == 0 then gw_mode = "inherit" end
	if gw_mode ~= "inherit" and not presets[gw_mode] then
		respond(common.obj({ ok = false, error = "所选网关预设不存在，请刷新后重试" }))
	end

	local dns_mode = type(req.dns_mode) == "string" and common.trim(req.dns_mode) or "inherit"
	if #dns_mode == 0 then dns_mode = "inherit" end
	local VALID_DNS_MODES = { inherit = true, ali = true, tencent = true, ["114"] = true, custom = true }
	if not VALID_DNS_MODES[dns_mode] then
		respond(common.obj({ ok = false, error = "无效的 DNS 模式" }))
	end

	local dns_list = {}
	if dns_mode == "custom" then
		dns_list = normalize_dns_list(req.dns)
		if #dns_list == 0 then
			respond(common.obj({ ok = false, error = "自定义 DNS 不能为空，请填写至少一个 IPv4 地址" }))
		end
		for _, d in ipairs(dns_list) do
			if not valid_ipv4(d) then
				respond(common.obj({ ok = false, error = "自定义 DNS 地址无效：" .. d }))
			end
		end
	end

	local backup_dg = common.readfile(DG_CONFIG_PATH)
	local backup_dhcp = common.readfile(DHCP_CONFIG_PATH)
	local touched_dhcp = false

	local dhcp_entry = find_dhcp_host(cfg, mac)
	if dhcp_entry and not dhcp_entry.dg_owned then
		if dhcp_entry.multi_mac then
			local cur_ip = type(dhcp_entry.section.ip) == "string" and common.trim(dhcp_entry.section.ip) or ""
			if cur_ip ~= ip or gw_mode ~= "inherit" or dns_mode ~= "inherit" then
				respond(common.obj({ ok = false, error = "该 MAC 属于多 MAC 静态租约，请前往「DHCP/DNS」页面单独调整" }))
			end
		else
			local cur_ip = type(dhcp_entry.section.ip) == "string" and common.trim(dhcp_entry.section.ip) or ""
			if cur_ip ~= ip or (#name > 0 and dhcp_entry.section.name ~= name) then
				cfg:set("dhcp", dhcp_entry.sid, "ip", ip)
				if #name > 0 then
					cfg:set("dhcp", dhcp_entry.sid, "name", name)
				end
				if not cfg:commit("dhcp") then
					restore_file(DHCP_CONFIG_PATH, backup_dhcp)
					respond(common.obj({ ok = false, error = "更新已有系统静态租约失败" }))
				end
				touched_dhcp = true
			end
		end
	end

	local rule = find_dg_rule(cfg, mac)
	local sid = rule and rule[".name"] or cfg:add("device-gateway", "rule")
	if not sid then
		if touched_dhcp then restore_file(DHCP_CONFIG_PATH, backup_dhcp) end
		respond(common.obj({ ok = false, error = "无法创建指定网关规则" }))
	end

	cfg:set("device-gateway", sid, "enabled", "1")
	cfg:set("device-gateway", sid, "mac", mac)
	cfg:set("device-gateway", sid, "ip", ip)
	if #name > 0 then
		cfg:set("device-gateway", sid, "name", name)
	else
		cfg:delete("device-gateway", sid, "name")
	end
	cfg:set("device-gateway", sid, "gateway_mode", gw_mode)
	cfg:delete("device-gateway", sid, "gateway")
	cfg:set("device-gateway", sid, "dns_mode", dns_mode)
	if dns_mode == "custom" then
		cfg:set("device-gateway", sid, "dns", dns_list)
	else
		cfg:delete("device-gateway", sid, "dns")
	end

	if not cfg:commit("device-gateway") then
		restore_file(DG_CONFIG_PATH, backup_dg)
		if touched_dhcp then restore_file(DHCP_CONFIG_PATH, backup_dhcp) end
		respond(common.obj({ ok = false, error = "保存指定网关配置失败" }))
	end

	local rc, out = common.run_cmd_status(DG_SYNC_PATH)
	if rc ~= 0 then
		restore_file(DG_CONFIG_PATH, backup_dg)
		if touched_dhcp then restore_file(DHCP_CONFIG_PATH, backup_dhcp) end
		respond(common.obj({ ok = false, error = (#out > 0 and out or "同步规则失败，已保留原配置") }))
	end

	respond(common.obj({
		ok = true,
		mode = "device-gateway",
		bound = true,
		ip = ip,
		message = "静态 IP 配置已生效，设备重连或租约续期后即可使用"
	}))
end

-- Generic OpenWrt DHCP fallback mode
local backup_dhcp = common.readfile(DHCP_CONFIG_PATH)
local dhcp_entry = find_dhcp_host(cfg, mac)
if dhcp_entry and dhcp_entry.multi_mac then
	respond(common.obj({ ok = false, error = "该 MAC 属于多 MAC 静态租约，请前往「DHCP/DNS」页面修改" }))
end

local sid = dhcp_entry and dhcp_entry.sid or cfg:add("dhcp", "host")
if not sid then
	respond(common.obj({ ok = false, error = "无法创建 DHCP 静态租约" }))
end

if not dhcp_entry then
	cfg:set("dhcp", sid, "mac", { mac })
end
cfg:set("dhcp", sid, "ip", ip)
if #name > 0 then
	cfg:set("dhcp", sid, "name", name)
elseif not dhcp_entry then
	cfg:delete("dhcp", sid, "name")
end

if not cfg:commit("dhcp") then
	restore_file(DHCP_CONFIG_PATH, backup_dhcp)
	respond(common.obj({ ok = false, error = "写入 DHCP 配置失败" }))
end

local rc, out = common.run_cmd_status("/etc/init.d/dnsmasq reload")
if rc ~= 0 then
	restore_file(DHCP_CONFIG_PATH, backup_dhcp)
	common.run_cmd_status("/etc/init.d/dnsmasq reload")
	respond(common.obj({ ok = false, error = (#out > 0 and out or "重载 dnsmasq 失败，已恢复原配置") }))
end

respond(common.obj({
	ok = true,
	mode = "dhcp",
	bound = true,
	ip = ip,
	message = "静态 IP 已保存并生效，设备重连或租约续期后即可使用"
}))
