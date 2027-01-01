-- Merge all client addresses and count each conntrack flow once per MAC.
local common = require "common"
local iputil = require "iputil"
local ct = require "conntrack_accounting"
local M = {}

function M.discover(call)
	local hints = {}
	for mac, item in pairs(call("luci-rpc", "getHostHints")) do
		if type(mac) == "string" and type(item) == "table" then hints[mac:lower()] = item end
	end
	local leases = call("luci-rpc", "getDHCPLeases").dhcp_leases
	return hints, type(leases) == "table" and leases or {}
end

function M.primary_v6(value, addresses)
	local ip = iputil.normalize_ip(value)
	if ip and not iputil.is_link_local(ip) then return ip end
	for _, addr in ipairs(addresses) do if addr:find(":", 1, true) then return addr end end
	return ip
end

function M.addresses(...)
	local out, seen = {}, {}
	local function add(value)
		local ip = iputil.normalize_ip(value)
		if ip and not seen[ip] and not ip:match("^fe[89ab]%x:") then
			seen[ip], out[#out + 1] = true, ip
		end
	end
	for i = 1, select("#", ...) do
		local item = select(i, ...)
		if type(item) == "table" then
			add(item.ip); add(item.ipv6); add(item.ipaddr)
			for _, field in ipairs({ "addresses", "ipaddrs", "ip6addrs" }) do
				for _, ip in pairs(type(item[field]) == "table" and item[field] or {}) do add(ip) end
			end
		end
	end
	return out
end

function M.build(neighbors, hints, known, leases, static, router, sources)
	local owners = {}
	local function add(mac, item)
		if type(mac) ~= "string" then return end
		mac = mac:lower()
		for _, ip in ipairs(M.addresses(item)) do
			if not (router and router[ip]) then
				owners[ip] = mac
				if sources then sources[ip] = item end
			end
		end
	end
	-- Current leases and neighbors override historical/hinted ownership on IP reuse.
	for _, source in ipairs({ known or {}, hints or {}, static or {} }) do
		for mac, item in pairs(source) do add(mac, item) end
	end
	for _, lease in ipairs(leases or {}) do
		if type(lease) == "table" then add(lease.macaddr, lease) end
	end
	for mac, item in pairs(neighbors or {}) do add(mac, item) end
	return owners
end

function M.signature(owners)
	local keys = {}
	for ip, mac in pairs(owners) do keys[#keys + 1] = ip .. "=" .. mac end
	table.sort(keys)
	return table.concat(keys, "|")
end

local function increment(counts, key)
	counts[key] = (counts[key] or 0) + 1
end

-- Compare the four endpoints directly. No per-flow sets or remote IP
-- inventory are needed when only per-device counts are requested.
local function count(counts, a, b, c, d)
	if a then increment(counts, a) end
	if b and b ~= a then increment(counts, b) end
	if c and c ~= a and c ~= b then increment(counts, c) end
	if d and d ~= a and d ~= b and d ~= c then increment(counts, d) end
end

local function count_owners(owners, by_mac, src, dst, rsrc, rdst)
	local a, b, c, d = owners[src], owners[dst], owners[rsrc], owners[rdst]
	count(by_mac, a, b, c, d)
	local mac = a or b or c or d
	if (b and b ~= mac) or (c and c ~= mac) or (d and d ~= mac) then mac = false end
	return mac
end

function M.count_line(line, by_ip, by_mac, owners)
	local src, dst, rsrc, rdst = ct.conntrack_endpoints(line)
	if by_ip then count(by_ip, src, dst, rsrc, rdst) end
	return count_owners(owners, by_mac, src, dst, rsrc, rdst), src, dst, rsrc, rdst
end

-- A collector scan publishes the same MAC counts used by snapshot.lua.
-- The signature prevents reusing counts after DHCP address reassignment.
function M.counts(owners, sample, refresh)
	local signature = M.signature(owners)
	if not sample and not refresh then
		local cached = common.cache_read("conn-counts", 20, signature)
		if type(cached) == "table" and type(cached.by_mac) == "table" then return cached.by_mac end
	end
	local f = io.open("/proc/net/nf_conntrack", "r")
	if not f then return nil end
	local counts = common.obj()
	if sample then
		local original, reply = {}, {}
		for line in f:lines() do
			local o, r = ct.tuples(line, false, original, reply)
			if o then
				local mac = count_owners(owners, counts, o.src, o.dst, r and r.src, r and r.dst)
				if mac then sample(mac, line, o, r) end
			end
		end
	else
		for line in f:lines() do
			local a, b, c, d = ct.conntrack_endpoints(line)
			count(counts, owners[a], owners[b], owners[c], owners[d])
		end
	end
	f:close()
	common.cache_write("conn-counts", { by_mac = counts }, signature)
	return counts
end

return M
