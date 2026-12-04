#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local ALLOWED_ICONS = {
	[""] = true,
	auto = true,
	phone = true,
	laptop = true,
	tablet = true,
	tv = true,
	nas = true,
	speaker = true,
	game = true,
	iot = true,
	router = true,
	devices = true
}

local function reply(obj)
	io.write(common.json_encode(obj), "\n")
	os.exit(0)
end

local req = common.read_stdin_json(4096)
if type(req) ~= "table" or type(req.mac) ~= "string" then
	reply(common.obj({ ok = false, error = "缺少有效的 MAC 地址" }))
end

local mac = common.trim(req.mac):lower()
if not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then
	reply(common.obj({ ok = false, error = "MAC 地址格式不正确" }))
end

local name = ""
if type(req.name) == "string" then
	name = common.trim(req.name:gsub("[%z\1-\31\127]", ""))
	name = common.truncate_utf8(name, 48)
end

local icon = type(req.icon) == "string" and common.trim(req.icon):lower() or "auto"
if not ALLOWED_ICONS[icon] then
	icon = "auto"
end

local section_id = "d_" .. mac:gsub(":", "")
local cfg = common.uci_cursor()
if not cfg then
	reply(common.obj({ ok = false, error = "无法读取 UCI 配置" }))
end

if #name == 0 and (icon == "auto" or #icon == 0) then
	cfg:delete("maofan", section_id)
else
	cfg:set("maofan", section_id, "device")
	cfg:set("maofan", section_id, "mac", mac)
	if #name > 0 then
		cfg:set("maofan", section_id, "name", name)
	else
		cfg:delete("maofan", section_id, "name")
	end
	if #icon > 0 and icon ~= "auto" then
		cfg:set("maofan", section_id, "icon", icon)
	else
		cfg:delete("maofan", section_id, "icon")
	end
end

if not cfg:commit("maofan") then
	reply(common.obj({ ok = false, error = "保存配置失败" }))
end

reply(common.obj({
	ok = true,
	mac = mac,
	name = #name > 0 and name or nil,
	icon = (#icon > 0 and icon ~= "auto") and icon or nil
}))
