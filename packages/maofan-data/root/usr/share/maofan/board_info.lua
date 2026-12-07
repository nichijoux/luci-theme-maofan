local common = require "common"
local M = {}

-- Firmware DMI defaults often get concatenated into ubus' model string.
-- Remove each placeholder while preserving meaningful vendor/product text.
local placeholders = {
	"to%s+be%s+filled%s+by%s+o%.?e%.?m", "default%s+string",
	"system%s+manufacturer", "system%s+product%s+name", "system%s+version",
	"not%s+specified", "not%s+applicable", "unknown", "none", "n/?a", "null", "invalid", "o%.?e%.?m"
}

function M.clean(value)
	if type(value) ~= "string" then return nil end
	local text = value:gsub("%z", " "):gsub("[%c%s]+", " ")
	for _, pattern in ipairs(placeholders) do
		while true do
			local first, last = text:lower():find("%f[%w_]" .. pattern .. "%f[^%w_]%.?")
			if not first then break end
			text = text:sub(1, first - 1) .. " " .. text:sub(last + 1)
		end
	end
	text = text:gsub("%(%s*%)", " "):gsub("%[%s*%]", " "):gsub("{%s*}", " ")
	text = text:gsub("%s+", " "):gsub("^[%s,;:|/_.%-]+", ""):gsub("[%s,;:|/_.%-]+$", "")
	return text ~= "" and text or nil
end

local function cpu_model(board)
	local cpuinfo = common.readfile("/proc/cpuinfo") or ""
	for _, key in ipairs({ "model name", "Hardware", "Processor", "cpu model" }) do
		for line in cpuinfo:gmatch("[^\n]+") do
			local name, value = line:match("^%s*(.-)%s*:%s*(.-)%s*$")
			if name == key and M.clean(value) and not value:match("^%d+$") then return M.clean(value) end
		end
	end
	return M.clean(board.cpu_model) or M.clean(board.system)
end

function M.collect(board)
	board = type(board) == "table" and board or {}
	local release = type(board.release) == "table" and board.release or {}
	local cpu = cpu_model(board)
	local arch = M.clean(board.arch) or M.clean(release.architecture) or M.clean(release.target)
	local distro = M.clean(board.distro) or M.clean(release.description) or M.clean(release.distribution)
	local model = M.clean(board.model)
	if not model then
		local product = M.clean(common.read_str("/sys/class/dmi/id/product_name"))
			or M.clean(common.read_str("/sys/class/dmi/id/board_name"))
		local vendor = M.clean(common.read_str("/sys/class/dmi/id/sys_vendor"))
			or M.clean(common.read_str("/sys/class/dmi/id/board_vendor"))
		if product then
			model = vendor and not product:lower():find(vendor:lower(), 1, true)
				and (vendor .. " " .. product) or product
		end
	end
	if not model then
		model = cpu and (cpu .. (arch and (" · " .. arch) or ""))
			or (arch and (arch .. (distro and (" · " .. distro) or ""))) or distro or "OpenWrt"
	end
	return common.obj({ model = model, cpu_model = cpu, arch = arch, distro = distro })
end

return M
