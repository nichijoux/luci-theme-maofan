-- MaoFan WAN & bypass-LAN uplink discovery and rate sampling (Lua 5.1)
local common = require "common"
local iputil = require "iputil"
local M = {}

local function normalize_list(val)
	local out = {}
	if type(val) == "table" then
		for _, item in ipairs(val) do
			if type(item) == "string" then
				for part in common.trim(item):gmatch("[^ \t\r\n,]+") do
					if #part > 0 then
						out[#out + 1] = part
					end
				end
			end
		end
	elseif type(val) == "string" then
		for part in common.trim(val):gmatch("[^ \t\r\n,]+") do
			if #part > 0 then
				out[#out + 1] = part
			end
		end
	end
	return out
end

function M.parse_wan_config(raw_val)
	local tokens = normalize_list(raw_val)
	local names = {}
	local seen = {}
	for _, tok in ipairs(tokens) do
		if tok:lower() == "auto" then
			return { mode = "auto", names = {} }
		end
		if common.valid_wan_token(tok) then
			if not seen[tok] then
				seen[tok] = true
				names[#names + 1] = tok
			end
		end
	end
	if #names == 0 then
		return { mode = "auto", names = {} }
	end
	return { mode = "explicit", names = names }
end

function M.strip_vlan(dev)
	if type(dev) ~= "string" or #dev == 0 then
		return nil
	end
	local dot = dev:find(".", 1, true)
	return dot and dev:sub(1, dot - 1) or dev
end

function M.extract_gateway(st)
	if type(st) ~= "table" then
		return nil
	end
	if type(st.route) == "table" then
		for _, r in ipairs(st.route) do
			if type(r) == "table" and r.target == "0.0.0.0" and r.mask == 0 and type(r.nexthop) == "string" and #r.nexthop > 0 then
				return r.nexthop
			end
		end
	end
	local addrs = st["ipv4-address"]
	if type(addrs) == "table" and type(addrs[1]) == "table" then
		local ptp = addrs[1].ptpaddress
		if type(ptp) == "string" and ptp:match("^%d+%.%d+%.%d+%.%d+$") then
			return ptp
		end
	end
	return nil
end

function M.extract_dns(st, st6_list)
	local out = common.arr()
	local seen = {}
	local sources = {}
	if type(st) == "table" and type(st["dns-server"]) == "table" then
		sources[#sources + 1] = st["dns-server"]
	end
	if type(st6_list) == "table" then
		if #st6_list > 0 then
			for _, s6 in ipairs(st6_list) do
				if type(s6) == "table" and type(s6["dns-server"]) == "table" then
					sources[#sources + 1] = s6["dns-server"]
				end
			end
		elseif type(st6_list["dns-server"]) == "table" then
			sources[#sources + 1] = st6_list["dns-server"]
		end
	end
	for _, src in ipairs(sources) do
		for _, d in ipairs(src) do
			if type(d) == "string" and #d > 0 and not seen[d] then
				seen[d] = true
				out[#out + 1] = d
			end
		end
	end
	return out
end

function M.is_global_ipv6(addr)
	if type(addr) ~= "string" or #addr == 0 then
		return false
	end
	return addr:lower():match("^[23]%x%x%x:") ~= nil
end

function M.pick_ipv6_entry(list, with_mask)
	if type(list) ~= "table" then
		return nil
	end
	for _, item in ipairs(list) do
		if type(item) == "table" then
			local addr = iputil.normalize_ip(item.address)
			if M.is_global_ipv6(addr) then
				if with_mask and item.mask ~= nil then
					return addr .. "/" .. tostring(item.mask)
				end
				return addr
			end
		end
	end
	return nil
end

function M.parse_kernel_global_ipv6(raw_out)
	if type(raw_out) ~= "string" or #raw_out == 0 then
		return nil
	end
	local fallback = nil
	for _, line in ipairs(common.split_lines(raw_out)) do
		local addr, _, rest = line:match("inet6%s+([0-9a-fA-F:]+)/(%d+)%s+scope%s+global(.*)")
		if addr and M.is_global_ipv6(addr) then
			local flags = (rest or ""):lower()
			local deprecated = flags:find("deprecated", 1, true) ~= nil
			local temporary = flags:find("temporary", 1, true) ~= nil
			if not deprecated and not temporary then
				return addr
			end
			if not fallback and not deprecated then
				fallback = addr
			elseif not fallback then
				fallback = addr
			end
		end
	end
	return fallback
end

function M.extract_ipv6(st, st6_list, kernel_v6_addr, lan_pd_fallback)
	local list6 = {}
	if type(st6_list) == "table" then
		if #st6_list > 0 then
			list6 = st6_list
		elseif st6_list.interface or st6_list["ipv6-address"] or st6_list["ipv6-prefix"] then
			list6 = { st6_list }
		end
	end

	local ordered6 = {}
	for _, s6 in ipairs(list6) do
		if type(s6) == "table" and s6.up then
			ordered6[#ordered6 + 1] = s6
		end
	end
	for _, s6 in ipairs(list6) do
		if type(s6) == "table" and not s6.up then
			ordered6[#ordered6 + 1] = s6
		end
	end

	local ipv6_addr = nil
	local ipv6_prefix = nil
	for _, s6 in ipairs(ordered6) do
		if not ipv6_addr then
			ipv6_addr = M.pick_ipv6_entry(s6["ipv6-address"], false)
		end
		if not ipv6_prefix then
			ipv6_prefix = M.pick_ipv6_entry(s6["ipv6-prefix"], true) or
				M.pick_ipv6_entry(s6["ipv6-prefix-assignment"], true)
		end
	end
	if type(st) == "table" then
		if not ipv6_addr then
			ipv6_addr = M.pick_ipv6_entry(st["ipv6-address"], false)
		end
		if not ipv6_prefix then
			ipv6_prefix = M.pick_ipv6_entry(st["ipv6-prefix"], true) or
				M.pick_ipv6_entry(st["ipv6-prefix-assignment"], true)
		end
	end
	if not ipv6_addr and M.is_global_ipv6(kernel_v6_addr) then
		ipv6_addr = iputil.normalize_ip(kernel_v6_addr)
	end
	if not ipv6_prefix and type(lan_pd_fallback) == "string" and #lan_pd_fallback > 0 then
		ipv6_prefix = lan_pd_fallback
	end

	return {
		ipv6 = ipv6_addr or ipv6_prefix,
		ipv6_addr = ipv6_addr,
		ipv6_prefix = ipv6_prefix
	}
end

function M.format_wan_label(name, total_count)
	if total_count <= 1 then
		return "WAN"
	end
	return tostring(name):upper()
end

local function has_default_route(st)
	if type(st) ~= "table" or type(st.route) ~= "table" then
		return false
	end
	for _, r in ipairs(st.route) do
		if type(r) == "table" and (r.target == "0.0.0.0" or r.target == "::") and r.mask == 0 then
			return true
		end
	end
	return false
end

local V6_PROTOS = { dhcpv6 = true, ["6in4"] = true, ["6to4"] = true, ["6rd"] = true, dslite = true, map = true }
local PRIMARY_PROTOS = { pppoe = true, dhcp = true, static = true, wwan = true, qmi = true, mbim = true, ncm = true, ["3g"] = true, lte = true }
local DIAL_PROTOS = { pppoe = true, wwan = true, qmi = true, mbim = true, ncm = true, ["3g"] = true, lte = true }
local UPLINK_PROTOS = { pppoe = true, dhcp = true, dhcpv6 = true, wwan = true, qmi = true, mbim = true, ncm = true, ["3g"] = true, lte = true }

local function is_v6_companion(st, candidate_set, by_name)
	if type(st) ~= "table" or not st.interface then
		return false
	end
	local name = st.interface
	local proto = tostring(st.proto or ""):lower()
	if V6_PROTOS[proto] then
		return true
	end
	local has_v4 = type(st["ipv4-address"]) == "table" and #st["ipv4-address"] > 0
	if has_v4 then
		return false
	end
	for _, suf in ipairs({ "_v6", "_6", "v6", "6" }) do
		local slen = #suf
		if #name > slen and name:sub(-slen) == suf then
			local base = name:sub(1, #name - slen)
			if candidate_set[base] then
				return true
			end
		end
	end
	local l3 = st.l3_device
	local dev = st.device
	for cname in pairs(candidate_set) do
		if cname ~= name then
			local other = by_name[cname]
			if other then
				local other_has_v4 = type(other["ipv4-address"]) == "table" and #other["ipv4-address"] > 0
				local oproto = tostring(other.proto or ""):lower()
				if other_has_v4 or PRIMARY_PROTOS[oproto] then
					if (type(l3) == "string" and #l3 > 0 and other.l3_device == l3) or
						(type(dev) == "string" and #dev > 0 and other.device == dev) then
						return true
					end
				end
			end
		end
	end
	return false
end

local function is_aux_wan_member(st, active_uplinks)
	if type(st) ~= "table" or not st.interface then
		return false
	end
	local name = st.interface:lower()
	local proto = tostring(st.proto or ""):lower()
	if proto == "none" then
		return true
	end
	if not st.up then
		local absent = st.available == false
		for _, err in ipairs(type(st.errors) == "table" and st.errors or {}) do
			if type(err) == "table" and err.code == "NO_DEVICE" then absent = true end
		end
		if absent then
			for _, other in ipairs(active_uplinks) do
				if other ~= st and other.up then return true end
			end
		end
	end
	local has_def = has_default_route(st)
	if has_def or DIAL_PROTOS[proto] then
		return false
	end
	if #active_uplinks > 0 then
		for _, pfx in ipairs({ "modem", "ont", "iptv", "itv", "tr069", "voip", "mgmt", "bridge", "guest" }) do
			if name:sub(1, #pfx) == pfx then
				return true
			end
		end
		local my_l3 = st.l3_device
		local my_dev = st.device
		local my_phys = M.strip_vlan(my_dev)
		for _, u in ipairs(active_uplinks) do
			if u.interface ~= st.interface then
				local u_dev = u.device
				local u_phys = M.strip_vlan(u_dev)
				if (type(my_l3) == "string" and #my_l3 > 0 and (my_l3 == u_dev or my_l3 == u_phys)) or
					(type(my_dev) == "string" and #my_dev > 0 and (my_dev == u_dev or my_phys == u_phys)) then
					return true
				end
			end
		end
		if st.up and not has_def then
			return true
		end
	end
	return false
end

local function compare_natural(a, b)
	local pa, na = a:match("^([^0-9]*)([0-9]+)$")
	local pb, nb = b:match("^([^0-9]*)([0-9]+)$")
	if pa and pb and pa == pb then
		local da, db = tonumber(na), tonumber(nb)
		if da ~= db then
			return da < db
		end
	end
	return a < b
end

local function pair_ipv6_statuses(name, st, selected_set, dump_list, by_name)
	local matched = {}
	local seen = {}
	local function add_cand(item)
		local iname = type(item) == "table" and item.interface or nil
		if not iname or iname == name or selected_set[iname] or seen[iname] then
			return
		end
		seen[iname] = true
		matched[#matched + 1] = item
	end

	for _, suffix in ipairs({ "_6", "6", "_v6", "v6" }) do
		local cand = name .. suffix
		if not selected_set[cand] and by_name[cand] then
			add_cand(by_name[cand])
		end
	end

	local l3 = type(st) == "table" and st.l3_device or nil
	local dev = type(st) == "table" and st.device or nil
	local phys = M.strip_vlan(dev)
	for _, item in ipairs(dump_list) do
		local iname = type(item) == "table" and item.interface or nil
		if iname and iname ~= name and not selected_set[iname] and not seen[iname] then
			local has_v4 = type(item["ipv4-address"]) == "table" and #item["ipv4-address"] > 0
			if not has_v4 then
				local iphys = M.strip_vlan(item.device)
				if (type(l3) == "string" and #l3 > 0 and item.l3_device == l3) or
					(type(dev) == "string" and #dev > 0 and item.device == dev) or
					(type(phys) == "string" and #phys > 0 and iphys == phys) then
					add_cand(item)
				end
			end
		end
	end
	return matched
end

local function is_wan_zone_name(zname)
	if zname == "wan" then
		return true
	end
	return zname:match("^wan[0-9_%-]") ~= nil
end

local function firewall_zones(cfg)
	local zones = {}
	if cfg then
		cfg:foreach("firewall", "zone", function(s)
			zones[#zones + 1] = { name = s.name, network = s.network }
		end)
	end
	return zones
end

local function zone_networks(fw_zones)
	local lan_nets = { lan = true }
	local wan_zone_nets = {}
	local wan_zone_seen = {}
	for _, z in ipairs(fw_zones or {}) do
		local zname = common.trim(tostring(z.name or "")):lower()
		local nets = normalize_list(z.network)
		if zname:match("^lan") or zname:match("^guest") or zname:match("^iot") then
			for _, n in ipairs(nets) do
				lan_nets[n] = true
			end
		elseif is_wan_zone_name(zname) then
			for _, n in ipairs(nets) do
				if n ~= "lan" and n ~= "loopback" and not wan_zone_seen[n] then
					wan_zone_seen[n] = true
					wan_zone_nets[#wan_zone_nets + 1] = n
				end
			end
		end
	end
	return lan_nets, wan_zone_nets, wan_zone_seen
end

-- Use the same device set (and cache signature) for every client consumer.
function M.lan_devices(primary, dump_list, cfg)
	local lan, _, wan = zone_networks(firewall_zones(cfg))
	if cfg and cfg.get then
		local parsed = M.parse_wan_config(cfg:get("maofan", "main", "wan"))
		for _, name in ipairs(parsed.names) do wan[name] = true end
	end
	local devices, names = {}, {}
	local function add(dev)
		if type(dev) == "string" and #dev <= 32 and dev:match("^[A-Za-z0-9_.:%-]+$") and dev ~= "lo" and not devices[dev] then
			devices[dev] = true
			names[#names + 1] = dev
		end
	end
	add(primary)
	for _, st in ipairs(dump_list or {}) do
		if type(st) == "table" and type(st.interface) == "string" then
			local name, dev = st.interface, st.l3_device or st.device
			local bridge = type(dev) == "string" and dev:match("^br%-") and not dev:match("^br%-wan")
			if lan[name] or (bridge and not wan[name] and not is_wan_zone_name(name)) then add(dev) end
		end
	end
	if #names == 0 then add("br-lan") end
	table.sort(names)
	return devices, table.concat(names, ",")
end

function M.resolve_wans(cfg_wan, dump_list, fw_zones, opts)
	local list = type(dump_list) == "table" and dump_list or {}
	local by_name = {}
	for _, item in ipairs(list) do
		if type(item) == "table" and type(item.interface) == "string" and #item.interface > 0 then
			by_name[item.interface] = item
		end
	end
	local lan_nets, wan_zone_nets = zone_networks(fw_zones)

	local raw_candidates, cand_set = {}, {}
	for _, n in ipairs(wan_zone_nets) do
		if not lan_nets[n] and by_name[n] then
			cand_set[n] = true
			raw_candidates[#raw_candidates + 1] = n
		end
	end

	-- A USB/cellular uplink can own a default route outside the WAN zone.
	local no_zone_candidates = #raw_candidates == 0
	for _, item in ipairs(list) do
		local name = type(item) == "table" and item.interface or nil
		if type(name) == "string" and #name > 0 and name ~= "loopback" and not lan_nets[name] and not cand_set[name] then
			local dev = tostring(item.l3_device or item.device or ""):lower()
			local proto = tostring(item.proto or ""):lower()
			local fallback = no_zone_candidates and (UPLINK_PROTOS[proto] or name:lower():match("^wan"))
			if dev ~= "lo" and not dev:match("^br%-") and not dev:match("^docker")
				and (fallback or (item.up and has_default_route(item))) then
				cand_set[name] = true
				raw_candidates[#raw_candidates + 1] = name
			end
		end
	end

	local non_v6_names = {}
	for _, n in ipairs(raw_candidates) do
		if not is_v6_companion(by_name[n], cand_set, by_name) then
			non_v6_names[#non_v6_names + 1] = n
		end
	end
	if #non_v6_names == 0 and #raw_candidates > 0 then
		non_v6_names = raw_candidates
	end

	local active_uplinks = {}
	for _, n in ipairs(non_v6_names) do
		local st = by_name[n]
		local proto = tostring(st and st.proto or ""):lower()
		if st and (has_default_route(st) or DIAL_PROTOS[proto]) then
			active_uplinks[#active_uplinks + 1] = st
		end
	end

	local auto_names = {}
	for _, n in ipairs(non_v6_names) do
		if not is_aux_wan_member(by_name[n], active_uplinks) then
			auto_names[#auto_names + 1] = n
		end
	end
	if #auto_names == 0 and #non_v6_names > 0 then
		auto_names = non_v6_names
	end

	local parsed = M.parse_wan_config(cfg_wan)
	local explicit_lan = (parsed.mode == "explicit" and #parsed.names == 1 and parsed.names[1] == "lan")
	local allow_bypass_fallback = (parsed.mode == "auto") or
		(parsed.mode == "explicit" and #parsed.names == 1 and parsed.names[1] == "wan")

	local selected_names = {}
	if parsed.mode == "auto" then
		for i = 1, #auto_names do selected_names[i] = auto_names[i] end
	elseif #parsed.names == 1 and parsed.names[1] == "wan" then
		local wan_in_auto = false
		for _, n in ipairs(auto_names) do
			if n == "wan" then wan_in_auto = true; break end
		end
		if not by_name["wan"] or (not by_name["wan"].up and #auto_names > 0) then
			for i = 1, #auto_names do selected_names[i] = auto_names[i] end
		elseif #auto_names > 1 and wan_in_auto then
			for i = 1, #auto_names do selected_names[i] = auto_names[i] end
		else
			selected_names = { "wan" }
		end
	else
		local seen_sel = {}
		for _, n in ipairs(parsed.names) do
			if by_name[n] and not seen_sel[n] then
				seen_sel[n] = true
				selected_names[#selected_names + 1] = n
			end
		end
		if #selected_names == 0 then
			local src = #auto_names > 0 and auto_names or parsed.names
			for i = 1, #src do selected_names[i] = src[i] end
		end
	end

	local role = explicit_lan and "lan" or "wan"
	local lan_st = by_name["lan"]
	if not explicit_lan and allow_bypass_fallback then
		local any_wan_up = false
		for _, n in ipairs(selected_names) do
			if by_name[n] and by_name[n].up then
				any_wan_up = true
				break
			end
		end
		if not any_wan_up and lan_st and lan_st.up and type(lan_st["ipv4-address"]) == "table" and #lan_st["ipv4-address"] > 0 and M.extract_gateway(lan_st) ~= nil then
			selected_names = { "lan" }
			role = "lan"
		end
	end

	local selected_set = {}
	for _, n in ipairs(selected_names) do
		selected_set[n] = true
	end

	table.sort(selected_names, function(a, b)
		local ma = (by_name[a] and type(by_name[a].metric) == "number") and by_name[a].metric or 999999
		local mb = (by_name[b] and type(by_name[b].metric) == "number") and by_name[b].metric or 999999
		if ma ~= mb then
			return ma < mb
		end
		return compare_natural(a, b)
	end)

	local total_count = #selected_names
	local kernel_v6_map = (type(opts) == "table" and type(opts.kernel_v6) == "table") and opts.kernel_v6 or {}
	local sys_gw = (type(opts) == "table") and opts.system_gateway or nil
	local lan_public_pd = lan_st and M.pick_ipv6_entry(lan_st["ipv6-prefix-assignment"], true) or nil

	local wans = {}
	local online_count = 0
	local primary = nil
	local up_dev_seen = {}
	local up_devices = common.arr()

	for _, name in ipairs(selected_names) do
		local st = by_name[name] or {}
		local st6_list = pair_ipv6_statuses(name, st, selected_set, list, by_name)
		local is_up = st.up and true or false
		if is_up then
			online_count = online_count + 1
		end
		local dev = (type(st.l3_device) == "string" and #st.l3_device > 0) and st.l3_device
			or (type(st.device) == "string" and #st.device > 0 and st.device or nil)
		if is_up and dev and #dev <= 32 and dev:match("^[A-Za-z0-9_.:%-]+$") and not up_dev_seen[dev] then
			up_dev_seen[dev] = true
			up_devices[#up_devices + 1] = dev
		end
		local entry_role = (role == "lan" or name == "lan") and "lan" or "wan"
		local gw = M.extract_gateway(st)
		if not gw and entry_role == "lan" and type(sys_gw) == "string" and #sys_gw > 0 then
			gw = sys_gw
		end
		local entry_bypass = (entry_role == "lan" and gw ~= nil)
		local k_v6 = (is_up and dev and kernel_v6_map[dev]) and kernel_v6_map[dev] or nil
		local pd_fb = (is_up and total_count <= 1) and lan_public_pd or nil
		local v6 = M.extract_ipv6(st, st6_list, k_v6, pd_fb)
		local ip4 = (type(st["ipv4-address"]) == "table" and type(st["ipv4-address"][1]) == "table") and st["ipv4-address"][1].address or nil
		local entry = {
			name = name,
			label = entry_role == "lan" and "LAN" or M.format_wan_label(name, total_count),
			role = entry_role,
			bypass = entry_bypass,
			up = st.up ~= nil and is_up or nil,
			uptime = type(st.uptime) == "number" and st.uptime or nil,
			device = dev,
			phys_device = M.strip_vlan(st.device),
			proto = st.proto,
			metric = type(st.metric) == "number" and st.metric or nil,
			ip = ip4,
			gateway = gw,
			dns = M.extract_dns(st, st6_list),
			ipv6 = v6.ipv6,
			ipv6_addr = v6.ipv6_addr,
			ipv6_prefix = v6.ipv6_prefix,
			status = st
		}
		wans[#wans + 1] = entry
		if not primary and is_up then
			primary = entry
		end
	end

	if not primary and #wans > 0 then
		primary = wans[1]
	end

	local overall_role = (primary and primary.role) or role
	local overall_bypass = (primary and primary.bypass) and true or false
	table.sort(up_devices)

	return {
		wans = wans,
		primary = primary,
		role = overall_role,
		bypass = overall_bypass,
		online_count = online_count,
		total_count = total_count,
		any_up = online_count > 0,
		signature = table.concat(selected_names, ","),
		up_devices = up_devices,
		dump_list = list,
		by_name = by_name
	}
end

function M.discover_wans(cfg, ubus_call_fn)
	local cfg_wan = (cfg and cfg:get("maofan", "main", "wan")) or "auto"
	local fw_zones = firewall_zones(cfg)
	local dump = ubus_call_fn("network.interface", "dump", {}) or {}
	local dump_list = type(dump.interface) == "table" and dump.interface or {}

	local res = M.resolve_wans(cfg_wan, dump_list, fw_zones)
	local need_sys_gw = (res.role == "lan" and not (res.primary and res.primary.gateway))
	local missing_v6_devs = {}
	for _, w in ipairs(res.wans) do
		if w.up and not w.ipv6_addr and type(w.device) == "string" and #w.device <= 32 and w.device:match("^[A-Za-z0-9_.:%-]+$") then
			missing_v6_devs[#missing_v6_devs + 1] = w.device
		end
	end
	if not need_sys_gw and #missing_v6_devs == 0 then
		return res
	end

	if need_sys_gw then
		local gw = common.cached("system-gateway", 15, nil, function()
			return common.run_cmd("ip -4 route show default 2>/dev/null", 4096):match("default via (%d+%.%d+%.%d+%.%d+)") or false
		end)
		if gw then
			for _, w in ipairs(res.wans) do
				if w.role == "lan" and not w.gateway then w.gateway, w.bypass = gw, true end
			end
			res.bypass = (res.primary and res.primary.bypass) and true or false
		end
	end
	local probed = {}
	for _, w in ipairs(res.wans) do
		local dev = w.device
		if w.up and not w.ipv6_addr and type(dev) == "string" and #dev <= 32 and dev:match("^[A-Za-z0-9_.:%-]+$") then
			-- ifindex/IP and elapsed interface uptime invalidate replacement/reconnect caches.
			local signature = (common.read_str("/sys/class/net/" .. dev .. "/ifindex") or "") .. "|" .. tostring(w.ip or "")
			local addr = probed[dev]
			if addr == nil then
				local key = "ipv6-" .. dev
				local cached = common.cache_read(key, 45, signature)
				local now, uptime = os.time(), tonumber(w.uptime)
				if type(cached) == "table" and uptime and cached.uptime and
					math.abs(uptime - cached.uptime - (now - cached.sampled)) > 3 then cached = nil end
				local function probe()
					local f = io.open("/proc/net/if_inet6", "r")
					if f then
						local found
						for line in f:lines() do
							local hex, scope, flags, name = line:match("^(%x+)%s+%x+%s+%x+%s+(%x+)%s+(%x+)%s+(%S+)%s*$")
							local bits = tonumber(flags or "", 16) or 0
							if name == dev and scope == "00" and #hex == 32 and hex:match("^[23]") and
								math.floor(bits / 64) % 2 == 0 and math.floor(bits / 8) % 2 == 0 and math.floor(bits / 32) % 2 == 0 then
								local groups = {}
								for group in hex:gmatch("%x%x%x%x") do groups[#groups + 1] = string.format("%x", tonumber(group, 16)) end
								found = table.concat(groups, ":")
								break
							end
						end
						f:close()
						return found or false
					end
					return M.parse_kernel_global_ipv6(common.run_cmd("ip -6 addr show dev " .. dev .. " scope global 2>/dev/null", 16384)) or false
				end
				if type(cached) ~= "table" then
					cached = { address = probe(), uptime = uptime, sampled = now }
					common.cache_write(key, cached, signature)
				end
				addr = cached.address
				probed[dev] = addr
			end
			if addr then w.ipv6_addr, w.ipv6 = addr, addr end
		end
	end
	return res
end

function M.collect_router_ips(dump_list)
	local ips = {}
	local function add(ip)
		ip = iputil.normalize_ip(ip)
		if ip then ips[ip] = true end
	end
	for _, st in ipairs(dump_list or {}) do
		if type(st) == "table" then
			for _, a in ipairs(st["ipv4-address"] or {}) do
				if type(a) == "table" then add(a.address) end
			end
			for _, a in ipairs(st["ipv6-address"] or {}) do
				if type(a) == "table" then add(a.address) end
			end
			for _, p in ipairs(st["ipv6-prefix-assignment"] or {}) do
				local laddr = type(p) == "table" and type(p["local-address"]) == "table" and p["local-address"].address or nil
				add(laddr)
			end
		end
	end
	return ips
end

function M.sample_wan_counters(prev_map, cur_devs, mono, interval)
	local max_dt = (interval * 5 > 30) and (interval * 5) or 30
	local next_prev = {}
	local per_dev = {}
	local has_sample = false
	local total_rx_rate = 0
	local total_tx_rate = 0
	local total_drx = 0
	local total_dtx = 0
	local seen_dev = {}

	for _, item in ipairs(cur_devs or {}) do
		local dev = item.dev
		local rx = item.rx
		local tx = item.tx
		if dev and not seen_dev[dev] and rx ~= nil and tx ~= nil and mono ~= nil then
			seen_dev[dev] = true
			next_prev[dev] = { rx = rx, tx = tx, mono = mono }
			local prev = type(prev_map) == "table" and prev_map[dev] or nil
			if prev then
				local dt = mono - prev.mono
				if dt > 0 and dt <= max_dt and rx >= prev.rx and tx >= prev.tx then
					local drx = rx - prev.rx
					local dtx = tx - prev.tx
					local rx_rate = common.round(drx / dt)
					local tx_rate = common.round(dtx / dt)
					per_dev[dev] = { rx = rx_rate, tx = tx_rate, drx = drx, dtx = dtx }
					total_rx_rate = total_rx_rate + rx_rate
					total_tx_rate = total_tx_rate + tx_rate
					total_drx = total_drx + drx
					total_dtx = total_dtx + dtx
					has_sample = true
				end
			end
		end
	end

	return {
		has_sample = has_sample,
		total_rx_rate = total_rx_rate,
		total_tx_rate = total_tx_rate,
		total_drx = total_drx,
		total_dtx = total_dtx,
		per_dev = per_dev,
		next_prev = next_prev
	}
end

return M
