-- Upstream name discovery fixtures exercise the production Lua 5.1 code.
assert(_VERSION == "Lua 5.1")
local root = "packages/maofan-data/root/usr/share/maofan/"
package.path = root .. "?.lua;" .. package.path
local common = assert(loadfile(root .. "common.lua"))()
local cache, requests, settings, replies, now = {}, {}, {}, {}, os.time()
local static_hosts = {}
common.cache_read = function(key, ttl, signature)
	local item = cache[key]
	return item and item.signature == signature and item.value or nil
end
common.cache_write = function(key, value, signature)
	cache[key] = { value = value, signature = signature }
	return true
end
package.loaded.common = common
local hostnames = require "hostnames"
local cfg = {}
function cfg:get(package_name, section, option)
	return settings[package_name .. "." .. section .. "." .. option]
end
function cfg:foreach(package_name, section_type, callback)
	if package_name == "dhcp" and section_type == "host" then
		for _, host in ipairs(static_hosts) do callback(host) end
	end
end
local lan = {
	l3_device = "br-lan", ["ipv4-address"] = { { address = "192.168.1.2", mask = 24 } },
	route = { { target = "0.0.0.0", mask = 0, nexthop = "192.168.1.1" } },
	["dns-server"] = { "8.8.8.8", "192.168.1.2", "192.168.1.53" }
}
local first, second, third = "aa:bb:cc:00:00:01", "aa:bb:cc:00:00:02", "aa:bb:cc:00:00:03"
local neighbors = { [first] = { ip = "192.168.1.10" }, [second] = { ip = "192.168.1.11" } }
local function call(object, method, args)
	assert(object == "network.rrdns" and method == "lookup")
	assert(args.timeout == 1000 and args.limit == 32 and #args.addrs <= 32)
	requests[#requests + 1] = args
	if replies == false then error("rrdns service unavailable") end
	return replies[args.server] or {}
end
local function refresh(offset, local_names, list)
	requests = {}
	return hostnames.refresh(cfg, call, lan, list or neighbors, local_names or {}, now + (offset or 0))
end
local function reset()
	cache, requests, settings, replies, static_hosts = {}, {}, {}, {}, {}
end

-- Query the gateway directly, bypassing local DNS private-PTR filtering.
replies = { ["192.168.1.1"] = { ["192.168.1.10"] = "phone.lan." },
	["192.168.1.53"] = { ["192.168.1.11"] = "desktop.lan" } }
local resolved = refresh()
assert(#requests == 2 and requests[1].server == "192.168.1.1" and requests[2].server == "192.168.1.53")
assert(#requests[2].addrs == 1 and requests[2].addrs[1] == "192.168.1.11")
assert(hostnames.lookup(resolved, first, "192.168.1.10", now) == "phone.lan")
assert(hostnames.lookup(resolved, second, "192.168.1.11", now) == "desktop.lan")
assert(hostnames.lookup(resolved, first, "192.168.1.99", now) == nil, "IP changes must invalidate names")
assert(hostnames.lookup(resolved, third, "192.168.1.10", now) == nil, "IP reuse must not inherit another MAC's name")
assert(hostnames.lookup(resolved, first, "192.168.1.10", now + 600) == nil)
assert(hostnames.lookup(resolved, first, "192.168.1.10", now - 1) == nil)
refresh(599); assert(#requests == 0, "positive results must be cached")
refresh(600); assert(#requests == 2, "positive results expire after ten minutes")

-- Placeholders must not prevent upstream fallback; verified local names do.
for _, value in ipairs({ "", " ", "*", "unknown", first, "192.168.1.10", "0.0.0.0", "127.0.0.1" }) do
	reset(); replies = { ["192.168.1.1"] = { ["192.168.1.10"] = "phone" } }
	assert(hostnames.lookup(refresh(0, { [first] = value }), first, "192.168.1.10", now) == "phone")
end
reset(); refresh(0, { [first] = "Local phone", [second] = "Local desktop" })
assert(#requests == 0, "verified local names must avoid unnecessary lookups")
static_hosts = { { mac = { first:upper(), third }, name = "Static phone" } }
local verified = hostnames.local_names(cfg, { { macaddr = first, hostname = "Lease phone" }, { macaddr = second, hostname = "Desktop" } })
assert(verified[first] == "Static phone" and verified[third] == "Static phone" and verified[second] == "Desktop")
refresh(0, {}, { [first] = { ipv6 = "2001:db8::10" } })
assert(#requests == 0, "an IPv6-only neighbor cannot establish ownership of a hinted IPv4 address")

-- Missing service, timeout, malformed reply and NXDOMAIN are cached misses.
for _, failure in ipairs({ "missing", "empty", "malformed" }) do
	reset(); replies = failure == "missing" and false or failure == "empty" and {} or {
		["192.168.1.1"] = { ["192.168.1.10"] = { name = "bad" }, ["192.168.1.11"] = "*" }
	}
	resolved = refresh(); assert(#requests == 2 and hostnames.lookup(resolved, first, "192.168.1.10", now) == nil)
	refresh(59); assert(#requests == 0, "failed requests must back off")
	refresh(60); assert(#requests == 2)
end

-- A manually selected DHCP/DNS server overrides both automatic sources.
reset(); settings["maofan.main.upstream_dns"] = "192.168.1.9"
replies = { ["192.168.1.9"] = { ["192.168.1.10"] = "nas.home.arpa" } }
resolved = refresh(); assert(#requests == 1 and requests[1].server == "192.168.1.9")
assert(hostnames.lookup(hostnames.load(cfg, lan), first, "192.168.1.10", now) == "nas.home.arpa")
settings["maofan.main.upstream_dns"] = "192.168.1.8"
assert(next(hostnames.load(cfg, lan)) == nil, "upstream changes invalidate the cache")
for _, server in ipairs({ "127.0.0.1", "192.168.1.2", "999.1.1.1", "1.2.3.4;bad", "https://dns.test", "192.168.001.1", "::1" }) do
	settings["maofan.main.upstream_dns"] = server
	refresh(); assert(#requests == 0, "invalid or self DNS server must not be queried: " .. server)
end
reset(); local old_device = lan.l3_device
replies = { ["192.168.1.1"] = { ["192.168.1.10"] = "phone" } }; refresh()
lan.l3_device = "br-guest"; assert(next(hostnames.load(cfg, lan)) == nil); lan.l3_device = old_device

-- Configuration fallback supports statically configured bypass gateways.
reset(); local old_route, old_dns = lan.route, lan["dns-server"]
lan.route, lan["dns-server"] = {}, {}
settings["network.lan.gateway"] = "192.168.1.1"
refresh(); assert(#requests == 1 and requests[1].server == "192.168.1.1")
settings = {}; settings["network.lan.dns"] = { "8.8.8.8", "192.168.1.53" }
refresh(60); assert(#requests == 1 and requests[1].server == "192.168.1.53")
settings = {}; lan["dns-server"] = { "8.8.8.8", "127.0.0.1", "192.168.1.2" }
refresh(120); assert(#requests == 0, "automatic mode must avoid self, loopback and public DNS")
lan.route, lan["dns-server"] = old_route, old_dns

-- Bound work per round and rotate through pending clients rather than starving them.
reset(); local many = {}
for i = 1, 70 do many[string.format("02:00:00:00:00:%02x", i)] = { ip = "192.168.1." .. (20 + i) } end
refresh(0, {}, many); assert(#requests[1].addrs == 32)
local seen = {}; for _, ip in ipairs(requests[1].addrs) do seen[ip] = true end
refresh(30, {}, many); assert(#requests[1].addrs == 32)
for _, ip in ipairs(requests[1].addrs) do assert(not seen[ip]); seen[ip] = true end
refresh(45, {}, many); assert(#requests[1].addrs == 6)
for _, ip in ipairs(requests[1].addrs) do assert(not seen[ip]) end
reset(); neighbors[second].ip = neighbors[first].ip
refresh(); assert(#requests == 0, "duplicate IP ownership must not resolve names to the wrong device")
neighbors[second].ip = "192.168.1.11"

-- Cache and restored history names are consumed by the actual snapshot entry point.
reset(); replies = { ["192.168.1.1"] = { ["192.168.1.10"] = "phone.lan", ["192.168.1.11"] = "desktop.lan" } }
refresh()
local hints, leases, custom, daily = {}, {}, {}, { known_clients = {} }
local response
common.uci_cursor = function() return cfg end
common.ubus_connect = function() return nil end
common.ubus_call = function(_, object, method)
	if method == "getHostHints" then return hints end
	if method == "getDHCPLeases" then return leases end
	if object == "network.interface.lan" then return lan end
	if method == "info" then return { root = { total = 1024, avail = 512 }, uptime = 1000 } end
	return {}
end
common.read_stdin_json = function() return {} end
common.read_num, common.read_str = function() end, function() end
common.readfile = function(path) if path == "/tmp/maofan-daily.json" then return "DAILY" end end
common.json_parse = function(value) return value == "DAILY" and daily or nil end
common.json_encode = function(value) response = value; return "{}" end
common.glob = function() return {} end
common.fs_access = function() return false end
common.run_cmd = function() error("requests must not run shell lookups") end
package.loaded.wan = {
	discover_wans = function() return { by_name = { lan = lan }, wans = {}, dump_list = {}, total_count = 0 } end,
	collect_router_ips = function() return {} end
}
package.loaded.clients = {
	neighbors = function()
		local list = {}
		for mac, item in pairs(neighbors) do
			list[mac] = { mac = mac, ip = item.ip, ipv6 = item.ipv6, addresses = item.addresses, state = "REACHABLE", _v4_active = true }
		end
		return list
	end,
	custom = function() return custom end, wifi = function() return {} end, accounting = function() return {} end
}
package.loaded.hardware_ports = { collect = function() return {}, {} end }
package.loaded.network_features = { collect = function() return {} end }
package.loaded.oui = { load = function() return {} end, lookup = function() end }
local function snapshot()
	local write = io.write; io.write = function() end
	local ok, err = pcall(dofile, root .. "snapshot.lua")
	io.write = write; assert(ok, tostring(err))
	local list = {}; for _, client in ipairs(response.clients) do list[client.mac] = client end
	return list
end
local result = snapshot()
assert(result[first].name == "phone.lan" and result[first].hostname == "phone.lan")
custom[first] = { name = "My phone" }
result = snapshot(); assert(result[first].name == "My phone" and result[first].hostname == "phone.lan")
hints[first] = { name = "Old default DNS name" }
result = snapshot(); assert(result[first].name == "My phone" and result[first].hostname == "phone.lan")
custom = {}; hints[first].name = "*"
leases = { dhcp_leases = { { macaddr = first, hostname = "DHCP name" } } }
result = snapshot(); assert(result[first].name == "DHCP name")
static_hosts = { { mac = first, name = "Static phone" } }
result = snapshot(); assert(result[first].name == "Static phone")
static_hosts, leases = {}, {}
daily.known_clients[first] = { name = "phone.lan", ip = "192.168.1.10", last_seen = now,
	name_source = "upstream", name_resolved = now, name_signature = hostnames.signature(cfg, lan) }
neighbors[first] = nil
snapshot(); assert(#response.offline_clients == 1 and response.offline_clients[1].name == "phone.lan")
cache = {}; neighbors[first] = { ip = "192.168.1.10" }
result = snapshot(); assert(result[first].name == "phone.lan", "online devices can restore a name from matching history")
daily.known_clients[first].name_resolved = now - 600
result = snapshot(); assert(result[first].name == first, "history must not bypass upstream cache expiry")
daily.known_clients[first].name_resolved = now
settings["maofan.main.upstream_dns"] = "192.168.1.9"
result = snapshot(); assert(result[first].name == first, "upstream changes must invalidate online history names")
settings = {}; neighbors[first].ip = "192.168.1.99"
result = snapshot(); assert(result[first].name == first, "new IP must not restore an old history name")
-- The actual connections entry point reads the upstream cache for either IP family.
cache = {}; hints, leases, custom = {}, {}, {}; neighbors[first].ip = "192.168.1.10"
replies = { ["192.168.1.1"] = { ["192.168.1.10"] = "phone.lan" } }
refresh()
local function connections(source_ip)
	source_ip = source_ip or "192.168.1.10"
	local open, write = io.open, io.write
	io.write = function() end
	io.open = function(path, mode)
		if path ~= "/proc/net/nf_conntrack" then return open(path, mode) end
		return { close = function() end, lines = function()
			local sent = false
			return function()
				if sent then return nil end
				sent = true
				return "ipv4 2 tcp 6 120 ESTABLISHED src=" .. source_ip .. " dst=203.0.113.1 sport=12345 dport=443 bytes=100 src=203.0.113.1 dst=" .. source_ip .. " bytes=200"
			end
		end }
	end
	local ok, err = pcall(dofile, root .. "connections.lua")
	io.open, io.write = open, write
	assert(ok, tostring(err))
	assert(#response.entries == 1 and #response.devices == 1)
	return response.entries[1].device_name
end
assert(connections() == "phone.lan")
neighbors[first].ipv6 = "2001:db8::10"
neighbors[first].addresses = { "192.168.1.10", "2001:db8::10", "192.168.1.12" }
assert(connections("2001:db8::10") == "phone.lan", "verified IPv6 connections share the IPv4 device name")
assert(connections("192.168.1.12") == "phone.lan", "additional verified IPv4 addresses share the device name")
hints[first] = { ipaddrs = { "192.168.1.10" }, name = "Old default DNS name" }
assert(connections() == "phone.lan", "default DNS host hints must not hide the selected upstream name")
hints[first].name = ""
leases = { dhcp_leases = { { macaddr = first, ipaddr = "192.168.1.10", hostname = "Local lease" } } }
assert(connections() == "Local lease", "empty host hints must not hide a DHCP hostname")
custom[first] = { name = first }
assert(connections() == first, "a manual name must always win")
print("Lua 5.1: upstream DNS lookup, caching, source priority and online/offline snapshots passed")
