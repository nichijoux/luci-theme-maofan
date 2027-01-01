-- Wired and USB port status for the dashboard snapshot.
local common = require "common"
local wan_mod = require "wan"

local function parse_hex(s)
	if type(s) ~= "string" then return 0 end
	local h = common.trim(s):lower():match("^0x(%x+)$")
	if h then return tonumber(h, 16) or 0 end
	return tonumber(s) or 0
end

local function bit_test(mask, bit_idx)
	local p = 2 ^ bit_idx
	return math.floor(mask / p) % 2 == 1
end

local function bit_or(a, b)
	if common.nixio and common.nixio.bit and common.nixio.bit.bor then
		return common.nixio.bit.bor(a, b)
	end
	local r, m = 0, 1
	while a > 0 or b > 0 do
		if (a % 2 == 1) or (b % 2 == 1) then r = r + m end
		a, b, m = math.floor(a / 2), math.floor(b / 2), m * 2
	end
	return r
end

local function port(name, label, role, media)
	return common.obj({ name = name, label = label, role = role, media = media or "rj45" })
end

local function read_switch_links(sw)
	if #sw > 32 or not sw:match("^[%w_.%-]+$") then return {} end
	return common.cached("swconfig-" .. sw, 12, "links-v2", function()
		local out = common.run_cmd("/sbin/swconfig dev " .. sw .. " show 2>/dev/null", 65536)
		local links, current = common.obj()
		for line in out:gmatch("[^\r\n]+") do
			local num = line:match("^Port%s+(%d+):")
			if num then
				current = num
			elseif current then
				local state = line:match("link:.*link:(%a+)")
				if state == "up" or state == "down" then
					local up = state == "up"
					links[current] = {
						up = up, speed = up and tonumber(line:match("speed:(%d+)base") or "") or nil,
						duplex = up and (line:match("(full)%-duplex") or line:match("(half)%-duplex")) or nil
					}
				end
			end
		end
		return links
	end)
end

local function refresh(port, switches)
	local sw, num = port.name:match("^([%w_.%-]+):p(%d+)$")
	if sw then
		switches[sw] = switches[sw] or read_switch_links(sw)
		local live = switches[sw][num] or {}
		port.up, port.speed, port.duplex = live.up == true, live.speed, live.duplex
	else
		local path = "/sys/class/net/" .. port.name .. "/"
		port.up = common.read_num(path .. "carrier") == 1
		local speed = port.up and common.read_num(path .. "speed")
		port.speed = speed and speed > 0 and speed or nil
		port.duplex = port.up and common.read_str(path .. "duplex") or nil
	end
end

