-- MaoFan conntrack per-flow delta accounting (Lua 5.1)
local iputil = require "iputil"
local M = {}

local MISSING_FLOW_TTL = 120
local MAX_MISSING_FLOWS = 4096

local normalize_ip = iputil.normalize_ip

local function is_non_routable_proxy_ip(ip)
	if not ip or #ip == 0 then return true end
	if ip == "0.0.0.0" or ip == "::" or ip == "::1" then return true end
	if ip:sub(1, 4) == "127." or iputil.is_link_local(ip) then return true end
	return false
end

local function parse_ss_endpoint(tok)
	if type(tok) ~= "string" then return nil, nil end
	local host, port = tok:match("^%[([^%]]+)%]:(%d+)$")
	if not host then
		host, port = tok:match("^(.+):(%d+)$")
	end
	if not host or not port then return nil, nil end
	return normalize_ip(host), port
end

-- Prefer the kernel's common TCP/UDP layout. The token fallback also covers
-- missing counters, non-port protocols and optional fields between tuples.
local tuple = "src=(%S+) dst=(%S+) sport=(%d+) dport=(%d+) packets=%d+ bytes=(%d+)"
local pair = tuple .. "[^=]-" .. tuple
local function parse_tuples(line, original, reply)
	local s, d, sp, dp, a, rs, rd, rsp, rdp, b = line:match(pair)
	if s then
		original.src, original.dst, original.sport, original.dport, original.bytes = s, d, tonumber(sp), tonumber(dp), tonumber(a)
		reply.src, reply.dst, reply.sport, reply.dport, reply.bytes = rs, rd, tonumber(rsp), tonumber(rdp), tonumber(b)
		return original, reply
	end
	local current
	for field, value in line:gmatch("%s(%w+)=(%S+)") do
		if field == "src" then
			if current and current.dst then
				if current == reply then break end
				current = reply
			else current = current or original end
			current.src, current.dst, current.sport, current.dport, current.bytes = value, nil, nil, nil, nil
		elseif current and not current[field] then
			if field == "dst" then current.dst = value
			elseif field == "sport" or field == "dport" or field == "bytes" then current[field] = tonumber(value) end
		end
	end
	if current and original.dst then return original, current == reply and reply.dst and reply or nil end
end

function M.tuples(line, raw, original, reply)
	local o, r = parse_tuples(line, original or {}, reply or {})
	if not o or raw then return o, r end
	local src, dst = o.src, o.dst
	o.src, o.dst = normalize_ip(src) or src, normalize_ip(dst) or dst
	if r then
		r.src = r.src == dst and o.dst or normalize_ip(r.src) or r.src
		r.dst = r.dst == src and o.src or normalize_ip(r.dst) or r.dst
	end
	return o, r
end

-- Counts-only readers also work when the kernel omits the packet counters.
local endpoints = "^src=(%S+)%s+dst=(%S+)"
function M.conntrack_endpoints(line)
	if type(line) ~= "string" then return nil end
	-- Find the tuple boundaries literally. A non-greedy wildcard between
	-- the two patterns otherwise walks the whole packet/byte section.
	local first = line:find("src=", 1, true)
	if not first then return nil end
	local s, d = line:match(endpoints, first)
	local second = line:find("src=", first + 4, true)
	local src, dst = normalize_ip(s), normalize_ip(d)
	if not second then return src, dst end
	local rs, rd = line:match(endpoints, second)
	return src, dst, rs == d and dst or normalize_ip(rs), rd == s and src or normalize_ip(rd)
end

-- Only one side may own a flow. A proxy may expose its client exclusively
-- in the reply tuple. Reuse the parsed tuples from the collector when present.
function M.parse_conntrack_line(line, clients, router, o, r, flow)
	if type(line) ~= "string" or not clients then return nil end
	local scanning = type(o) == "table"
	if not scanning then o, r = M.tuples(line) end
	if not r or not o.bytes or not r.bytes then return nil end
	local src, dst, rs, rd = clients[o.src], clients[o.dst], clients[r.src], clients[r.dst]
	if router then
		if router[o.src] then src = nil end
		if router[o.dst] then dst = nil end
		if router[r.src] then rs = nil end
		if router[r.dst] then rd = nil end
	end
	local sender, receiver = src or rd, dst or rs
	if (sender and receiver) or (src and rd and src ~= rd) or (dst and rs and dst ~= rs) then return nil end
	local mac = sender or receiver
	if not mac then return nil end
	local proto = line:match("^%s*%S+%s+%S+%s+(%S+)")
	if not proto then return nil end
	local tcp_key
	if proto == "tcp" then
		local t = (src or dst) and o or r
		if t.sport and t.dport then
			if dst or (rd and not src) then
				tcp_key = "tcp|" .. t.dst .. ":" .. t.dport .. "|" .. t.src .. ":" .. t.sport
			else
				tcp_key = "tcp|" .. t.src .. ":" .. t.sport .. "|" .. t.dst .. ":" .. t.dport
			end
		end
	end
	-- The collector and ss share a client-first TCP identity. Standalone
	-- callers still receive the complete tuple, including translations.
	local key = (scanning and tcp_key) or proto .. "|" .. o.src .. ":" .. (o.sport or "") .. "|" .. o.dst .. ":" .. (o.dport or "") .. "|" ..
		r.src .. ":" .. (r.sport or "") .. "|" .. r.dst .. ":" .. (r.dport or "")
	flow = flow or {}
	flow.mac, flow.key, flow.tcp_key = mac, key, tcp_key
	flow.rx, flow.tx = sender and r.bytes or o.bytes, sender and o.bytes or r.bytes
	return flow
