-- Exercise the actual snapshot/connections entry points and collector functions.
assert(_VERSION == "Lua 5.1")
local root = arg[1] or "packages/maofan-data/root/usr/share/maofan"
package.path = root .. "/?.lua;" .. package.path
local common = require "common"
local wan = require "wan"
local iputil = require "iputil"
local mac, second = "aa:bb:cc:dd:ee:01", "aa:bb:cc:dd:ee:02"
local v6, full = "240e:390:1::ab", "240e:0390:0001:0000:0000:0000:0000:00ab"
local lan = { interface = "lan", l3_device = "br-lan", ["ipv4-address"] = { { address = "192.168.1.1" } },
	["ipv6-address"] = { { address = "FD00:0000:0000:0000:0000:0000:0000:0001" } },
	["ipv6-prefix-assignment"] = { { ["local-address"] = { address = "240e:390:1::1" } } } }
local router = wan.collect_router_ips({ lan })
assert(router["fd00::1"] and router["240e:390:1::1"])
local hints = { [mac] = { name = "Phone", ipaddrs = { "192.168.1.10" }, ip6addrs = { v6, "240e:390:1::cd", "fd00::a" } } }
local neighbors = { [mac] = { mac = mac, ip = "192.168.1.10", ipv6 = full, state = "STALE", _v4_stale = true,
	addresses = { "192.168.1.10", full, "240e:390:1::ef", "fe80::a" } },
	[second] = { mac = second, ip = "192.168.1.20", state = "REACHABLE", _v4_active = true } }
local leases = { { macaddr = mac, ipaddr = "192.168.1.10", hostname = "Phone" } }
local daily = { known_clients = { [mac] = { ip = "192.168.1.10", ipv6 = "fd00::b", addresses = { "fd00::b", "fd00::c" }, access = "Wi-Fi", last_seen = os.time() } } }
local request, response, caches, scale = {}, nil, {}, 1
local function flow(src, dst, reply_dst)
	local family = src:find(":", 1, true) and "ipv6 10" or "ipv4 2"
	return family .. " tcp 6 120 ESTABLISHED src=" .. src .. " dst=" .. dst .. " sport=12345 dport=443 packets=1 bytes=" .. 100 * scale ..
		" src=" .. dst .. " dst=" .. (reply_dst or src) .. " sport=443 dport=12345 packets=1 bytes=" .. 200 * scale .. " [ASSURED]"
end
local function lines()
	return { flow("192.168.1.10", "203.0.113.1"), flow(full, "2606:4700:4700::1111"),
		flow("240e:390:1::cd", "2606:4700:4700::1111"), flow("fd00::a", "2606:4700:4700::1111"),
		flow("fd00::c", "2606:4700:4700::1111", full), flow("192.168.1.20", "203.0.113.1"),
		flow("fd00:0000:0000:0000:0000:0000:0000:0001", "2606:4700:4700::1111") }
end
local original_open, original_write = io.open, io.write
io.open = function(path, mode)
	if path ~= "/proc/net/nf_conntrack" then return original_open(path, mode) end
	local rows = lines()
	return { close = function() end, lines = function()
		local i = 0; return function() i = i + 1; return rows[i] end
	end }
end
local cfg = { get = function() end, foreach = function() end }
common.nixio = nil
common.uci_cursor = function() return cfg end
local function call(object, method)
	if method == "getHostHints" then return hints end
	if method == "getDHCPLeases" then return { dhcp_leases = leases } end
	if object == "network.interface.lan" then return lan end
	if method == "dump" then return { interface = { lan } } end
	if method == "board" then return { model = "Default string Default string", cpu_model = "Intel N100", arch = "x86_64" } end
	if method == "info" then return { root = { total = 1024, avail = 512 }, uptime = 100 } end
	return {}
end
local bus = { call = function(_, object, method) return call(object, method) end, close = function() end }
common.ubus_connect = function() return bus end
common.ubus_call = function(_, object, method) return call(object, method) end
common.read_stdin_json = function() return request end
common.read_num = function() end
common.read_str = function(path) return path:find("nf_conntrack_acct", 1, true) and "1" or nil end
common.readfile = function(path) if path == "/tmp/maofan-daily.json" then return "DAILY" end end
common.json_parse = function(raw) if raw == "DAILY" then return daily end end
common.json_encode = function(value) response = value; return "{}" end
common.glob = function() return {} end
common.run_cmd = function() return "" end
common.fs_access = function(path) return path == "/proc/net/nf_conntrack" end
common.fs_mkdir, common.writefile, common.writefile_atomic = function() end, function() end, function() end
common.cache_read = function(key, _, signature)
	local item = caches[key]
	if item and item.signature == signature then return item.value end
