-- Optional local OUI mappings. Compatible with Lua 5.1; never executes indices.
local common = require "common"
local ok_fs, fs = pcall(require, "nixio.fs")
local M = {}
local ROOT = "/www/luci-static/resources/oui"
local URL = "/luci-static/resources/oui/"
local TTL = 300
local MAX_ENTRIES, MAX_DIRS, MAX_ASSETS = 16384, 64, 4096
local MAX_NODES, MAX_RECORDS, MAX_DEPTH = 64000, 16000, 8
local MAX_FILE, MAX_BYTES, MAX_INDICES = 524288, 2097152, 16
local INDEX_NAMES = {
	["oui.json"] = true, ["index.json"] = true,
	["oui.txt"] = true, ["index.txt"] = true,
	["oui.csv"] = true, ["index.csv"] = true,
	["oui.map"] = true, oui = true, index = true
}
local PREFIX_FIELDS = { "oui", "mac", "prefix" }
local TARGET_FIELDS = { "icon", "logo", "svg", "brand", "vendor", "name" }
local GENERIC = { oui = true, brand = true, vendor = true, mapping = true,
	entry = true, device = true, mac = true, prefix = true }

local function prefix(value)
	if type(value) ~= "string" or #value > 40 then return nil end
	value = common.trim(value):gsub("/24$", "")
	if value:match("^%x%x%x%x%x%x$") or value:match("^%x%x%x%x%x%x%x%x%x%x%x%x$")
		or value:match("^%x%x:%x%x:%x%x$") or value:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$")
		or value:match("^%x%x%-%x%x%-%x%x$") or value:match("^%x%x%-%x%x%-%x%x%-%x%x%-%x%x%-%x%x$")
		or value:match("^%x%x%x%x%.%x%x$") or value:match("^%x%x%x%x%.%x%x%x%x%.%x%x%x%x$") then
		return value:gsub("[:.%-]", ""):sub(1, 6):upper()
	end
	return nil
end

