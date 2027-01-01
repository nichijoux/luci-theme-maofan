assert(_VERSION == "Lua 5.1")
local root = arg[1]
package.path = root .. "?.lua;" .. package.path
local common = require "common"
local ram, flash = "/tmp/maofan-wallpapers.json", "/etc/maofan/wallpapers-cache.json"
local now, files, writes, disabled = 1800000000, {}, {}, {}
local data = { images = {
	{ title = "  山谷  ", urlbase = "/th?id=OHR.Valley", url = "/th?id=OHR.Valley_1920x1080.jpg" },
	{ urlbase = "https://www.bing.com/th?id=OHR.Mountain" },
	{ url = "http://cn.bing.com/th?id=Simple.jpg" },
	{ url = "javascript:alert(1)" }, { url = "https://bad.invalid/evil" }
} }
local native_exit = os.exit
os.time = function() return now end
common.fs_access = function(path) return path == "/bin/uclient-fetch" end
common.fs_mkdir = function(dir, mode) assert(dir == "/etc/maofan" and mode == 755) end
local fetch_status = 0
common.run_cmd_status = function(cmd)
	assert(cmd:find("/bin/uclient-fetch", 1, true) and cmd:find("https://cn.bing.com/", 1, true))
	return fetch_status, "bing"
end
common.readfile = function(path) return files[path] end
common.json_parse = function(text)
	if text == "bing" then return data end
	if type(text) == "table" then return text end
end
common.json_encode = function(item) return item end
common.writefile_atomic = function(path, tmp, value)
	assert(tmp == path .. ".new")
	if disabled[path] then return false end
	writes[path], files[path] = (writes[path] or 0) + 1, value
	return true
end
local function refresh(expected)
	local marker, status = {}, nil
	os.exit = function(rc) status = rc; error(marker) end
	local ok, err = pcall(dofile, root .. "wallpapers.lua")
	os.exit = native_exit
	assert(not ok and err == marker and status == expected, tostring(err))
end
refresh(0)
local list = files[ram].items
assert(#list == 3 and list[1].title == "山谷" and list[1].url == "https://cn.bing.com/th?id=OHR.Valley_UHD.jpg")
assert(list[1].fallback == "https://cn.bing.com/th?id=OHR.Valley_1920x1080.jpg")
assert(list[2].fallback == "https://www.bing.com/th?id=OHR.Mountain_1920x1080.jpg")
assert(list[3].url == "https://cn.bing.com/th?id=Simple.jpg" and not list[3].fallback)
assert(writes[flash] == 1)
now = now + 21600
data.images[1].urlbase = "/th?id=New"
refresh(0)
assert(writes[ram] == 2 and writes[flash] == 1 and files[flash].items[1].url == list[1].url)
now = now + 64800
refresh(0)
assert(writes[flash] == 2)
now, data.images[1].title = now + 86400, "仅更新标题"
refresh(0)
assert(writes[flash] == 2, "no flash write for unchanged URLs")
data.images[1].urlbase, disabled[flash] = "/th?id=Newer", true
refresh(0)
assert(writes[ram] == 5 and writes[flash] == 2)
disabled[ram] = true
refresh(1)
data = { images = { { url = "//evil.example/image" } } }
disabled[ram] = false
refresh(1)
assert(writes[ram] == 5, "failed refresh leaves last good metadata intact")
fetch_status = 28
refresh(28)
common.fs_access = function() return false end
refresh(127)

-- Run the server-side login template's initialization through its JSON export.
local f = assert(io.open("packages/luci-theme-maofan/luasrc/view/themes/maofan/sysauth.htm", "r"))
local code = assert(f:read("*a"):match("%%>%s*<%%(.-)local raw_https"))
f:close()
local settings = {}
package.loaded["nixio.fs"] = { readfile = common.readfile, dir = function() end }
package.loaded["luci.jsonc"] = { parse = common.json_parse, stringify = function() return "[]" end }
package.loaded["luci.util"] = { ubus = function() return {} end, striptags = function(s) return s end, trim = common.trim }
package.loaded["luci.http"], package.loaded["luci.dispatcher"], package.loaded["luci.version"] = {}, {}, {}
package.loaded["luci.model.uci"] = { cursor = function() return { get = function(_, _, _, key) return settings[key] end } end }
luci = { config = { main = {} }, i18n = { context = {} } }
local load_login = assert(loadstring(code .. "\nreturn wallpapers"))
assert(load_login()[1].url == files[ram].items[1].url)
files[ram] = "malformed"
assert(load_login()[1].url == files[flash].items[1].url and load_login()[1].fallback == list[1].fallback)
files[ram] = { items = { { url = "https://invalid.example/untrusted" } } }
assert(load_login()[1].url == files[flash].items[1].url)
files[ram] = nil
settings.wallpaper_mode = "gradient"
assert(#load_login() == 0)
settings.wallpaper_mode, settings.wallpaper_url = "custom", "https://custom.example/image"
assert(load_login()[1].url == settings.wallpaper_url)
settings.wallpaper_mode = "local"
assert(#load_login() == 0)

-- Run the actual background scheduler at transition boundaries without sleeping.
local base, clock, probes = now, { 0, 19, 20, 79, 80, 259, 260, 1159, 1160, 2060, 22759, 22760, 22780 }, {}
local cursor, done = 1, {}
files[ram], files[flash] = nil, nil
common.uci_cursor = function() end
common.ubus_connect = function() end
common.readfile = function(path)
	if path == "/proc/uptime" then return tostring(now - base) .. " 0" end
	return files[path]
end
common.fs_access = function() return false end
common.nixio = nil
package.loaded.wan = { discover_wans = function()
	return { by_name = { lan = {} }, wans = {}, any_up = true, signature = "", dump_list = {}, up_devices = {} }
end, collect_router_ips = function() return {} end }
package.loaded.clients = { wifi = function() return {} end, neighbors = function() return {} end, accounting = function() end }
os.execute = function(cmd)
	assert(cmd:find("--locked wallpapers", 1, true))
	probes[#probes + 1] = now - base
	if #probes == 5 then files[ram] = { items = list, updated = now } end
end
common.sleep = function()
	cursor = cursor + 1
	if not clock[cursor] then error(done) end
	now = base + clock[cursor]
end
local ok, err = pcall(dofile, root .. "collector.lua")
assert(not ok and err == done, tostring(err))
assert(table.concat(probes, ",") == "0,20,80,260,1160,22760,22780", table.concat(probes, ","))