end
common.cache_write = function(key, value, signature) caches[key] = { value = value, signature = signature } end
local function discover() return { by_name = { lan = lan }, wans = {}, dump_list = { lan }, total_count = 0, signature = "" } end
wan.discover_wans = discover
package.loaded.clients = { neighbors = function() return neighbors end, custom = function() return {} end,
	wifi = function() return {} end, accounting = function() return nil end }
package.loaded.hostnames = { load = function() return {} end, signature = function() return "" end,
	lookup = function() end, name = function(s) return s end, history = function() end,
	local_names = function() return {} end, refresh = function() return {} end }
package.loaded.hardware_ports = { collect = function() return {}, {} end }
package.loaded.network_features = { collect = function() return {} end }
package.loaded.oui = { load = function() return {} end, lookup = function() end }
io.write = function() end
assert(pcall(dofile, root .. "/snapshot.lua"))
assert(response.board.model == "Intel N100 · x86_64" and response.settings.wifi_query == "auto")
local list = {}; for _, item in ipairs(response.clients) do list[item.mac] = item end
assert(list[mac].conns == 5 and list[second].conns == 1, "IPv4 and all IPv6 counts are merged without counting translated tuples twice")
assert(list[mac].ipv6 == v6 and #list[mac].addresses >= 7)
-- Both cached and fresh paths preserve the same device count.
assert(pcall(dofile, root .. "/snapshot.lua")); assert(caches["conn-counts"])
for _, filter in ipairs({ "192.168.1.10", full, "240e:390:1::cd", "fd00::c", mac:upper() }) do
	request = { ip = filter }
	local ok, err = pcall(dofile, root .. "/connections.lua"); assert(ok, tostring(err))
	assert(response.matched == 5 and #response.entries == 5, filter .. " must select all address families of one device")
	assert(#response.devices == 3)
	local counts = {}; for _, item in ipairs(response.devices) do counts[item.key] = item.count end
	assert(counts[mac] == 5 and counts[second] == 1 and counts.__router__ == 1)
	for _, entry in ipairs(response.entries) do
		assert(entry.src_ip == iputil.normalize_ip(entry.src_ip) and entry.dst_ip == iputil.normalize_ip(entry.dst_ip))
	end
end
request = { ip = "__router__" }; dofile(root .. "/connections.lua"); assert(response.matched == 1)
request = { ip = full, proto = "udp" }; dofile(root .. "/connections.lua"); assert(response.matched == 0)
-- Load the production collector initialization and functions, stopping before its daemon loop.
local f = assert(original_open(root .. "/collector.lua", "r")); local source = f:read("*a"); f:close()
source = source:gsub("^#![^\n]*\n", "")
local stop = assert(source:find("\nwhile true do", 1, true))
local expose = [[
return { poll = poll_known_clients, count = poll_conntrack_accounting, router = refresh_router_ips,
 owners = function() return lan_ip_to_mac end, totals = function() return ct_totals end }
]]
local collector = assert(loadstring(source:sub(1, stop - 1) .. expose, "@collector-fixture"))()
collector.router(discover()); assert(collector.poll(os.time()))
for _, addr in ipairs({ v6, "240e:390:1::cd", "240e:390:1::ef", "fd00::a", "fd00::b", "fd00::c", "192.168.1.10" }) do
	assert(collector.owners()[addr] == mac, "collector missing " .. addr)
end
assert(not collector.owners()["fe80::a"] and not collector.owners()["fd00::1"])
collector.count(1); scale = 2; collector.count(7)
-- All five flows, including the translated addresses, accrue to the same MAC.
assert(collector.totals()[mac].rx == 1000 and collector.totals()[mac].tx == 500)
assert(caches["conn-counts"].value.by_mac[mac] == 5)
assert(not caches["conn-counts"].value.by_ip and not caches["conn-by-ip"], "no unbounded external IP cache")
io.open, io.write = original_open, original_write
print("Production snapshot, collector, IPv6 router ownership and cross-family device filtering passed")
