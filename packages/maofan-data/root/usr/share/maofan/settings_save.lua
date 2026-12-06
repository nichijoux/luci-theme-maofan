#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local upstream_names = require "upstream_names"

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

-- Validate boolean preferences (enabled by default for older configurations).
local oui_val = (req.oui_icons == false or req.oui_icons == 0 or req.oui_icons == "0") and "0" or "1"
local upstream_names_val = (req.upstream_names == false or req.upstream_names == 0 or req.upstream_names == "0") and "0" or "1"
local raw_up_dns = common.trim(tostring(req.upstream_dns ~= nil and req.upstream_dns or ""))
local up_dns_val = ""
if #raw_up_dns > 0 then
	local parsed_ip, parsed_port = upstream_names.parse_server_addr(raw_up_dns)
	if not parsed_ip then
		reply(common.obj({ ok = false, error = "上游解析服务器地址格式不正确（示例：192.168.1.1 或 192.168.1.1:53）" }))
	end
	up_dns_val = parsed_port == 53 and parsed_ip or (parsed_ip .. ":" .. tostring(parsed_port))
end
local upd_val = (req.update_check == false or req.update_check == 0 or req.update_check == "0") and "0" or "1"

local cfg = common.uci_cursor()
if not cfg then
	reply(common.obj({ ok = false, error = "无法读取 UCI 配置" }))
end

local prev_wan = common.trim(tostring(cfg:get("maofan", "main", "wan") or "auto"))
local prev_wp = common.trim(tostring(cfg:get("maofan", "main", "wallpaper_mode") or "bing")):lower()
local prev_up_names = ((cfg:get("maofan", "main", "upstream_names")) or "1") ~= "0" and "1" or "0"
local prev_up_dns = common.trim(tostring(cfg:get("maofan", "main", "upstream_dns") or ""))

if not cfg:get("maofan", "main") then
	cfg:set("maofan", "main", "main")
end

cfg:set("maofan", "main", "wan", wan_val)
cfg:set("maofan", "main", "nav_layout", nav_layout)
cfg:set("maofan", "main", "temp_layout", temp_layout)
cfg:set("maofan", "main", "brand_title", raw_brand)
cfg:set("maofan", "main", "wallpaper_mode", wp_mode)
cfg:set("maofan", "main", "oui_icons", oui_val)
cfg:set("maofan", "main", "upstream_names", upstream_names_val)
cfg:set("maofan", "main", "upstream_dns", up_dns_val)
cfg:set("maofan", "main", "update_check", upd_val)

if not cfg:commit("maofan") then
	reply(common.obj({ ok = false, error = "保存配置失败，请检查只读文件系统或权限" }))
end

local upstream_changed = (prev_up_names ~= upstream_names_val or prev_up_dns ~= up_dns_val)
if upstream_changed then
	common.fs_unlink(upstream_names.CACHE_PATH)
end
local need_restart = (prev_wan ~= wan_val or prev_wp ~= wp_mode or upstream_changed)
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
		oui_icons = (oui_val == "1"),
		upstream_names = (upstream_names_val == "1"),
		upstream_dns = up_dns_val,
		update_check = (upd_val == "1")
	})
}))
