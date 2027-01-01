#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local fail = common.fail
local req = common.read_stdin_json(4096)
if type(req) ~= "table" then fail("请求参数无效") end
local cfg = common.uci_cursor()
if not cfg then fail("无法读取 UCI 配置") end

if req.wifi_query ~= nil then req.wifi_query = common.trim(req.wifi_query):lower() end
local settings = common.dashboard_settings(cfg, req)
if req.wifi_query ~= nil and req.wifi_query ~= settings.wifi_query then
	fail("无线查询方式必须为 auto、ubus 或 cli")
end
local names, seen = {}, {}
if settings.wan:lower() ~= "auto" then
	for part in settings.wan:gmatch("[^ \t\r\n,]+") do
		if not common.valid_wan_token(part) then fail("接口名称不合法：" .. part) end
		if not seen[part] then names[#names + 1], seen[part] = part, true end
	end
	if #names > 8 then fail("监控接口数量不能超过 8 个") end
end
settings.wan = #names > 0 and table.concat(names, ",") or "auto"
local prev = common.dashboard_settings(cfg)
local need_restart = prev.wan ~= settings.wan or prev.wallpaper_mode ~= settings.wallpaper_mode
	or prev.wifi_query ~= settings.wifi_query
local save_error = "保存配置失败，请检查只读文件系统或权限"
if not cfg:get("maofan", "main") and cfg:set("maofan", "main", "main") == false then fail(save_error) end
for key, value in pairs(settings) do
	if type(value) == "boolean" then value = value and "1" or "0" end
	if cfg:set("maofan", "main", key, value) == false and (value ~= "" or cfg:get("maofan", "main", key)) then
		fail(save_error)
	end
end
if not cfg:commit("maofan") then fail(save_error) end
if prev.wan ~= settings.wan then common.fs_unlink("/tmp/maofan-nat.json") end
if need_restart then
	os.execute("/bin/sh -c '(/etc/init.d/maofan-collector restart >/dev/null 2>&1) </dev/null >/dev/null 2>&1 &'")
end

common.reply({ ok = true, restarted = need_restart, settings = settings })
