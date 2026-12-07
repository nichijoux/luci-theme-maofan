-- Actual Lua 5.1 entry points, with only firmware services replaced in memory.
assert(_VERSION == "Lua 5.1")
local root = "packages/maofan-data/root/usr/share/maofan/"
package.path = root .. "?.lua;" .. package.path
local original = assert(loadfile(root .. "common.lua"))()
local exit_reply = {}
local request, response, saved, cfg_values
local mode = arg[1] or "save"

local function configure(values)
	request, response, saved, cfg_values = {}, nil, {}, values or {}
	local cfg = {}
	function cfg:get(package_name, section, option)
		if not option then return "main" end
		return cfg_values[option]
	end
	function cfg:set(package_name, section, option, value)
		saved[option] = value
		if value ~= nil then cfg_values[option] = value end
	end
	function cfg:delete(package_name, section, option)
		saved[option or section] = "deleted"
		if option then cfg_values[option] = nil end
	end
	function cfg:commit() return true end
	function cfg:foreach(package_name, section_type, callback)
		if package_name == "maofan" and section_type == "device" and cfg_values.mac then
			callback({ mac = cfg_values.mac, name = cfg_values.name, icon = cfg_values.icon })
		end
	end
	local common = {}
	for key, value in pairs(original) do common[key] = value end
	common.uci_cursor = function() return cfg end
	common.read_stdin_json = function() return request end
	common.json_encode = function(value) response = value; return "{}" end
	common.fs_unlink = function() error("unexpected deletion") end
	package.loaded.common = common
	return common, cfg
end

local function execute(script)
	local write, exit = io.write, os.exit
	io.write = function() end
	os.exit = function() error(exit_reply) end
	local ok, err = pcall(dofile, root .. script .. ".lua")
	io.write, os.exit = write, exit
	assert(ok or err == exit_reply, tostring(err))
	assert(type(response) == "table", "entry point must produce a response")
	return response
end

if mode == "save" then
	for _, previous in ipairs({ "0", "1" }) do
		for _, input in ipairs({ false, 0, "0", true, 1, "1", "omitted", "bad" }) do
			configure({ wan = "auto", wallpaper_mode = "bing", oui_icons = previous })
			request = { wallpaper_mode = "bing" }
			if input ~= "omitted" then request.oui_icons = input end
			local expected = input == "omitted" and previous == "1"
				or input == true or input == 1 or input == "1"
			local result = execute("settings_save")
			assert(result.ok == true)
			assert(saved.oui_icons == (expected and "1" or "0"))
			assert(result.settings.oui_icons == expected)
			assert(result.restarted == false, "OUI preference must not restart the collector")
			request = { wallpaper_mode = "bing" }
			assert(execute("settings_save").settings.oui_icons == expected, "older callers must preserve saved preference")
		end
	end
	configure({ wan = "auto", wallpaper_mode = "bing" })
	assert(execute("settings_save").settings.oui_icons == false, "new setting defaults off")
	for _, icon in ipairs({ "phone", "laptop", "desktop", "tablet", "tv", "nas", "speaker", "game", "iot",
		"appliance", "camera", "printer", "docker", "router", "devices", "auto", "unsafe", "$(bad)", "<svg>" }) do
		local _, cfg = configure()
		request = { mac = "AA:BB:CC:00:00:01", name = "Living Room", icon = icon }
		local result = execute("device_save")
		assert(result.ok == true and result.mac == "aa:bb:cc:00:00:01")
		if icon == "auto" or icon == "unsafe" or icon == "$(bad)" or icon == "<svg>" then
			assert(result.icon == nil and saved.icon == "deleted")
		else
			assert(result.icon == icon and cfg_values.icon == icon, "manual choice must persist")
			local reloaded = assert(loadfile(root .. "clients.lua"))().custom(cfg)
			assert(reloaded[result.mac].icon == icon and reloaded[result.mac].name == "Living Room",
				"the real client reader must reload saved category and name")
		end
	end
	configure(); request = { mac = "aa:bb:cc:00:00:01;bad", icon = "desktop" }
	assert(execute("device_save").ok == false)
	print("Lua 5.1: settings and device saves passed")
	return
end

for _, enabled in ipairs({ "omitted", "0", "1" }) do
	local common, cfg = configure({ oui_icons = enabled ~= "omitted" and enabled or nil })
	local online, offline = "aa:bb:cc:00:00:01", "dd:ee:ff:00:00:02"
	local hints = { [online] = { name = "Online" } }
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
	end, collect_router_ips = function() return {} end }
	local custom = {}
	package.loaded.clients = {
		neighbors = function() return { [online] = { mac = online, ip = "192.168.1.2", state = "REACHABLE", _v4_active = true } } end,
		custom = function() return custom end,
		wifi = function() return {} end,
		accounting = function() return {} end
	}
	package.loaded.hardware_ports = { collect = function() return {}, {} end }
	package.loaded.network_features = { collect = function() return features end }
	local index, lookups = { available = true }, {}
	package.loaded.oui = {
		load = function(cursor) assert(cursor == cfg); return index end,
		lookup = function(value, mac)
			assert(value == index); lookups[mac] = true
			if not index.available then return nil end
			return { icon = "/luci-static/resources/oui/" .. mac:sub(1, 2) .. ".svg", vendor = "Brand " .. mac:sub(1, 2) }
		end
	}
	local result = execute("snapshot")
	assert(#result.clients == 1 and #result.offline_clients == 1)
	assert(lookups[online] and lookups[offline])
	assert(result.clients[1].oui_icon == "/luci-static/resources/oui/aa.svg")
	assert(result.clients[1].oui_vendor == "Brand aa")
	assert(result.offline_clients[1].oui_icon == "/luci-static/resources/oui/dd.svg")
	assert(result.settings.oui_icons == (enabled == "1"))
	assert(result.settings.oui_available == true)

	-- No additional caching of system status, DHCP leases or host hints.
	board = { model = "Updated router" }
	hints = { [online] = { name = "Renamed online" } }
	leases = { dhcp_leases = { { macaddr = offline, hostname = "New lease", expires = 90 } } }
	features = { fullcone = { enabled = true } }
	custom = { [online] = { name = "Manual desktop", icon = "desktop" }, [offline] = { icon = "docker" } }
	result = execute("snapshot")
	assert(result.board.model == "Updated router")
	assert(result.clients[1].hostname == "Renamed online")
	assert(result.clients[1].name == "Manual desktop" and result.clients[1].icon == "desktop")
	assert(result.offline_clients[1].icon == "docker")
	assert(result.offline_clients[1].name == "New lease" and result.offline_clients[1].dhcp_expires == 90)
	assert(result.features.fullcone.enabled == true)
	self_mac = offline
	assert(#execute("snapshot").offline_clients == 0, "local interface changes must take effect immediately")
	index.available = false
	result = execute("snapshot")
	assert(result.settings.oui_available == false and result.clients[1].oui_icon == nil)
	assert(result.clients[1].oui_vendor == nil, "removed mapping must not keep the old brand")
end
print("Lua 5.1: online/offline icons and realtime snapshot data passed")
