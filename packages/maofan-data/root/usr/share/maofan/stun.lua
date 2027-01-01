#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"
local firewall = require "stun_firewall"

local STUN_BIN = "/usr/libexec/maofan-stun"
local nixio = common.nixio
local bit = nixio and nixio.bit or nil

local c = common.uci_cursor()
local host = (c and common.trim(tostring(c:get("maofan", "main", "stun_host") or ""))) or ""
if #host == 0 then host = "stun6.gou.fan" end
local raw_port = c and c:get("maofan", "main", "stun_port") or "3478"
local port = tonumber(raw_port)
if not tostring(raw_port):match("^%d+$") or not port or port < 1 or port > 65535 or port ~= math.floor(port) then
	io.write(common.json_encode({ ok = false, error = "STUN 端口必须为 1–65535 的整数" }), "\n")
	os.exit(65)
end
local bus = common.ubus_connect()

local function ubus_call(obj, method, args)
	return common.ubus_call(bus, obj, method, args)
end

local function u16(v)
	return string.char(math.floor(v / 256) % 256, v % 256)
end

local function n16(s, i)
	return string.byte(s, i) * 256 + string.byte(s, i + 1)
end

local function is_ipv4_literal(s)
	if type(s) ~= "string" then return false end
	local a, b, d1, d2 = s:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
	if not a then return false end
	for _, p in ipairs({ a, b, d1, d2 }) do
		local n = tonumber(p)
		if not n or n > 255 then return false end
	end
	return true
end

local function is_public4(ip)
	if not is_ipv4_literal(ip) then return false end
	local a, b, d1 = ip:match("^(%d+)%.(%d+)%.(%d+)%.%d+$")
	local o0, o1, o2 = tonumber(a), tonumber(b), tonumber(d1)
	if o0 == 0 or o0 == 10 or o0 == 127 or o0 >= 224 then return false end
	if o0 == 100 and o1 >= 64 and o1 <= 127 then return false end
	if o0 == 169 and o1 == 254 then return false end
	if o0 == 172 and o1 >= 16 and o1 <= 31 then return false end
	if o0 == 192 and o1 == 0 and (o2 == 0 or o2 == 2) then return false end
	if o0 == 192 and o1 == 88 and o2 == 99 then return false end
	if o0 == 192 and o1 == 168 then return false end
	if o0 == 198 and (o1 == 18 or o1 == 19) then return false end
	if o0 == 198 and o1 == 51 and o2 == 100 then return false end
	if o0 == 203 and o1 == 0 and o2 == 113 then return false end
	return true
end

local function query_doh_a(domain)
	if #domain > 253 or not domain:match("^[A-Za-z0-9.%-]+$") then
		return nil
	end
	local has_curl = common.fs_access("/usr/bin/curl", "x")
	local has_fetch = common.fs_access("/bin/uclient-fetch", "x") or common.fs_access("/usr/bin/uclient-fetch", "x")
	local fetch_bin = common.fs_access("/bin/uclient-fetch", "x") and "/bin/uclient-fetch" or "/usr/bin/uclient-fetch"
	if not has_curl and not has_fetch then
		return nil
	end
	for _, base in ipairs({ "https://223.5.5.5/resolve?type=1&name=", "https://1.12.12.12/resolve?type=1&name=" }) do
		local url = base .. domain
		local cmd = has_curl
			and ('/usr/bin/curl -4 -fsS --connect-timeout 2 --max-time 3 "' .. url .. '" 2>/dev/null')
			or (fetch_bin .. ' -4 -qO- -T 3 "' .. url .. '" 2>/dev/null')
		local out = common.run_cmd(cmd, 16384)
		if #out > 0 then
			local data = common.json_parse(out)
			if type(data) == "table" and type(data.Answer) == "table" then
				for _, ans in ipairs(data.Answer) do
					if type(ans) == "table" and ans.type == 1 and is_public4(ans.data) then
						return ans.data
					end
				end
			end
		end
	end
	return nil
