#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local OUT_PATH = "/tmp/maofan-wallpapers.json"
local TMP_PATH = "/tmp/maofan-wallpapers.json.new"
local FLASH_PATH = "/etc/maofan/wallpapers-cache.json"
local FLASH_INTERVAL = 86400
local BING_API = "https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN"

local function fetch_text(url)
	local cmd = nil
	if common.fs_access("/bin/uclient-fetch", "x") then
		cmd = "/bin/uclient-fetch -q -T 4 -O - '" .. url .. "' 2>/dev/null"
	elseif common.fs_access("/usr/bin/uclient-fetch", "x") then
		cmd = "/usr/bin/uclient-fetch -q -T 4 -O - '" .. url .. "' 2>/dev/null"
	elseif common.fs_access("/usr/bin/curl", "x") then
		cmd = "/usr/bin/curl -fsSL --max-time 4 '" .. url .. "' 2>/dev/null"
	elseif common.fs_access("/usr/bin/wget", "x") then
		cmd = "/usr/bin/wget -q -T 4 -O - '" .. url .. "' 2>/dev/null"
	elseif common.fs_access("/bin/wget", "x") then
		cmd = "/bin/wget -q -T 4 -O - '" .. url .. "' 2>/dev/null"
	end
	if not cmd then
		os.exit(127)
	end
	local rc, body = common.run_cmd_status(cmd, 262144)
	if rc == 28 or rc == 126 or rc == 127 then os.exit(rc) end
	if rc == 0 then return body end
end

local raw = fetch_text(BING_API)
if not raw or #common.trim(raw) == 0 then
	os.exit(1)
end

local parsed = common.json_parse(raw)
if type(parsed) ~= "table" or type(parsed.images) ~= "table" or #parsed.images == 0 then
	os.exit(1)
end

local function bing_url(value)
	if type(value) ~= "string" or #value > 2048 or value:find("[%s%c]") then return nil end
	if value:match("^/[^/]") then return "https://cn.bing.com" .. value end
	if value:match("^https?://[%w%-]+%.bing%.com/") or value:match("^https?://bing%.com/") then
		return (value:gsub("^http:", "https:"))
	end
end

local items = common.arr()
for _, img in ipairs(parsed.images) do
	if type(img) == "table" then
		local base, url = bing_url(img.urlbase), bing_url(img.url)
		if base or url then
			local primary = base and (base .. "_UHD.jpg") or url
			local fallback = url or (base .. "_1920x1080.jpg")
			items[#items + 1] = common.obj({
				url = primary, title = common.trim(img.title),
				fallback = fallback ~= primary and fallback or nil
			})
			if #items == 8 then break end
		end
	end
end

if #items == 0 then
	os.exit(1)
end

local payload = common.obj({
	updated = os.time(),
	source = "bing",
	items = items
})

local encoded = common.json_encode(payload)
if not common.writefile_atomic(OUT_PATH, TMP_PATH, encoded) then os.exit(1) end

-- Compare URLs, not JSON key order, timestamps or translated captions.
-- A read-only flash filesystem must not break a successful RAM refresh.
local previous = common.json_parse(common.readfile(FLASH_PATH) or "")
if type(previous) == "table" and type(previous.items) == "table" then
	local last = tonumber(previous.updated)
	if last and payload.updated - last < FLASH_INTERVAL then os.exit(0) end
	local same = #previous.items == #items
	for i, item in ipairs(items) do
		local old = previous.items[i]
		if type(old) ~= "table" or old.url ~= item.url or old.fallback ~= item.fallback then
			same = false
			break
		end
	end
	if same then os.exit(0) end
end
if not common.fs_access("/etc/maofan") then common.fs_mkdir("/etc/maofan", 755) end
common.writefile_atomic(FLASH_PATH, FLASH_PATH .. ".new", encoded)
os.exit(0)
