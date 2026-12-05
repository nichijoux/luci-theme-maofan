-- Shared client discovery and slow-changing collector caches (Lua 5.1).
local common = require "common"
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

local function collect_neighbors(dev)
	local out = {}
	local function add(addr, mac, state, router)
		mac = mac:lower()
		if not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") or mac == "00:00:00:00:00:00" then return end
		local rank = ranks[state]
		local n = out[mac] or { mac = mac, device = dev, state = state, _rank = -1,
			_v4rank = -1, _v6rank = -1, _v4_active = false, _v4_stale = false, _v6_active = false, addresses = common.arr() }
		n.addresses[#n.addresses + 1] = addr
		if rank > n._rank then n.state, n._rank = state, rank end
		local active = state ~= "STALE"
		if addr:find(".", 1, true) then
			if rank > n._v4rank then n.ip, n._v4rank = addr, rank end
			if active then n._v4_active = true else n._v4_stale = true end
		else
			local v6rank = (addr:lower():sub(1, 5) == "fe80:" and 0 or 10) + rank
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
			if addr and iface == dev and mac and state then add(addr, mac, state, line:find(" router ", 1, true)) end
		end
	else
		local f = io.open("/proc/net/arp", "r")
		if f then
			for line in f:lines() do
				local addr, flags, mac, iface = line:match("^(%d+%.%d+%.%d+%.%d+)%s+%S+%s+(%S+)%s+([%x:]+)%s+%S+%s+(%S+)")
				local bits = flags and tonumber((flags:gsub("^0[xX]", "")), 16)
				if addr and iface == dev and bits and bits ~= 0 then add(addr, mac, "REACHABLE", false) end
			end
			f:close()
		end
	end
	return common.obj(out)
end

function M.neighbors(dev, refresh)
	if not dev then return {} end
	if refresh then
		local value = collect_neighbors(dev)
		common.cache_write("neighbors", value, dev)
		return value
	end
	return common.cached("neighbors", 40, dev, function() return collect_neighbors(dev) end)
end

function M.wifi(call, refresh)
	local function collect()
		local out = common.arr()
		for _, radio in ipairs((call("iwinfo", "devices")).devices or {}) do
			out[#out + 1] = { device = radio, info = call("iwinfo", "info", { device = radio }),
				assoc = (call("iwinfo", "assoclist", { device = radio })).results or common.arr() }
		end
		return out
	end
	if refresh then local value = collect(); common.cache_write("wifi", value); return value end
	return common.cached("wifi", 40, nil, collect)
end

function M.accounting(refresh)
	local function collect()
		local usage = common.json_parse(common.run_cmd("/usr/libexec/maofan-run accounting 2>/dev/null"))
		if type(usage) ~= "table" or type(usage.columns) ~= "table" then return { available = false } end
		local cols, totals = {}, common.obj()
		for i, key in ipairs(usage.columns) do cols[key] = i end
		if not cols.mac or not cols.rx_bytes or not cols.tx_bytes then return { available = false } end
		for _, row in ipairs(usage.data or {}) do
			if type(row) == "table" then
				local mac = tostring(row[cols.mac] or ""):lower()
				if #mac > 0 and mac ~= "00:00:00:00:00:00" then
					local t = totals[mac] or { rx = 0, tx = 0 }
					t.rx, t.tx = t.rx + (tonumber(row[cols.rx_bytes]) or 0), t.tx + (tonumber(row[cols.tx_bytes]) or 0)
					totals[mac] = t
				end
			end
		end
		return { available = true, totals = totals }
	end
	local value
	if refresh then value = collect(); common.cache_write("accounting", value)
	else value = common.cached("accounting", 45, nil, collect) end
	return value.available and value.totals or nil
end

return M
