-- Real Lua 5.1 exercises production Wi-Fi parsing, dispatch and cache signatures.
assert(_VERSION == "Lua 5.1")
local backend = assert(arg[1])
package.path = backend .. "/?.lua;" .. package.path
local common = require "common"
local wifi, clients = require "wifi", require "clients"
local tests, state = 0
local function equal(actual, expected, message)
	assert(actual == expected, (message or "values differ") .. ": expected " .. tostring(expected) .. ", got " .. tostring(actual))
end
equal(wifi.band(2412), "2.4 GHz")
equal(wifi.band("5180"), "5 GHz")
equal(wifi.band(5935), "6 GHz")
equal(wifi.band("6115"), "6 GHz")
local function reset()
	state = { paths = {}, commands = {}, events = {}, files = {}, calls = {}, cache = {}, executable = true }
end
local function event(name) state.events[#state.events + 1] = name end
common.glob = function(pattern)
	equal(pattern, "/sys/class/net/*"); event("sysfs"); return state.paths
end
common.fs_access = function(path, mode)
	if path == "/usr/bin/iwinfo" then equal(mode, "x"); return state.executable end
	return state.files[path] ~= nil
end
common.run_cmd = function(command, limit)
	equal(limit, 262144); event("cli"); state.commands[#state.commands + 1] = command
	return state.output and state.output[command] or ""
end
common.cache_read = function(key, ttl, signature)
	equal(key, "wifi"); equal(ttl, 40)
	local item = state.cache[key]
	return item and item.signature == signature and item.value or nil
end
common.cache_write = function(key, value, signature)
	state.cache[key] = { value = value, signature = signature }
end
local function cfg(mode)
	return { get = function(_, package_name, section, option)
		equal(package_name, "maofan"); equal(section, "main"); equal(option, "wifi_query"); return mode
	end }
end
common.uci_cursor = function() state.cursor = (state.cursor or 0) + 1; return cfg(state.mode) end
local function call(_, method, args)
	event("ubus"); state.calls[#state.calls + 1] = { method, args }
	if method == "devices" then return { devices = { "wlan0" } } end
	if method == "info" then return { mode = "Master", ssid = "Legacy", frequency = 2412 } end
	return { results = { { mac = "aa:bb:cc:00:00:01" } } }
end
local info = [[mld-phy0  ESSID: "Home "quoted" network"
          Access Point: AA:BB:CC:00:00:00
          Mode: Master  Channel: 37 (6.135 GHz)  HT Mode: EHT320
          Signal: -40 dBm  Noise: -95 dBm
          Encryption: mixed WPA2/WPA3 PSK/SAE (CCMP)
]]
local assoc = [[AA:BB:CC:00:00:01  -47 dBm / -95 dBm (SNR 48)  250 ms ago
        RX: 5764.8 MBit/s, EHT-MCS 13, 320MHz, EHT-NSS 2
        TX: 2.4 GBit/s, HE-MCS 11, 160 MHz, HE-NSS 2, short GI
        connected time: 120 s
DD:EE:FF:00:00:02  -63 dBm / -94 dBm (SNR 31)  1.5 s ago
        RX: 866.7 MBit/s, VHT-MCS 9, 80MHz, VHT-NSS 2
        TX: 650 KBit/s, HT-MCS 7, 20MHz, SGI
        connected: 2 min
]]
local function cli_fixture(device)
	device = device or "mld-phy0"
	state.output = {
		["/usr/bin/iwinfo 2>/dev/null"] = info:gsub("mld%-phy0", device),
		["/usr/bin/iwinfo '" .. device .. "' assoclist 2>/dev/null"] = assoc
	}
end
local function test(name, run)
	reset(); run(); tests = tests + 1; print("ok " .. tests .. " - " .. name)
end

test("CLI info decodes SSID, mode, channel, GHz and structured encryption", function()
	local value = wifi.parse_info(info)
	equal(value.ssid, 'Home "quoted" network'); equal(value.mode, "Master")
	equal(value.frequency, 6135); equal(value.channel, 37); equal(value.htmode, "EHT320")
	assert(value.encryption.enabled); equal(value.encryption.wpa[1], 2); equal(value.encryption.wpa[2], 3)
	equal(value.encryption.authentication[1], "sae")
	for _, enc in ipairs({ "none", "open", "disabled" }) do
		equal(wifi.parse_info("Encryption: " .. enc).encryption.enabled, false)
	end
	equal(wifi.parse_info("Encryption: WEP").encryption.wep, true)
	equal(wifi.parse_info("Encryption: OWE").encryption.authentication[1], "owe")
	local legacy = wifi.parse_info("Mode: Client Channel: 6 (2437 MHz) HTMode: HT20\nEncryption: mixed WPA/WPA2 PSK\n")
	equal(legacy.frequency, 2437); equal(legacy.mode, "Client"); equal(legacy.htmode, "HT20")
	equal(legacy.encryption.wpa[1], 2); equal(legacy.encryption.wpa[2], 1)
	equal(wifi.parse_info("Frequency: 5.18 GHz").frequency, 5180)
end)

test("association records keep stations, units and HT/VHT/HE/EHT fields separate", function()
	local rows = wifi.parse_assoc(assoc)
	equal(#rows, 2)
	local a, b = rows[1], rows[2]
	equal(a.mac, "aa:bb:cc:00:00:01"); equal(a.signal, -47); equal(a.noise, -95)
	equal(a.inactive, 250); equal(a.connected_time, 120)
	equal(a.rx.rate, 5764800); equal(a.rx.mhz, 320); equal(a.rx.nss, 2); equal(a.rx.mcs, 13)
	assert(a.rx.eht and not a.rx.ht and not a.rx.he)
	equal(a.tx.rate, 2400000); assert(a.tx.he and a.tx.short_gi)
	equal(b.inactive, 1500); equal(b.connected_time, 120)
	equal(b.rx.rate, 866700); assert(b.rx.vht and not b.rx.ht)
	equal(b.tx.rate, 650); assert(b.tx.ht and b.tx.short_gi)
	local weird = wifi.parse_assoc([[No information available
AA:BB:CC:00:00:03 unknown / unknown
 RX: unknown
 TX: 1..2 MBit/s, HE-MCS 4, 40MHz, NSS: 1
 inactivity: 0 ms
 connected: unknown
]])[1]
	assert(weird.signal == nil and weird.noise == nil and weird.connected_time == nil)
	assert(weird.rx.rate == nil and weird.tx.rate == nil)
	equal(weird.tx.nss, 1); equal(weird.tx.mhz, 40); equal(weird.inactive, 0)
	local old = wifi.parse_assoc([[AA:BB:CC:00:00:04 -55 dBm / unknown (SNR unknown) 0 ms ago
 RX: 144.4 MBit/s, MCS 15, 20MHz, short GI
 TX: 6.0 MBit/s
 connected: 145s
]])[1]
	equal(old.signal, -55); equal(old.noise, nil); equal(old.connected_time, 145)
	equal(old.rx.rate, 144400); equal(old.rx.nss, 2); assert(old.rx.ht and old.rx.short_gi)
	equal(old.tx.rate, 6000); assert(not old.tx.ht)
	equal(#wifi.parse_assoc("No station connected\n"), 0)
end)

test("auto detects mld interfaces before ANY iwinfo ubus and never retries ubus", function()
	for _, name in ipairs({ "mld-phy0", "mld-wlan0", "mld-phy1.1" }) do
		reset(); state.paths = { "/sys/class/net/br-lan", "/sys/class/net/" .. name }; cli_fixture(name)
		local rows = clients.wifi(function() error("unsafe iwinfo call") end, true, cfg("auto"))
		equal(#rows, 1); equal(rows[1].device, name); equal(#rows[1].assoc, 2)
		equal(state.events[1], "sysfs"); equal(#state.calls, 0)
	end
	state.executable = false
	local rows = clients.wifi(function() error("unsafe fallback") end, true, cfg("auto"))
	equal(#rows, 0)
end)

test("auto without MLO keeps ubus; explicit ubus overrides MLO and isolates failed interfaces", function()
	state.paths = { "/sys/class/net/wlan0", "/sys/class/net/mldnormal" }
	local rows = clients.wifi(call, true, cfg("auto"))
	equal(#rows, 1); equal(state.events[1], "sysfs"); equal(state.events[2], "ubus")
	equal(rows[1].info.ssid, "Legacy"); equal(#rows[1].assoc, 1); equal(#state.commands, 0)
	state.paths = { "/sys/class/net/mld-phy0" }; state.events = {}
	rows = clients.wifi(function(_, method, args)
		if method == "devices" then return { devices = { "wlan0", "wlan1", "wlan0", ";bad" } } end
		if args.device == "wlan0" then error("one radio failed") end
		if method == "info" then return { ssid = "Good" } end
		return { results = { { mac = "aa:bb:cc:00:00:02" } } }
	end, true, cfg("ubus"))
	equal(#rows, 2); equal(#rows[1].assoc, 0); equal(rows[2].info.ssid, "Good"); equal(#rows[2].assoc, 1)
	equal(#state.events, 0); equal(#state.commands, 0)
	for _, bad in ipairs({ false, "error", 4 }) do
		equal(#clients.wifi(function() return bad end, true, cfg("ubus")), 0)
	end
end)

test("explicit CLI bypasses ubus, requires executable and missing MLO info uses sysfs", function()
	cli_fixture("wlan0")
	local rows = clients.wifi(function() error("CLI must not use ubus") end, true, cfg("cli"))
	equal(#rows, 1); equal(rows[1].info.frequency, 6135)
	reset(); state.executable = false
	equal(#clients.wifi(call, true, cfg("cli")), 0); equal(#state.commands, 0); equal(#state.calls, 0)
	reset(); state.paths = { "/sys/class/net/mld-phy0", "/sys/class/net/wlan1", "/sys/class/net/br-lan" }
	state.files["/sys/class/net/wlan1/phy80211"] = true
	state.output = { ["/usr/bin/iwinfo 'mld-phy0' 2>/dev/null"] = info,
		["/usr/bin/iwinfo 'mld-phy0' assoclist 2>/dev/null"] = assoc }
	rows = clients.wifi(call, true, cfg("cli"))
	equal(#rows, 1); equal(rows[1].device, "mld-phy0"); equal(#rows[1].assoc, 2)
	equal(#state.commands, 4)
end)

test("invalid mode and old callers read UCI safely; auto can recover missing iwinfo ubus", function()
	state.mode = "cli"; cli_fixture("wlan0")
	equal(#clients.wifi(call, true), 1); equal(state.cursor, 1); equal(#state.calls, 0)
	reset(); state.mode = "bogus"
	equal(#clients.wifi(call, true), 1); equal(state.events[1], "sysfs"); equal(#state.calls, 3)
	reset(); cli_fixture("wlan0")
	local rows = clients.wifi(function() error("missing ubus object") end, true, cfg("auto"))
	equal(#rows, 1); equal(rows[1].device, "wlan0")
	common.uci_cursor = function() return nil end
	equal(#clients.wifi(call, true), 1)
end)

test("cache signatures isolate query modes and detect new MLO interfaces before reuse", function()
	cli_fixture("wlan0")
	local rows = clients.wifi(call, false, cfg("ubus"))
	equal(rows[1].info.ssid, "Legacy"); equal(#state.calls, 3)
	equal(clients.wifi(call, false, cfg("ubus")), rows); equal(#state.calls, 3)
	local cli_rows = clients.wifi(call, false, cfg("cli"))
	assert(cli_rows ~= rows); equal(#state.calls, 3); equal(cli_rows[1].info.frequency, 6135)
	clients.wifi(call, false, cfg("auto")); equal(#state.calls, 6)
	state.paths = { "/sys/class/net/mld-phy0" }; cli_fixture()
	local mlo_rows = clients.wifi(function() error("cache transition called ubus") end, false, cfg("auto"))
	equal(mlo_rows[1].device, "mld-phy0")
	equal(clients.wifi(call, false, cfg("auto")), mlo_rows)
	local refreshed = clients.wifi(call, true, cfg("auto")); assert(refreshed ~= mlo_rows)
end)

test("CLI validates AND shell-quotes names from both listing and sysfs", function()
	local bad = { "-v", "wlan0;touch", "wlan0$(id)", "wlan0`id`", "wlan0'", "../wlan0", "a/b", "a b", "a\n", string.rep("a", 65) }
	local listing = {}
	for _, name in ipairs(bad) do
		assert(not wifi.valid_device(name), "unsafe device accepted: " .. name)
		listing[#listing + 1] = name .. ' ESSID: "bad"\n          Mode: Master'
		state.paths[#state.paths + 1] = "/sys/class/net/" .. name
		state.files[state.paths[#state.paths] .. "/wireless"] = true
	end
	local good = "phy0-ap0.1:2"
	listing[#listing + 1] = good .. ' ESSID: "safe $(touch /tmp/pwned)"\n          Mode: Master'
	state.output = { ["/usr/bin/iwinfo 2>/dev/null"] = table.concat(listing, "\n") }
	local rows = clients.wifi(call, true, cfg("cli"))
	equal(#rows, 1); equal(rows[1].device, good); equal(#state.commands, 2)
	equal(state.commands[2], "/usr/bin/iwinfo 'phy0-ap0.1:2' assoclist 2>/dev/null")
end)

test("bounded CLI input caps radio and station work", function()
	local listing, stations = {}, {}
	for i = 1, 150 do listing[#listing + 1] = 'wlan' .. i .. ' ESSID: "bounded"\n          Mode: Master' end
	for i = 1, 1100 do stations[#stations + 1] = string.format("AA:BB:CC:DD:%02X:%02X -40 dBm / -95 dBm 0 ms ago", math.floor(i / 256), i % 256) end
	state.output = { ["/usr/bin/iwinfo 2>/dev/null"] = table.concat(listing, "\n") }
	local rows = clients.wifi(call, true, cfg("cli"))
	equal(#rows, 128); equal(#state.commands, 129)
	equal(#wifi.parse_assoc(table.concat(stations, "\n")), 1024)
end)

print("Lua 5.1: safe MLO detection, CLI parsers, injection defense and Wi-Fi cache dispatch passed")
