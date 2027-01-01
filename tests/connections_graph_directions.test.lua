assert(_VERSION == "Lua 5.1")
package.path = "packages/maofan-data/root/usr/share/maofan/?.lua;" .. package.path
local graph = require "connections_graph"
local client = { mac = "aa:bb:cc:00:00:01", name = "Client" }
local nas = { mac = "aa:bb:cc:00:00:02", name = "NAS" }
local devices = { ["192.168.1.10"] = client, ["192.168.1.11"] = nas }
local routers = { ["203.0.113.1"] = true, ["192.168.1.1"] = true }
local function flow(src, dst, reply_src, reply_dst)
	return assert(graph.parse_line("ipv4 2 tcp 6 120 ESTABLISHED src=" .. src .. " dst=" .. dst ..
		" sport=50000 dport=443 packets=2 bytes=1000 src=" .. reply_src .. " dst=" .. reply_dst ..
		" sport=443 dport=50000 packets=4 bytes=3000 [ASSURED]"))
end
local function attribute(value)
	return graph.attribute(value, devices, routers, "192.168.1.1")
end
local outbound = attribute(flow("192.168.1.10", "8.8.8.8", "8.8.8.8", "203.0.113.1"))
assert(outbound.device_key == client.mac and outbound.target_ip == "8.8.8.8" and outbound.sends_original)
-- A router endpoint in the original tuple must not hide a verified client in
-- the translated reply tuple (port forwarding and transparent proxy routing).
local inbound = attribute(flow("8.8.8.8", "203.0.113.1", "192.168.1.10", "8.8.8.8"))
assert(inbound.device_key == client.mac and not inbound.is_router, "DNAT reply client must outrank the router WAN endpoint")
assert(inbound.target_ip == "8.8.8.8" and not inbound.sends_original, "DNAT upload/download direction must flip")
local proxy = attribute(flow("203.0.113.1", "8.8.8.8", "8.8.8.8", "192.168.1.10"))
assert(proxy.device_key == client.mac and proxy.sends_original, "reply destination client must outrank original router source")
local local_pair = attribute(flow("192.168.1.10", "192.168.1.11", "192.168.1.11", "192.168.1.10"))
assert(local_pair.device_key == client.mac and local_pair.target_ip == "192.168.1.11", "two local endpoints prefer original initiator")
local unknown = attribute(flow("192.168.2.7", "8.8.8.8", "8.8.8.8", "192.168.2.7"))
assert(unknown.device_key == "192.168.2.7" and not unknown.is_router, "unresolved terminal must not be labeled router")
assert(graph.is_local_ip("100.64.0.1", {}, {}), "shared CGNAT address space is internal")
assert(graph.is_local_ip("100.127.255.254", {}, {}), "entire shared /10 is internal")
assert(not graph.is_local_ip("100.128.0.1", {}, {}), "shared address classification must honor /10 boundary")
assert(graph.is_local_ip("fe90::1", {}, {}), "IPv6 link-local covers fe80::/10, not only fe80:")
assert(graph.is_local_ip("febf::1", {}, {}), "IPv6 link-local upper boundary")
assert(not graph.is_local_ip("fec0::1", {}, {}), "IPv6 link-local ends before fec0")
assert(graph.is_ignored_ip("::ffff:127.0.0.1"))
local baselines = {}
local tx, rx, seconds = graph.sample(baselines, "flow", 1000, 2000, 10)
assert(tx == 0 and rx == 0 and seconds == 0)
tx, rx, seconds = graph.sample(baselines, "flow", 1300, 5000, 13)
assert(tx == 300 and rx == 3000 and seconds == 3, "sample must return byte deltas and numeric elapsed seconds")
tx, rx, seconds = graph.sample(baselines, "flow", 50, 10, 16)
assert(tx == 0 and rx == 0 and seconds == 3, "reset counters must not produce negative or historical rates")
baselines = { flow = { seen = 100, original = 100, reply = 500 } }
tx, rx, seconds = graph.sample(baselines, "flow", 101, 600, 101)
assert(tx == 1 and rx == 100 and seconds == 1, "legacy baseline remains readable")
graph.sample(baselines, "large", 9007199254740001, nil, 100)
tx, rx = graph.sample(baselines, "large", 9007199254740008, 500, 101)
assert(tx == 7 and rx == 0, "do not round high byte counters or charge a newly available direction")
tx, rx = graph.sample(baselines, "large", nil, 505, 102)
assert(tx == nil and rx == 5)
local reversed = flow("192.168.1.10", "8.8.8.8", "8.8.8.8", "192.168.1.10")
local remapped = graph.parse_line("ipv4 2 tcp 6 120 ESTABLISHED src=192.168.1.10 dst=8.8.8.8 sport=50000 dport=443 " ..
	"packets=2 bytes=1000 src=8.8.8.8 dst=192.168.1.10 sport=443 dport=50001 packets=4 bytes=3000")
assert(reversed.key ~= remapped.key and reversed.key ~= outbound.key, "never combine reverse and port-translated replies")
print("Lua 5.1: NAT client precedence, original initiator, internal range boundaries and reset deltas passed")
