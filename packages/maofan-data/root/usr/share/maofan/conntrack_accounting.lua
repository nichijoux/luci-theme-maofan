-- MaoFan conntrack per-flow delta accounting (Lua 5.1)
local M = {}

local MISSING_FLOW_TTL = 120
local MAX_MISSING_FLOWS = 4096

function M.sample_conntrack_flow(baselines, key, rx, tx, mono)
	local prior = baselines[key]
	baselines[key] = { rx, tx, mono }

	if not prior then
		return 0, 0
	end

	local drx = (rx >= prior[1]) and (rx - prior[1]) or 0
	local dtx = (tx >= prior[2]) and (tx - prior[2]) or 0
	return drx, dtx
end

function M.prune_conntrack_flows(baselines, mono)
	local missing_count = 0
	local to_del = {}
	for key, baseline in pairs(baselines) do
		if baseline[3] ~= mono then
			if (mono - baseline[3]) >= MISSING_FLOW_TTL or missing_count >= MAX_MISSING_FLOWS then
				to_del[#to_del + 1] = key
			else
				missing_count = missing_count + 1
			end
		end
	end
	for i = 1, #to_del do
		baselines[to_del[i]] = nil
	end
end

return M
