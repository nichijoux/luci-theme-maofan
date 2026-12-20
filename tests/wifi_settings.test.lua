-- Real Lua 5.1 settings_save entry point; firmware UCI/process services are mocked.
assert(_VERSION == "Lua 5.1")
local backend = assert(arg[1])
package.path = backend .. "/?.lua;" .. package.path
local original = require "common"
local native_write, native_exit, native_execute = io.write, os.exit, os.execute
local request, values, saved, response, commits, commands, deleted, has_section, fail_commit
local exit_marker, tests = {}, 0
local common = {}
for key, value in pairs(original) do common[key] = value end
package.loaded.common = common
local cfg = {}
function cfg:get(package_name, section, option)
	assert(package_name == "maofan" and section == "main")
	if not option then return has_section and "main" or nil end
	return values[option]
end
function cfg:set(package_name, section, option, value)
	assert(package_name == "maofan" and section == "main")
	if value == nil then assert(option == "main"); has_section = true; return end
	saved[option], values[option] = value, value
end
function cfg:commit(package_name)
	assert(package_name == "maofan"); commits = commits + 1; return not fail_commit
end
common.uci_cursor = function() return cfg end
common.read_stdin_json = function(limit) assert(limit == 4096); return request end
common.json_encode = function(value) response = value; return "{}" end
common.fs_unlink = function(path) deleted[#deleted + 1] = path end
local function reset(previous, input)
	request, values, saved, response, commits, commands, deleted = input or {}, previous or {}, {}, nil, 0, {}, {}
	has_section, fail_commit = true, false
end
local function execute()
	io.write = function() end
	os.exit = function() error(exit_marker) end
	os.execute = function(command) commands[#commands + 1] = command; return 0 end
	local ok, err = pcall(dofile, backend .. "/settings_save.lua")
	io.write, os.exit, os.execute = native_write, native_exit, native_execute
	assert(ok or err == exit_marker, tostring(err)); assert(response, "entry point must respond")
	return response
end
local function equal(actual, expected)
	assert(actual == expected, "expected " .. tostring(expected) .. ", got " .. tostring(actual))
end
local function test(name, run)
	reset(); run(); tests = tests + 1; print("ok " .. tests .. " - " .. name)
end

test("omitted settings preserve Wi-Fi and every existing preference", function()
	for _, mode in ipairs({ "auto", "cli", "ubus" }) do
		reset({ wan = "wan", wifi_query = mode, nav_layout = "top", temp_layout = "stack", brand_title = "Router",
			wallpaper_mode = "gradient", update_check = "0", oui_icons = "1" })
		local result = execute()
		assert(result.ok); equal(result.restarted, false); equal(result.settings.wifi_query, mode)
		equal(saved.wan, "wan"); equal(saved.nav_layout, "top"); equal(saved.temp_layout, "stack")
		equal(saved.brand_title, "Router"); equal(saved.wallpaper_mode, "gradient")
		equal(saved.update_check, "0"); equal(saved.oui_icons, "1"); equal(commits, 1)
		equal(#commands, 0); equal(#deleted, 0)
	end
end)

test("new installations and invalid stored mode default to auto", function()
	for _, previous in ipairs({ {}, { wifi_query = "wrong" } }) do
		reset(previous); has_section = false
		local result = execute(); assert(result.ok and has_section)
		equal(saved.wifi_query, "auto"); equal(result.settings.wifi_query, "auto")
		equal(result.restarted, false)
	end
end)

test("valid new query modes round-trip and restart only when changed", function()
	for _, mode in ipairs({ "auto", "ubus", "cli" }) do
		reset({ wifi_query = mode }, { wifi_query = " " .. mode:upper() .. " " })
		local result = execute(); assert(result.ok); equal(result.settings.wifi_query, mode)
		equal(result.restarted, false); equal(#commands, 0)
		reset({ wifi_query = mode }, { wifi_query = mode == "cli" and "auto" or "cli" })
		result = execute(); assert(result.ok and result.restarted); equal(#commands, 1); equal(#deleted, 0)
		assert(commands[1]:find("maofan%-collector restart"))
	end
end)

test("hyphenated WAN names round-trip and invalid tokens fail before writing", function()
	reset({ wan = "wan" }, { wan = "usb-tether,wan,usb-tether" })
	local result = execute()
	assert(result.ok and result.restarted)
	equal(saved.wan, "usb-tether,wan")
	for _, bad in ipairs({ "-i", "wan/1", "wan;id", "wan$0" }) do
		reset({ wan = "wan" }, { wan = bad })
		assert(not execute().ok)
		equal(commits, 0)
	end
end)

test("invalid Wi-Fi input fails before any config mutation or command", function()
	for _, value in ipairs({ "", "automatic", "$(id)", "cli;reboot", "cli\nreboot", 1, false, true, {}, { "cli" } }) do
		reset({ wifi_query = "ubus" }, { wifi_query = value, wan = "eth0" })
		local result = execute(); equal(result.ok, false); equal(commits, 0)
		equal(next(saved), nil); equal(values.wifi_query, "ubus"); equal(#commands, 0); equal(#deleted, 0)
	end
end)

test("partial explicit changes keep existing values and failure never restarts collector", function()
	reset({ wifi_query = "cli", wallpaper_mode = "custom", wan = "wan", update_check = "0" }, { brand_title = "New Router" })
	local result = execute(); assert(result.ok); equal(saved.brand_title, "New Router")
	equal(saved.wifi_query, "cli"); equal(saved.wallpaper_mode, "custom"); equal(saved.wan, "wan")
	equal(result.settings.update_check, false); equal(result.restarted, false)
	reset({ wifi_query = "auto" }, { wifi_query = "cli" }); fail_commit = true
	result = execute(); equal(result.ok, false); equal(#commands, 0)
end)

print("Lua 5.1: Wi-Fi settings validation, partial request preservation and restart behavior passed")
