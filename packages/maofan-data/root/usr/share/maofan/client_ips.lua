-- Merge all client addresses and count each conntrack flow once per MAC.
local iputil = require "iputil"
local ct = require "conntrack_accounting"
local M = {}

function M.addresses(...)
	local out, seen = {}, {}
	local function add(value)
		local ip = iputil.normalize_ip(value)
		if ip and not iputil.is_link_local(ip) and not seen[ip] then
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

function M.build(neighbors, hints, known, leases, static, router)
	local owners = {}
	local function add(mac, item)
		if type(mac) ~= "string" then return end
		mac = mac:lower()
		for _, ip in ipairs(M.addresses(item)) do
			if not (router and router[ip]) then owners[ip] = mac end
		end
	end
	-- Current leases and neighbors override historical/hinted ownership on IP reuse.
	for _, source in ipairs({ known or {}, hints or {}, static or {} }) do
		for mac, item in pairs(source) do add(mac, item) end
	end
	for _, lease in ipairs(leases or {}) do add(lease.macaddr, lease) end
	for mac, item in pairs(neighbors or {}) do add(mac, item) end
	return owners
end

function M.signature(owners)
	local keys = {}
	for ip, mac in pairs(owners) do keys[#keys + 1] = ip .. "=" .. mac end
	table.sort(keys)
	return table.concat(keys, "|")
end

function M.count_line(line, by_ip, by_mac, owners)
	local src, dst, rsrc, rdst = ct.conntrack_endpoints(line)
	local ips, macs = {}, {}
	local owner
	for _, ip in pairs({ src, dst, rsrc, rdst }) do
		if not ips[ip] then
			ips[ip] = true
			by_ip[ip] = (by_ip[ip] or 0) + 1
			local mac = owners[ip]
			if mac and not macs[mac] then
				macs[mac] = true
				if owner == nil then owner = mac else owner = false end
				by_mac[mac] = (by_mac[mac] or 0) + 1
			end
		end
	end
	return owner
end

return M
