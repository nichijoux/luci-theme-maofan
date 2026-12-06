-- Execute the real Lua 5.1 entry points with in-memory UCI/ubus dependencies.
local root = "packages/maofan-data/root/usr/share/maofan/"
package.path = root .. "?.lua;" .. package.path
local original = assert(loadfile(root .. "common.lua"))()
local exit_reply = {}
local request, response, saved, cfg_values
local function configure(values)
	request, response, saved, cfg_values = {}, nil, {}, values or {}
	local cfg = {}
	function cfg:get(package_name, section, option)
		if not option then return "main" end
		return cfg_values[option]
	end
	function cfg:set(package_name, section, option, value) saved[option] = value end
	function cfg:delete(package_name, section, option) saved[option or section] = "deleted" end
	function cfg:commit() return true end
	function cfg:foreach() end
	local common = {}
	for key, value in pairs(original) do common[key] = value end
	common.uci_cursor = function() return cfg end
	common.read_stdin_json = function() return request end
	common.json_encode = function(value) response = value; return "{}" end
	common.fs_unlink = function() error("unexpected file deletion") end
	package.loaded.common = common
	package.loaded.upstream_names = nil
	return common, cfg
end
local function execute(script)
	local write, exit = io.write, os.exit
	io.write = function() end
	os.exit = function() error(exit_reply) end
	local ok, err = pcall(dofile, root .. script .. ".lua")
	io.write, os.exit = write, exit
	assert(ok or err == exit_reply, tostring(err))
	assert(type(response) == "table", "entry point must return a response")
	return response
end

for _, input in ipairs({ false, 0, "0", true, 1, "1", "omitted" }) do
	configure({ wan = "auto", wallpaper_mode = "bing" })
	request = { wallpaper_mode = "bing" }
	if input ~= "omitted" then request.oui_icons = input end
	local result = execute("settings_save")
	local expected = not (input == false or input == 0 or input == "0")
	assert(result.ok == true)
	assert(saved.oui_icons == (expected and "1" or "0"))
	assert(result.settings.oui_icons == expected)
	assert(result.restarted == false, "changing OUI preference must not restart collection")
end

for _, icon in ipairs({ "desktop", "appliance", "camera", "printer", "docker", "router", "auto", "unsafe" }) do
	configure()
	request = { mac = "AA:BB:CC:00:00:01", name = "Living Room", icon = icon }
	local result = execute("device_save")
	assert(result.ok == true)
	assert(result.mac == "aa:bb:cc:00:00:01")
	if icon == "auto" or icon == "unsafe" then
		assert(result.icon == nil and saved.icon == "deleted")
	else
		assert(result.icon == icon and saved.icon == icon)
	end
end

-- The snapshot must decorate both lists, keep metadata when disabled and default on.
for _, enabled in ipairs({ "omitted", "0", "1" }) do
	local common, cfg = configure({ oui_icons = enabled ~= "omitted" and enabled or nil })
	local online, offline = "aa:bb:cc:00:00:01", "dd:ee:ff:00:00:02"
	local hints = { [online] = { name = "Online", vendor = "Known Vendor" } }
	local board, leases, features, self_mac = { model = "Initial router" }, {}, { fullcone = { enabled = false } }, nil
	local daily = { known_clients = { [offline] = { name = "Offline", ip = "192.168.1.3" } } }
	common.ubus_connect = function() return nil end
	common.ubus_call = function(_, object, method)
		if method == "info" then return { root = { total = 1024, avail = 512 }, uptime = 1000 } end
		if method == "getHostHints" then return hints end
		if method == "board" then return board end
		if method == "getDHCPLeases" then return leases end
		return {}
	end
	local cached = {}
	common.cached = function(key, _, _, collect)
		if cached[key] == nil then cached[key] = collect() end
		return cached[key]
	end
	common.cache_read = function() return {} end
	common.read_num = function() return nil end
	common.read_str = function(path)
		if path == "/sys/class/net/br-lan/address" then return self_mac end
	end
	common.readfile = function(path)
		if path == "/tmp/maofan-daily.json" then return "DAILY" end
		if path == "/proc/stat" then return "cpu 1 0 0 1\ncpu0 1 0 0 1\n" end
		return nil
	end
	common.json_parse = function(value) return value == "DAILY" and daily or nil end
	common.glob = function(pattern)
		if pattern == "/sys/class/net/*/address" and self_mac then return { "/sys/class/net/br-lan/address" } end
		return {}
	end
	common.fs_access = function() return false end
	package.loaded.wan = { discover_wans = function()
		return { by_name = { lan = { l3_device = "br-lan" } }, wans = {}, dump_list = {}, total_count = 0 }
	end }
	package.loaded.clients = {
		neighbors = function() return { [online] = { mac = online, ip = "192.168.1.2", state = "REACHABLE", _v4_active = true } } end,
		custom = function() return {} end,
		wifi = function() return {} end,
		accounting = function() return {} end
	}
	package.loaded.hardware_ports = { collect = function() return {}, {} end }
	package.loaded.network_features = { collect = function() return features end }
	local index, lookups = { available = true }, {}
	package.loaded.oui = {
		load = function(cursor) assert(cursor == cfg); return index end,
		lookup = function(value, mac, vendor)
			assert(value == index)
			lookups[mac] = true
			if mac == online then assert(vendor == "Known Vendor") end
			return { icon = "/luci-static/resources/oui/" .. mac:sub(1, 2) .. ".svg", vendor = "Brand " .. mac:sub(1, 2) }
		end
	}
	local result = execute("snapshot")
	assert(#result.clients == 1 and #result.offline_clients == 1)
	assert(lookups[online] and lookups[offline])
	assert(result.clients[1].oui_icon == "/luci-static/resources/oui/aa.svg")
	assert(result.clients[1].oui_vendor == "Brand aa")
	assert(result.offline_clients[1].oui_icon == "/luci-static/resources/oui/dd.svg")
	assert(result.offline_clients[1].oui_vendor == "Brand dd")
	assert(result.settings.oui_icons == (enabled ~= "0"))
	assert(result.settings.oui_available == true)

	-- Consecutive requests must see changes even while a previous cache would still be valid.
	board = { model = "Updated router" }
	hints = { [online] = { name = "Renamed online", vendor = "Known Vendor" } }
	leases = { dhcp_leases = { { macaddr = offline, hostname = "New lease", expires = 90 } } }
	features = { fullcone = { enabled = true } }
	result = execute("snapshot")
	assert(result.board.model == "Updated router", "board data must refresh on the next snapshot")
	assert(result.clients[1].name == "Renamed online", "host hints must refresh on the next snapshot")
	assert(result.offline_clients[1].name == "New lease", "leases must refresh on the next snapshot")
	assert(result.offline_clients[1].dhcp_expires == 90)
	assert(result.features.fullcone.enabled == true, "network features must not revert to cached values")
	self_mac = offline
	assert(#execute("snapshot").offline_clients == 0, "new local interfaces must be excluded immediately")

	index.available = false
	assert(execute("snapshot").settings.oui_available == false)
end
print("backend icon saves, OUI preferences and online/offline snapshot metadata passed")
