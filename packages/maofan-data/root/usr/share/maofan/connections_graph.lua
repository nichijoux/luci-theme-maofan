-- Helpers for the optional real-time connections graph (Lua 5.1).
local iputil = require "iputil"
local ct = require "conntrack_accounting"
local M = {}

local function normalize_ip(ip)
	if type(ip) ~= "string" then return nil end
	return iputil.normalize_ip(ip) or ip
end
M.normalize_ip = normalize_ip

local function full_key(key, reply)
	return key .. "|" .. reply.src .. "|" .. (reply.sport or "") .. "|" .. reply.dst .. "|" .. (reply.dport or "")
end

function M.legacy_key(flow)
	if flow.key:sub(-2) == "|=" then return full_key(flow.key:sub(1, -3), flow.reply) end
end

-- Optional scratch tuples are valid only until the next line in the scan.
function M.parse_line(line, preserve_addresses, skip_key, first, second)
	if type(line) ~= "string" then return nil end
	local proto, timeout, start = line:match("^%s*%S+%s+%S+%s+(%S+)%s+%S+%s+(%S+)%s+()")
	if not proto then return nil end
	proto = proto:lower()
	local state = proto == "tcp" and line:match("^([^%s=]+)%s", start) or ""
	local original, reply = ct.tuples(line, preserve_addresses, first, second)
	if not original then return nil end
	local key
	if not skip_key then
		key = full_key(proto, original)
		if reply then
			-- Mark a mirrored reply explicitly so it never aliases a missing or translated one.
			if reply.src == original.dst and reply.dst == original.src and
				reply.sport == original.dport and reply.dport == original.sport then
				key = key .. "|="
			else
				key = full_key(key, reply)
			end
		end
	end
	return {
		proto = proto, timeout = tonumber(timeout) or 0, state = state,
		assured = line:find("%s%[ASSURED%]%f[%s%z]") ~= nil,
		original = original, reply = reply, key = key,
		original_bytes = original.bytes, reply_bytes = reply and reply.bytes,
		bytes = (original.bytes or 0) + (reply and reply.bytes or 0),
		accounting = original.bytes ~= nil and reply ~= nil and reply.bytes ~= nil
	}
end

local function ignored(ip)
	if not ip or ip == "" or ip == "0.0.0.0" or ip == "::" or ip == "::1" then return true end
	if ip:sub(1, 2) == "ff" or ip:sub(1, 4) == "127." or ip == "255.255.255.255" then return true end
	local a = tonumber(ip:match("^(2%d%d)%."))
	return a and a >= 224 and a <= 239 or false
end

function M.is_ignored_ip(ip)
	return ignored(normalize_ip(ip))
end

-- Parsed tuples are already canonical. Inspect a translated address only
-- when it differs from the corresponding original endpoint.
function M.ignored(flow)
	local a, b = flow.original, flow.reply
	return ignored(a.src) or ignored(a.dst) or
		(b and ((b.src ~= a.dst and ignored(b.src)) or (b.dst ~= a.src and ignored(b.dst))))
end

local function internal(ip, ip_map, router_ips)
	if not ip then return false end
	if (ip_map and ip_map[ip]) or (router_ips and router_ips[ip]) then return true end
	if ip:find(".", 1, true) then
		local a, b = ip:match("^(%d+)%.(%d+)%.")
		a, b = tonumber(a), tonumber(b)
		if a == 10 or a == 127 or a == 169 and b == 254 or a == 192 and b == 168
			or a == 172 and b and b >= 16 and b <= 31
			or a == 100 and b and b >= 64 and b <= 127 then return true end
	else
		return ip:match("^f[cd]") ~= nil
			or ip:match("^fe[89ab][0-9a-f]:") ~= nil or ip == "::1"
	end
	return false
end

function M.is_local_ip(ip, ip_map, router_ips)
	return internal(normalize_ip(ip), ip_map, router_ips)
end

function M.target_key(mode, ip, port, canonical)
	if not canonical then ip = normalize_ip(ip) or "" end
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

M.target_label = M.target_key

