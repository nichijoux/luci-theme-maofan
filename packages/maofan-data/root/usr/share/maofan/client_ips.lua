-- Merge all client addresses and count each conntrack flow once per MAC.
local common = require "common"
local iputil = require "iputil"
local ct = require "conntrack_accounting"
local M = {}
local V6_TTL, V6_LIMIT = 86400, 8
local address_fields = { "addresses", "ipaddrs", "ip6addrs" }

function M.static_hosts(cfg)
	local hosts = {}
	if cfg and cfg.foreach then
		cfg:foreach("dhcp", "host", function(s)
			local macs = type(s.mac) == "table" and s.mac or common.split_ws(s.mac)
			local ip, name = common.trim(s.ip), common.trim(s.name)
			for _, mac in ipairs(macs) do
				hosts[tostring(mac):lower()] = { ip = ip ~= "" and ip or nil, name = name ~= "" and name or nil }
			end
		end)
	end
	return hosts
end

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
			for _, field in ipairs(address_fields) do
				if type(item[field]) == "table" then
					for _, ip in pairs(item[field]) do add(ip) end
				end
			end
		end
	end
	return out
end

-- Only newly observed addresses get a new timestamp. Old v2 ledgers have
-- just a device timestamp, which must be captured before refreshing it.
function M.remember(item, prev, now, neighbor, hint)
	local list = M.addresses(neighbor, hint)
	local seen, history, v6 = common.obj(), {}, 0
	local stamps = type(prev.address_seen) == "table" and prev.address_seen or {}
	local fallback = tonumber(prev.last_seen) or now
	local function mark(ip, time)
		seen[ip] = time
		if ip:find(":", 1, true) then v6 = v6 + 1 end
	end
	for _, ip in ipairs(list) do mark(ip, now) end
	for _, ip in ipairs(M.addresses(prev)) do
		if not seen[ip] then
			local last = math.min(now, tonumber(stamps[ip]) or fallback)
			if not ip:find(":", 1, true) then
				if now - last < 30 * 86400 then
					list[#list + 1] = ip
					mark(ip, last)
				end
			elseif now - last < V6_TTL then
				history[#history + 1] = ip
				seen[ip] = last
			end
		end
	end
	-- Current addresses always win, even when there are more than eight.
	if #history + v6 > V6_LIMIT then
		table.sort(history, function(a, b)
			if seen[a] ~= seen[b] then return seen[a] > seen[b] end
			if a == prev.ipv6 or b == prev.ipv6 then return a == prev.ipv6 and a ~= b end
			return a < b
		end)
	end
	for i, ip in ipairs(history) do
		if i + v6 <= V6_LIMIT then list[#list + 1] = ip else seen[ip] = nil end
	end
	local primary = iputil.normalize_ip(item.ip)
	item.ip = seen[primary] and primary or nil
	item.ipv6 = M.primary_v6(nil, list)
	item.addresses, item.address_seen = common.arr(list), seen
end

-- Expire addresses of offline devices too, including when only RPC is running.
function M.prune(known, now)
	local changed = false
	for _, item in pairs(known) do
		if type(item) == "table" then
			local due = type(item.address_seen) ~= "table"
			if not due then
				for ip, last in pairs(item.address_seen) do
					local ttl = type(ip) == "string" and ip:find(":", 1, true) and V6_TTL or 30 * 86400
					if type(last) ~= "number" or last > now or now - last >= ttl then due = true; break end
				end
			end
			if due then M.remember(item, item, now); changed = true end
		end
	end
	return changed
end

function M.build(neighbors, hints, known, leases, static, router, sources)
	local owners, timestamps = {}, {}
	local function add(mac, item, historic)
		if type(mac) ~= "string" then return end
		mac = mac:lower()
		for _, ip in ipairs(M.addresses(item)) do
			local stamp = historic and (tonumber(item.address_seen and item.address_seen[ip]) or tonumber(item.last_seen) or 0)
			if not (router and router[ip]) and (not stamp or not timestamps[ip] or stamp > timestamps[ip]
				or (stamp == timestamps[ip] and mac < owners[ip])) then
				owners[ip] = mac
				if stamp then timestamps[ip] = stamp end
				if sources then sources[ip] = item end
			end
		end
	end
	-- Current leases and neighbors override historical/hinted ownership on IP reuse.
	for mac, item in pairs(known or {}) do add(mac, item, true) end
	for _, source in ipairs({ hints or {}, static or {} }) do
		for mac, item in pairs(source) do add(mac, item) end
	end
	for _, lease in ipairs(leases or {}) do
		if type(lease) == "table" then add(lease.macaddr, lease) end
	end
	for mac, item in pairs(neighbors or {}) do add(mac, item) end
	return owners
end

function M.signature(owners, previous, signature)
	if signature and previous then
		local same = true
		for ip, mac in pairs(owners) do if previous[ip] ~= mac then same = false; break end end
		if same then
			for ip in pairs(previous) do if not owners[ip] then same = false; break end end
			if same then return signature end
		end
	end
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
function M.counts(owners, sample, refresh, signature, ttl)
	signature = signature or M.signature(owners)
	if not sample and not refresh then
		local cached = common.cache_read("conn-counts", ttl or 20, signature)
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
