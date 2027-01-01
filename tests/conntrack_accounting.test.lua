assert(_VERSION == "Lua 5.1")
local root = arg[1]
package.path = root .. "?.lua;" .. package.path
local accounting = require "conntrack_accounting"
local client = "aa:bb:cc:00:00:01"
local clients = {
	["192.168.1.10"] = client,
	["2001:db8::10"] = client
}
local router = { ["192.168.1.2"] = true, ["2001:db8::2"] = true }
local function flow(src, dst, sport, dport, original_bytes, reply_src, reply_dst,
	reply_sport, reply_dport, reply_bytes)
	return table.concat({ "ipv4 2 tcp 6 431999 ESTABLISHED",
		"src=" .. src, "dst=" .. dst, "sport=" .. sport, "dport=" .. dport,
		"packets=2", "bytes=" .. original_bytes,
		"src=" .. reply_src, "dst=" .. reply_dst, "sport=" .. reply_sport,
		"dport=" .. reply_dport, "packets=9", "bytes=" .. reply_bytes, "[ASSURED]" }, " ")
end
local function expect(line, expected_rx, expected_tx, map, router_ips)
	local parsed = accounting.parse_conntrack_line(line, map or clients, router_ips or router)
	assert(parsed, "expected conntrack flow attribution")
	assert(parsed.mac == client, "flow must map to the client")
	assert(parsed.rx == expected_rx and parsed.tx == expected_tx,
		"direction mismatch: rx=" .. parsed.rx .. " tx=" .. parsed.tx)
	return parsed
end

-- Ordinary outbound connection: conntrack's reply-byte counter is the download.
local ordinary = expect(flow("192.168.1.10", "203.0.113.9", 42000, 443, 1400,
	"203.0.113.9", "192.168.1.10", 443, 42000, 9500), 9500, 1400)
assert(ordinary.key:find(":42000", 1, true), "flow baselines include original ports")

-- TPROXY/proxy downstream legs can expose the client only as reply-tuple dst.
local reply_dst = expect(flow("192.168.1.2", "203.0.113.9", 50100, 443, 2000,
	"203.0.113.9", "192.168.1.10", 443, 50100, 76000), 76000, 2000)
assert(reply_dst.key ~= ordinary.key, "independent five-tuples retain independent baselines")

-- Translated reply-tuple source still represents traffic sent by the client.
expect(flow("203.0.113.9", "192.168.1.2", 443, 50100, 83000,
	"192.168.1.10", "203.0.113.9", 50100, 443, 2300), 83000, 2300)

-- Router-originated/local-service connections whose destination is a client.
expect(flow("192.168.1.2", "192.168.1.10", 443, 50100, 64000,
	"192.168.1.10", "192.168.1.2", 50100, 443, 2400), 64000, 2400)

-- IPv6 is normalized before looking up both original/reply tuple addresses.
local v6line = flow("2001:DB8::10", "2001:db8::99", 42001, 443, 1800,
	"2001:db8::99", "2001:DB8::10", 443, 42001, 7200)
local v6 = expect(v6line, 7200, 1800)
local v6_src = accounting.conntrack_endpoints(v6line)
assert(v6_src == "2001:db8::10", "IPv6 address keys are case-insensitive")

-- All router-interface addresses must be excluded as clients.
local router_client = { ["192.168.1.2"] = "aa:bb:cc:00:00:02" }
assert(accounting.parse_conntrack_line(flow("192.168.1.2", "203.0.113.9", 1, 443,
	900, "203.0.113.9", "192.168.1.2", 443, 1, 900), router_client, router) == nil)

-- Ambiguous two-client or same-client loopback traffic is deliberately ignored.
local second = "aa:bb:cc:00:00:02"
local two_clients = { ["192.168.1.10"] = client, ["192.168.1.11"] = second }
assert(accounting.parse_conntrack_line(flow("192.168.1.10", "192.168.1.11", 2, 3, 4,
	"192.168.1.11", "192.168.1.10", 3, 2, 5), two_clients, {}) == nil)
local same_client = { ["192.168.1.10"] = client, ["192.168.1.11"] = client }
assert(accounting.parse_conntrack_line(flow("192.168.1.10", "192.168.1.11", 2, 3, 4,
	"192.168.1.11", "192.168.1.10", 3, 2, 5), same_client, {}) == nil)

-- Counters are sampled as deltas, reset safely on kernel counter rollover, and pruned.
local baselines = {}
assert(accounting.sample_conntrack_flow(baselines, ordinary.key, ordinary.rx, ordinary.tx, 10) == 0)
local down, up = accounting.sample_conntrack_flow(baselines, ordinary.key, 10500, 1900, 16)
assert(down == 1000 and up == 500)
down, up = accounting.sample_conntrack_flow(baselines, ordinary.key, 50, 100, 22)
assert(down == 0 and up == 0, "counter resets do not produce negative traffic")
down, up = accounting.sample_conntrack_flow(baselines, ordinary.key, 150, 1, 28)
assert(down == 0 and up == 0, "one counter reset invalidates the entire reused tuple")
accounting.prune_conntrack_flows(baselines, 200)
assert(next(baselines) == nil, "stale per-flow baselines are pruned")