-- Prefer a verified client to a router, then an external peer to a local
-- peer. Keep the original initiator on ties, including client-to-client flows.
function M.attribute(flow, ip_map, router_ips, fallback_ip)
	local original, reply = flow.original, flow.reply
	local owner, port, target, peer_port, dev, sends, target_local
	local rank = 0
	local function consider(ip, src_port, peer, dst_port, outbound)
		local client = ip_map and ip_map[ip]
		if not client and not (router_ips and router_ips[ip]) then return end
		local score = client and 3 or 1
		if score + 1 <= rank then return end
		local is_local = internal(peer, ip_map, router_ips)
		if not is_local then score = score + 1 end
		if score <= rank then return end
		rank, owner, port, target, peer_port = score, ip, src_port, peer, dst_port
		dev, sends, target_local = client, outbound, is_local
	end
	consider(original.src, original.sport, original.dst, original.dport, true)
	if rank < 4 then consider(original.dst, original.dport, original.src, original.sport, false) end
	if reply and rank < 4 then
		consider(reply.dst, reply.dport, reply.src, reply.sport, true)
		consider(reply.src, reply.sport, reply.dst, reply.dport, false)
	end
	if not owner then
		owner, port, sends = original.src or fallback_ip or "unknown", original.sport, true
		target, peer_port = original.dst or owner, original.dport
		target_local = internal(target, ip_map, router_ips)
	end
	local router = rank > 0 and not dev
	return {
		device_key = router and "__router__" or (dev and dev.mac or owner),
		device_ip = router and (fallback_ip or owner) or owner,
		device_port = port, device_mac = dev and dev.mac,
		device_name = router and "路由器自身" or (dev and dev.name or owner),
		device_icon = router and "router" or (dev and dev.icon),
		is_router = router, target_ip = target, target_port = peer_port,
		sends_original = sends, target_local = target_local
	}
end

-- Cache values are "time:sent:received". Accept the original object form too.
local function timestamp(item)
	if type(item) == "table" then return tonumber(item.seen) end
	if type(item) == "string" then return tonumber(item:match("^(%d+):")) end
end

-- A missing direction is an empty field. Keep large integers out of Lua
-- 5.1's implicit conversion to exponential notation.
local function bytes(n)
	if not n then return "" end
	return n < 1e14 and n or string.format("%.0f", n)
end

function M.sample(baselines, key, original, reply, now)
	local prior, seen, a, b = baselines[key]
	if type(prior) == "string" then
		seen, a, b = prior:match("^(%d+):(%d*):(%d*)$")
	elseif type(prior) == "table" then
		seen, a, b = prior.seen, prior.original, prior.reply
	end
	seen, a, b = tonumber(seen), tonumber(a), tonumber(b)
	local reset = (original and a and original < a) or (reply and b and reply < b)
	local elapsed = seen and ((original and a) or (reply and b)) and now > seen and now - seen or 0
	-- Requests in the same clock tick must not discard unsampled bytes.
	if now ~= seen or reset then baselines[key] = now .. ":" .. bytes(original) .. ":" .. bytes(reply) end
	if elapsed == 0 or reset then a, b = nil, nil end
	return original and (a and original - a or 0), reply and (b and reply - b or 0), elapsed
end

-- Bound even caches produced by older versions. Only this scan's live flows
-- are written back by connections.lua, so vanished flows are evicted promptly.
function M.prune(baselines, now, ttl, maximum)
	ttl, maximum = ttl or 180, maximum or 16384
	local count = 0
	for key, item in pairs(baselines) do
		local seen = timestamp(item)
		if type(key) ~= "string" or not seen or seen > now or now - seen > ttl then baselines[key] = nil
		else count = count + 1 end
	end
	if count <= maximum then return count end
	local keys = {}
	for key in pairs(baselines) do keys[#keys + 1] = key end
	table.sort(keys, function(a, b)
		local ta, tb = timestamp(baselines[a]), timestamp(baselines[b])
		if ta ~= tb then return ta > tb end
		return a < b
	end)
	for i = maximum + 1, count do baselines[keys[i]] = nil end
	return maximum
end

return M
