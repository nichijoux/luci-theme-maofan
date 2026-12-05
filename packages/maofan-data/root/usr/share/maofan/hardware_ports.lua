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

local function read_netdev_port(dev, label, role, media)
	local carrier = common.read_num("/sys/class/net/" .. dev .. "/carrier")
	local up = (carrier == 1)
	local speed = up and common.read_num("/sys/class/net/" .. dev .. "/speed") or nil
	if speed ~= nil and speed <= 0 then speed = nil end
	local duplex = up and common.read_str("/sys/class/net/" .. dev .. "/duplex") or nil
	return common.obj({
		name = dev,
		label = label,
		role = role,
		media = media or "rj45",
		up = up,
		speed = speed,
		duplex = duplex
	})
end

local function read_switch_links(swname)
	local links = {}
	if #swname > 32 or not swname:match("^[A-Za-z0-9_.%-]+$") then return links end
	local out = common.cached("swconfig-" .. swname, 12, nil, function()
		return common.run_cmd("/sbin/swconfig dev " .. swname .. " show 2>/dev/null", 65536)
	end)
	if #out == 0 then return links end
	local cur = nil
	for _, line in ipairs(common.split_lines(out)) do
		local pm = line:match("^Port%s+(%d+):")
		if pm then
			cur = tonumber(pm)
		elseif cur ~= nil then
			local lstate = line:match("link:.*link:(%a+)")
			if lstate == "up" or lstate == "down" then
				local up = (lstate == "up")
				local spd = up and tonumber(line:match("speed:(%d+)base")) or nil
				local duplex = nil
				if up then
					if line:find("full-duplex", 1, true) then duplex = "full"
					elseif line:find("half-duplex", 1, true) then duplex = "half" end
				end
				links[cur] = { up = up, speed = spd, duplex = duplex }
			end
		end
	end
	return links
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
				ports[#ports + 1] = read_netdev_port(wan_dev, label, "wan", "rj45")
				seen[wan_dev] = true
			end
		end
		if #ports == 0 and type(board_cfg) == "table" and type(board_cfg.network) == "table" and type(board_cfg.network.wan) == "table" then
			local fallback_wan = wan_mod.strip_vlan(board_cfg.network.wan.device)
			if type(fallback_wan) == "string" and common.fs_access("/sys/class/net/" .. fallback_wan .. "/carrier") and not switch_cpu_devs[fallback_wan] then
				ports[#ports + 1] = read_netdev_port(fallback_wan, "WAN", "wan", "rj45")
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
				local segs = common.split_sep(p, "/")
				add_lan_port(segs[#segs])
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
			local lan_ifname = cfg:get("network", "lan", "ifname")
			if type(lan_ifname) == "table" then
				for _, p in ipairs(lan_ifname) do add_lan_port(p) end
			elseif type(lan_ifname) == "string" then
				for _, p in ipairs(common.split_ws(lan_ifname)) do add_lan_port(p) end
			end
		end
	end

	for _, path in ipairs(common.glob("/sys/class/net/*/carrier")) do
		local segs = common.split_sep(path, "/")
		local name = segs[5]
		if name and name:match("^lan%d+$") then
			add_lan_port(name)
		end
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
		ports[#ports + 1] = read_netdev_port(devname, label, "lan", "rj45")
	end

	-- 3. External swconfig switch ports
	if type(board_cfg) == "table" and type(board_cfg.switch) == "table" and common.fs_access("/sbin/swconfig", "x") then
		for sw, swcfg in pairs(board_cfg.switch) do
			local links = read_switch_links(sw)
			local mask = sfp_masks[sw] or 0
			local sw_ports = {}
			for _, p in ipairs((type(swcfg) == "table" and swcfg.ports) or {}) do
				if type(p) == "table" and type(p.device) ~= "string" and p.num ~= nil then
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
				local st = links[pnum] or { up = false, speed = nil, duplex = nil }
				ports[#ports + 1] = common.obj({
					name = sw .. ":p" .. tostring(pnum),
					label = label,
					role = role,
					media = is_sfp and "sfp" or "rj45",
					up = st.up and true or false,
					speed = st.speed,
					duplex = st.duplex
				})
			end
		end
	end

	return ports
end

local function collect_usb_ports()
	local hubs = {}
	local attached = {}
	for _, p in ipairs(common.glob("/sys/bus/usb/devices/*")) do
		local segs = common.split_sep(p, "/")
		local name = segs[#segs]
		if name and not name:find(":", 1, true) then
			local desc = common.cached("usb-device-" .. name, 300, common.read_str(p .. "/devnum"), function()
				local cls = common.read_str(p .. "/bDeviceClass")
				if not cls then return nil end
				return { class = cls, maxchild = common.read_num(p .. "/maxchild"),
					product = common.read_str(p .. "/product"), manufacturer = common.read_str(p .. "/manufacturer") }
			end) or {}
			local cls = desc.class
			if cls then
				local spd = common.read_num(p .. "/speed")
				if name:match("^usb%d+$") then
					local mc = desc.maxchild or 1
					hubs[#hubs + 1] = { name = name, bus = tonumber(name:sub(4)) or 0, speed = spd or 480, maxchild = mc > 0 and mc or 1 }
				elseif name:match("^%d+%-%d+") then
					if cls ~= "09" then
						local bus_s, rest = name:match("^(%d+)%-(.+)$")
						local port_s = rest and rest:match("^(%d+)") or "1"
						local prod = desc.product
						local mfg = desc.manufacturer
						local label
						if prod then
							if mfg and not prod:lower():find(mfg:lower(), 1, true) then
								label = mfg .. " " .. prod
							else
								label = prod
							end
						else
							label = mfg or ("USB 设备 " .. name)
						end
						attached[#attached + 1] = {
							name = name,
							bus = tonumber(bus_s) or 0,
							port_num = tonumber(port_s) or 1,
							speed = spd or 480,
							product = label
						}
					end
				end
			end
		end
	end
	if #hubs == 0 then return common.arr() end

	local max_usb3, max_usb2, has_usb3 = 0, 0, false
	for _, h in ipairs(hubs) do
		if h.speed >= 5000 then
			has_usb3 = true
			if h.maxchild > max_usb3 then max_usb3 = h.maxchild end
		else
			if h.maxchild > max_usb2 then max_usb2 = h.maxchild end
		end
	end
	local slot_count = (max_usb3 > 0) and max_usb3 or max_usb2
	if slot_count < #attached then slot_count = #attached end
	if slot_count > 4 then slot_count = 4 end

	local result = common.arr()
	for i = 1, slot_count do
		local dev_found = nil
		for _, a in ipairs(attached) do
			if a.port_num == i then dev_found = a; break end
		end
		if not dev_found and slot_count == 1 and #attached > 0 then
			dev_found = attached[1]
		end
		local gen_label = has_usb3 and "USB 3.0" or "USB 2.0"
		result[#result + 1] = common.obj({
			name = "usb" .. tostring(i),
			label = (slot_count == 1) and gen_label or ("USB " .. tostring(i)),
			role = "usb",
			media = "usb",
			up = dev_found ~= nil,
			speed = dev_found and dev_found.speed or nil,
			usb_gen = dev_found and ((dev_found.speed >= 5000) and "USB 3.0" or "USB 2.0") or gen_label,
			product = dev_found and dev_found.product or nil
		})
	end
	return result
end

local function collect(cfg, wans, lan_status, uplink_role)
	local signature = { uplink_role, lan_status.l3_device, common.readfile("/etc/config/network") or "" }
	for _, w in ipairs(wans or {}) do
		signature[#signature + 1] = { w.name, w.label, w.phys_device, w.device }
	end
	local ports = common.cached("port-map", 300, common.json_encode(signature), function()
		return collect_ports(cfg, wans, lan_status, uplink_role)
	end)
	-- Cached descriptors retain topology; each request refreshes only live link attributes.
	for _, p in ipairs(ports) do
		local sw, num = p.name:match("^([A-Za-z0-9_.%-]+):p(%d+)$")
		local live
		if sw then live = read_switch_links(sw)[tonumber(num)] or { up = false }
		else live = read_netdev_port(p.name, p.label, p.role, p.media) end
		p.up, p.speed, p.duplex = live.up, live.speed, live.duplex
	end
	return common.arr(ports), collect_usb_ports()
end

return { collect = collect }