-- Cumulative maxima used to credit 350 bytes after this one-tick ss outage.
local function merged(time, rx, tx, srx, stx, expected_rx, expected_tx)
	local socket = srx and { rx = srx, tx = stx }
	local x, y = accounting.sample_conntrack_flow(baselines, "client|tcp", rx, tx, time, socket)
	assert(x == expected_rx and y == expected_tx, time .. ": " .. x .. "/" .. y)
end
merged(1, 100, 10, 400, 20, 0, 0)
merged(2, 150, 20, nil, nil, 50, 10)
merged(3, 200, 30, 500, 30, 50, 10)
merged(4, 250, 50, 570, 40, 70, 20)
merged(4, 250, 50, nil, nil, 0, 0)
merged(5, nil, nil, 580, 50, 10, 10)
merged(6, 1500, 900, 590, 60, 10, 10)

local src, dst, reply_src, reply_dst_ip = accounting.conntrack_endpoints(v6line)
assert(src == "2001:db8::10" and dst == "2001:db8::99" and
	reply_src == "2001:db8::99" and reply_dst_ip == "2001:db8::10")
-- conntrack_endpoints must also work when nf_conntrack_acct=0 (no bytes= field, e.g. under nlbwmon)
local no_acct = "ipv4 2 tcp 6 431999 ESTABLISHED src=192.168.1.10 dst=203.0.113.9 sport=42000 dport=443 src=203.0.113.9 dst=192.168.1.10 sport=443 dport=42000 [ASSURED]"
local ns, nd, nrs, nrd = accounting.conntrack_endpoints(no_acct)
assert(ns == "192.168.1.10" and nd == "203.0.113.9" and nrs == "203.0.113.9" and nrd == "192.168.1.10",
	"conntrack_endpoints must work without bytes= counters")
assert(accounting.conntrack_endpoints("ipv4 2 udp 17 ESTABLISHED") == nil)

-- The streaming reader reuses its tuple tables. Fields from the preceding
-- TCP flow must not leak into a no-accounting, one-way or ICMP record.
local original, reply = {}, {}
local first, second = accounting.tuples(v6line, false, original, reply)
assert(first.bytes == 1800 and second.bytes == 7200 and first.sport == 42001)
first, second = accounting.tuples(no_acct, false, original, reply)
assert(first == original and second == reply and first.bytes == nil and second.bytes == nil)
first, second = accounting.tuples("ipv4 2 icmp 1 30 src=192.168.1.10 dst=203.0.113.9 type=8 code=0 bytes=51",
	false, original, reply)
assert(first.bytes == 51 and first.sport == nil and first.dport == nil and not second)
assert(not accounting.tuples("ipv4 2 udp 17 30 src=192.168.1.10", false, original, reply))
first, second = accounting.tuples(v6line:gsub("bytes=1800 ", "bytes=1800 [UNREPLIED] "), false, original, reply)
assert(first.bytes == 1800 and second.bytes == 7200)

-- TPROXY / eBPF transparent socket accounting via ss -tin state established
local ss_out = table.concat({
	"Recv-Q Send-Q Local Address:Port Peer Address:Port",
	"0 0 203.0.113.9:443 192.168.1.10:42000",
	"    cubic wscale:7,7 bytes_sent:8450000 bytes_acked:8450000 bytes_received:1400",
	"0 0 [::ffff:198.51.100.7]:443 [::ffff:192.168.1.10]:55123",
	"    bbr bytes_acked:5120000 bytes_received:9800",
	"0 0 [2001:db8::99]:443 [2001:DB8::10]:42001",
	"    cubic bytes_sent:320000 bytes_received:1800",
	"0 0 192.168.1.2:443 192.168.1.10:50000",
	"    cubic bytes_sent:99999 bytes_received:1000",
	"0 0 127.0.0.1:7893 192.168.1.10:50001",
	"    cubic bytes_sent:88888 bytes_received:1000"
}, "\n")
local ss_flows = accounting.parse_ss_tproxy(ss_out, clients, router)
assert(ordinary.tcp_key == "tcp|192.168.1.10:42000|203.0.113.9:443", "canonical tcp_key must match ss tuple")
assert(ss_flows[ordinary.tcp_key] and ss_flows[ordinary.tcp_key].mac == client, "IPv4 TPROXY socket attributed")
assert(ss_flows[ordinary.tcp_key].rx == 8450000 and ss_flows[ordinary.tcp_key].tx == 1400, "TPROXY download uses bytes_sent")
local mapped_key = "tcp|192.168.1.10:55123|198.51.100.7:443"
assert(ss_flows[mapped_key] and ss_flows[mapped_key].rx == 5120000 and ss_flows[mapped_key].tx == 9800,
	"IPv4-mapped IPv6 Go dual-stack TPROXY socket normalized and uses bytes_acked fallback")
local v6_key = "tcp|2001:db8::10:42001|2001:db8::99:443"
assert(ss_flows[v6_key] and ss_flows[v6_key].rx == 320000 and ss_flows[v6_key].tx == 1800, "IPv6 TPROXY socket attributed")
assert(ss_flows["tcp|192.168.1.10:50000|192.168.1.2:443"] == nil, "router admin sockets excluded")
assert(ss_flows["tcp|192.168.1.10:50001|127.0.0.1:7893"] == nil, "loopback sockets excluded")
print("Lua 5.1: conntrack tuple attribution, transparent-proxy directions, ss TPROXY sockets, IPv6, ambiguity and deltas passed")
