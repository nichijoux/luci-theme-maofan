#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local OUT_PATH = "/tmp/maofan-wallpapers.json"
local TMP_PATH = "/tmp/maofan-wallpapers.json.new"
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
		return nil
	end
	return common.run_cmd(cmd, 262144)
end

local raw = fetch_text(BING_API)
if not raw or #common.trim(raw) == 0 then
	os.exit(1)
end

local parsed = common.json_parse(raw)
if type(parsed) ~= "table" or type(parsed.images) ~= "table" or #parsed.images == 0 then
	os.exit(1)
end

local items = common.arr()
for _, img in ipairs(parsed.images) do
	if type(img) == "table" and type(img.url) == "string" and #img.url > 0 then
		local u = img.url
		if u:sub(1, 1) == "/" then
			u = "https://cn.bing.com" .. u
		end
		if u:match("^https?://") then
			local title = (type(img.title) == "string" and #common.trim(img.title) > 0) and common.trim(img.title) or ""
			items[#items + 1] = common.obj({ url = u, title = title })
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

if common.writefile_atomic(OUT_PATH, TMP_PATH, common.json_encode(payload)) then
	os.exit(0)
end
os.exit(1)
