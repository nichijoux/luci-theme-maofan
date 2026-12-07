-- Shared canonical IP keys and readable IPv6 formatting (Lua 5.1).
local M = {}

local function unwrap(ip)
	if type(ip) ~= "string" then return nil end
	ip = ip:match("^%s*(.-)%s*$")
	if ip:sub(1, 1) == "[" then
		ip = ip:match("^%[([^%]]+)%]$")
		if not ip then return nil end
	end
	return (ip:gsub("%%[^%%]+$", "")):lower()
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
	ip = unwrap(ip)
	if not ip or not ip:find(":", 1, true) then return nil end
	if ip:find(".", 1, true) then
		local prefix, tail = ip:match("^(.*:)([^:]+)$")
		local v4 = ipv4(tail)
		if not v4 then return nil end
		ip = prefix .. string.format("%x:%x", v4[1] * 256 + v4[2], v4[3] * 256 + v4[4])
	end
	if ip:find("[^%x:]") then return nil end
	local left, right = ip:match("^(.-)::(.-)$")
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
	if left then
		if not append(left) then return nil end
		local nleft = #out
		if not append(right) then return nil end
		local zeros = 8 - #out
		if zeros < 1 then return nil end
		for _ = 1, zeros do table.insert(out, nleft + 1, 0) end
	elseif not append(ip) or #out ~= 8 then
		return nil
	end
	return out
end

function M.expand_ipv6(ip)
	local g = groups(ip)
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

local function compress_groups(g)
	local v4 = mapped(g)
	if v4 then return "::ffff:" .. v4 end
	local best_start, best_len, i = nil, 1, 1
	while i <= 8 do
		if g[i] == 0 then
			local start = i
			while i <= 8 and g[i] == 0 do i = i + 1 end
			if i - start > best_len then best_start, best_len = start, i - start end
		else i = i + 1 end
	end
	local words = {}
	for n = 1, 8 do words[n] = string.format("%x", g[n]) end
	if not best_start then return table.concat(words, ":") end
	return table.concat(words, ":", 1, best_start - 1) .. "::" .. table.concat(words, ":", best_start + best_len, 8)
end

function M.compress_ipv6(ip)
	local g = groups(ip)
	return g and compress_groups(g) or nil
end

function M.normalize_ip(ip)
	ip = unwrap(ip)
	if not ip then return nil end
	local v4 = ipv4(ip)
	if v4 then return table.concat(v4, ".") end
	-- Mapped sockets and their native IPv4 conntrack tuples share one key.
	local g = groups(ip)
	if not g then return nil end
	return mapped(g) or compress_groups(g)
end

function M.is_ipv6(ip)
	return groups(ip) ~= nil
end

function M.is_link_local(ip)
	local g = groups(ip)
	return g ~= nil and g[1] >= 0xfe80 and g[1] <= 0xfebf
end

return M
