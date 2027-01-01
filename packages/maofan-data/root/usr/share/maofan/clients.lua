-- Shared client discovery and slow-changing collector caches (Lua 5.1).
local common = require "common"
local iputil = require "iputil"
local M = {}
local ranks = { REACHABLE = 5, DELAY = 4, PROBE = 3, STALE = 2, PERMANENT = 1 }

function M.custom(cfg)
	local out = {}
	if cfg then
		cfg:foreach("maofan", "device", function(s)
			if type(s.mac) == "string" then
				local name = common.clean_name(s.name)
				local icon = type(s.icon) == "string" and common.trim(s.icon) or ""
				out[s.mac:lower()] = { name = #name > 0 and name or nil, icon = #icon > 0 and icon or nil }
			end
		end)
	end
	return out
end

local function collect_neighbors(devices)
	local out, own, seen = {}, {}, {}
	for dev in pairs(devices) do
		local mac = common.read_str("/sys/class/net/" .. dev .. "/address")
		if mac then own[mac:lower()] = true end
	end
	local function add(addr, mac, state, router, dev)
		addr = iputil.normalize_ip(addr)
		if not addr then return end
		mac = mac:lower()
		if own[mac] or not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") or mac == "00:00:00:00:00:00" then return end
		local rank = ranks[state]
		local n = out[mac] or { mac = mac, device = dev, state = state, _rank = -1,
			_v4rank = -1, _v6rank = -1, _v4_active = false, _v4_stale = false, _v6_active = false, addresses = common.arr() }
		seen[mac] = seen[mac] or {}
		if not seen[mac][addr] then
			seen[mac][addr] = true
			n.addresses[#n.addresses + 1] = addr
		end
		if rank > n._rank then n.state, n._rank, n.device = state, rank, dev end
		local active = state ~= "STALE"
		if addr:find(".", 1, true) then
			if rank > n._v4rank then n.ip, n._v4rank = addr, rank end
			if active then n._v4_active = true else n._v4_stale = true end
		else
			local v6rank = (iputil.is_link_local(addr) and 0 or 10) + rank
			if v6rank > n._v6rank then n.ipv6, n._v6rank = addr, v6rank end
			if active and not router then n._v6_active = true end
		end
		out[mac] = n
	end
	local raw = common.run_cmd("ip neigh show 2>/dev/null")
	if #raw > 0 then
		for _, line in ipairs(common.split_lines(raw)) do
			local addr, iface, mac = line:match("^([0-9a-fA-F:.]+)%s+dev%s+([A-Za-z0-9_.:%-]+).*lladdr%s+([0-9a-fA-F:]+)")
			local state
			for token in line:gmatch("%S+") do if ranks[token] then state = token end end
			if addr and devices[iface] and mac and state then add(addr, mac, state, line:find(" router ", 1, true), iface) end
		end
	else
		local f = io.open("/proc/net/arp", "r")
		if f then
			for line in f:lines() do
				local addr, flags, mac, iface = line:match("^(%d+%.%d+%.%d+%.%d+)%s+%S+%s+(%S+)%s+([%x:]+)%s+%S+%s+(%S+)")
				local bits = flags and tonumber((flags:gsub("^0[xX]", "")), 16)
				if addr and devices[iface] and bits and bits ~= 0 then add(addr, mac, "REACHABLE", false, iface) end
			end
			f:close()
		end
	end
	return common.obj(out)
end

function M.neighbors(dev, refresh, dump_list, cfg)
	local devices, signature = require("wan").lan_devices(dev, dump_list, cfg)
	if refresh then
		local value = collect_neighbors(devices)
		common.cache_write("neighbors", value, signature)
		return value
	end
	return common.cached("neighbors", 40, signature, function() return collect_neighbors(devices) end)
end

function M.wifi(call, refresh, cfg)
	local wifi = require "wifi"
	cfg = cfg or common.uci_cursor()
	local mode = wifi.mode(cfg and cfg:get("maofan", "main", "wifi_query"))
	-- Check sysfs before any iwinfo ubus call, including devices().
	local backend = (mode == "cli" or (mode == "auto" and wifi.has_mlo())) and "cli" or "ubus"
	local signature = "v2:" .. mode .. ":" .. backend
	local function collect()
		return backend == "cli" and wifi.cli() or wifi.ubus(call, mode == "auto")
	end
	if refresh then local value = collect(); common.cache_write("wifi", value, signature); return value end
	return common.cached("wifi", 40, signature, collect)
end

-- Some PPE/NSS drivers add the same 2^32 offset to bytes and packets.
-- An ordinary large byte counter alone is never evidence of wraparound.
local U32 = 4294967296
local function clean_u32(bytes, packets)
	local b, p = tonumber(bytes) or 0, tonumber(packets) or 0
	if p >= U32 and b >= U32 and b < p * 40 then
		b = b - math.floor(p / U32) * U32
		if b < 0 then b = b % U32 end
	end
	return b > 0 and b or 0
end

function M.accounting(refresh)
	local function collect()
		if require("jobs").blocked("accounting", os.time()) then return { available = false } end
		local usage = common.json_parse(common.run_cmd("/usr/libexec/maofan-run accounting 2>/dev/null"))
		if type(usage) ~= "table" or type(usage.columns) ~= "table" or type(usage.data) ~= "table" then return { available = false } end
		local cols, totals = {}, common.obj()
		for i, key in ipairs(usage.columns) do cols[key] = i end
		if not cols.mac or not cols.rx_bytes or not cols.tx_bytes then return { available = false } end
		for _, row in ipairs(usage.data) do
			if type(row) == "table" then
				local mac = tostring(row[cols.mac] or ""):lower()
				if mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") and mac ~= "00:00:00:00:00:00" then
					local t = totals[mac] or { rx = 0, tx = 0 }
					t.rx = t.rx + clean_u32(row[cols.rx_bytes], row[cols.rx_pkts or cols.rx_packets])
					t.tx = t.tx + clean_u32(row[cols.tx_bytes], row[cols.tx_pkts or cols.tx_packets])
					totals[mac] = t
				end
			end
		end
		return { available = true, totals = totals }
	end
	local value
	if refresh then value = collect(); common.cache_write("accounting", value, "u32-v1")
	else value = common.cached("accounting", 45, "u32-v1", collect) end
	return value.available and value.totals or nil
end

return M
