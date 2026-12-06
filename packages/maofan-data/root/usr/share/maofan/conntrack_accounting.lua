-- MaoFan conntrack per-flow delta accounting (Lua 5.1)
local M = {}

local MISSING_FLOW_TTL = 120
local MAX_MISSING_FLOWS = 4096

local function normalize_ip(ip)
	if type(ip) ~= "string" then return nil end
	if ip:sub(1, 1) == "[" and ip:sub(-1) == "]" then
		ip = ip:sub(2, -2)
	end
	ip = ip:gsub("%%[^:%]]+$", "")
	if ip:find(":", 1, true) then
		ip = ip:lower()
		local mapped = ip:match("^::ffff:(%d+%.%d+%.%d+%.%d+)$")
		if mapped then return mapped end
	end
	return ip
end

local function is_non_routable_proxy_ip(ip)
	if not ip or #ip == 0 then return true end
	if ip == "0.0.0.0" or ip == "::" or ip == "::1" then return true end
	if ip:sub(1, 4) == "127." or ip:sub(1, 5) == "fe80:" then return true end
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

-- Return both conntrack tuple endpoints without allocating a token table; works
-- both with nf_conntrack_acct=1 (bytes= present) and =0 (when nlbwmon is active).
function M.conntrack_endpoints(line)
	if type(line) ~= "string" then return nil end
	local src, dst, reply_src, reply_dst = line:match(
		"src=([0-9a-fA-F:.]+)%s+dst=([0-9a-fA-F:.]+).-src=([0-9a-fA-F:.]+)%s+dst=([0-9a-fA-F:.]+)")
	if src then
		return normalize_ip(src), normalize_ip(dst), normalize_ip(reply_src), normalize_ip(reply_dst)
	end
	src, dst = line:match("src=([0-9a-fA-F:.]+)%s+dst=([0-9a-fA-F:.]+)")
	return normalize_ip(src), normalize_ip(dst), nil, nil
end

-- Attribute conntrack's original and reply byte counters to the one client
-- endpoint present in either tuple. Transparent proxies may expose translated
-- addresses only in the reply tuple, so source/destination from the original
-- tuple alone is insufficient.
function M.parse_conntrack_line(line, clients_by_ip, router_ips)
	if type(line) ~= "string" then return nil end
	local proto = line:match("^%S+%s+%S+%s+(%S+)")
	local src, dst, reply_src, reply_dst = M.conntrack_endpoints(line)
	local b1, b2 = line:match("bytes=(%d+).-bytes=(%d+)")
	b1, b2 = tonumber(b1), tonumber(b2)
	if not proto or not src or not dst or not reply_src or not reply_dst or not b1 or not b2 then
		return nil
	end

	local function client_at(ip)
		local key = normalize_ip(ip)
		if not key or (router_ips and router_ips[key]) then return nil end
		return clients_by_ip and clients_by_ip[key] or nil
	end

	local src_mac, dst_mac = client_at(src), client_at(dst)
	local reply_src_mac, reply_dst_mac = client_at(reply_src), client_at(reply_dst)
	local mac = nil
	local tx_is_original = nil
	local ambiguous = false
	local function candidate(candidate_mac, original_tx)
		if not candidate_mac then return end
		if mac and mac ~= candidate_mac then
			ambiguous = true
		elseif tx_is_original ~= nil and tx_is_original ~= original_tx then
			ambiguous = true
		else
			mac = candidate_mac
			tx_is_original = original_tx
		end
	end
	candidate(src_mac, true)
	candidate(dst_mac, false)
	candidate(reply_src_mac, false)
	candidate(reply_dst_mac, true)
	if ambiguous or not mac then return nil end

	local sport1, dport1 = line:match("sport=(%d+)%s+dport=(%d+)")
	local sport2, dport2 = line:match("bytes=%d+.-src=[0-9a-fA-F:.]+%s+dst=[0-9a-fA-F:.]+.-sport=(%d+)%s+dport=(%d+)")
	local key = proto .. "|" .. src .. ":" .. (sport1 or "") .. "|" .. dst .. ":" .. (dport1 or "") .. "|" ..
		reply_src .. ":" .. (sport2 or "") .. "|" .. reply_dst .. ":" .. (dport2 or "")
	local tcp_key = nil
	if proto == "tcp" then
		local cip, cport, rip, rport
		if src_mac then
			cip, cport, rip, rport = src, sport1, dst, dport1
		elseif dst_mac then
			cip, cport, rip, rport = dst, dport1, src, sport1
		elseif reply_dst_mac then
			cip, cport, rip, rport = reply_dst, dport2, reply_src, sport2
		elseif reply_src_mac then
			cip, cport, rip, rport = reply_src, sport2, reply_dst, dport2
		end
		if cip and cport and rip and rport then
			tcp_key = "tcp|" .. cip .. ":" .. cport .. "|" .. rip .. ":" .. rport
		end
	end
	if tx_is_original then
		return { mac = mac, rx = b2, tx = b1, key = key, tcp_key = tcp_key }
	end
	return { mac = mac, rx = b1, tx = b2, key = key, tcp_key = tcp_key }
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
