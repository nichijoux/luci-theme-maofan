#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local function reply(obj)
	io.write(common.json_encode(obj), "\n")
	os.exit(0)
end

local req = common.read_stdin_json(4096)
if type(req) ~= "table" then
	reply(common.obj({ ok = false, error = "请求参数无效" }))
end

local cfg = common.uci_cursor()
if not cfg then
	reply(common.obj({ ok = false, error = "无法读取 UCI 配置" }))
end

-- Partial/older requests must preserve preferences they do not include.
local function setting(key, default)
	if req[key] ~= nil then return req[key] end
	local value = cfg:get("maofan", "main", key)
	if value ~= nil then return value end
	return default
end

local wifi = require "wifi"
local prev_wifi = wifi.mode(cfg:get("maofan", "main", "wifi_query"))
local wifi_query = prev_wifi
if req.wifi_query ~= nil then
	wifi_query = common.trim(req.wifi_query):lower()
	if wifi_query ~= "auto" and wifi_query ~= "ubus" and wifi_query ~= "cli" then
		reply(common.obj({ ok = false, error = "无线查询方式必须为 auto、ubus 或 cli" }))
	end
end

-- Validate wan setting: 'auto' or comma/space-separated interface names
local raw_wan = common.trim(tostring(setting("wan", "auto")))
local wan_val = "auto"
if #raw_wan > 0 and raw_wan:lower() ~= "auto" then
	local clean = {}
	local seen = {}
	for part in raw_wan:gmatch("[^ \t\r\n,]+") do
		if #part > 0 then
			if not common.valid_wan_token(part) then
				reply(common.obj({ ok = false, error = "接口名称不合法：" .. part }))
			end
			if not seen[part] then
				seen[part] = true
				clean[#clean + 1] = part
			end
		end
	end
	if #clean > 8 then
		reply(common.obj({ ok = false, error = "监控接口数量不能超过 8 个" }))
	end
	if #clean > 0 then
		wan_val = table.concat(clean, ",")
	end
end

-- Validate nav_layout ('side' or 'top')
local nav_layout = common.trim(tostring(setting("nav_layout", "side"))):lower()
if nav_layout ~= "top" then
	nav_layout = "side"
end

-- Validate temp_layout ('grid' or 'stack')
local temp_layout = common.trim(tostring(setting("temp_layout", "grid"))):lower()
if temp_layout ~= "stack" then
	temp_layout = "grid"
end

-- Validate brand_title (plain text, max 48 bytes, no control chars or angle brackets)
local raw_brand = common.trim(tostring(setting("brand_title", "")))
raw_brand = common.clean_name(raw_brand:gsub("[\r\n\t<>]", ""))

-- Validate wallpaper_mode
local wp_mode = common.trim(tostring(setting("wallpaper_mode", "bing"))):lower()
local valid_wp = { bing = true, ["local"] = true, gradient = true, custom = true }
if not valid_wp[wp_mode] then
	wp_mode = "bing"
end

-- Validate update_check
local update_check = setting("update_check", "1")
local upd_val = (update_check == false or update_check == 0 or update_check == "0") and "0" or "1"

local prev_wan = common.trim(tostring(cfg:get("maofan", "main", "wan") or "auto"))
local prev_wp = common.trim(tostring(cfg:get("maofan", "main", "wallpaper_mode") or "bing")):lower()

-- Preserve the preference for callers predating this optional setting.
local oui_val = cfg:get("maofan", "main", "oui_icons") == "1" and "1" or "0"
if req.oui_icons ~= nil then
	oui_val = (req.oui_icons == true or req.oui_icons == 1 or req.oui_icons == "1") and "1" or "0"
end

if not cfg:get("maofan", "main") then
	cfg:set("maofan", "main", "main")
end

cfg:set("maofan", "main", "wan", wan_val)
cfg:set("maofan", "main", "wifi_query", wifi_query)
cfg:set("maofan", "main", "nav_layout", nav_layout)
cfg:set("maofan", "main", "temp_layout", temp_layout)
cfg:set("maofan", "main", "brand_title", raw_brand)
cfg:set("maofan", "main", "wallpaper_mode", wp_mode)
cfg:set("maofan", "main", "update_check", upd_val)
cfg:set("maofan", "main", "oui_icons", oui_val)

if not cfg:commit("maofan") then
	reply(common.obj({ ok = false, error = "保存配置失败，请检查只读文件系统或权限" }))
end

local need_restart = (prev_wan ~= wan_val or prev_wp ~= wp_mode or prev_wifi ~= wifi_query)
if prev_wan ~= wan_val then
	common.fs_unlink("/tmp/maofan-nat.json")
end
if need_restart then
	os.execute("/bin/sh -c '(/etc/init.d/maofan-collector restart >/dev/null 2>&1) </dev/null >/dev/null 2>&1 &'")
end

reply(common.obj({
	ok = true,
	restarted = need_restart,
	settings = common.obj({
		wan = wan_val,
		wifi_query = wifi_query,
		nav_layout = nav_layout,
		temp_layout = temp_layout,
		brand_title = raw_brand,
		wallpaper_mode = wp_mode,
		update_check = (upd_val == "1"),
		oui_icons = (oui_val == "1")
	})
}))
