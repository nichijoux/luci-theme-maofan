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

-- Validate wan setting: 'auto' or comma/space-separated interface names
local raw_wan = common.trim(tostring(req.wan ~= nil and req.wan or "auto"))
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
local nav_layout = common.trim(tostring(req.nav_layout ~= nil and req.nav_layout or "side")):lower()
if nav_layout ~= "top" then
	nav_layout = "side"
end

-- Validate temp_layout ('grid' or 'stack')
local temp_layout = common.trim(tostring(req.temp_layout ~= nil and req.temp_layout or "grid")):lower()
if temp_layout ~= "stack" then
	temp_layout = "grid"
end

-- Validate brand_title (plain text, max 48 bytes, no control chars or angle brackets)
local raw_brand = common.trim(tostring(req.brand_title ~= nil and req.brand_title or ""))
raw_brand = common.clean_name(raw_brand:gsub("[\r\n\t<>]", ""))

-- Validate wallpaper_mode
local wp_mode = common.trim(tostring(req.wallpaper_mode ~= nil and req.wallpaper_mode or "bing")):lower()
local valid_wp = { bing = true, ["local"] = true, gradient = true, custom = true }
if not valid_wp[wp_mode] then
	wp_mode = "bing"
end

-- Validate update_check
local upd_val = (req.update_check == false or req.update_check == 0 or req.update_check == "0") and "0" or "1"

local cfg = common.uci_cursor()
if not cfg then
	reply(common.obj({ ok = false, error = "无法读取 UCI 配置" }))
end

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
cfg:set("maofan", "main", "nav_layout", nav_layout)
cfg:set("maofan", "main", "temp_layout", temp_layout)
cfg:set("maofan", "main", "brand_title", raw_brand)
cfg:set("maofan", "main", "wallpaper_mode", wp_mode)
cfg:set("maofan", "main", "update_check", upd_val)
cfg:set("maofan", "main", "oui_icons", oui_val)

if not cfg:commit("maofan") then
	reply(common.obj({ ok = false, error = "保存配置失败，请检查只读文件系统或权限" }))
end

local need_restart = (prev_wan ~= wan_val or prev_wp ~= wp_mode)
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
		nav_layout = nav_layout,
		temp_layout = temp_layout,
		brand_title = raw_brand,
		wallpaper_mode = wp_mode,
		update_check = (upd_val == "1"),
		oui_icons = (oui_val == "1")
	})
}))
