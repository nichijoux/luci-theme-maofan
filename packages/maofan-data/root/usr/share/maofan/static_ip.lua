#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local iputil = require "iputil"

local MODE_ARG = (arg and arg[1]) or "get"
local DG_CONFIG_PATH = "/etc/config/device-gateway"
local DG_SYNC_PATH = "/usr/libexec/device-gateway-sync"
local DHCP_CONFIG_PATH = "/etc/config/dhcp"

local fail = common.fail

local function valid_ipv4(value)
	local ip = common.trim(value)
	return ip:find(".", 1, true) and iputil.normalize_ip(ip) == ip
end

local function tokens(value, pattern)
	local list, seen = {}, {}
	for _, raw in ipairs(type(value) == "table" and value or { value }) do
		for token in common.trim(raw):lower():gmatch(pattern) do
			if not seen[token] then
				seen[token] = true
				list[#list + 1] = token
			end
		end
	end
	return list
end

local function has_device_gateway()
	return common.fs_access(DG_CONFIG_PATH) and common.fs_access(DG_SYNC_PATH, "x")
end

local function lan_addresses(cfg)
	local value = cfg:get("network", "lan", "ipaddr")
	local first, addresses = nil, {}
	for _, raw in ipairs(type(value) == "table" and value or { value }) do
		local ip = common.trim(raw):match("^([^/]+)")
		if valid_ipv4(ip) then
			first = first or ip
			addresses[ip] = true
		end
	end
	return first, addresses
end

local function read_presets(cfg)
	local list = common.arr()
	local map = {}
	cfg:foreach("device-gateway", "gateway_preset", function(s)
		local id = s[".name"]
		local addr = common.trim(s.address)
		if id and valid_ipv4(addr) then
			local label = (type(s.label) == "string" and #common.trim(s.label) > 0) and common.trim(s.label) or addr
			local item = common.obj({ id = id, label = label, address = addr })
			list[#list + 1] = item
			map[id] = item
		end
	end)
	return list, map
end

-- Look up the current binding and check conflicts in one pass per package.
-- Collect rule IDs before changing UCI, including disabled duplicate rules.
local function bindings(cfg, mac, ip, include_gateway)
	local host, rule, ids = nil, nil, {}
	local function conflict(section, kind, fallback)
		local name = common.trim(section.name)
		fail("IP " .. ip .. " 已被" .. kind .. "「" .. (name ~= "" and name or fallback) .. "」占用")
	end
	cfg:foreach("dhcp", "host", function(s)
		local same_ip = ip and common.trim(s.ip) == ip
		if host and not same_ip then return end
		local macs = tokens(s.mac, "%S+")
		for _, addr in ipairs(macs) do
			if addr == mac then
				host = host or { section = s, sid = s[".name"], macs = macs,
					multi_mac = #macs > 1, dg_owned = s.dg_owner == "device-gateway" }
				return
			end
		end
		if same_ip then conflict(s, "静态租约", macs[1] or "其他设备") end
	end)
	if include_gateway then
		cfg:foreach("device-gateway", "rule", function(s)
			local addr = common.trim(s.mac):lower()
			if addr == mac then
				rule = rule or s
				ids[#ids + 1] = s[".name"]
			elseif ip and s.enabled ~= "0" and common.trim(s.ip) == ip then
				conflict(s, "指定网关规则", addr ~= "" and addr or "其他规则")
			end
		end)
	end
	return host, rule, ids
end

local function backup(path)
	local data = common.readfile(path)
	if not data then fail("无法备份配置，已取消修改") end
	return data
end

local RELOAD = "/etc/init.d/dnsmasq reload"

-- Always attempt both restores, even if writing the first file fails.
local function rollback(message, dhcp, gateway, reload)
	local ok_dhcp = not dhcp or common.writefile(DHCP_CONFIG_PATH, dhcp)
	local ok_gateway = not gateway or common.writefile(DG_CONFIG_PATH, gateway)
	if not ok_dhcp or not ok_gateway then
		message = message .. "，恢复配置失败，请检查 DHCP 和指定网关配置"
	elseif reload then
		local synced = not gateway or common.run_cmd_status(DG_SYNC_PATH) == 0
		local loaded = common.run_cmd_status(RELOAD) == 0
		message = message .. (synced and loaded and "，已恢复原配置" or "，已恢复配置文件，请检查服务状态")
	end
	fail(message)
end

local function apply(cmd, dhcp, gateway)
	local rc, out = common.run_cmd_status(cmd)
	if rc ~= 0 then
		local message = cmd == RELOAD and "重载 dnsmasq 失败" or "同步指定网关规则失败"
		rollback(message .. (#out > 0 and "：" .. out or ""), dhcp, gateway, true)
	end
end

-- Omitted keys remain unchanged. False removes an optional UCI field.
local function save_options(cfg, package, sid, options)
	for key, value in pairs(options) do
		if value == false then
			if cfg:delete(package, sid, key) == false and cfg:get(package, sid, key) then return false end
		elseif cfg:set(package, sid, key, value) == false then return false end
	end
	return cfg:commit(package)
end

local req = common.read_stdin_json(8192)
if type(req) ~= "table" or not common.trim(req.mac):match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then fail("缺少有效的 MAC 地址") end

local mac = common.trim(req.mac):lower()
local dg_avail = has_device_gateway()
local config_lock
if MODE_ARG ~= "get" then
	config_lock = common.nixio and common.nixio.open("/var/lock/maofan-network.lock", "w", 600)
	if not config_lock or not config_lock:lock("tlock") then fail("网络设置正在应用或无法加锁，请稍后重试。") end
end

local cfg = common.uci_cursor()
if not cfg then fail("无法读取 UCI 配置") end

local ip
if MODE_ARG ~= "get" and req.action ~= "delete" then
	ip = common.trim(req.ip)
	if not valid_ipv4(ip) then fail("请输入有效的 IPv4 地址（例如 192.168.1.100）") end
	local _, own = lan_addresses(cfg)
	if own[ip] then fail("不能将路由器自身的 LAN 地址分配给设备") end
end
local dhcp_entry, dg_rule, rule_ids = bindings(cfg, mac, ip, dg_avail)
local mode = dg_avail and "device-gateway" or "dhcp"
if MODE_ARG == "get" then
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
		local gw_mode = common.trim(dg_rule.gateway_mode)
		if #gw_mode == 0 then
			if type(dg_rule.gateway) == "string" and valid_ipv4(dg_rule.gateway) then
				gw_mode = "gw_" .. common.trim(dg_rule.gateway):gsub("%.", "_")
			else
				gw_mode = "inherit"
			end
		end
		local dns_arr = tokens(dg_rule.dns, "[^%s,]+")
		local dns_mode = common.trim(dg_rule.dns_mode)
		if #dns_mode == 0 then
			dns_mode = #dns_arr > 0 and "custom" or "inherit"
		end

		binding.bound, binding.source = true, "device-gateway"
		binding.ip, binding.name = common.trim(dg_rule.ip), common.trim(dg_rule.name)
		binding.gateway_mode, binding.dns_mode = gw_mode, dns_mode
		if dns_mode == "custom" then binding.dns = table.concat(dns_arr, ", ") end
	elseif dhcp_entry then
		binding.bound, binding.source = true, "dhcp"
		binding.ip = common.trim(dhcp_entry.section.ip)
		binding.name = common.trim(dhcp_entry.section.name)
	end

	common.reply({
		ok = true,
		mode = mode,
		dg_enabled = not dg_avail or cfg:get("device-gateway", "main", "enabled") ~= "0",
		lan_ip = lan_addresses(cfg),
		presets = dg_avail and read_presets(cfg) or common.arr(),
		binding = binding
	})
end

if req.action == "delete" then
	local backup_dhcp = backup(DHCP_CONFIG_PATH)
	local backup_dg = #rule_ids > 0 and backup(DG_CONFIG_PATH) or nil
	local removed_native_dhcp = false
	for _, sid in ipairs(rule_ids) do
		if cfg:delete("device-gateway", sid) == false then fail("删除指定网关规则失败") end
	end
	if backup_dg and not cfg:commit("device-gateway") then
		rollback("写入指定网关配置失败", nil, backup_dg)
	end
	if dhcp_entry and not dhcp_entry.dg_owned then
		local remain = {}
		for _, m in ipairs(dhcp_entry.macs) do
			if m ~= mac then remain[#remain + 1] = m end
		end
		local ok
		if #remain > 0 then ok = cfg:set("dhcp", dhcp_entry.sid, "mac", remain)
		else ok = cfg:delete("dhcp", dhcp_entry.sid) end
		if ok == false or not cfg:commit("dhcp") then
			rollback("写入 DHCP 配置失败", backup_dhcp, backup_dg)
		end
		removed_native_dhcp = true
	end

	if backup_dg then apply(DG_SYNC_PATH, backup_dhcp, backup_dg) end
	if removed_native_dhcp then apply(RELOAD, backup_dhcp, backup_dg) end

	common.reply({
		ok = true,
		mode = mode,
		bound = false,
		message = "已取消静态 IP 绑定，设备将恢复动态获取"
	})
end

local name = common.clean_name(req.name)
if name == "" then name = nil end
if dg_avail then
	if cfg:get("device-gateway", "main", "enabled") == "0" then fail("「指定网关」插件当前已停用，请先到指定网关页面启用后再保存") end

	local _, presets = read_presets(cfg)
	local gw_mode = common.trim(req.gateway_mode)
	if #gw_mode == 0 then gw_mode = "inherit" end
	if gw_mode ~= "inherit" and not presets[gw_mode] then fail("所选网关预设不存在，请刷新后重试") end

	local dns_mode = common.trim(req.dns_mode)
	if #dns_mode == 0 then dns_mode = "inherit" end
	local VALID_DNS_MODES = { inherit = true, ali = true, tencent = true, ["114"] = true, custom = true }
	if not VALID_DNS_MODES[dns_mode] then fail("无效的 DNS 模式") end

	local dns_list = {}
	if dns_mode == "custom" then
		dns_list = tokens(req.dns, "[^%s,]+")
		if #dns_list == 0 then fail("自定义 DNS 不能为空，请填写至少一个 IPv4 地址") end
		for _, d in ipairs(dns_list) do
			if not valid_ipv4(d) then fail("自定义 DNS 地址无效：" .. d) end
		end
	end

	local backup_dg = backup(DG_CONFIG_PATH)
	local backup_dhcp = backup(DHCP_CONFIG_PATH)
	local touched_dhcp = false

	if dhcp_entry and not dhcp_entry.dg_owned then
		local current = common.trim(dhcp_entry.section.ip)
		if dhcp_entry.multi_mac then
			if current ~= ip or gw_mode ~= "inherit" or dns_mode ~= "inherit" then
				fail("该 MAC 属于多 MAC 静态租约，请前往「DHCP/DNS」页面单独调整")
			end
		elseif current ~= ip or (name and dhcp_entry.section.name ~= name) then
			if not save_options(cfg, "dhcp", dhcp_entry.sid, { ip = ip, name = name }) then
				rollback("更新已有系统静态租约失败", backup_dhcp)
			end
			touched_dhcp = true
		end
	end

	local sid = dg_rule and dg_rule[".name"] or cfg:add("device-gateway", "rule")
	if not sid then
		rollback("无法创建指定网关规则", touched_dhcp and backup_dhcp)
	end

	if not save_options(cfg, "device-gateway", sid, {
		enabled = "1", mac = mac, ip = ip, name = name or false,
		gateway_mode = gw_mode, gateway = false, dns_mode = dns_mode,
		dns = dns_mode == "custom" and dns_list or false
	}) then
		rollback("保存指定网关配置失败", touched_dhcp and backup_dhcp, backup_dg)
	end
	apply(DG_SYNC_PATH, backup_dhcp, backup_dg)

	common.reply({
		ok = true,
		mode = "device-gateway",
		bound = true,
		ip = ip,
		message = "静态 IP 配置已生效，设备重连或租约续期后即可使用"
	})
end

-- Generic OpenWrt DHCP fallback mode
local backup_dhcp = backup(DHCP_CONFIG_PATH)
if dhcp_entry and dhcp_entry.multi_mac then fail("该 MAC 属于多 MAC 静态租约，请前往「DHCP/DNS」页面修改") end

local sid = dhcp_entry and dhcp_entry.sid or cfg:add("dhcp", "host")
if not sid then fail("无法创建 DHCP 静态租约") end

if not save_options(cfg, "dhcp", sid, { ip = ip, name = name, mac = not dhcp_entry and { mac } or nil }) then
	rollback("写入 DHCP 配置失败", backup_dhcp)
end
apply(RELOAD, backup_dhcp)

common.reply({
	ok = true,
	mode = "dhcp",
	bound = true,
	ip = ip,
	message = "静态 IP 已保存并生效，设备重连或租约续期后即可使用"
})