local function relative(value)
	if type(value) ~= "string" or #value == 0 or #value > 240 then return nil end
	if value:sub(1, #URL) == URL then value = value:sub(#URL + 1) end
	if value:sub(1, 1) == "/" or value:sub(-1) == "/" or value:find("..", 1, true)
		or value:find("//", 1, true) or not value:match("^[A-Za-z0-9_./%-]+$") then return nil end
	for part in value:gmatch("[^/]+") do
		if #part > 128 or not part:match("^[A-Za-z0-9_%-][A-Za-z0-9_.%-]*$") then return nil end
	end
	return value
end

local function image(value)
	return value:lower():match("%.svg$") or value:lower():match("%.png$")
end

local function brand_key(value)
	if type(value) ~= "string" or #value == 0 or #value > 160
		or value:find("..", 1, true) or not value:match("^[A-Za-z0-9 _.,&()'%-]+$") then return nil end
	local key = value:lower():gsub("[^a-z0-9]", "")
	return #key > 0 and key or nil
end

local function label(value)
	if type(value) ~= "string" or #value > 512 then return nil end
	value = common.trim(value:gsub("[%z\1-\31\127<>]", ""))
	if #value == 0 then return nil end
	return common.truncate_utf8(value, 160)
end

local function file_type(path)
	if not ok_fs or type(fs) ~= "table" or type(fs.lstat) ~= "function" then return nil end
	local ok, kind = pcall(fs.lstat, path, "type")
	if not ok then return nil end
	return type(kind) == "table" and kind.type or kind
end

local function scan(index)
	local indices, directories = {}, { "" }
	local entries, assets, cursor = 0, 0, 1
	if not ok_fs or type(fs) ~= "table" or type(fs.dir) ~= "function" then return indices end
	if file_type(ROOT) ~= "dir" then return indices end
	while cursor <= #directories and entries < MAX_ENTRIES do
		local base = directories[cursor]
		cursor = cursor + 1
		local ok, iter = pcall(fs.dir, ROOT .. (base == "" and "" or "/" .. base))
		if ok and type(iter) == "function" then
			while entries < MAX_ENTRIES do
				local more, name = pcall(iter)
				if not more or name == nil then break end
				entries = entries + 1
				if type(name) == "string" and not name:find("/", 1, true) then
					local rel = relative((base == "" and "" or base .. "/") .. name)
					if rel then
						local kind = file_type(ROOT .. "/" .. rel)
						if kind == "dir" and #directories < MAX_DIRS then
							local _, depth = rel:gsub("/", "")
							if depth < 3 then directories[#directories + 1] = rel end
						elseif kind == "reg" then
							if image(rel) and assets < MAX_ASSETS then
								index.resources[rel] = URL .. rel
								assets = assets + 1
							elseif INDEX_NAMES[name:lower()] and #indices < MAX_INDICES then
								indices[#indices + 1] = rel
							end
						end
					end
				end
			end
		end
	end
	local names = {}
	for name in pairs(index.resources) do names[#names + 1] = name end
	-- Resolve collisions deterministically, preferring SVG over PNG.
	table.sort(names, function(a, b)
		local asvg, bsvg = a:lower():match("%.svg$") ~= nil, b:lower():match("%.svg$") ~= nil
		if asvg ~= bsvg then return asvg end
		return a < b
	end)
	for _, name in ipairs(names) do
		local url = index.resources[name]
		index.paths[name:lower()] = index.paths[name:lower()] or url
		local stem = name:match("([^/]+)%.[^.]+$")
		local key, oui = brand_key(stem), prefix(stem)
		if oui then
			index.direct[oui] = index.direct[oui] or { icon = url }
		elseif key then
			index.brands[key] = index.brands[key] or url
		end
	end
	index.available = assets > 0
	table.sort(indices)
	return indices
end

local function resolve(index, value)
	if type(value) ~= "string" then return nil end
	local rel = relative(value)
	if rel then
		local url = index.paths[rel:lower()]
		if url then return url end
		if image(rel) then return nil end
		url = index.paths[(rel .. ".svg"):lower()] or index.paths[(rel .. ".png"):lower()]
		if url then return url end
	end
	local key = brand_key(value)
	return key and index.brands[key] or nil
end

local function budget(state)
	state.nodes = state.nodes + 1
	return state.nodes <= MAX_NODES and state.records < MAX_RECORDS
end

local function each_prefix(value, add, state)
	if type(value) == "string" and #value <= 4096 then
		for token in value:gmatch("[^%s,;|]+") do
			if not budget(state) then return end
			local oui = prefix(token)
			if oui then add(oui) end
		end
	elseif type(value) == "table" then
		for i = 1, math.min(#value, 256) do
			if not budget(state) then return end
			if type(value[i]) == "string" then each_prefix(value[i], add, state) end
		end
	end
end

local function context_name(value)
	if type(value) ~= "string" or prefix(value) or GENERIC[value:lower()] then return nil end
	return label(value)
end

local function record(index, row, key, state)
	if type(row) ~= "table" or not budget(state) then return end
	local icon, vendor
	for _, field in ipairs({ "vendor", "name", "brand" }) do
		vendor = label(row[field])
		if vendor then break end
	end
	-- Explicit image fields must resolve as supplied. Do not reinterpret an
	-- invalid URL or missing image as a brand name from another field.
	local explicit = false
	for _, field in ipairs({ "icon", "logo", "svg" }) do
		if row[field] ~= nil then
			explicit = true
			icon = resolve(index, row[field])
			if not icon then return end
			break
		end
	end
	if not explicit then
		for _, field in ipairs(TARGET_FIELDS) do
			icon = resolve(index, row[field])
			if icon then break end
		end
	end
	local named = row[".anonymous"] ~= true and context_name(row[".name"]) or nil
	local context = context_name(key) or named or context_name(row[".type"])
	if not icon then icon = resolve(index, context) end
	-- A label without an existing asset is not an OUI Logo hit.
	if not icon then return end
	local value = { icon = icon, vendor = vendor or context }
	local function add(oui)
		if not oui or not budget(state) then return end
		if not index.prefixes[oui] then
			index.prefixes[oui] = value
			state.records = state.records + 1
		end
	end
	for _, field in ipairs(PREFIX_FIELDS) do each_prefix(row[field], add, state) end
	add(prefix(key))
	add(prefix(row[".name"]))
	add(prefix(row[".type"]))
	if context then each_prefix(row, add, state) end
end

local function read_bounded(path, limit)
	local ok, handle = pcall(io.open, path, "rb")
	if not ok or not handle then return nil end
	local read_ok, data = pcall(handle.read, handle, limit + 1)
	pcall(handle.close, handle)
	if read_ok and type(data) == "string" and #data <= limit then return data end
	return nil
end

-- Reject excessive JSON nesting before calling the firmware's C JSON parser.
local function shallow_json(raw)
	local depth, quoted, escaped = 0, false, false
	for i = 1, #raw do
		local c = raw:sub(i, i)
		if quoted then
			if escaped then escaped = false
			elseif c == "\\" then escaped = true
			elseif c == '"' then quoted = false end
		elseif c == '"' then quoted = true
		elseif c == "{" or c == "[" then
			depth = depth + 1
			if depth > MAX_DEPTH then return false end
		elseif c == "}" or c == "]" then
			depth = depth - 1
			if depth < 0 then return false end
		end
	end
	return not quoted and depth == 0
end

local function json_index(index, raw, state)
	if not shallow_json(raw) then return end
	local ok, data = pcall(common.json_parse, raw)
	if not ok or type(data) ~= "table" then return end
	local function visit(value, key, depth)
		if depth > MAX_DEPTH or not budget(state) then return end
		if type(value) == "string" then
			if prefix(key) then
				record(index, { oui = key, icon = value, vendor = not image(value) and value or nil }, nil, state)
			elseif context_name(key) then
				record(index, { oui = value, brand = key }, nil, state)
			end
		elseif type(value) == "table" then
			record(index, value, key, state)
			for child, item in pairs(value) do
				if not budget(state) then return end
				if type(item) == "table" or (type(child) == "string" and not GENERIC[child]
					and child ~= "icon" and child ~= "logo" and child ~= "svg"
					and child ~= "name" and child:sub(1, 1) ~= ".") then
					visit(item, child, depth + 1)
				end
			end
		end
	end
	visit(data, nil, 1)
end

local function unquote(value)
	value = common.trim(value)
	local first, last = value:sub(1, 1), value:sub(-1)
	if #value >= 2 and (first == '"' or first == "'") and first == last then
		return value:sub(2, -2)
	end
	return value
end

local function text_index(index, raw, state)
	local pos, lines = 1, 0
	while pos <= #raw and lines < 20000 and budget(state) do
		local last = raw:find("\n", pos, true) or (#raw + 1)
		if last - pos <= 4096 then
			local line = common.trim(raw:sub(pos, last - 1))
			if #line > 0 and not line:match("^[#;]") then
				local key, value = line:match("^([^%s=,;|]+)[%s=,;|]+(.+)$")
				key, value = unquote(key or ""), unquote(value or "")
				value = value:gsub("^%(hex%)%s*", ""):gsub("^%(base 16%)%s*", "")
				if prefix(key) then
					record(index, { oui = key, icon = value, vendor = not image(value) and value or nil }, nil, state)
				elseif #key > 0 then
					record(index, { oui = value, brand = key }, nil, state)
				end
			end
		end
		pos, lines = last + 1, lines + 1
	end
end

function M.load(cfg)
	-- Only the OUI index is cached, including missing-directory results.
	return common.cached("oui-index", TTL, "icons-v1", function()
		local index = { available = false, configured = false,
			resources = {}, paths = {}, brands = {}, direct = {}, prefixes = {} }
		local state = { nodes = 0, records = 0 }
		local indices = scan(index)
		local detected, configured = pcall(common.fs_access, "/etc/config/oui")
		index.configured = detected and configured == true
		if index.configured and cfg then
			pcall(function()
				cfg:foreach("oui", nil, function(row)
					if not budget(state) then return false end
					record(index, row, nil, state)
				end)
			end)
		end
		local bytes = 0
		for _, rel in ipairs(indices) do
			if bytes >= MAX_BYTES or not budget(state) then break end
			local limit = math.min(MAX_FILE, MAX_BYTES - bytes)
			local raw = read_bounded(ROOT .. "/" .. rel, limit)
			-- Charge rejected files too; oversized inputs cannot bypass the budget.
			bytes = bytes + (raw and #raw or limit)
			if raw then
				if rel:lower():match("%.json$") then json_index(index, raw, state)
				else text_index(index, raw, state) end
			end
		end
		return index
	end)
end

function M.lookup(index, mac)
	if type(index) ~= "table" then return nil end
	local oui = prefix(mac)
	if not oui then return nil end
	local entry = type(index.prefixes) == "table" and index.prefixes[oui] or nil
	if type(entry) ~= "table" then
		entry = type(index.direct) == "table" and index.direct[oui] or nil
	end
	if type(entry) ~= "table" or type(entry.icon) ~= "string" or entry.icon:sub(1, #URL) ~= URL then return nil end
	local rel = relative(entry.icon)
	if not rel or not image(rel) or type(index.resources) ~= "table" or index.resources[rel] ~= entry.icon then return nil end
	return { icon = entry.icon, vendor = label(entry.vendor) }
end

return M
