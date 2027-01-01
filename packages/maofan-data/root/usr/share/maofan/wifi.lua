-- Safe iwinfo backends and CLI decoding, compatible with Lua 5.1.
local common = require "common"
local M = {}

function M.band(frequency)
	local mhz = tonumber(frequency) or 0
	if mhz >= 5925 then return "6 GHz" end
	return mhz >= 4900 and "5 GHz" or "2.4 GHz"
end
local MAX_RADIOS, MAX_STATIONS = 128, 1024

function M.mode(value)
	return (value == "ubus" or value == "cli") and value or "auto"
end

function M.valid_device(value)
	return type(value) == "string" and #value > 0 and #value <= 64
		and value:match("^[A-Za-z0-9_][A-Za-z0-9_.:%-]*$") ~= nil
end

local function sysfs_device(path)
	return type(path) == "string" and path:match("^/sys/class/net/([^/]+)$") or nil
end

-- Never probe iwinfo/ubus to detect MLO: even its devices method can crash rpcd.
function M.has_mlo()
	for _, path in ipairs(common.glob("/sys/class/net/*")) do
		local name = sysfs_device(path)
		if name and name:match("^mld%-") then return true end
	end
	return false
end

local function frequency(value, unit)
	local number = tonumber(value)
	if number then return common.round(number * (unit:lower() == "ghz" and 1000 or 1)) end
end

