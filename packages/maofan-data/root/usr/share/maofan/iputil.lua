-- Shared canonical IP keys and readable IPv6 formatting (Lua 5.1).
local M = {}

local function unwrap(ip)
	if type(ip) ~= "string" then return nil end
	if not ip:find("[%[%]%%%s]") then return ip end
	ip = ip:match("^%s*(.-)%s*$")
	if ip:sub(1, 1) == "[" then
		ip = ip:match("^%[([^%]]+)%]$")
		if not ip then return nil end
	end
	return (ip:gsub("%%[^%%]+$", ""))
end

local function ipv4(ip)
	if type(ip) ~= "string" then return nil end
	local a, b, c, d = ip:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
	if not a then return nil end
	local parts = { a, b, c, d }
	for i = 1, 4 do
		if #parts[i] > 3 then return nil end
		parts[i] = tonumber(parts[i])
		if parts[i] > 255 then return nil end
	end
	return parts
end

local function groups(ip)
	if not ip or not ip:find(":", 1, true) then return nil end
	if ip:find(".", 1, true) then
		local prefix, tail = ip:match("^(.*:)([^:]+)$")
		local v4 = ipv4(tail)
		if not v4 then return nil end
		ip = prefix .. string.format("%x:%x", v4[1] * 256 + v4[2], v4[3] * 256 + v4[4])
	end
	if ip:find("[^%x:]") then return nil end
	local gap = ip:find("::", 1, true)
	local out = {}
	local function append(part)
		if part == "" then return true end
		if part:sub(1, 1) == ":" or part:sub(-1) == ":" or part:find("::", 1, true) then return false end
		for word in part:gmatch("[^:]+") do
			if #word > 4 then return false end
			out[#out + 1] = tonumber(word, 16)
		end
		return true
	end
	if gap then
		if not append(ip:sub(1, gap - 1)) then return nil end
		local nleft = #out
		if not append(ip:sub(gap + 2)) then return nil end
		local zeros = 8 - #out
		if zeros < 1 then return nil end
		for _ = 1, zeros do table.insert(out, nleft + 1, 0) end
	elseif not append(ip) or #out ~= 8 then
		return nil
	end
	return out
end

function M.expand_ipv6(ip)
	local g = groups(unwrap(ip))
	if not g then return nil end
	local out = {}
	for i = 1, 8 do out[i] = string.format("%04x", g[i]) end
	return table.concat(out, ":")
end

local function mapped(g)
	for i = 1, 5 do if g[i] ~= 0 then return nil end end
	if g[6] ~= 65535 then return nil end
	return string.format("%d.%d.%d.%d", math.floor(g[7] / 256), g[7] % 256, math.floor(g[8] / 256), g[8] % 256)
end

local function compressed(g, keep_mapped)
	local v4 = mapped(g)
	if v4 then return keep_mapped and "::ffff:" .. v4 or v4 end
	local start, longest, run = nil, 1, 0
	for i = 1, 8 do
		run = g[i] == 0 and run + 1 or 0
		if run > longest then start, longest = i - run + 1, run end
		g[i] = string.format("%x", g[i])
	end
	if not start then return table.concat(g, ":") end
	return table.concat(g, ":", 1, start - 1) .. "::" .. table.concat(g, ":", start + longest, 8)
end

function M.compress_ipv6(ip)
	local g = groups(unwrap(ip))
	return g and compressed(g, true) or nil
end

-- Conntrack repeats endpoints within and across flows. Bound the cache in
-- the long-running collector, including on networks with high address churn.
local canonical, slots, cursor = {}, {}, 1
function M.normalize_ip(raw)
	if type(raw) ~= "string" then return nil end
	local cached = canonical[raw]
	if cached then return cached end
	local ip = unwrap(raw)
	if not ip then return nil end
	if ip:find(":", 1, true) then
		local g = groups(ip)
		if not g then return nil end
		ip = compressed(g)
	else
		local v4 = ipv4(ip)
		if not v4 then return nil end
		ip = table.concat(v4, ".")
	end
	if #raw <= 96 then
		if slots[cursor] then canonical[slots[cursor]] = nil end
		canonical[raw], slots[cursor] = ip, raw
		cursor = cursor % 1024 + 1
	end
	return ip
end

function M.is_ipv6(ip)
	local addr = unwrap(ip)
	return addr ~= nil and addr:find(":", 1, true) ~= nil and M.normalize_ip(addr) ~= nil
end

function M.is_link_local(ip)
	local addr = M.normalize_ip(ip)
	return addr ~= nil and addr:match("^fe[89ab]%x:") ~= nil
end

return M