end

local function run_native_stun(target_host, target_port, wan_ip, wan_dev, wan_status, forced_ip)
	if #target_host > 253 or not target_host:match("^[A-Za-z0-9.%-]+$") then
		return nil
	end
	local args = { STUN_BIN, "-h", target_host, "-p", tostring(target_port) }
	if is_ipv4_literal(wan_ip) then
		args[#args + 1] = "-b"
		args[#args + 1] = wan_ip
	end
	if type(wan_dev) == "string" and #wan_dev <= 32 and wan_dev:match("^[A-Za-z0-9_.:%-]+$") then
		args[#args + 1] = "-i"
		args[#args + 1] = wan_dev
	end
	if forced_ip and is_ipv4_literal(forced_ip) then
		args[#args + 1] = "-a"
		args[#args + 1] = forced_ip
	elseif type(wan_status) == "table" then
		local dcnt = 0
		for _, d in ipairs(wan_status["dns-server"] or {}) do
			if is_public4(d) and dcnt < 2 then
				args[#args + 1] = "-d"
				args[#args + 1] = d
				dcnt = dcnt + 1
			end
		end
	end
	local parts = {}
	for i = 1, #args do
		parts[i] = common.shell_quote(args[i])
	end
	local out = common.run_cmd(table.concat(parts, " ") .. " 2>/dev/null", 8192)
	if #common.trim(out) == 0 then
		return nil
	end
	return common.json_parse(out)
end

local function probe_via_binary(target_host, target_port, wan_ip, wan_dev, wan_status)
	local r = run_native_stun(target_host, target_port, wan_ip, wan_dev, wan_status, nil)
	if not r then return nil end
	if not r.ok and r.code == "dns_failed" and not is_ipv4_literal(target_host) then
		local doh_ip = query_doh_a(target_host)
		if doh_ip then
			local r2 = run_native_stun(target_host, target_port, wan_ip, wan_dev, wan_status, doh_ip)
			if r2 then return r2 end
		end
	end
	return r
end

-- Pure-Lua nixio RFC 5780 fallback (works on ImmortalWrt 21.02 with zero extra binaries)
local function random_bytes(n)
	local f = io.open("/dev/urandom", "rb")
	if f then
		local b = f:read(n)
		f:close()
		if b and #b == n then return b end
	end
	math.randomseed(os.time() + (os.clock() * 100000))
	local t = {}
	for i = 1, n do t[i] = string.char(math.random(0, 255)) end
	return table.concat(t)
end

local function bxor(a, b)
	if bit and bit.bxor then return bit.bxor(a, b) end
	local r, m = 0, 1
	while a > 0 or b > 0 do
		local ra, rb = a % 2, b % 2
		if ra ~= rb then r = r + m end
		a, b, m = math.floor(a / 2), math.floor(b / 2), m * 2
	end
	return r
end

local function dns_skip_name(buf, offset)
	local len = #buf
	local pos = offset
	local jumps = 0
	while pos <= len and jumps < 16 do
		local b = string.byte(buf, pos)
		if b == 0 then return pos + 1 end
		if math.floor(b / 64) == 3 then return pos + 2 end
		pos = pos + 1 + b
		jumps = jumps + 1
	end
	return -1
end

local function create_bound_socket(wan_ip, wan_dev)
	local s = nixio.socket("inet", "dgram")
	if not s then return nil, "无法创建 UDP 套接字" end
	if not s:bind(wan_ip, 0) then
		s:close()
		return nil, "无法绑定出口 IPv4"
	end
	if wan_dev and #wan_dev > 0 then
		pcall(s.setopt, s, "socket", "bindtodevice", wan_dev)
	end
	return s, nil
end

local function query_dns_a_direct(domain, dns_ip, wan_ip, wan_dev)
	local s = create_bound_socket(wan_ip, wan_dev)
	if not s then return nil end
	local resolved = nil
	local txid = random_bytes(2)
	local qparts = {}
	for label in domain:gmatch("[^.]+") do
		if #label > 0 and #label <= 63 then
			qparts[#qparts + 1] = string.char(#label) .. label
		end
	end
	qparts[#qparts + 1] = "\0"
	local pkt = txid .. string.char(0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00) .. table.concat(qparts) .. u16(1) .. u16(1)
	local pflags = nixio.poll_flags("in")
	local data = nil
	for _ = 1, 2 do
		s:sendto(pkt, dns_ip, 53)
		local fds = { { fd = s, events = pflags } }
		local ready = nixio.poll(fds, 1200)
		if ready and ready > 0 then
			local rx, from_ip, from_port = s:recvfrom(1500)
			if rx and #rx >= 12 and rx:sub(1, 2) == txid and from_ip == dns_ip and from_port == 53 then
				data = rx
				break
			end
		end
	end
	if data then
		local qdcount = n16(data, 5)
		local ancount = n16(data, 7)
		local pos = 13
		local ok = true
		for _ = 1, qdcount do
			pos = dns_skip_name(data, pos)
			if pos < 1 or pos + 3 > #data then ok = false; break end
			pos = pos + 4
		end
		if ok then
			for _ = 1, ancount do
				pos = dns_skip_name(data, pos)
				if pos < 1 or pos + 9 > #data then break end
				local rtype = n16(data, pos)
				local rclass = n16(data, pos + 2)
				local rdlen = n16(data, pos + 8)
				pos = pos + 10
				if pos + rdlen - 1 > #data then break end
				if rtype == 1 and rclass == 1 and rdlen == 4 then
					local ip = string.format("%d.%d.%d.%d",
						string.byte(data, pos), string.byte(data, pos + 1),
						string.byte(data, pos + 2), string.byte(data, pos + 3))
					if is_public4(ip) then
						resolved = ip
						break
					end
				end
				pos = pos + rdlen
			end
		end
	end
	s:close()
	return resolved
end

local function resolve_stun_ip(domain, p_port, wan_ip, wan_dev, wan_status)
	if is_ipv4_literal(domain) then return domain end
	local ok_ai, infos = pcall(nixio.getaddrinfo, domain, "inet", p_port)
	if ok_ai and type(infos) == "table" then
		for _, info in ipairs(infos) do
			if type(info) == "table" and is_public4(info.address) then
				return info.address
			end
		end
	end
	local candidates = {}
	local seen = {}
	for _, d in ipairs((type(wan_status) == "table" and wan_status["dns-server"]) or {}) do
		if is_public4(d) and not seen[d] then seen[d] = true; candidates[#candidates + 1] = d end
	end
	for _, d in ipairs({ "223.5.5.5", "119.29.29.29" }) do
		if not seen[d] then seen[d] = true; candidates[#candidates + 1] = d end
	end
	for _, dns_ip in ipairs(candidates) do
		local r = query_dns_a_direct(domain, dns_ip, wan_ip, wan_dev)
		if r then return r end
	end
	local doh_ip = query_doh_a(domain)
	if doh_ip then return doh_ip end
	if ok_ai and type(infos) == "table" and type(infos[1]) == "table" and type(infos[1].address) == "string" then
		local fb = infos[1].address
		if not fb:match("^198%.1[89]%.") then return fb end
	end
	return nil
end

local MAGIC = string.char(0x21, 0x12, 0xa4, 0x42)
local XOR_KEY = { 0x21, 0x12, 0xa4, 0x42 }

local function parse_stun_addr(s, is_xor)
	if #s ~= 8 or string.byte(s, 2) ~= 1 then return nil end
	local p = n16(s, 3)
	if is_xor then p = bxor(p, 0x2112) end
	local oct = {}
	for i = 1, 4 do
		local b = string.byte(s, 4 + i)
		oct[i] = is_xor and bxor(b, XOR_KEY[i]) or b
	end
	return { address = table.concat(oct, "."), port = p }
end

local function parse_stun_pkt(data, id)
	if #data < 20 or n16(data, 1) ~= 0x0101 or data:sub(5, 8) ~= MAGIC or data:sub(9, 20) ~= id then
		return nil
	end
	local msg_len = n16(data, 3)
	local end_pos = 20 + msg_len
	if msg_len % 4 ~= 0 or end_pos ~= #data then return nil end
	local out = {}
	local i = 21
	while i + 3 <= end_pos do
		local t = n16(data, i)
		local n = n16(data, i + 2)
		i = i + 4
		local padded = n + ((4 - (n % 4)) % 4)
		if i + padded - 1 > end_pos then return nil end
		local a = parse_stun_addr(data:sub(i, i + n - 1), t == 0x20)
		if t == 0x20 then out.mapped = a
		elseif t == 1 and not out.mapped then out.mapped = a
		elseif t == 0x802c or t == 5 then out.other = a end
		i = i + padded
	end
	if i ~= end_pos + 1 then return nil end
	return out.mapped and out or nil
end

local function stun_request(s, dest_ip, dest_port, change, match_mode, expect_ip, expect_port)
	local id = random_bytes(12)
	local attr = (change and change > 0) and (u16(3) .. u16(4) .. string.char(0, 0, 0, change)) or ""
	local pkt = u16(1) .. u16(#attr) .. MAGIC .. id .. attr
	local pflags = nixio.poll_flags("in")
	for _ = 1, 2 do
		s:sendto(pkt, dest_ip, dest_port)
		for _ = 1, 4 do
			local fds = { { fd = s, events = pflags } }
			local ready = nixio.poll(fds, 1500)
			if not ready or ready <= 0 then break end
			local data, from_ip, from_port = s:recvfrom(2048)
			if data then
				local ok_src = true
				if match_mode == 0 and (from_ip ~= expect_ip or from_port ~= expect_port) then ok_src = false end
				if match_mode == 1 and (from_ip == expect_ip or from_port == expect_port) then ok_src = false end
				if match_mode == 2 and (from_ip ~= expect_ip or from_port == expect_port) then ok_src = false end
				if ok_src then
					local out = parse_stun_pkt(data, id)
					if out then return out end
				end
			end
		end
	end
	return nil
end

local function probe_via_nixio(target_host, target_port, wan_ip, wan_dev, wan_status)
	local out = { server = target_host, port = target_port, type = "unknown", note = nil, error = nil }
	local resolved_ip = resolve_stun_ip(target_host, target_port, wan_ip, wan_dev, wan_status)
	if not resolved_ip then
		out.error = "STUN 服务器 " .. target_host .. " 无可用 IPv4 解析"
		return out
	end
	out.resolved_ip = resolved_ip

	local s_a, err_a = create_bound_socket(wan_ip, wan_dev)
	if not s_a then
		out.error = err_a
		return out
	end

	local s_b = nil
	local function finish()
		if s_a then pcall(s_a.close, s_a) end
		if s_b then pcall(s_b.close, s_b) end
		return out
	end

	local first = stun_request(s_a, resolved_ip, target_port, 0, 0, resolved_ip, target_port)
	if not first then
		out.code = "timeout"
		out.error = "STUN 服务器无响应或返回不兼容"
		return finish()
	end

	out.public_ip = first.mapped.address
	out.public_port = first.mapped.port

	local _, local_port = s_a:getsockname()
	if first.mapped.address == wan_ip and first.mapped.port == local_port then
		out.type = "open"
		out.note = "本次 UDP 探测未观察到地址或端口转换"
	elseif first.other and first.other.address ~= resolved_ip and first.other.port ~= target_port then
		local second = stun_request(s_a, first.other.address, first.other.port, 0, 0, first.other.address, first.other.port)
		if not second then
			out.note = "已获取公网 IPv4；服务器备用地址无响应，无法完成 NAT 细分"
		elseif second.mapped.address ~= first.mapped.address or second.mapped.port ~= first.mapped.port then
			out.type = "symmetric"
			out.note = "NAT4（对称形）：访问不同目标的 UDP 公网映射不同"
		else
			local err_b
			s_b, err_b = create_bound_socket(wan_ip, wan_dev)
			-- Keep socket A bound until B has a distinct port.
			s_a:close()
			s_a = nil
			if not s_b then
				out.error = err_b
				return finish()
			end
			local b1 = stun_request(s_b, resolved_ip, target_port, 0, 0, resolved_ip, target_port)
			if not b1 then
				out.error = "过滤探测握手失败"
				return finish()
			end
			local _, filter_port = s_b:getsockname()
			local other = b1.other and b1.other.address ~= resolved_ip and b1.other.port ~= target_port and b1.other or first.other
			local close_rule = firewall.open(wan_dev, wan_ip, filter_port, resolved_ip, other)
			local ok, result = pcall(function()
				if stun_request(s_b, resolved_ip, target_port, 6, 1, resolved_ip, target_port) then return "full-cone" end
				if stun_request(s_b, resolved_ip, target_port, 2, 2, resolved_ip, target_port) then return "restricted" end
				return "port-restricted"
			end)
			if close_rule then close_rule() end
			if not ok then
				out.error = "过滤探测失败"
			elseif result == "full-cone" then
				out.type = "full-cone"
				out.note = "NAT1（全锥形）：映射一致，允许任意外部主机主动回连"
			elseif result == "restricted" then
				out.type = "restricted"
				out.note = "NAT2（受限锥形）：映射一致，同 IP 换端口可回连"
			else
				out.type = "port-restricted"
				out.note = close_rule and "NAT3（端口受限锥形）：映射一致，仅原 IP 与原端口可回连"
					or "NAT3（端口受限锥形）：未能临时放行探测回包，本机防火墙可能影响结果"
			end
		end
	else
		out.note = "已获取公网 IPv4；服务器未返回完整探测所需的替代地址"
	end

	return finish()
end

local function probe_single_wan(w, candidates, has_bin, prev_entry)
	local failure = 65
	local wan_status = type(w) == "table" and w.status or {}
	local res = common.obj({
		server = host,
		port = port,
		time = os.time(),
		wan_ip = type(w) == "table" and w.ip or nil,
		device = type(w) == "table" and w.device or nil,
		type = "unknown",
		note = "无法完整判定 NAT 类型"
	})

	if not (type(w) == "table" and w.up and res.wan_ip) then
		res.error = "上联接口没有可用 IPv4"
	elseif not has_bin and not (nixio and nixio.socket) then
		failure = 127
		res.error = "缺少 maofan-stun 工具与 nixio socket 支持，请检查安装"
	else
		local partial = nil
		local last_err = nil
		local done = false
		for _, cand in ipairs(candidates) do
			local r = nil
			local used_method = nil
			if has_bin then
				r = probe_via_binary(cand[1], cand[2], res.wan_ip, res.device, wan_status)
				used_method = "maofan-stun"
			end
			if not r and nixio and nixio.socket then
				r = probe_via_nixio(cand[1], cand[2], res.wan_ip, res.device, wan_status)
				used_method = "lua-nixio-stun"
			end
			if not r then
				last_err = "STUN 探测进程无输出"
			elseif r.type and r.type ~= "unknown" then
				res.actual_server = r.server or cand[1]
				res.resolved_ip = r.resolved_ip
				res.public_ip = r.public_ip
				res.public_port = r.public_port
				res.type = r.type
				res.method = used_method
				res.note = r.note
				done = true
				break
			else
				if r.public_ip and not partial then
					partial = r
					partial.method = used_method
				end
				if r.error then
					last_err = r.error
					failure = (r.code == "timeout" or r.code == "deadline") and 28 or 65
				end
			end
		end
		if not done then
			if partial then
				res.actual_server = partial.server
				res.resolved_ip = partial.resolved_ip
				res.public_ip = partial.public_ip
				res.public_port = partial.public_port
				res.method = partial.method
				res.note = partial.note or "已获取公网 IPv4，但无法完成 NAT 类型细分"
			else
				res.error = last_err or "STUN 服务器无响应或返回不兼容"
			end
		end
	end

	res.time = os.time()

	if (res.error or not res.public_ip) and type(prev_entry) == "table" and not prev_entry.error and prev_entry.public_ip and
		prev_entry.wan_ip == res.wan_ip and prev_entry.device == res.device and prev_entry.server == res.server then
		return prev_entry, true, failure
	end
	return res, false, (res.error or not res.public_ip) and failure or nil
end

local wan_info = wan_mod.discover_wans(c, ubus_call)
local targets = (#wan_info.wans > 0) and wan_info.wans or { { name = "wan", up = false, ip = nil, device = nil, status = {} } }

local prev_nat = common.json_parse(common.readfile("/tmp/maofan-nat.json") or "")
local has_bin = common.fs_access(STUN_BIN, "x")
-- Keep upgrades safe when an older standalone binary is still installed.
-- The Lua probe knows its exact socket port, so no broad legacy rule is needed.
if has_bin and nixio and nixio.socket then
	has_bin = common.run_cmd(STUN_BIN .. " -V 2>/dev/null", 256):find("fw-pinhole", 1, true) ~= nil
end
firewall.cleanup()

local candidates = { { host, port } }
for _, b in ipairs({ { "stun6.gou.fan", 3478 }, { "stun.miwifi.com", 3478 } }) do
	local dup = false
	for _, ex in ipairs(candidates) do
		if ex[1]:lower() == b[1]:lower() and ex[2] == b[2] then
			dup = true
			break
		end
	end
	if not dup then
		candidates[#candidates + 1] = b
	end
end

local wans_result = common.obj()
local all_preserved = true
local failure_code
for _, w in ipairs(targets) do
	local prev_entry = type(prev_nat) == "table" and type(prev_nat.wans) == "table" and prev_nat.wans[w.name] or nil
	if not prev_entry and type(prev_nat) == "table" and not prev_nat.wans and prev_nat.wan_ip == w.ip and prev_nat.device == w.device then
		prev_entry = prev_nat
	end
	local entry, preserved, failure = probe_single_wan(w, candidates, has_bin, prev_entry)
	if w.up and w.ip and failure then failure_code = failure_code or failure end
	wans_result[w.name] = entry
	if not preserved then
		all_preserved = false
	end
end

local primary_name = (wan_info.primary and wan_info.primary.name) or targets[1].name
local main_entry = wans_result[primary_name]
if not main_entry then
	for _, v in pairs(wans_result) do main_entry = v; break end
end
if not main_entry or main_entry.error or not main_entry.public_ip then
	for _, cand in pairs(wans_result) do
		if not cand.error and cand.public_ip then
			main_entry = cand
			break
		end
	end
end

local result = common.obj({
	version = 2,
	server = main_entry.server,
	port = main_entry.port,
	time = main_entry.time,
	wan_ip = main_entry.wan_ip,
	device = main_entry.device,
	type = main_entry.type,
	note = main_entry.note,
	wans = wans_result
})
if main_entry.actual_server then result.actual_server = main_entry.actual_server end
if main_entry.resolved_ip then result.resolved_ip = main_entry.resolved_ip end
if main_entry.public_ip then result.public_ip = main_entry.public_ip end
if main_entry.public_port ~= nil then result.public_port = main_entry.public_port end
if main_entry.method then result.method = main_entry.method end
if main_entry.error then result.error = main_entry.error end

local encoded = common.json_encode(result)
if not all_preserved and not common.writefile_atomic("/tmp/maofan-nat.json", "/tmp/maofan-nat.json.new", encoded) then
	failure_code = 74
end

if bus and bus.close then pcall(bus.close, bus) end
io.write(encoded, "\n")
if failure_code then os.exit(failure_code) end
if not main_entry.public_ip then os.exit(65) end