function M.parse_info(raw)
	local info = {}
	info.ssid = raw:match('ESSID:%s*"([^\r\n]*)"') or raw:match('SSID:%s*"([^\r\n]*)"')
	info.mode = raw:match("Mode:%s*([%w%-]+)")
	info.channel = tonumber(raw:match("Channel:%s*(%d+)"))
	local value, unit = raw:match("Channel:%s*%d+%s*%(([%d.]+)%s*([GMgm][Hh][Zz])%)")
	if not value then value, unit = raw:match("Frequency:%s*([%d.]+)%s*([GMgm][Hh][Zz])") end
	if value then info.frequency = frequency(value, unit) end
	info.htmode = raw:match("HT%s+Mode:%s*([%w+%-]+)") or raw:match("HTMode:%s*([%w+%-]+)")
	local enc = raw:match("Encryption:%s*([^\r\n]+)")
	if enc then
		enc = common.trim(enc)
		local lower = enc:lower()
		local e = { enabled = lower ~= "none" and lower ~= "open" and lower ~= "disabled" }
		if e.enabled then
			e.wpa, e.authentication = common.arr(), common.arr()
			if lower:find("wpa", 1, true) then
				if lower:find("wpa2", 1, true) or lower:find("wpa/wpa2", 1, true) then e.wpa[#e.wpa + 1] = 2 end
				if lower:find("wpa3", 1, true) then e.wpa[#e.wpa + 1] = 3 end
				if lower:find("wpa ") or lower:find("wpa/") or lower == "wpa" then e.wpa[#e.wpa + 1] = 1 end
			end
			if lower:find("sae", 1, true) then e.authentication[#e.authentication + 1] = "sae" end
			if lower:find("owe", 1, true) then e.authentication[#e.authentication + 1] = "owe" end
			e.wep = lower:find("wep", 1, true) ~= nil
		end
		info.encryption = e
	end
	return info
end

local function parse_rate(raw)
	local rate = {}
	local value, unit = raw:match("([%d.]+)%s*([kKmMgG]?)[Bb]it/s")
	local number = tonumber(value)
	if number then
		local scale = ({ k = 1, m = 1000, g = 1000000 })[unit:lower()] or 0.001
		rate.rate = common.round(number * scale)
	end
	rate.mhz = tonumber(raw:match("(%d+)%s*[Mm][Hh][Zz]"))
	rate.nss = tonumber(raw:match("NSS%s*[:=]?%s*(%d+)"))
	rate.mcs = tonumber(raw:match("MCS%s*[:=]?%s*(%d+)"))
	for _, kind in ipairs({ "ht", "vht", "he", "eht" }) do
		if raw:match("%f[%w]" .. kind:upper() .. "%f[%W]") then rate[kind] = true end
	end
	-- Older iwinfo prints HT rates as plain "MCS 15", without an HT prefix.
	if rate.mcs and not rate.vht and not rate.he and not rate.eht then
		rate.ht = true
		if not rate.nss and rate.mcs <= 32 then rate.nss = rate.mcs == 32 and 1 or math.floor(rate.mcs / 8) + 1 end
	end
	if raw:find("short GI", 1, true) or raw:find("SGI", 1, true) then rate.short_gi = true end
	return rate
end

local function seconds(value, unit)
	local scale = ({ ms = 0.001, s = 1, sec = 1, seconds = 1, min = 60, h = 3600 })[unit:lower()]
	local number = tonumber(value)
	return scale and number and number * scale or nil
end

function M.parse_assoc(raw)
	local out, station = common.arr(), nil
	for _, line in ipairs(common.split_lines(raw)) do
		local mac, rest = line:match("^%s*(%x%x:%x%x:%x%x:%x%x:%x%x:%x%x)%s+(.+)$")
		if mac then
			if #out >= MAX_STATIONS then break end
			station = { mac = mac:lower() }
			out[#out + 1] = station
			station.signal = tonumber(rest:match("^([%-+]?%d+)%s*dBm"))
			station.noise = tonumber(rest:match("/%s*([%-+]?%d+)%s*dBm"))
			local value, unit = rest:match("([%d.]+)%s*(%a+)%s+ago")
			-- iwinfo ubus expresses inactivity in milliseconds.
			if value and seconds(value, unit) then station.inactive = seconds(value, unit) * 1000 end
		elseif station then
			local direction, rate = line:match("^%s*([RrTt][Xx]):%s*(.*)$")
			if direction then station[direction:lower()] = parse_rate(rate) end
			local lower = line:lower()
			local value, unit = lower:match("connected%s*time:%s*([%d.]+)%s*(%a+)")
			if not value then value, unit = lower:match("connected:%s*([%d.]+)%s*(%a+)") end
			if value then station.connected_time = seconds(value, unit) end
			value, unit = lower:match("inactiv[eity]*:%s*([%d.]+)%s*(%a+)")
			if value and seconds(value, unit) then station.inactive = seconds(value, unit) * 1000 end
		end
	end
	return out
end

-- No untrusted device string is ever interpolated without validation and quoting.
local function command(device, operation)
	if not M.valid_device(device) then return "" end
	return common.run_cmd("/usr/bin/iwinfo " .. common.shell_quote(device) .. (operation or "") .. " 2>/dev/null", 262144)
end

function M.cli()
	local out = common.arr()
	if not common.fs_access("/usr/bin/iwinfo", "x") then return out end
	local raw = common.run_cmd("/usr/bin/iwinfo 2>/dev/null", 262144)
	local devices, blocks, current = {}, {}, nil
	local function add(name)
		if M.valid_device(name) and not blocks[name] and #devices < MAX_RADIOS then
			devices[#devices + 1], blocks[name] = name, {}
		end
	end
	for _, line in ipairs(common.split_lines(raw)) do
		local name = line:match("^(%S+)%s+ESSID:")
		if name then
			current = nil
			add(name)
			if blocks[name] then current = name end
		elseif line:match("^%S") then current = nil end
		if current then blocks[current][#blocks[current] + 1] = line end
	end
	-- Some vendor builds omit MLO devices from the all-interface listing.
	for _, path in ipairs(common.glob("/sys/class/net/*")) do
		local name = sysfs_device(path)
		if M.valid_device(name) and (name:match("^mld%-") or common.fs_access(path .. "/wireless")
			or common.fs_access(path .. "/phy80211")) then add(name) end
	end
	for _, device in ipairs(devices) do
		local info_raw = table.concat(blocks[device], "\n")
		if #info_raw == 0 then info_raw = command(device) end
		local info = M.parse_info(info_raw)
		if info.mode or info.ssid then
			out[#out + 1] = { device = device, info = info, assoc = M.parse_assoc(command(device, " assoclist")) }
		end
	end
	return out
end

local function safe_call(call, method, args)
	if type(call) ~= "function" then return nil end
	local ok, value = pcall(call, "iwinfo", method, args)
	if ok and type(value) == "table" then return value end
end

function M.ubus(call, fallback)
	local devices = safe_call(call, "devices")
	if not devices or type(devices.devices) ~= "table" then return fallback and M.cli() or common.arr() end
	local out, seen = common.arr(), {}
	for _, device in ipairs(devices.devices) do
		if #out >= MAX_RADIOS then break end
		if M.valid_device(device) and not seen[device] then
			seen[device] = true
			local info = safe_call(call, "info", { device = device }) or {}
			local assoc = safe_call(call, "assoclist", { device = device }) or {}
			out[#out + 1] = { device = device, info = info,
				assoc = type(assoc.results) == "table" and assoc.results or common.arr() }
		end
	end
	return out
end

return M
