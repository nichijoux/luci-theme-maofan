-- Helpers for the optional real-time connections graph (Lua 5.1).
local iputil = require "iputil"
local M = {}

local function normalize_ip(ip)
	if type(ip) ~= "string" then return nil end
	return iputil.normalize_ip(ip) or ip
end
M.normalize_ip = normalize_ip

local function endpoint(ip, port)
	return { ip = normalize_ip(ip), port = port }
end

-- Parse the original and reply tuple as a single pass over nf_conntrack.
-- Missing byte counters remain nil so callers can expose unknown accounting.
function M.parse_line(line, preserve_addresses)
	if type(line) ~= "string" then return nil end
	local tokens = {}
	for token in line:gmatch("%S+") do tokens[#tokens + 1] = token end
	if #tokens < 6 then return nil end
	local proto = (tokens[3] or ""):lower()
	if #proto == 0 then return nil end
	local timeout = tonumber(tokens[5]) or 0
	local state, index, assured = "", 6, false
	if proto == "tcp" and tokens[index] and not tokens[index]:find("=", 1, true) then
		state, index = tokens[index], index + 1
	end
	for i = index, #tokens do
		if tokens[i] == "[ASSURED]" then assured = true end
	end

	local tuples = {}
	local current
	local function finish()
		if current and current.src and current.dst then
			tuples[#tuples + 1] = current
		end
		current = nil
	end
	for i = index, #tokens do
		local token = tokens[i]
		local eq = token:find("=", 1, true)
		if eq and eq > 1 then
			local key, value = token:sub(1, eq - 1), token:sub(eq + 1)
			if key == "src" then
				if current and current.src and current.dst then finish() end
				current = { src = preserve_addresses and value or normalize_ip(value) }
			elseif current then
				if key == "dst" and not current.dst then current.dst = preserve_addresses and value or normalize_ip(value)
				elseif key == "sport" and current.sport == nil then current.sport = tonumber(value)
				elseif key == "dport" and current.dport == nil then current.dport = tonumber(value)
				elseif key == "bytes" and current.bytes == nil then current.bytes = tonumber(value) end
			end
		end
	end
	finish()
	local original, reply = tuples[1], tuples[2]
	if not original then return nil end
	local key_parts = { proto, original.src or "", tostring(original.sport or ""), original.dst or "", tostring(original.dport or "") }
	if reply then
		key_parts[#key_parts + 1] = reply.src or ""
		key_parts[#key_parts + 1] = tostring(reply.sport or "")
		key_parts[#key_parts + 1] = reply.dst or ""
		key_parts[#key_parts + 1] = tostring(reply.dport or "")
	end
	return {
		proto = proto,
		timeout = timeout,
		state = state,
		assured = assured,
		original = original,
		reply = reply,
		original_bytes = original.bytes,
		reply_bytes = reply and reply.bytes or nil,
		bytes = (original.bytes or 0) + (reply and reply.bytes or 0),
		accounting = original.bytes ~= nil and reply ~= nil and reply.bytes ~= nil,
		key = table.concat(key_parts, "|")
	}
end

local function has_prefix(ip, prefix)
	return ip:sub(1, #prefix) == prefix
end

function M.is_ignored_ip(ip)
	ip = normalize_ip(ip)
	if not ip or #ip == 0 then return true end
	if ip == "0.0.0.0" or ip == "::" or ip == "::1" or has_prefix(ip, "127.") then return true end
	if ip:find(".", 1, true) then
		local a = tonumber(ip:match("^(%d+)") or "-1")
		return a and ((a >= 224 and a <= 239) or ip == "255.255.255.255") or false
	end
	return has_prefix(ip, "ff")
end

function M.is_local_ip(ip, ip_map, router_ips)
	ip = normalize_ip(ip)
	if not ip then return false end
	if (ip_map and (ip_map[ip] or ip_map[ip:lower()])) or (router_ips and router_ips[ip]) then return true end
	if ip:find(".", 1, true) then
		local a, b = ip:match("^(%d+)%.(%d+)%.")
		a, b = tonumber(a), tonumber(b)
		if a == 10 or a == 127 or a == 169 and b == 254 or a == 192 and b == 168
			or a == 172 and b and b >= 16 and b <= 31
			or a == 100 and b and b >= 64 and b <= 127 then return true end
	else
		return has_prefix(ip, "fc") or has_prefix(ip, "fd")
			or ip:match("^fe[89ab][0-9a-f]:") ~= nil or ip == "::1"
	end
	return false
end

function M.target_key(mode, ip, port)
	ip = normalize_ip(ip) or ""
	if mode == "subnet" then
		local a, b, c = ip:match("^(%d+)%.(%d+)%.(%d+)%.")
		if a then return string.format("%s.%s.%s.0/24", a, b, c) end
		return ip
	end
	if mode == "port" and port ~= nil then
		if ip:find(":", 1, true) then return "[" .. ip .. "]:" .. tostring(port) end
		return ip .. ":" .. tostring(port)
	end
	return ip
end

function M.target_label(mode, ip, port)
	return M.target_key(mode, ip, port)
end

-- Return the local/device endpoint and the opposite target endpoint. The
-- original tuple is preferred, while reply endpoints cover NAT/TPROXY flows.
function M.attribute(flow, ip_map, router_ips, fallback_ip)
	local original, reply = flow.original, flow.reply
	local candidates = {
		{ endpoint = original and endpoint(original.src, original.sport), opposite = original and endpoint(original.dst, original.dport), sends_original = true },
		{ endpoint = original and endpoint(original.dst, original.dport), opposite = original and endpoint(original.src, original.sport), sends_original = false },
		{ endpoint = reply and endpoint(reply.dst, reply.dport), opposite = reply and endpoint(reply.src, reply.sport), sends_original = true },
		{ endpoint = reply and endpoint(reply.src, reply.sport), opposite = reply and endpoint(reply.dst, reply.dport), sends_original = false }
	}
	local selected
	for _, candidate in ipairs(candidates) do
		local ip = candidate.endpoint and candidate.endpoint.ip
		local dev = ip and ip_map and (ip_map[ip] or ip_map[ip:lower()])
		local router = ip and router_ips and router_ips[ip]
		if dev or router then
			local other = candidate.opposite and candidate.opposite.ip
			local other_local = other and M.is_local_ip(other, ip_map, router_ips) or false
			local selected_other = selected and selected.candidate.opposite and selected.candidate.opposite.ip
			local selected_other_local = selected_other and M.is_local_ip(selected_other, ip_map, router_ips) or false
			-- Verified clients in a translated reply tuple take precedence over
			-- the router WAN endpoint seen before DNAT/transparent proxying.
			if not selected or (dev and not selected.dev)
				or (not (selected.dev and not dev) and selected_other_local and not other_local) then
				selected = { candidate = candidate, dev = dev, router = not dev and router or false }
			end
		end
	end
	if not selected then
		local src = original and original.src
		local dst = original and original.dst
		local fallback = src or dst or fallback_ip or "unknown"
		selected = { candidate = { endpoint = endpoint(fallback, original and original.sport), opposite = endpoint(dst or fallback, original and original.dport), sends_original = true }, dev = nil, router = false }
	end
	local candidate, dev = selected.candidate, selected.dev
	local owner_ip = candidate.endpoint.ip
	local target = candidate.opposite or endpoint(owner_ip, nil)
	local is_router = selected.router and true or false
	local device_key = is_router and "__router__" or (dev and dev.mac or owner_ip)
	local device_name = is_router and "路由器自身" or (dev and dev.name or owner_ip)
	local device_icon = is_router and "router" or (dev and dev.icon or nil)
	return {
		device_key = device_key,
		device_ip = is_router and (fallback_ip or owner_ip) or owner_ip,
		device_port = candidate.endpoint.port,
		device_mac = dev and dev.mac or nil,
		device_name = device_name,
		device_icon = device_icon,
		is_router = is_router,
		target_ip = target.ip,
		target_port = target.port,
		sends_original = candidate.sends_original,
		target_local = M.is_local_ip(target.ip, ip_map, router_ips)
	}
end

-- Return byte deltas and the measured interval; the caller converts to B/s.
-- A reset in either direction invalidates the whole flow's previous counters.
function M.sample(baselines, key, original, reply, now)
	local prior = baselines[key]
	local seen = type(prior) == "table" and tonumber(prior.seen) or nil
	local elapsed = seen and now > seen and now - seen or 0
	local old_original = type(prior) == "table" and tonumber(prior.original) or nil
	local old_reply = type(prior) == "table" and tonumber(prior.reply) or nil
	local reset = (original ~= nil and old_original and original < old_original)
		or (reply ~= nil and old_reply and reply < old_reply)
	if not ((original ~= nil and old_original) or (reply ~= nil and old_reply)) then elapsed = 0 end
	local original_delta, reply_delta
	if original ~= nil then
		original_delta = elapsed > 0 and old_original and not reset and original - old_original or 0
	end
	if reply ~= nil then
		reply_delta = elapsed > 0 and old_reply and not reset and reply - old_reply or 0
	end
	-- Repeated requests within one clock tick must not discard unsampled bytes.
	if not seen or now ~= seen or reset then
		baselines[key] = { original = original, reply = reply, seen = now }
	end
	return original_delta, reply_delta, elapsed
end

-- Bound even caches produced by older versions. Only this scan's live flows
-- are written back by connections.lua, so vanished flows are evicted promptly.
function M.prune(baselines, now, ttl, maximum)
	ttl, maximum = ttl or 180, maximum or 16384
	local live = {}
	for key, item in pairs(baselines) do
		local seen = type(item) == "table" and tonumber(item.seen) or nil
		if not seen or seen > now or now - seen > ttl then baselines[key] = nil
		else live[#live + 1] = { key = key, seen = seen } end
	end
	if #live > maximum then
		table.sort(live, function(a, b) if a.seen ~= b.seen then return a.seen > b.seen end return a.key < b.key end)
		for i = maximum + 1, #live do baselines[live[i].key] = nil end
	end
	return math.min(#live, maximum)
end

return M
