assert(_VERSION == "Lua 5.1")
local root = arg[1] or "packages/maofan-data/root/usr/share/maofan"
package.path = root .. "/?.lua;" .. package.path
local ip = require "iputil"
local function eq(actual, expected) assert(actual == expected, tostring(actual) .. " ~= " .. tostring(expected)) end
local cases = {
	{ "240e:0390:0001:0000:0000:0000:0000:00ab", "240e:390:1::ab" },
	{ "2001:0DB8:0:0:1:0:0:1", "2001:db8::1:0:0:1" },
	{ "2001:0:0:1:0:0:0:1", "2001:0:0:1::1" },
	{ "2001:db8:0:1:2:3:4:5", "2001:db8:0:1:2:3:4:5" },
	{ "::", "::" }, { "0:0:0:0:0:0:0:1", "::1" },
	{ "1:0:0:0:0:0:0:0", "1::" }, { "[FE80::a%br-lan]", "fe80::a" },
	{ "::ffff:192.0.2.128", "::ffff:192.0.2.128" },
	{ "0000:0000:0000:0000:0000:ffff:c000:0280", "::ffff:192.0.2.128" }
}
for _, case in ipairs(cases) do
	eq(ip.compress_ipv6(case[1]), case[2])
	local expanded = ip.expand_ipv6(case[1]); eq(#expanded, 39)
	eq(ip.compress_ipv6(expanded), case[2]); eq(ip.expand_ipv6(case[2]), expanded)
end
eq(ip.expand_ipv6("::ffff:192.0.2.128"), "0000:0000:0000:0000:0000:ffff:c000:0280")
eq(ip.normalize_ip("::ffff:c000:280"), "192.0.2.128")
eq(ip.normalize_ip("192.168.001.010"), "192.168.1.10")
eq(ip.normalize_ip(" [240E:0390:1::AB%eth0] "), "240e:390:1::ab")
for _, value in ipairs({ "", "bad", "2001:::1", "1::2::3", "1:2:3", "1:2:3:4:5:6:7:8:9", "12345::", "::ffff:999.1.1.1", "[::1", "1:2:3:4:5:6:7::8", "256.0.0.1", "::1%" }) do
	eq(ip.normalize_ip(value), nil)
end
assert(ip.is_ipv6("::ffff:192.0.2.1") and not ip.is_ipv6("192.0.2.1"))
assert(ip.is_link_local("FE80::1%eth0") and ip.is_link_local("febf::1") and not ip.is_link_local("fec0::1"))
-- Cycle the bounded normalization cache and verify alias consistency.
for i = 1, 2500 do
	local suffix = string.format("%x", i)
	eq(ip.normalize_ip("2001:0db8:0000:0000:0000:0000:0000:" .. suffix), "2001:db8::" .. suffix)
end
eq(ip.normalize_ip("::ffff:c000:280"), "192.0.2.128")
local ct = require "conntrack_accounting"
local clients = require "client_ips"
local mac, other = "aa:bb:cc:dd:ee:01", "aa:bb:cc:dd:ee:02"
local expanded, compressed = cases[1][1], cases[1][2]
local neighbors = { [mac] = { ip = "192.168.1.10", ipv6 = expanded, addresses = { "fd00::a", "fe90::a", "240e:390:1::cd" } } }
local hints = { [mac] = { ip6addrs = { "240e:390:1::ef", "FD00:0::a" } } }
local known = { [mac] = { ipv6 = "fd00::b", addresses = { "fd00::c", "192.168.1.11" } }, [other] = { ip = "192.168.1.10" } }
local owners = clients.build(neighbors, hints, known, {}, nil, { ["fd00::c"] = true })
for _, addr in ipairs({ compressed, "fd00::a", "fd00::b", "240e:390:1::cd", "240e:390:1::ef", "192.168.1.10", "192.168.1.11" }) do eq(owners[addr], mac) end
assert(not owners["fe90::a"] and not owners["fd00::c"])
local function flow(src, dst, reply_dst, bytes)
	return "ipv6 10 tcp 6 120 ESTABLISHED src=" .. src .. " dst=" .. dst .. " sport=12345 dport=443 packets=1 bytes=" .. (bytes or 100) ..
		" src=" .. dst .. " dst=" .. (reply_dst or src) .. " sport=443 dport=12345 packets=2 bytes=" .. ((bytes or 100) * 2) .. " [ASSURED]"
end
local line = flow(expanded, "2606:4700:4700::1111")
local result = ct.parse_conntrack_line(line, owners, {})
eq(result.mac, mac); eq(result.rx, 200); eq(result.tx, 100)
assert(not ct.parse_conntrack_line(line, owners, { [compressed] = true }))
local ss = ct.parse_ss_tproxy("0 0 [2606:4700:4700:0:0:0:0:1111]:443 [" .. expanded .. "]:12345\n\tbytes_sent:300 bytes_received:150\n", owners, {})
eq(ss[result.tcp_key].rx, 300)
local by_ip, by_mac, totals, baselines = {}, {}, {}, {}
for index, addr in ipairs({ "192.168.1.10", expanded, "fd00::a", "240e:390:1::ef" }) do
	local raw = flow(addr, "2606:4700:4700::1111", compressed)
	clients.count_line(raw, by_ip, by_mac, owners)
	local f = ct.parse_conntrack_line(flow(addr, "2606:4700:4700::1111"), owners, {})
	ct.sample_conntrack_flow(baselines, f.key, f.rx, f.tx, 1)
	local rx, tx = ct.sample_conntrack_flow(baselines, f.key, f.rx + 20 * index, f.tx + 10 * index, 2)
	totals[f.mac] = (totals[f.mac] or 0) + rx + tx
end
eq(by_mac[mac], 4); eq(by_ip[compressed], 4); eq(totals[mac], 300)
print("IPv6 canonical forms, mapped sockets, all client addresses, flow attribution and deduplicated MAC counts passed")
