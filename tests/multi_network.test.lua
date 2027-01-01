assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local wan, common, clients = require "wan", require "common", require "clients"
local zones = {
	{ name = "wan", network = { "wan", "wan6", "spare", "backup", "wan" } },
	{ name = "lan", network = "lan media" },
	{ name = "Guest_Work", network = "visitors extra" },
	{ name = "iot", network = { "things" } }
}
local cfg = { foreach = function(_, pkg, section, cb)
	assert(pkg == "firewall" and section == "zone")
	for _, z in ipairs(zones) do cb(z) end
end }
local route = { { target = "0.0.0.0", mask = 0, nexthop = "192.168.42.1" } }
local lan = { interface = "lan", up = true, l3_device = "br-lan", ["ipv4-address"] = { { address = "192.168.1.1" } } }
local main = { interface = "wan", up = true, route = route, proto = "dhcp", l3_device = "br-uplink", metric = 20 }
local usb = { interface = "usb-tether", up = true, route = route, proto = "dhcp", device = "usb0", metric = 10 }
local spare = { interface = "spare", up = false, proto = "qmi", available = false }
local backup = { interface = "backup", up = false, proto = "dhcp", errors = { { code = "NO_DEVICE" } } }
local list = { lan, main, usb, spare, backup,
	{ interface = "wan6", up = true, proto = "dhcpv6", l3_device = "br-uplink", ["ipv6-address"] = { { address = "240e::42" } } },
	{ interface = "visitors", up = true, device = "eth0.20", route = route },
	{ interface = "things", up = true, l3_device = "wlan1-1", proto = "dhcp", route = route },
	{ interface = "home", up = true, device = "br-home" },
	{ interface = "media", up = true, device = "eth1" },
	{ interface = "containers", up = true, l3_device = "docker0", route = route },
	{ interface = "inactive", up = false, l3_device = "eth5", route = route }
}
local info = wan.resolve_wans("auto", list, zones)
assert(info.signature == "usb-tether,wan" and info.primary.device == "usb0")
assert(info.wans[2].ipv6_addr == "240e::42" and info.online_count == 2)
assert(wan.resolve_wans("wan", list, zones).signature == info.signature)
assert(wan.resolve_wans("usb-tether,backup", list, zones).signature == "usb-tether,backup")
assert(wan.resolve_wans("auto", { spare }, zones).signature == "spare", "keep the sole WAN even if unplugged")
spare.up, spare.available, spare.l3_device = true, true, "wwan0"
assert(wan.resolve_wans("auto", list, zones).signature == "usb-tether,wan,spare")
spare.up, spare.available = false, false
main.up, main.available = false, false
assert(wan.resolve_wans("wan", list, zones).signature == "usb-tether", "legacy WAN follows hotplug")
usb.up, lan.route = false, route
assert(wan.resolve_wans("auto", list, zones).bypass, "LAN gateway takes over when all WANs are down")
assert(common.valid_wan_token("usb-tether") and common.valid_wan_token("wan_1"))
for _, bad in ipairs({ "-i", "../wan", "bad;id", "bad name", string.rep("x", 33) }) do
	assert(not common.valid_wan_token(bad))
end
local devices, signature = wan.lan_devices("br-lan", list, cfg)
assert(signature == "br-home,br-lan,eth0.20,eth1,wlan1-1", signature)
assert(not devices["br-uplink"] and not devices.usb0)
cfg.get = function() return "home" end
assert(not wan.lan_devices("br-lan", list, cfg)["br-home"], "a manually selected bridge is an uplink")
cfg.get = nil
local one, two, own = "00:11:22:33:44:01", "00:11:22:33:44:02", "00:11:22:33:44:03"
local reads, cache = 0, {}
common.read_str = function(path) if path == "/sys/class/net/br-home/address" then return own end end
common.run_cmd = function(cmd)
	assert(cmd:find("ip neigh", 1, true))
	reads = reads + 1
	return table.concat({
		"192.168.1.2 dev br-lan lladdr " .. one .. " STALE",
		"192.168.20.2 dev eth0.20 lladdr " .. one .. " REACHABLE",
		"192.168.20.2 dev eth0.20 lladdr " .. one .. " DELAY",
		"fd42::1 dev br-home lladdr " .. one .. " REACHABLE",
		"10.1.1.2 dev wlan1-1 lladdr " .. two .. " REACHABLE",
		"192.168.1.1 dev br-lan lladdr " .. own .. " REACHABLE",
		"192.168.42.1 dev br-uplink lladdr 00:11:22:33:44:04 REACHABLE"
	}, "\n")
end
common.cache_write = function(key, val, sig) cache[key] = { sig, val } end
common.cache_read = function(key, _, sig) if cache[key] and cache[key][1] == sig then return cache[key][2] end end
local neighbors = clients.neighbors("br-lan", true, list, cfg)
assert(not neighbors[own] and not neighbors["00:11:22:33:44:04"])
assert(neighbors[one].device == "eth0.20" and neighbors[one].ip == "192.168.20.2")
assert(neighbors[one].ipv6 == "fd42::1" and #neighbors[one].addresses == 3)
assert(neighbors[two].device == "wlan1-1")
assert(clients.neighbors("br-lan", false, list, cfg) == neighbors and reads == 1)
assert(not clients.neighbors("br-lan", false, { lan }, cfg)[two] and reads == 2)
assert(clients.neighbors(nil, true, { list[8] }, cfg)[two], "allow a router without a network named lan")
local original = io.open
common.run_cmd = function() return "" end
io.open = function(path)
	assert(path == "/proc/net/arp")
	return { lines = function()
		local lines = "192.168.20.2 0x1 0x2 " .. one .. " * eth0.20\n192.168.42.1 0x1 0x2 " .. two .. " * br-uplink"
		return lines:gmatch("[^\n]+")
	end, close = function() end }
end
neighbors = clients.neighbors("br-lan", true, list, cfg)
io.open = original
assert(neighbors[one].device == "eth0.20" and not neighbors[two])

-- Several uplinks without ubus IPv6 addresses share one kernel table scan.
local links = {
	{ interface = "wan1", device = "eth1", up = true, uptime = 20, proto = "dhcp" },
	{ interface = "wan2", device = "eth2", up = true, uptime = 20, proto = "dhcp" }
}
local manual = { get = function() return "wan1,wan2" end, foreach = function() end }
local function discover() return wan.discover_wans(manual, function() return { interface = links } end) end
local opened = 0
io.open = function(path)
	assert(path == "/proc/net/if_inet6")
	opened = opened + 1
	local text = "240e000000000000000000000000000f 01 40 00 40 eth1\n" ..
		"240e0000000000000000000000000001 01 40 00 00 eth1\n" ..
		"240e0000000000000000000000000002 02 40 00 00 eth2"
	return { lines = function() return text:gmatch("[^\n]+") end, close = function() end }
end
local found = discover()
assert(found.wans[1].ipv6_addr == "240e::1" and found.wans[2].ipv6_addr == "240e::2" and opened == 1)
assert(discover().wans[1].ipv6_addr == "240e::1" and opened == 1)
links[1].uptime = 1
assert(discover().wans[2].ipv6_addr == "240e::2" and opened == 2, "reconnect invalidates the probe")
io.open = original
local counters = 0
common.read_num = function(path)
	counters = counters + 1
	return path:find("rx_bytes", 1, true) and 123 or 456
end
local devices, total = common.wan_counters({ links[1], links[1], { up = false, device = "eth2" } })
assert(#devices == 1 and counters == 2 and total.rx == 123 and total.tx == 456)
