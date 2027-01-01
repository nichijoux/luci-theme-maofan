-- Only firmware services are stubbed. Exercise both topology and live updates.
assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local common = require "common"
local collect = require("hardware_ports").collect
local calls, cache, hits = 0, {}, {}
local carrier, stamp = 1, "network-1"
local board = {
	switch = { switch0 = { ports = { { device = "eth0" }, { num = 3 }, { num = 1 }, { num = 2 } } } },
	led = { sfp = { type = "switch", trigger = "switch0", port_mask = "0x8" } }
}
common.file_stamp = function(path) assert(path == "/etc/config/network"); return stamp end
common.readfile = function(path)
	assert(path == "/etc/board.json", "never read network credentials into the topology cache")
	return "board"
end
common.json_parse = function(text) assert(text == "board"); return board end
common.fs_access = function(path)
	return path == "/sbin/swconfig" or path == "/sys/class/net/lan1/carrier"
end
common.glob = function(path)
	if path == "/sys/class/net/*/carrier" then return { "/sys/class/net/lan1/carrier" } end
	if path == "/sys/bus/usb/devices/*" then
		return { "/usb/usb1", "/usb/1-2", "/usb/1-2:1.0" }
	end
	return {}
end
common.read_str = function(path)
	if path:find("bDeviceClass") then return path:find("usb1") and "09" or "08" end
	if path:find("manufacturer") then return "Acme" end
	if path:find("product") then return "Drive" end
	if path:find("duplex") then return "full" end
end
common.read_num = function(path)
	if path:find("carrier") then return carrier end
	if path:find("maxchild") then return 2 end
	if path:find("speed") then return path:find("usb1") and 5000 or 1000 end
end
common.run_cmd = function(cmd)
	assert(cmd:find("swconfig dev switch0 show", 1, true))
	calls = calls + 1
	return "Port 1:\n link: port:1 link:up speed:1000baseT full-duplex\n" ..
		"Port 2:\n link: port:2 link:down\nPort 3:\n link: port:3 link:up speed:2500baseT half-duplex\n"
end
common.cached = function(key, _, signature, get)
	hits[key] = (hits[key] or 0) + 1
	if not cache[key] or cache[key].signature ~= signature then
		cache[key] = { signature = signature, value = get() }
	end
	return cache[key].value
end
local function scan() return collect(nil, {}, { l3_device = "br-lan" }, "lan") end
local ports, usb = scan()
assert(#ports == 4 and ports[1].name == "lan1" and ports[1].speed == 1000)
assert(ports[2].up and ports[2].duplex == "full" and not ports[3].up)
assert(ports[4].speed == 2500 and ports[4].duplex == "half" and ports[4].label == "SFP+")
assert(#usb == 2 and not usb[1].up and usb[2].product == "Acme Drive" and usb[2].usb_gen == "USB 2.0")
assert(hits["swconfig-switch0"] == 1 and calls == 1)
carrier = 0
ports = scan()
assert(not ports[1].up and ports[1].speed == nil and ports[1].duplex == nil)
assert(hits["swconfig-switch0"] == 2 and calls == 1 and hits.board == 1)
stamp = "network-2"
scan()
assert(hits.board == 2, "configuration changes invalidate the port map")
