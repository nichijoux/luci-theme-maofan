-- Intervals in seconds. The count-only path never delays byte sampling.
local M = {}

function M.config(cfg)
	local function seconds(name, default, low, high)
		local value = tonumber(cfg and cfg:get("maofan", "main", name) or "") or default
		return math.max(low, math.min(high, math.floor(value)))
	end
	return {
		poll = seconds("ct_poll_interval", 6, 1, 15),
		count = seconds("ct_count_interval", 15, 3, 60),
		device = seconds("ct_device_interval", 12, 8, 30),
		adaptive = not cfg or cfg:get("maofan", "main", "ct_adaptive") ~= "0"
	}
end

function M.gaps(config, count, duration)
	local load = 0
	if config.adaptive then
		-- Aim to spend at most 5% of the interval scanning the table.
		load = math.max(count > 5000 and 15 or count > 2000 and 9 or 0, math.ceil(duration * 20))
	end
	return math.min(15, math.max(config.poll, load)), math.min(60, math.max(config.count, load))
end

return M
