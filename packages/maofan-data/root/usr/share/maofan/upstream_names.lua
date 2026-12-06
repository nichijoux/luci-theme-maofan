#!/usr/bin/lua
-- Upstream DHCP/DNS (PTR) and LAN (mDNS / NetBIOS) client hostname resolver for bypass routers (Lua 5.1).
local _dir = (type(arg) == "table" and type(arg[0]) == "string" and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local M = {}

M.CACHE_PATH = "/tmp/maofan-upstream-names.json"
M.LOCK_PATH = "/tmp/maofan-names.lock"
M.HIT_TTL = 300
M.MISS_TTL = 60
M.STALE_GRACE = 3600
M.MAX_BATCH = 64
M.MAX_ENTRIES = 256

local PLACEHOLDERS = {
	[""] = true,
	["*"] = true,
	["?"] = true,
	["-"] = true,
	unknown = true,
	localhost = true,
	["_gateway"] = true,
	["gateway.local"] = true,
	["broadcasthost"] = true
}

local LOCAL_SUFFIXES = {
	".home.arpa",
	".localdomain",
	".internal",
	".router",
	".local",
	".home",
	".corp",
	".arpa",
	".lan"
}

local function u16_be(n)
	n = n % 65536
	return string.char(math.floor(n / 256), n % 256)
end

local function read_u16(s, pos)
	local a, b = s:byte(pos, pos + 1)
	if not a or not b then return nil end
	return a * 256 + b
end

function M.is_ipv4(ip)
	if type(ip) ~= "string" then return false end
	local a, b, c, d = ip:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
	if not a then return false end
	for _, tok in ipairs({ a, b, c, d }) do
		local n = tonumber(tok)
		if not n or n < 0 or n > 255 or tostring(n) ~= tok then
			return false
		end
	end
	return true
end

function M.is_private_ipv4(ip)
	if not M.is_ipv4(ip) then return false end
	local a, b = ip:match("^(%d+)%.(%d+)%.")
	a, b = tonumber(a), tonumber(b)
	if a == 10 then return true end
	if a == 172 and b >= 16 and b <= 31 then return true end
	if a == 192 and b == 168 then return true end
	if a == 100 and b >= 64 and b <= 127 then return true end
	if a == 169 and b == 254 then return true end
	return false
end

function M.parse_server_addr(raw)
	if type(raw) ~= "string" then return nil end
	local s = common.trim(raw)
	if #s == 0 then return nil end
	local ip, port_str = s:match("^([%d%.]+):(%d+)$")
	local port = 53
	if ip then
		port = tonumber(port_str)
		if not port or port < 1 or port > 65535 or tostring(port) ~= port_str then
			return nil
		end
	else
		ip = s
	end
	if not M.is_ipv4(ip) then return nil end
	return ip, port
end

local function normalize_mac_compact(s)
	return tostring(s or ""):lower():gsub("[:%-]", "")
end

function M.is_placeholder_name(name, mac, ip)
	if type(name) ~= "string" then return true end
	local s = common.trim(name)
	if #s == 0 then return true end
	local low = s:lower()
	if PLACEHOLDERS[low] then return true end
	if M.is_ipv4(s) then return true end
	if low:match("^%x%x[:-]%x%x[:-]%x%x[:-]%x%x[:-]%x%x[:-]%x%x$") then return true end
	if type(ip) == "string" and #ip > 0 and low == ip:lower() then return true end
	if type(mac) == "string" and #mac > 0 then
		if low == mac:lower() or normalize_mac_compact(low) == normalize_mac_compact(mac) then
			return true
		end
	end
	return false
end

function M.clean_hostname(raw, mac, ip)
	if type(raw) ~= "string" then return nil end
	local s = common.trim(raw):gsub("%.+$", "")
	if #s == 0 then return nil end
	local low = s:lower()
	for _, suf in ipairs(LOCAL_SUFFIXES) do
		local slen = #suf
		if #s > slen and low:sub(-slen) == suf then
			s = s:sub(1, #s - slen)
			low = s:lower()
			break
		end
	end
	s = common.clean_name(s)
	if M.is_placeholder_name(s, mac, ip) then
		return nil
	end
	return s
end

function M.pick_best_name(mac, ip, ...)
	local n = select("#", ...)
	for i = 1, n do
		local cand = select(i, ...)
		if type(cand) == "string" then
			local cleaned = common.clean_name(cand)
			if not M.is_placeholder_name(cleaned, mac, ip) then
				return cleaned
			end
		end
	end
	return nil
end

function M.reverse_ipv4_ptr(ip)
	if not M.is_ipv4(ip) then return nil end
	local a, b, c, d = ip:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
	return d .. "." .. c .. "." .. b .. "." .. a .. ".in-addr.arpa"
end

local function encode_dns_name(domain)
	local parts = {}
	for label in domain:gmatch("[^%.]+") do
		if #label == 0 or #label > 63 then return nil end
		parts[#parts + 1] = string.char(#label) .. label
	end
	parts[#parts + 1] = "\0"
	return table.concat(parts)
end

function M.build_ptr_query(txid, ip, mdns)
	local qname = M.reverse_ipv4_ptr(ip)
	if not qname then return nil end
	local wire = encode_dns_name(qname)
	if not wire then return nil end
	local flags = mdns and "\0\0" or "\1\0"
	local qclass = mdns and "\128\1" or "\0\1"
	return u16_be(txid or 1) .. flags .. "\0\1\0\0\0\0\0\0" .. wire .. "\0\12" .. qclass
end

function M.decode_dns_name(packet, offset, depth)
	if type(packet) ~= "string" then return nil end
	depth = depth or 0
	if depth > 16 then return nil end
	local len = #packet
	local labels = {}
	local pos = offset
	local jumped = false
	local next_pos = nil
	local steps = 0

	while pos <= len do
		steps = steps + 1
		if steps > 128 then return nil end
		local b = packet:byte(pos)
		if not b then return nil end
		if b == 0 then
			if not jumped then next_pos = pos + 1 end
			return table.concat(labels, "."), next_pos
		elseif b >= 192 then
			local b2 = packet:byte(pos + 1)
			if not b2 then return nil end
			local ptr = (b - 192) * 256 + b2 + 1
			if ptr < 1 or ptr > len or ptr == pos then return nil end
			if not jumped then next_pos = pos + 2 end
			jumped = true
			local target = M.decode_dns_name(packet, ptr, depth + 1)
			if not target then return nil end
			if #target > 0 then labels[#labels + 1] = target end
			return table.concat(labels, "."), next_pos
		elseif b < 64 then
			if pos + b > len then return nil end
			labels[#labels + 1] = packet:sub(pos + 1, pos + b)
			pos = pos + 1 + b
		else
			return nil
		end
	end
	return nil
end

function M.parse_ptr_response(packet, expected_txid)
	if type(packet) ~= "string" or #packet < 12 then return nil end
	local txid = read_u16(packet, 1)
	if expected_txid ~= nil and txid ~= expected_txid then return nil end
	local f1, f2 = packet:byte(3, 4)
	if not f1 or not f2 then return nil end
	local qr = math.floor(f1 / 128) % 2
	local rcode = f2 % 16
	if qr ~= 1 or rcode ~= 0 then return nil end
	local qdcount = read_u16(packet, 5) or 0
	local ancount = read_u16(packet, 7) or 0
	if ancount == 0 then return nil end

	local pos = 13
	for _ = 1, qdcount do
		local _, nxt = M.decode_dns_name(packet, pos, 0)
		if not nxt or nxt + 3 > #packet then return nil end
		pos = nxt + 4
	end

	for _ = 1, ancount do
		local _, nxt = M.decode_dns_name(packet, pos, 0)
		if not nxt or nxt + 9 > #packet then return nil end
		local rtype = read_u16(packet, nxt)
		local rdlen = read_u16(packet, nxt + 8)
		local rdata_pos = nxt + 10
		if not rdlen or rdata_pos + rdlen - 1 > #packet then return nil end
		if rtype == 12 then
			local target = M.decode_dns_name(packet, rdata_pos, 0)
			if target and #target > 0 then
				return target, txid
			end
		end
		pos = rdata_pos + rdlen
	end
	return nil
end

function M.build_nbstat_query(txid)
	local encoded_star = "\32CK" .. string.rep("A", 30) .. "\0"
	return u16_be(txid or 1) .. "\0\0\0\1\0\0\0\0\0\0" .. encoded_star .. "\0\33\0\1"
end

function M.parse_nbstat_response(packet, expected_txid)
	if type(packet) ~= "string" or #packet < 12 then return nil end
	local txid = read_u16(packet, 1)
	if expected_txid ~= nil and txid ~= expected_txid then return nil end
	local f1, f2 = packet:byte(3, 4)
	if not f1 or not f2 then return nil end
	local qr = math.floor(f1 / 128) % 2
	local rcode = f2 % 16
	if qr ~= 1 or rcode ~= 0 then return nil end
	local qdcount = read_u16(packet, 5) or 0
	local ancount = read_u16(packet, 7) or 0
	if ancount == 0 then return nil end

	local pos = 13
	for _ = 1, qdcount do
		local _, nxt = M.decode_dns_name(packet, pos, 0)
		if not nxt or nxt + 3 > #packet then return nil end
		pos = nxt + 4
	end

	for _ = 1, ancount do
		local _, nxt = M.decode_dns_name(packet, pos, 0)
		if not nxt or nxt + 9 > #packet then return nil end
		local rtype = read_u16(packet, nxt)
		local rdlen = read_u16(packet, nxt + 8)
		local rdata_pos = nxt + 10
		if not rdlen or rdata_pos + rdlen - 1 > #packet then return nil end
		if rtype == 33 and rdlen >= 1 then
			local count = packet:byte(rdata_pos) or 0
			local fallback = nil
			local cur = rdata_pos + 1
			local limit = rdata_pos + rdlen - 1
			for _ = 1, count do
				if cur + 17 > limit then break end
				local raw_name = packet:sub(cur, cur + 14)
				local suffix = packet:byte(cur + 15)
				local flags_hi = packet:byte(cur + 16) or 0
				local is_group = (math.floor(flags_hi / 128) % 2) == 1
				if not is_group and (suffix == 0 or suffix == 32) then
					local name = common.trim(raw_name:gsub("[%z%s]+$", ""))
					if #name > 0 and not name:find("__MSBROWSE__", 1, true) then
						if suffix == 0 then
							return name, txid
						elseif not fallback then
							fallback = name
						end
					end
				end
				cur = cur + 18
			end
			if fallback then return fallback, txid end
		end
		pos = rdata_pos + rdlen
	end
	return nil
end

function M.discover_context(cfg, wan_info, lan, lan_self_ip)
	local enabled = ((cfg and cfg:get("maofan", "main", "upstream_names")) or "1") ~= "0"
	local raw_dns = common.trim(tostring((cfg and cfg:get("maofan", "main", "upstream_dns")) or ""))
	local lan_dhcp_ignored = false
	if cfg then
		local ig = common.trim(tostring(cfg:get("dhcp", "lan", "ignore") or ""))
		if ig == "1" then lan_dhcp_ignored = true end
	end

	local is_bypass = (type(wan_info) == "table" and (wan_info.bypass == true or wan_info.role == "lan")) and true or false
	local servers = {}
	local seen = {}
	local function add_server(ip, port, allow_public)
		if not ip or not M.is_ipv4(ip) then return end
		if ip == lan_self_ip or ip:sub(1, 4) == "127." then return end
		if not allow_public and not M.is_private_ipv4(ip) then return end
		local key = ip .. ":" .. tostring(port or 53)
		if not seen[key] then
			seen[key] = true
			servers[#servers + 1] = { ip = ip, port = port or 53 }
		end
	end

	local cfg_ip, cfg_port = M.parse_server_addr(raw_dns)
	if cfg_ip then
		add_server(cfg_ip, cfg_port, true)
	end

	if is_bypass or lan_dhcp_ignored or cfg_ip then
		local gw = nil
		if type(wan_info) == "table" and type(wan_info.primary) == "table" and (wan_info.bypass or wan_info.role == "lan") then
			gw = wan_info.primary.gateway
		end
		if not gw and type(lan) == "table" and type(lan.route) == "table" then
			for _, r in ipairs(lan.route) do
				if type(r) == "table" and r.target == "0.0.0.0" and r.mask == 0 and type(r.nexthop) == "string" then
					gw = r.nexthop
					break
				end
			end
		end
		if gw then add_server(gw, 53, false) end

		if type(lan) == "table" and type(lan["dns-server"]) == "table" then
			for _, d in ipairs(lan["dns-server"]) do
				add_server(d, 53, false)
			end
		end
		if type(wan_info) == "table" and type(wan_info.primary) == "table" and (wan_info.bypass or wan_info.role == "lan") then
			for _, d in ipairs(wan_info.primary.dns or {}) do
				add_server(d, 53, false)
			end
		end
	end

	local sig_parts = {}
	for _, s in ipairs(servers) do
		sig_parts[#sig_parts + 1] = s.ip .. ":" .. tostring(s.port)
	end

	local active = enabled and (is_bypass or lan_dhcp_ignored or cfg_ip ~= nil)
	return {
		enabled = enabled,
		active = active,
		bypass = is_bypass,
		lan_dhcp_ignored = lan_dhcp_ignored,
		configured_server = raw_dns,
		primary_server = servers[1] and (servers[1].port == 53 and servers[1].ip or (servers[1].ip .. ":" .. tostring(servers[1].port))) or nil,
		servers = servers,
		servers_sig = table.concat(sig_parts, ",")
	}
end

local function make_nixio_transport()
	local nixio = common.nixio
	if not nixio or not nixio.socket or not nixio.poll then
		return nil
	end
	local sock = nixio.socket("inet", "dgram")
	if not sock then return nil end
	pcall(function() sock:setblocking(false) end)
	local poll_in = nixio.poll_flags and nixio.poll_flags("in") or 1
	return {
		send = function(data, ip, port)
			local ok = pcall(function() sock:sendto(data, ip, port) end)
			return ok
		end,
		recv = function(timeout_ms)
			local fds = { { fd = sock, events = poll_in } }
			local ok, ready = pcall(nixio.poll, fds, timeout_ms)
			if not ok or not ready or ready <= 0 then
				return nil
			end
			local ok2, data, from_ip, from_port = pcall(function() return sock:recvfrom(1500) end)
			if not ok2 or type(data) ~= "string" or #data == 0 then
				return nil
			end
			return data, from_ip, from_port
		end,
		close = function()
			pcall(function() sock:close() end)
		end
	}
end

local function drain_responses(tr, pending, on_packet, budget_ms)
	local remaining = budget_ms
	local step = 40
	local pending_count = 0
	for _ in pairs(pending) do pending_count = pending_count + 1 end
	while pending_count > 0 and remaining > 0 do
		local wait_ms = remaining < step and remaining or step
		local data, from_ip, from_port = tr.recv(wait_ms)
		if data then
			local matched = on_packet(data, from_ip, from_port)
			if matched then
				pending_count = pending_count - matched
			end
		else
			remaining = remaining - wait_ms
		end
	end
end

function M.probe_ips(ips, servers, opts)
	opts = opts or {}
	local results = {}
	if type(ips) ~= "table" or #ips == 0 then return results end
	local tr = opts.transport or make_nixio_transport()
	if not tr then return results end

	local ptr_budget = opts.ptr_timeout_ms or 240
	local lan_budget = opts.lan_timeout_ms or 220
	local tx_seq = ((opts.seed or os.time()) % 30000) + 1000
	local function next_txid()
		tx_seq = (tx_seq % 60000) + 1
		return tx_seq
	end

	local unresolved = {}
	for _, ip in ipairs(ips) do
		if M.is_private_ipv4(ip) then
			unresolved[ip] = true
		end
	end

	-- Phase 1: Query upstream DHCP/DNS server(s) via reverse DNS PTR.
	local max_servers = math.min(#(servers or {}), 2)
	for si = 1, max_servers do
		local srv = servers[si]
		local pending = {}
		local any_sent = false
		for ip in pairs(unresolved) do
			local txid = next_txid()
			local pkt = M.build_ptr_query(txid, ip, false)
			if pkt and tr.send(pkt, srv.ip, srv.port or 53) then
				pending[txid] = ip
				any_sent = true
			end
		end
		if any_sent then
			drain_responses(tr, pending, function(data)
				local rx_txid = read_u16(data, 1)
				local ip = rx_txid and pending[rx_txid] or nil
				if ip then
					pending[rx_txid] = nil
					local target = M.parse_ptr_response(data, rx_txid)
					local cleaned = target and M.clean_hostname(target, nil, ip) or nil
					if cleaned then
						results[ip] = { name = cleaned, source = "ptr", server = srv.ip }
						unresolved[ip] = nil
					end
					return 1
				end
				return 0
			end, ptr_budget)
		end
		if not next(unresolved) then break end
	end

	-- Phase 2: Direct LAN fallback (unicast mDNS PTR :5353 + NetBIOS NBSTAT :137).
	if next(unresolved) and opts.lan_fallback ~= false then
		local pending = {}
		local any_sent = false
		for ip in pairs(unresolved) do
			local mdns_tx = next_txid()
			local mpkt = M.build_ptr_query(mdns_tx, ip, true)
			if mpkt and tr.send(mpkt, ip, 5353) then
				pending[mdns_tx] = { ip = ip, kind = "mdns" }
				any_sent = true
			end
			local nb_tx = next_txid()
			local npkt = M.build_nbstat_query(nb_tx)
			if npkt and tr.send(npkt, ip, 137) then
				pending[nb_tx] = { ip = ip, kind = "nbns" }
				any_sent = true
			end
		end
		if any_sent then
			drain_responses(tr, pending, function(data, from_ip)
				local rx_txid = read_u16(data, 1)
				local meta = rx_txid and pending[rx_txid] or nil
				if meta then
					pending[rx_txid] = nil
					local raw_name = nil
					if meta.kind == "mdns" then
						raw_name = M.parse_ptr_response(data, rx_txid)
					else
						raw_name = M.parse_nbstat_response(data, rx_txid)
					end
					local cleaned = M.clean_hostname(raw_name, nil, meta.ip)
					if cleaned and (not results[meta.ip] or meta.kind == "mdns") then
						results[meta.ip] = { name = cleaned, source = meta.kind }
						unresolved[meta.ip] = nil
					end
					return 1
				end
				-- Some mDNS responders reply with txid=0 and source IP matching the client.
				if rx_txid == 0 and from_ip and unresolved[from_ip] then
					local raw_name = M.parse_ptr_response(data, 0)
					local cleaned = M.clean_hostname(raw_name, nil, from_ip)
					if cleaned then
						results[from_ip] = { name = cleaned, source = "mdns" }
						unresolved[from_ip] = nil
						for k, v in pairs(pending) do
							if v.ip == from_ip and v.kind == "mdns" then
								pending[k] = nil
								return 1
							end
						end
					end
				end
				return 0
			end, lan_budget)
		end
	end

	if tr.close then tr.close() end
	return results
end

function M.read_cache(cache_path)
	local raw = common.readfile(cache_path or M.CACHE_PATH)
	local parsed = raw and common.json_parse(raw) or nil
	if type(parsed) ~= "table" then
		return { updated = 0, servers_sig = "", by_ip = {}, by_mac = {} }
	end
	return {
		updated = tonumber(parsed.updated) or 0,
		servers_sig = tostring(parsed.servers_sig or ""),
		by_ip = type(parsed.by_ip) == "table" and parsed.by_ip or {},
		by_mac = type(parsed.by_mac) == "table" and parsed.by_mac or {}
	}
end

function M.lookup_cached(cache, mac, ip, now)
	if type(cache) ~= "table" then return nil, nil end
	now = now or os.time()
	local ip_entry = ip and cache.by_ip and cache.by_ip[ip] or nil
	if type(ip_entry) == "table" and type(ip_entry.name) == "string" and #ip_entry.name > 0 then
		local ts = tonumber(ip_entry.ts) or 0
		if (now - ts) <= M.STALE_GRACE and (not ip_entry.mac or not mac or ip_entry.mac == mac) then
			if not M.is_placeholder_name(ip_entry.name, mac, ip) then
				return ip_entry.name, ip_entry.source
			end
		end
	end
	local mac_entry = mac and cache.by_mac and cache.by_mac[mac] or nil
	if type(mac_entry) == "table" and type(mac_entry.name) == "string" and #mac_entry.name > 0 then
		local ts = tonumber(mac_entry.ts) or 0
		if (now - ts) <= (M.STALE_GRACE * 24) and not M.is_placeholder_name(mac_entry.name, mac, ip) then
			return mac_entry.name, mac_entry.source
		end
	end
	return nil, nil
end

function M.has_pending_clients(clients_list, cache, ctx, now)
	if type(ctx) ~= "table" or not ctx.active then return false end
	now = now or os.time()
	cache = cache or { servers_sig = "", by_ip = {} }
	local sig_changed = (cache.servers_sig ~= (ctx.servers_sig or ""))
	for _, item in ipairs(clients_list or {}) do
		local ip = item.ip
		local mac = item.mac
		if not item.has_local_name and M.is_private_ipv4(ip) then
			local e = cache.by_ip and cache.by_ip[ip] or nil
			if sig_changed or type(e) ~= "table" then
				return true
			end
			local age = now - (tonumber(e.ts) or 0)
			if e.mac and mac and e.mac ~= mac then
				return true
			end
			if e.name then
				if age >= M.HIT_TTL then return true end
			else
				if age >= M.MISS_TTL then return true end
			end
		end
	end
	return false
end

local function prune_map(map, max_entries)
	local keys = {}
	for k in pairs(map) do keys[#keys + 1] = k end
	if #keys <= max_entries then return end
	table.sort(keys, function(a, b)
		local ta = (type(map[a]) == "table" and tonumber(map[a].ts)) or 0
		local tb = (type(map[b]) == "table" and tonumber(map[b].ts)) or 0
		return ta > tb
	end)
	for i = max_entries + 1, #keys do
		map[keys[i]] = nil
	end
end

function M.refresh(clients_list, ctx, opts)
	opts = opts or {}
	local cache_path = opts.cache_path or M.CACHE_PATH
	local now = opts.now or os.time()
	local cache = M.read_cache(cache_path)
	if type(ctx) ~= "table" or not ctx.active then
		return cache, false
	end

	local sig_changed = (cache.servers_sig ~= (ctx.servers_sig or ""))
	local need_ips = {}
	local ip_to_mac = {}
	local seen_ip = {}

	for _, item in ipairs(clients_list or {}) do
		local ip = item.ip
		local mac = item.mac
		if not item.has_local_name and M.is_private_ipv4(ip) and not seen_ip[ip] then
			seen_ip[ip] = true
			ip_to_mac[ip] = mac
			local e = cache.by_ip[ip]
			local need = false
			if sig_changed or type(e) ~= "table" then
				need = true
			else
				local age = now - (tonumber(e.ts) or 0)
				if e.mac and mac and e.mac ~= mac then
					need = true
				elseif e.name then
					if age >= M.HIT_TTL then need = true end
				else
					if age >= M.MISS_TTL then need = true end
				end
			end
			if need and #need_ips < (opts.max_batch or M.MAX_BATCH) then
				need_ips[#need_ips + 1] = ip
			end
		end
	end

	if #need_ips == 0 then
		return cache, false
	end

	local probed = M.probe_ips(need_ips, ctx.servers, opts)
	for _, ip in ipairs(need_ips) do
		local mac = ip_to_mac[ip]
		local hit = probed[ip]
		if hit and hit.name then
			local cleaned = M.clean_hostname(hit.name, mac, ip)
			if cleaned then
				cache.by_ip[ip] = common.obj({
					name = cleaned,
					source = hit.source,
					server = hit.server,
					mac = mac,
					ts = now
				})
				if mac then
					cache.by_mac[mac] = common.obj({
						name = cleaned,
						source = hit.source,
						ip = ip,
						ts = now
					})
				end
			else
				cache.by_ip[ip] = common.obj({ mac = mac, ts = now })
			end
		else
			local prev = cache.by_ip[ip]
			if type(prev) == "table" and prev.name and (not prev.mac or prev.mac == mac) and (now - (tonumber(prev.ts) or 0)) <= M.STALE_GRACE then
				prev.ts = now - M.HIT_TTL + M.MISS_TTL
			else
				cache.by_ip[ip] = common.obj({ mac = mac, ts = now })
			end
		end
	end

	prune_map(cache.by_ip, M.MAX_ENTRIES)
	prune_map(cache.by_mac, M.MAX_ENTRIES)
	cache.updated = now
	cache.servers_sig = ctx.servers_sig or ""

	local payload = common.obj({
		updated = cache.updated,
		servers_sig = cache.servers_sig,
		by_ip = common.obj(cache.by_ip),
		by_mac = common.obj(cache.by_mac)
	})
	local pid = common.nixio and common.nixio.getpid() or "1"
	common.writefile_atomic(cache_path, cache_path .. "." .. tostring(pid) .. ".new", common.json_encode(payload))
	return cache, true
end

function M.run_cli()
	local wan_mod = require "wan"
	local clients_mod = require "clients"
	local bus = common.ubus_connect()
	local cfg = common.uci_cursor()
	local function call(obj, method, args)
		return common.ubus_call(bus, obj, method, args)
	end
	local wan_info = wan_mod.discover_wans(cfg, call)
	local lan = wan_info.by_name["lan"] or call("network.interface.lan", "status")
	local lan_self_ip = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil
	local ctx = M.discover_context(cfg, wan_info, lan, lan_self_ip)
	if ctx.active then
		local hints = call("luci-rpc", "getHostHints")
		local names = {}
		for mac, v in pairs(hints or {}) do
			names[tostring(mac):lower()] = v
		end
		local neigh = clients_mod.neighbors(lan.l3_device)
		local list = {}
		for mac, entry in pairs(neigh or {}) do
			local ip = entry.ip
			if ip and ip ~= lan_self_ip then
				local local_name = M.pick_best_name(mac, ip, names[mac] and names[mac].name)
				list[#list + 1] = { mac = mac, ip = ip, has_local_name = (local_name ~= nil) }
			end
		end
		M.refresh(list, ctx)
	end
	if bus and bus.close then pcall(bus.close, bus) end
end

if (...) == nil and type(arg) == "table" and type(arg[0]) == "string" and arg[0]:match("upstream_names%.lua$") then
	M.run_cli()
end

return M
