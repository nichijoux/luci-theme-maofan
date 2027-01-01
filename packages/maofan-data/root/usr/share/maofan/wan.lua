-- MaoFan WAN & bypass-LAN uplink discovery and rate sampling (Lua 5.1)
local common = require "common"
local iputil = require "iputil"
local M = {}

local function normalize_list(value)
	local out = {}
	for _, item in ipairs(type(value) == "table" and value or { value }) do
		if type(item) == "string" then
			for part in item:gmatch("[^ \t\r\n,]+") do out[#out + 1] = part end
		end
	end
	return out
end

function M.parse_wan_config(value)
	local names, seen = {}, {}
	for _, name in ipairs(normalize_list(value)) do
		if name:lower() == "auto" then return { mode = "auto", names = {} } end
		if not seen[name] and common.valid_wan_token(name) then
			names[#names + 1], seen[name] = name, true
		end
	end
	return { mode = #names == 0 and "auto" or "explicit", names = names }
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

local function companions(value)
	if type(value) ~= "table" then return {} end
	return (#value > 0 or not next(value)) and value or { value }
end

function M.extract_dns(st, st6_list)
	local out, seen = common.arr(), {}
	local function add(item)
		local dns = type(item) == "table" and item["dns-server"]
		if type(dns) ~= "table" then return end
		for _, server in ipairs(dns) do
			if type(server) == "string" and server ~= "" and not seen[server] then
				seen[server], out[#out + 1] = true, server
			end
		end
	end
	add(st)
	for _, item in ipairs(companions(st6_list)) do add(item) end
	return out
end

function M.is_global_ipv6(addr)
	return type(addr) == "string" and addr:match("^[23]%x%x%x:") ~= nil
end

function M.pick_ipv6_entry(list, with_mask)
	if type(list) ~= "table" then return nil end
	for _, item in ipairs(list) do
		local addr = type(item) == "table" and iputil.normalize_ip(item.address)
		if M.is_global_ipv6(addr) then
			return with_mask and item.mask ~= nil and addr .. "/" .. tostring(item.mask) or addr
		end
	end
end

function M.parse_kernel_global_ipv6(output)
	if type(output) ~= "string" then return nil end
	local temporary, deprecated
	for line in output:gmatch("[^\r\n]+") do
		local addr, flags = line:match("inet6%s+([%x:]+)/%d+%s+scope%s+global(.*)")
		if M.is_global_ipv6(addr) then
			flags = flags:lower()
			if flags:find("deprecated", 1, true) then deprecated = deprecated or addr
			elseif flags:find("temporary", 1, true) then temporary = temporary or addr
			else return addr end
		end
	end
	return temporary or deprecated
end

function M.extract_ipv6(st, st6_list, kernel_v6_addr, lan_pd_fallback)
	local addr, prefix
	local function pick(item)
		if type(item) ~= "table" then return end
		addr = addr or M.pick_ipv6_entry(item["ipv6-address"])
		prefix = prefix or M.pick_ipv6_entry(item["ipv6-prefix"], true)
			or M.pick_ipv6_entry(item["ipv6-prefix-assignment"], true)
	end
	-- Keep the original priority, preferring active IPv6 companions.
	local list = companions(st6_list)
	for _, active in ipairs({ true, false }) do
		for _, item in ipairs(list) do
			if type(item) == "table" and (not not item.up) == active then pick(item) end
		end
	end
	pick(st)
	if not addr and M.is_global_ipv6(kernel_v6_addr) then addr = iputil.normalize_ip(kernel_v6_addr) end
	if not prefix and type(lan_pd_fallback) == "string" and lan_pd_fallback ~= "" then prefix = lan_pd_fallback end
	return { ipv6 = addr or prefix, ipv6_addr = addr, ipv6_prefix = prefix }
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

local function automatic_wans(list, by_name, fw_zones)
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
	return #auto_names > 0 and auto_names or non_v6_names
end

function M.resolve_wans(cfg_wan, dump_list, fw_zones, opts)
	local list = type(dump_list) == "table" and dump_list or {}
	local by_name = {}
	for _, item in ipairs(list) do
		if type(item) == "table" and type(item.interface) == "string" and #item.interface > 0 then
			by_name[item.interface] = item
		end
	end

	local parsed = M.parse_wan_config(cfg_wan)
	local single = #parsed.names == 1 and parsed.names[1]
	local auto = parsed.mode == "auto" or single == "wan"
	local selected_names = {}
	if not auto then
		for _, name in ipairs(parsed.names) do
			if by_name[name] then selected_names[#selected_names + 1] = name end
		end
	end
	if #selected_names == 0 then
		selected_names = automatic_wans(list, by_name, fw_zones)
		-- Legacy "wan" follows multi-WAN hotplug unless an explicitly
		-- selected, live WAN is outside the automatic candidate list.
		if single == "wan" and by_name.wan and (by_name.wan.up or #selected_names == 0) then
			local included = false
			for _, name in ipairs(selected_names) do if name == "wan" then included = true; break end end
			if not included then selected_names = { "wan" } end
		elseif not auto and #selected_names == 0 then
			selected_names = parsed.names
		end
	end

	local role = single == "lan" and "lan" or "wan"
	local lan_st = by_name.lan
	if auto and lan_st and lan_st.up and type(lan_st["ipv4-address"]) == "table"
		and #lan_st["ipv4-address"] > 0 and M.extract_gateway(lan_st) then
		local online = false
		for _, name in ipairs(selected_names) do
			if by_name[name] and by_name[name].up then online = true; break end
		end
		if not online then selected_names, role = { "lan" }, "lan" end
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

-- Read the kernel address table at most once per discovery, even if
-- several uplinks miss the cache together. Skip tentative/failed/old IPs.
local function kernel_addresses()
	local f = io.open("/proc/net/if_inet6", "r")
	if not f then return false end
	local addresses = {}
	for line in f:lines() do
		local hex, flags, dev = line:match("^([23]%x+)%s+%x+%s+%x+%s+00%s+(%x+)%s+(%S+)%s*$")
		if dev and #hex == 32 and not addresses[dev] then
			local bits = tonumber(flags, 16)
			if math.floor(bits / 64) % 2 == 0 and math.floor(bits / 8) % 2 == 0 and math.floor(bits / 32) % 2 == 0 then
				addresses[dev] = iputil.normalize_ip((hex:gsub("%x%x%x%x", "%0:")):sub(1, -2))
			end
		end
	end
	f:close()
	return addresses
end

function M.discover_wans(cfg, call)
	local dump = call("network.interface", "dump", {}) or {}
	local res = M.resolve_wans(cfg and cfg:get("maofan", "main", "wan"), dump.interface, firewall_zones(cfg))
	if res.role == "lan" and not (res.primary and res.primary.gateway) then
		local gw = common.cached("system-gateway", 15, nil, function()
			return common.run_cmd("ip -4 route show default 2>/dev/null", 4096):match("default via (%d+%.%d+%.%d+%.%d+)") or false
		end)
		if gw then
			for _, w in ipairs(res.wans) do
				if w.role == "lan" and not w.gateway then w.gateway, w.bypass = gw, true end
			end
			res.bypass = res.primary and res.primary.bypass or false
		end
	end
	local probed, kernel = {}
	for _, w in ipairs(res.wans) do
		local dev = w.device
		if w.up and not w.ipv6_addr and type(dev) == "string" and #dev <= 32 and dev:match("^[%w_.:%-]+$") then
			if probed[dev] == nil then
				-- Replacements and reconnects invalidate a previous probe.
				local signature = (common.read_str("/sys/class/net/" .. dev .. "/ifindex") or "") .. "|" .. tostring(w.ip or "")
				local key, now, uptime = "ipv6-" .. dev, os.time(), tonumber(w.uptime)
				local cached = common.cache_read(key, 45, signature)
				local prior = type(cached) == "table" and tonumber(cached.uptime)
				local sampled = type(cached) == "table" and tonumber(cached.sampled)
				if not sampled or sampled > now or (uptime and prior and math.abs(uptime - prior - (now - sampled)) > 3) then
					if kernel == nil then kernel = kernel_addresses() end
					local addr = kernel and kernel[dev]
					if not kernel then
						addr = M.parse_kernel_global_ipv6(common.run_cmd("ip -6 addr show dev " .. dev .. " scope global 2>/dev/null", 16384))
					end
					cached = { address = addr or false, uptime = uptime, sampled = now }
					common.cache_write(key, cached, signature)
				end
				probed[dev] = cached.address or false
			end
			if probed[dev] then w.ipv6_addr, w.ipv6 = probed[dev], probed[dev] end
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
	local max_dt = math.max(interval * 5, 30)
	local next_prev, per_dev = {}, {}
	local total_rx_rate, total_tx_rate, total_drx, total_dtx = 0, 0, 0, 0
	for _, item in ipairs(cur_devs or {}) do
		local dev, rx, tx = item.dev, item.rx, item.tx
		if dev and not next_prev[dev] and rx ~= nil and tx ~= nil and mono ~= nil then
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
				end
			end
		end
	end

	return {
		has_sample = next(per_dev) ~= nil,
		total_rx_rate = total_rx_rate,
		total_tx_rate = total_tx_rate,
		total_drx = total_drx,
		total_dtx = total_dtx,
		per_dev = per_dev,
		next_prev = next_prev
	}
end

return M
