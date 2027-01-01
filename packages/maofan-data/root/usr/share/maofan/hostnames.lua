-- Upstream DHCP hostnames via bounded, collector-only reverse DNS (Lua 5.1).
local common = require "common"
local M = {}
local POSITIVE_TTL, NEGATIVE_TTL, CACHE_TTL = 600, 60, 3600
local MAX_QUERIES, MAX_CACHE = 32, 256

local function ipv4(value)
	if type(value) ~= "string" then return nil end
	local a, b, c, d = value:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
	a, b, c, d = tonumber(a), tonumber(b), tonumber(c), tonumber(d)
	if not a or a == 0 or a == 127 or a >= 224 or b > 255 or c > 255 or d > 255 then return nil end
	if value ~= string.format("%d.%d.%d.%d", a, b, c, d) then return nil end
	return ((a * 256 + b) * 256 + c) * 256 + d
end

function M.name(value)
	if type(value) ~= "string" then return nil end
	local name = common.trim(value):gsub("%.$", "")
	if #name == 0 or #name > 253 or name == "*" or name:lower() == "unknown" or
		name:find("[%z\1-\31\127]") or name:find(":", 1, true) or name:match("^%d+%.%d+%.%d+%.%d+$") then return nil end
	return name
end

local function context(cfg, lan)
	lan = type(lan) == "table" and lan or {}
	local configured = common.trim(cfg and cfg:get("maofan", "main", "upstream_dns") or "")
	local servers, seen, self_ips, networks = {}, {}, {}, {}
	local signature = { tostring(lan.l3_device or ""), configured }
	for _, addr in ipairs(lan["ipv4-address"] or {}) do
		local ip, mask = ipv4(addr.address), tonumber(addr.mask)
		if ip then
			self_ips[addr.address] = true
			signature[#signature + 1] = addr.address .. "/" .. tostring(mask or "")
			if mask and mask >= 1 and mask <= 32 and mask == math.floor(mask) then
				local block = 2 ^ (32 - mask)
				networks[#networks + 1] = { base = math.floor(ip / block), block = block }
			end
		end
	end
	local function on_link(ip)
		for _, net in ipairs(networks) do
			if math.floor(ip / net.block) == net.base then return true end
		end
		return false
	end
	local function add(server, local_only)
		local ip = ipv4(server)
		if ip and not self_ips[server] and (not local_only or on_link(ip)) and not seen[server] and #servers < 2 then
			servers[#servers + 1], seen[server] = server, true
		end
	end
	if #configured > 0 then
		add(configured, false)
	else
		for _, route in ipairs(lan.route or {}) do
			if route.target == "0.0.0.0" and tonumber(route.mask) == 0 then add(route.nexthop, false) end
		end
		add(cfg and cfg:get("network", "lan", "gateway"), false)
		for _, server in ipairs(lan["dns-server"] or {}) do add(server, true) end
		local dns = cfg and cfg:get("network", "lan", "dns")
		for _, server in ipairs(type(dns) == "table" and dns or common.split_ws(dns)) do add(server, true) end
	end
	for _, server in ipairs(servers) do signature[#signature + 1] = server end
	return servers, table.concat(signature, "|"), self_ips
end

function M.signature(cfg, lan)
	local _, signature = context(cfg, lan)
	return signature
end

-- Host hints also contain default-resolver PTR results, so they are not proof
-- of a local DHCP name. Read authoritative local sources separately.
function M.local_names(cfg, leases)
	local names = {}
	for _, lease in ipairs(leases or {}) do
		if type(lease) == "table" and type(lease.macaddr) == "string" then
			local name = M.name(lease.hostname)
			if name then names[lease.macaddr:lower()] = name end
		end
	end
	if cfg then
		cfg:foreach("dhcp", "host", function(host)
			local name = M.name(host.name)
			if name then
				local macs = type(host.mac) == "table" and host.mac or common.split_ws(host.mac)
				for _, mac in ipairs(macs) do names[tostring(mac):lower()] = name end
			end
		end)
	end
	return names
end

function M.history(known, ip, signature, now)
	if type(known) ~= "table" or known.ip ~= ip then return nil end
	if known.name_source == "upstream" then
		local updated = tonumber(known.name_resolved)
		if known.name_signature ~= signature or not updated or now < updated or now - updated >= POSITIVE_TTL then return nil end
	end
	return M.name(known.name)
end

function M.load(cfg, lan, signature)
	signature = signature or M.signature(cfg, lan)
	local cached = common.cache_read("hostnames", CACHE_TTL, signature)
	return type(cached) == "table" and cached or {}
end

function M.lookup(cached, mac, ip, now)
	local entry = cached and cached[mac]
	now = now or os.time()
	if type(entry) == "table" and entry.ip == ip and type(entry.updated) == "number" and
		now >= entry.updated and now - entry.updated < POSITIVE_TTL then
		return M.name(entry.name)
	end
end

-- Called only by the background collector; snapshots and connections read RAM cache.
function M.refresh(cfg, call, lan, neighbors, local_names, now)
	now = now or os.time()
	local servers, signature, self_ips = context(cfg, lan)
	if #servers == 0 then return {} end
	local cached = M.load(cfg, lan, signature)
	local queue, owners, duplicates = {}, {}, {}
	for mac, neighbor in pairs(neighbors) do
		-- Only current IPv4 neighbors establish IP ownership; a hint can contain
		-- an old DHCP address now owned by another device.
		local ip = neighbor.ip
		if ipv4(ip) and not self_ips[ip] then
			if owners[ip] then duplicates[ip] = true else owners[ip] = mac end
			local entry = cached[mac]
			local updated = type(entry) == "table" and tonumber(entry.updated) or nil
			local ttl = type(entry) == "table" and M.name(entry.name) and POSITIVE_TTL or NEGATIVE_TTL
			if not M.name(local_names[mac]) and (not updated or entry.ip ~= ip or now < updated or now - updated >= ttl) then
				queue[#queue + 1] = { mac = mac, ip = ip, updated = updated or 0 }
			end
		end
	end
	table.sort(queue, function(a, b)
		if a.updated ~= b.updated then return a.updated < b.updated end
		return a.mac < b.mac
	end)
	local pending, selected = common.arr(), {}
	for _, item in ipairs(queue) do
		if #pending >= MAX_QUERIES then break end
		if not duplicates[item.ip] then
			pending[#pending + 1], selected[item.ip] = item.ip, item.mac
			cached[item.mac] = { ip = item.ip, updated = now }
		end
	end
	for _, server in ipairs(servers) do
		if #pending == 0 then break end
		local ok, result = pcall(call, "network.rrdns", "lookup", {
			addrs = pending, server = server, timeout = 1000, limit = MAX_QUERIES
		})
		local remaining = common.arr()
		for _, ip in ipairs(pending) do
			local name = ok and type(result) == "table" and M.name(result[ip]) or nil
			if name then cached[selected[ip]].name = name else remaining[#remaining + 1] = ip end
		end
		pending = remaining
	end
	local keep = {}
	for mac, entry in pairs(cached) do
		if type(entry) == "table" and type(entry.updated) == "number" and
			now >= entry.updated and now - entry.updated < CACHE_TTL and not duplicates[entry.ip] then
			keep[#keep + 1] = { mac = mac, entry = entry }
		end
	end
	table.sort(keep, function(a, b)
		if a.entry.updated ~= b.entry.updated then return a.entry.updated > b.entry.updated end
		return a.mac < b.mac
	end)
	cached = common.obj()
	for i = 1, math.min(#keep, MAX_CACHE) do cached[keep[i].mac] = keep[i].entry end
	common.cache_write("hostnames", cached, signature)
	return cached
end

return M
