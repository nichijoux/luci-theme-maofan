-- Read the small, newest-first log published atomically by maofan-run.
local common = require "common"
local M = {}
local known = { nat = true, wallpapers = true, accounting = true, update = true }

function M.status(name)
	if not known[name] then return nil end
	local raw = common.readfile("/tmp/maofan-" .. name .. ".log")
	if type(raw) ~= "string" then return nil end
	local time, code, reason = raw:match("^(%d+) (%d+) ([a-z_]+)\n")
	if not time then return nil end
	local status = { time = tonumber(time), code = tonumber(code), reason = reason }
	if status.code ~= 0 then
		local failures = 0
		for line in raw:gmatch("[^\n]+") do
			if line:match("^%d+ %d+ ([a-z_]+)$") ~= reason then break end
			failures = failures + 1
		end
		local permanent = reason == "launch" or reason == "dependency"
		-- Wallpaper network retries already have a shorter stepped schedule.
		if permanent or name ~= "wallpapers" then
			local delay = math.min(permanent and 21600 or 3600, (permanent and 1800 or 300) * 2 ^ (failures - 1))
			status.retry_after = status.time + delay
		end
	end
	return status
end

function M.blocked(name, now, reconnected)
	local st = M.status(name)
	if not st or not st.retry_after or now < st.time then return false end
	if reconnected and st.reason ~= "dependency" and st.reason ~= "launch" then return false end
	return now < st.retry_after
end

function M.all()
	local result = common.obj()
	for name in pairs(known) do result[name] = M.status(name) end
	return result
end

return M