end

-- Parse `ss -tin state established` output for TPROXY / eBPF transparent TCP
-- sockets where local_ip is the spoofed remote endpoint and peer_ip is a LAN
-- client. Kernel tcp_info bytes_sent/bytes_acked directly reflects client download.
function M.parse_ss_tproxy(raw_out, clients_by_ip, router_ips)
	local out = {}
	if type(raw_out) ~= "string" or #raw_out == 0 or type(clients_by_ip) ~= "table" then
		return out
	end
	local cur = nil
	for line in (raw_out .. "\n"):gmatch("([^\r\n]*)\n") do
		if #line > 0 then
			if line:match("^%s") then
				if cur then
					local sent = tonumber(line:match("bytes_sent:(%d+)"))
						or tonumber(line:match("bytes_acked:(%d+)"))
					local recvd = tonumber(line:match("bytes_received:(%d+)"))
					if sent or recvd then
						local rx = sent or 0
						local tx = recvd or 0
						local existing = out[cur.tcp_key]
						if existing then
							if rx > existing.rx then existing.rx = rx end
							if tx > existing.tx then existing.tx = tx end
						else
							out[cur.tcp_key] = {
								mac = cur.mac,
								rx = rx,
								tx = tx,
								key = cur.tcp_key,
								tcp_key = cur.tcp_key
							}
						end
					end
					cur = nil
				end
			elseif not line:match("^State%s") and not line:match("^Recv%-Q%s") then
				cur = nil
				local cols = {}
				for tok in line:gmatch("%S+") do
					cols[#cols + 1] = tok
				end
				local local_tok, peer_tok
				if #cols >= 4 and tonumber(cols[1]) and tonumber(cols[2]) then
					local_tok, peer_tok = cols[3], cols[4]
				elseif #cols >= 5 and tonumber(cols[2]) and tonumber(cols[3]) then
					local_tok, peer_tok = cols[4], cols[5]
				end
				if local_tok and peer_tok then
					local lip, lport = parse_ss_endpoint(local_tok)
					local pip, pport = parse_ss_endpoint(peer_tok)
					local mac = pip and not (router_ips and router_ips[pip]) and clients_by_ip[pip] or nil
					if mac and lip and lport and pport
						and not is_non_routable_proxy_ip(lip)
						and not (router_ips and router_ips[lip])
						and not clients_by_ip[lip] then
						cur = {
							mac = mac,
							tcp_key = "tcp|" .. pip .. ":" .. pport .. "|" .. lip .. ":" .. lport
						}
					end
				end
			end
		end
	end
	return out
end

local function delta(rx, tx, last_rx, last_tx)
	-- A reset in either direction can signal reuse of the entire tuple.
	if not rx or not last_rx or rx < last_rx or tx < last_tx then return 0, 0 end
	return rx - last_rx, tx - last_tx
end

-- Socket and conntrack counters can have different origins. Keep separate
-- baselines so a returning socket cannot import bytes from a missed interval.
function M.sample_conntrack_flow(baselines, key, rx, tx, mono, socket)
	local prior = baselines[key]
	if not prior then
		prior = { rx, tx, mono }
		baselines[key] = prior
		if socket then prior[4], prior[5] = socket.rx, socket.tx end
		return 0, 0
	elseif prior[3] == mono then return 0, 0 end
	local drx, dtx = delta(rx, tx, prior[1], prior[2])
	if socket then
		local srx, stx = delta(socket.rx, socket.tx, prior[4], prior[5])
		drx, dtx = math.max(drx, srx), math.max(dtx, stx)
		prior[4], prior[5] = socket.rx, socket.tx
	elseif prior[4] then
		prior[4], prior[5] = nil, nil
	end
	prior[1], prior[2], prior[3] = rx, tx, mono
	return drx, dtx
end

function M.prune_conntrack_flows(baselines, mono, drop_missing)
	local missing_count = 0
	for key, baseline in pairs(baselines) do
		if baseline[3] ~= mono then
			if drop_missing or (mono - baseline[3]) >= MISSING_FLOW_TTL or missing_count >= MAX_MISSING_FLOWS then
				baselines[key] = nil
			else
				missing_count = missing_count + 1
			end
		end
	end
end

return M