local function is_physical_wired_dev(name, switch_cpu_devs)
	if type(name) ~= "string" or #name == 0 or switch_cpu_devs[name] then return false end
	if name:find(".", 1, true) or name:find(":", 1, true) or #name > 32 or not name:match("^[A-Za-z0-9_%-]+$") then
		return false
	end
	local ln = name:lower()
	for _, pfx in ipairs({ "lo", "br-", "veth", "docker", "tun", "tap", "wg", "tailscale", "utun", "sit", "gre", "ip6tnl", "pppoe", "ifb", "dummy", "mihomo", "clash", "sing" }) do
		if ln == pfx or (pfx ~= "lo" and ln:sub(1, #pfx) == pfx) then return false end
	end
	if ln:match("^wlan") or ln:match("^phy%d") or ln:match("^ra%d") or ln:match("^rai%d") or ln:match("^rax%d") or
		ln:match("^apcli") or ln:match("^wds") or ln:match("^wl%d") or ln:match("^ath%d") or ln:match("^wifi") or ln:match("^mesh") then
		return false
	end
	local base = "/sys/class/net/" .. name
	if not common.fs_access(base .. "/carrier") then return false end
	if common.fs_access(base .. "/wireless") or common.fs_access(base .. "/phy80211") then return false end
	local ntype = common.read_num(base .. "/type")
	if ntype ~= nil and ntype ~= 1 then return false end
	return true
end

local function collect_ports(cfg, wans, lan_status, uplink_role)
	local ports = common.arr()
	local seen = {}
	local wan_phys_devs = {}
	local board_cfg = common.cached("board", 86400, nil, function()
		return common.json_parse(common.readfile("/etc/board.json") or "") or {}
	end)

	local switch_cpu_devs = {}
	local sfp_masks = {}
	if type(board_cfg) == "table" and type(board_cfg.switch) == "table" then
		for sw, swcfg in pairs(board_cfg.switch) do
			if type(swcfg) == "table" and type(swcfg.ports) == "table" then
				for _, p in ipairs(swcfg.ports) do
					if type(p) == "table" and type(p.device) == "string" then
						switch_cpu_devs[p.device] = sw
					end
				end
			end
		end
	end
	if type(board_cfg) == "table" and type(board_cfg.led) == "table" then
		for key, led in pairs(board_cfg.led) do
			if type(led) == "table" and led.type == "switch" and led.trigger and led.port_mask then
				local lname = (tostring(key) .. " " .. tostring(led.name or "")):lower()
				if lname:find("sfp", 1, true) or lname:find("fiber", 1, true) or lname:find("optical", 1, true) then
					sfp_masks[led.trigger] = bit_or(sfp_masks[led.trigger] or 0, parse_hex(led.port_mask))
				end
			end
		end
	end

	local function resolve_wan_phys(w)
		local d = wan_mod.strip_vlan((w and w.phys_device) or (w and type(w.status) == "table" and w.status.device) or nil)
		if not d and w and w.name and cfg then
			local uci_dev = cfg:get("network", w.name, "device") or cfg:get("network", w.name, "ifname")
			if type(uci_dev) == "string" then d = wan_mod.strip_vlan(uci_dev) end
		end
		return d
	end

	-- 1. WAN ports
	if uplink_role ~= "lan" then
		for _, w in ipairs(wans or {}) do
			local wd = resolve_wan_phys(w)
			if type(wd) == "string" and #wd > 0 then wan_phys_devs[wd] = true end
		end
		if cfg then
			cfg:foreach("network", "interface", function(s)
				local iname = s[".name"]
				if iname and iname ~= "loopback" and iname ~= "lan" then
					local raw_d = type(s.device) == "string" and s.device or (type(s.ifname) == "string" and s.ifname or nil)
					local d = wan_mod.strip_vlan(raw_d)
					if type(d) == "string" and is_physical_wired_dev(d, switch_cpu_devs) then
						wan_phys_devs[d] = true
					end
				end
			end)
		end

		local wan_count = #(wans or {})
		for _, w in ipairs(wans or {}) do
			local wan_dev = resolve_wan_phys(w)
			if type(wan_dev) == "string" and not seen[wan_dev] and common.fs_access("/sys/class/net/" .. wan_dev .. "/carrier") and not switch_cpu_devs[wan_dev] then
				local label = (wan_count > 1) and w.label or "WAN"
				ports[#ports + 1] = port(wan_dev, label, "wan", "rj45")
				seen[wan_dev] = true
			end
		end
		if #ports == 0 and type(board_cfg) == "table" and type(board_cfg.network) == "table" and type(board_cfg.network.wan) == "table" then
			local fallback_wan = wan_mod.strip_vlan(board_cfg.network.wan.device)
			if type(fallback_wan) == "string" and common.fs_access("/sys/class/net/" .. fallback_wan .. "/carrier") and not switch_cpu_devs[fallback_wan] then
				ports[#ports + 1] = port(fallback_wan, "WAN", "wan", "rj45")
				seen[fallback_wan] = true
			end
		end
	end

	-- 2. DSA / bridge / standalone LAN ports
	local dsa_lans = {}
	local function add_lan_port(name)
		if type(name) ~= "string" or seen[name] or wan_phys_devs[name] then return end
		if not is_physical_wired_dev(name, switch_cpu_devs) then return end
		dsa_lans[#dsa_lans + 1] = name
		seen[name] = true
	end

	local lan_dev = (type(lan_status) == "table" and (lan_status.l3_device or lan_status.device)) or "br-lan"
	if type(lan_dev) == "string" and #lan_dev <= 32 and lan_dev:match("^[A-Za-z0-9_%-]+$") then
		if common.fs_access("/sys/class/net/" .. lan_dev .. "/brif") then
			for _, p in ipairs(common.glob("/sys/class/net/" .. lan_dev .. "/brif/*")) do
				add_lan_port(p:match("[^/]+$"))
			end
		else
			add_lan_port(lan_dev)
		end
		if cfg then
			cfg:foreach("network", "device", function(s)
				if s.name == lan_dev then
					local plist = type(s.ports) == "table" and s.ports or (type(s.ports) == "string" and common.split_ws(s.ports) or {})
					for _, p in ipairs(plist) do add_lan_port(p) end
				end
			end)
			-- 21.02 legacy interface.lan.ifname fallback
			local ifname = cfg:get("network", "lan", "ifname")
			for _, name in ipairs(type(ifname) == "table" and ifname or common.split_ws(ifname)) do add_lan_port(name) end
		end
	end

	for _, path in ipairs(common.glob("/sys/class/net/*/carrier")) do
		add_lan_port(path:match("/(lan%d+)/carrier$"))
	end

	if #dsa_lans == 0 and type(board_cfg) == "table" and type(board_cfg.network) == "table" and type(board_cfg.network.lan) == "table" then
		for _, p in ipairs(board_cfg.network.lan.ports or {}) do
			add_lan_port(p)
		end
	end

	table.sort(dsa_lans, function(a, b)
		local na, nb = a:match("^lan(%d+)$"), b:match("^lan(%d+)$")
		if na and nb then return tonumber(na) < tonumber(nb) end
		if na and not nb then return true end
		if not na and nb then return false end
		local ea, eb = a:match("^eth(%d+)$"), b:match("^eth(%d+)$")
		if ea and eb then return tonumber(ea) < tonumber(eb) end
		return a < b
	end)

	local max_lan_num = 0
	for _, devname in ipairs(dsa_lans) do
		local m = devname:match("^lan(%d+)$")
		local label = m and ("LAN" .. m) or ("LAN (" .. devname .. ")")
		if m and tonumber(m) > max_lan_num then max_lan_num = tonumber(m) end
		ports[#ports + 1] = port(devname, label, "lan", "rj45")
	end

	-- 3. External swconfig switch ports
	if type(board_cfg) == "table" and type(board_cfg.switch) == "table" and common.fs_access("/sbin/swconfig", "x") then
		for sw, swcfg in pairs(board_cfg.switch) do
			local mask = sfp_masks[sw] or 0
			local sw_ports = {}
			for _, p in ipairs((type(swcfg) == "table" and swcfg.ports) or {}) do
				if type(p) == "table" and type(p.device) ~= "string" and tonumber(p.num) then
					sw_ports[#sw_ports + 1] = p
				end
			end
			table.sort(sw_ports, function(a, b) return tonumber(a.num) < tonumber(b.num) end)
			for _, p in ipairs(sw_ports) do
				local pnum = tonumber(p.num)
				local is_sfp = bit_test(mask, pnum)
				local role = (p.role == "wan") and "wan" or "lan"
				local label
				if is_sfp then
					label = "SFP+"
				elseif role == "wan" then
					label = "WAN"
				else
					max_lan_num = max_lan_num + 1
					label = "LAN" .. tostring(max_lan_num)
				end
				ports[#ports + 1] = port(sw .. ":p" .. pnum, label, role, is_sfp and "sfp" or "rj45")
			end
		end
	end

	return ports
end

local function collect_usb_ports()
	local usb2, usb3, count, attached, first = 0, 0, 0, {}
	for _, path in ipairs(common.glob("/sys/bus/usb/devices/*")) do
		local name = path:match("[^/]+$") or ""
		local hub, slot = name:match("^usb%d+$"), tonumber(name:match("^%d+%-(%d+)") or "")
		if (hub or slot) and not name:find(":", 1, true) then
			local desc = common.cached("usb-device-" .. name, 300, common.read_str(path .. "/devnum"), function()
				local cls = common.read_str(path .. "/bDeviceClass")
				if not cls then return nil end
				return { class = cls, maxchild = common.read_num(path .. "/maxchild"),
					product = common.read_str(path .. "/product"), manufacturer = common.read_str(path .. "/manufacturer") }
			end) or {}
			if desc.class and hub then
				local ports = math.max(1, desc.maxchild or 1)
				if (common.read_num(path .. "/speed") or 480) >= 5000 then usb3 = math.max(usb3, ports)
				else usb2 = math.max(usb2, ports) end
			elseif desc.class and desc.class ~= "09" then
				local prod, mfg = desc.product, desc.manufacturer
				if prod and mfg and not prod:lower():find(mfg:lower(), 1, true) then prod = mfg .. " " .. prod end
				local device = { speed = common.read_num(path .. "/speed") or 480,
					product = prod or mfg or ("USB 设备 " .. name) }
				count, first = count + 1, first or device
				attached[slot] = attached[slot] or device
			end
		end
	end
	local result = common.arr()
	if usb2 + usb3 == 0 then return result end
	local slots = math.min(4, math.max(count, usb3 > 0 and usb3 or usb2))
	local generation = usb3 > 0 and "USB 3.0" or "USB 2.0"
	for i = 1, slots do
		local device = attached[i] or (slots == 1 and first or nil)
		local item = port("usb" .. i, slots == 1 and generation or "USB " .. i, "usb", "usb")
		item.up, item.usb_gen = device ~= nil, generation
		if device then
			item.speed, item.product = device.speed, device.product
			item.usb_gen = device.speed >= 5000 and "USB 3.0" or "USB 2.0"
		end
		result[i] = item
	end
	return result
end

local function collect(cfg, wans, lan_status, uplink_role)
	-- Cache topology only. Never copy the full network configuration into
	-- the cache signature. Without a reliable file stamp, rediscover it.
	local stamp = common.file_stamp("/etc/config/network")
	local function discover() return collect_ports(cfg, wans, lan_status, uplink_role) end
	local ports
	if stamp then
		local signature = { stamp, uplink_role or "", lan_status.l3_device or lan_status.device or "" }
		for _, w in ipairs(wans or {}) do
			signature[#signature + 1] = { w.name, w.label or "", w.phys_device or "", w.device or "" }
		end
		ports = common.cached("port-map", 300, common.json_encode(signature), discover)
	else ports = discover() end
	local switches = {}
	for _, item in ipairs(ports) do refresh(item, switches) end
	return common.arr(ports), collect_usb_ports()
end

return { collect = collect }
