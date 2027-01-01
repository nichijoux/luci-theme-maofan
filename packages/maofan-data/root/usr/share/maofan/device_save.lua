#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local ALLOWED_ICONS = {
	auto = true, phone = true, desktop = true, appliance = true, camera = true,
	printer = true, docker = true, laptop = true, tablet = true, tv = true, nas = true,
	speaker = true, game = true, iot = true, router = true, devices = true
}

local req = common.read_stdin_json(4096)
if type(req) ~= "table" or type(req.mac) ~= "string" then common.fail("缺少有效的 MAC 地址") end
local mac = common.trim(req.mac):lower()
if not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then common.fail("MAC 地址格式不正确") end

local name, icon = common.clean_name(req.name), common.trim(req.icon):lower()
if name == "" then name = nil end
if icon == "auto" or not ALLOWED_ICONS[icon] then icon = nil end
local cfg = common.uci_cursor()
if not cfg then common.fail("无法读取 UCI 配置") end
local sid = "d_" .. mac:gsub(":", "")
local function set(key, value)
	if value then
		if cfg:set("maofan", sid, key, value) == false then common.fail("保存配置失败") end
	else
		cfg:delete("maofan", sid, key)
	end
end
if name or icon then
	if cfg:set("maofan", sid, "device") == false then common.fail("保存配置失败") end
	set("mac", mac)
	set("name", name)
	set("icon", icon)
else
	cfg:delete("maofan", sid)
end
if not cfg:commit("maofan") then common.fail("保存配置失败") end
common.reply({ ok = true, mac = mac, name = name, icon = icon })
