#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"

local bus = common.ubus_connect()
local cfg = common.uci_cursor()

local function call(obj, method, args)
	return common.ubus_call(bus, obj, method, args)
end

local req = common.read_stdin_json(4096) or {}
local filter_ip = type(req.ip) == "string" and common.trim(req.ip) or ""
local filter_proto = type(req.proto) == "string" and common.trim(req.proto):lower() or ""
local filter_state = type(req.state) == "string" and common.trim(req.state):lower() or ""
local filter_q = type(req.q) == "string" and common.trim(req.q):lower() or ""
local limit = tonumber(req.limit) or 200
if limit < 10 then limit = 200 end
if limit > 500 then limit = 500 end

-- Custom device names/icons from /etc/config/maofan
local custom_by_mac = {}
if cfg then
	cfg:foreach("maofan", "device", function(s)
		if type(s.mac) == "string" then
			local nm = (type(s.name) == "string" and #common.trim(s.name) > 0) and common.trim(s.name) or nil
			local ic = (type(s.icon) == "string" and #common.trim(s.icon) > 0) and common.trim(s.icon) or nil
			custom_by_mac[s.mac:lower()] = { name = nm, icon = ic }
		end
	end)
end

-- Build IP -> device metadata map from host hints, DHCP leases, and neighbor table
local ip_map = {}
local hints = call("luci-rpc", "getHostHints")
for mac, v in pairs(hints) do
	if type(v) == "table" then
		local lmac = tostring(mac):lower()
		local cust = custom_by_mac[lmac]
		local label = (cust and cust.name) or v.name or lmac
		local ic = cust and cust.icon or nil
		for _, ip in ipairs(v.ipaddrs or {}) do
			ip_map[ip] = { ip = ip, mac = lmac, name = label, icon = ic }
		end
		for _, ip6 in ipairs(v.ip6addrs or {}) do
			ip_map[ip6] = { ip = ip6, mac = lmac, name = label, icon = ic }
		end
	end
end

local leases = call("luci-rpc", "getDHCPLeases")
for _, lease in ipairs(leases.dhcp_leases or {}) do
	if type(lease) == "table" and lease.ipaddr and lease.macaddr then
		local lmac = lease.macaddr:lower()
		local cust = custom_by_mac[lmac]
		if not ip_map[lease.ipaddr] then
			ip_map[lease.ipaddr] = {
				ip = lease.ipaddr,
				mac = lmac,
				name = (cust and cust.name) or lease.hostname or lmac,
				icon = cust and cust.icon or nil
			}
		end
	end
end

local dump = call("network.interface", "dump", {})
local dump_list = type(dump.interface) == "table" and dump.interface or {}
local lan = nil
for _, item in ipairs(dump_list) do
	if type(item) == "table" and item.interface == "lan" then
		lan = item
		break
	end
end
if not lan then
	lan = call("network.interface.lan", "status")
end

local router_ips = wan_mod.collect_router_ips(dump_list)
for _, a in ipairs(lan["ipv4-address"] or {}) do
	if type(a) == "table" and a.address then router_ips[a.address] = true end
end
for _, a in ipairs(lan["ipv6-address"] or {}) do
	if type(a) == "table" and a.address then router_ips[a.address] = true end
end

local neigh_out = common.run_cmd("ip neigh show 2>/dev/null")
if #neigh_out > 0 then
	for _, line in ipairs(common.split_lines(neigh_out)) do
		local ip, dev, mac = line:match("^([0-9a-fA-F:.]+)%s+dev%s+([A-Za-z0-9_.:%-]+).*lladdr%s+([0-9a-fA-F:]+)")
		if ip and dev and mac and #mac == 17 and dev == lan.l3_device then
			local lmac = mac:lower()
			if not ip_map[ip] then
				local cust = custom_by_mac[lmac]
				ip_map[ip] = { ip = ip, mac = lmac, name = (cust and cust.name) or lmac, icon = cust and cust.icon or nil }
			end
		end
	end
else
	local arp_raw = common.readfile("/proc/net/arp") or ""
	for _, line in ipairs(common.split_lines(arp_raw)) do
		local ip, _, _, mac, _, dev = line:match("^(%d+%.%d+%.%d+%.%d+)%s+(%S+)%s+(%S+)%s+([0-9a-fA-F:]+)%s+(%S+)%s+(%S+)")
		if ip and mac and #mac == 17 and dev == lan.l3_device then
			local lmac = mac:lower()
			if not ip_map[ip] then
				local cust = custom_by_mac[lmac]
				ip_map[ip] = { ip = ip, mac = lmac, name = (cust and cust.name) or lmac, icon = cust and cust.icon or nil }
			end
		end
	end
end

local SERVICE_PORTS = {
	[21] = "FTP", [22] = "SSH", [23] = "Telnet", [25] = "SMTP", [53] = "DNS",
	[80] = "HTTP", [110] = "POP3", [123] = "NTP", [143] = "IMAP", [443] = "HTTPS",
	[445] = "SMB", [465] = "SMTPS", [587] = "SMTP", [853] = "DoT", [993] = "IMAPS",
	[1194] = "OpenVPN", [1883] = "MQTT", [3306] = "MySQL", [3389] = "RDP",
	[3478] = "STUN", [5222] = "XMPP", [5228] = "FCM", [5353] = "mDNS",
	[5432] = "PGSQL", [6379] = "Redis", [7890] = "Proxy", [7891] = "Proxy",
	[8080] = "HTTP", [8443] = "HTTPS", [9090] = "Admin", [51820] = "WireGuard"
}

local function guess_service(proto, dport)
	if proto == "udp" and dport == 443 then
		return "QUIC"
	end
	return SERVICE_PORTS[dport]
end

local function state_group(proto, raw_state, assured)
	if proto == "tcp" then
		if raw_state == "ESTABLISHED" then
			return "established"
		end
		if raw_state == "TIME_WAIT" or raw_state == "CLOSE_WAIT" or raw_state == "FIN_WAIT" or raw_state == "LAST_ACK" or raw_state == "CLOSE" then
			return "closing"
		end
		return "other"
	end
	if proto == "udp" then
		return assured and "established" or "other"
	end
	return "other"
end

local raw_ct = common.readfile("/proc/net/nf_conntrack") or ""
local summary = common.obj({
	total = 0,
	max = common.read_num("/proc/sys/net/netfilter/nf_conntrack_max") or 0,
	tcp = 0,
	tcp_established = 0,
	tcp_closing = 0,
	udp = 0,
	udp_assured = 0,
	other = 0
})

local by_device = {}
local entries = {}
local lan_ip_fallback = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil
local filter_ip_lc = filter_ip:lower()

for _, line in ipairs(common.split_lines(raw_ct)) do
	if #line > 0 then
		local tokens = common.split_ws(line)
		local tlen = #tokens
		if tlen >= 6 then
			local proto = tokens[3]:lower()
			local timeout = tonumber(tokens[5]) or 0
			local raw_state = ""
			local idx = 6
			if proto == "tcp" and idx <= tlen and not tokens[idx]:find("=", 1, true) then
				raw_state = tokens[idx]
				idx = idx + 1
			end

			local src_ip, dst_ip, src_port, dst_port = nil, nil, nil, nil
			local total_bytes, total_pkts, assured = 0, 0, false

			for i = idx, tlen do
				local tok = tokens[i]
				if tok == "[ASSURED]" then
					assured = true
				else
					local eq = tok:find("=", 1, true)
					if eq and eq > 1 then
						local k = tok:sub(1, eq - 1)
						local v = tok:sub(eq + 1)
						if k == "src" and src_ip == nil then
							src_ip = v
						elseif k == "dst" and dst_ip == nil then
							dst_ip = v
						elseif k == "sport" and src_port == nil then
							src_port = tonumber(v)
						elseif k == "dport" and dst_port == nil then
							dst_port = tonumber(v)
						elseif k == "bytes" then
							total_bytes = total_bytes + (tonumber(v) or 0)
						elseif k == "packets" then
							total_pkts = total_pkts + (tonumber(v) or 0)
						end
					end
				end
			end

			if src_ip and dst_ip then
				summary.total = summary.total + 1
				local grp = state_group(proto, raw_state, assured)
				if proto == "tcp" then
					summary.tcp = summary.tcp + 1
					if grp == "established" then summary.tcp_established = summary.tcp_established + 1
					elseif grp == "closing" then summary.tcp_closing = summary.tcp_closing + 1 end
				elseif proto == "udp" then
					summary.udp = summary.udp + 1
					if assured then summary.udp_assured = summary.udp_assured + 1 end
				else
					summary.other = summary.other + 1
				end

				local owner_ip = src_ip
				local dev = ip_map[src_ip]
				if not dev and ip_map[dst_ip] then
					owner_ip = dst_ip
					dev = ip_map[dst_ip]
				end
				local is_router = (not dev) and (router_ips[src_ip] or router_ips[dst_ip] or src_ip == "127.0.0.1" or src_ip == "::1") and true or false
				local dev_key = is_router and "__router__" or (dev and dev.mac or owner_ip)
				local dev_name = is_router and "路由器自身" or (dev and dev.name or owner_ip)
				local dev_icon = is_router and "router" or (dev and dev.icon or nil)
				local dev_mac = dev and dev.mac or nil

				local agg = by_device[dev_key]
				if not agg then
					agg = common.obj({
						key = dev_key,
						ip = is_router and (lan_ip_fallback or src_ip) or owner_ip,
						mac = dev_mac,
						name = dev_name,
						icon = dev_icon,
						is_router = is_router,
						count = 0,
						tcp = 0,
						udp = 0
					})
					by_device[dev_key] = agg
				end
				agg.count = agg.count + 1
				if proto == "tcp" then agg.tcp = agg.tcp + 1
				elseif proto == "udp" then agg.udp = agg.udp + 1 end

				local pass = true
				if #filter_ip > 0 then
					if filter_ip == "__router__" then
						if not is_router then pass = false end
					elseif src_ip ~= filter_ip and dst_ip ~= filter_ip and dev_mac ~= filter_ip_lc then
						pass = false
					end
				end
				if pass and #filter_proto > 0 and filter_proto ~= "all" and proto ~= filter_proto then
					pass = false
				end
				if pass and #filter_state > 0 and filter_state ~= "all" and grp ~= filter_state then
					pass = false
				end

				local svc = dst_port ~= nil and guess_service(proto, dst_port) or nil
				if pass and #filter_q > 0 then
					local hay = (
						dev_name .. " " .. src_ip .. ":" .. tostring(src_port or "") .. " " ..
						dst_ip .. ":" .. tostring(dst_port or "") .. " " .. proto .. " " ..
						tostring(svc or "") .. " " .. tostring(dev_mac or "")
					):lower()
					if not hay:find(filter_q, 1, true) then
						pass = false
					end
				end

				if pass then
					entries[#entries + 1] = common.obj({
						proto = proto,
						state = (#raw_state > 0) and raw_state or (assured and "ASSURED" or "ACTIVE"),
						state_group = grp,
						src_ip = src_ip,
						src_port = src_port,
						dst_ip = dst_ip,
						dst_port = dst_port,
						service = svc,
						device_name = dev_name,
						device_mac = dev_mac,
						device_icon = dev_icon,
						is_router = is_router,
						timeout = timeout,
						bytes = total_bytes,
						packets = total_pkts
					})
				end
			end
		end
	end
end

local devices_ranked = {}
for _, v in pairs(by_device) do
	devices_ranked[#devices_ranked + 1] = v
end
table.sort(devices_ranked, function(a, b) return a.count > b.count end)

local top_devices = common.arr()
for i = 1, math.min(24, #devices_ranked) do
	top_devices[i] = devices_ranked[i]
end

local function grp_rank(g)
	if g == "established" then return 2 end
	if g == "closing" then return 0 end
	return 1
end

table.sort(entries, function(a, b)
	local sa, sb = grp_rank(a.state_group), grp_rank(b.state_group)
	if sa ~= sb then return sa > sb end
	if a.bytes ~= b.bytes then return a.bytes > b.bytes end
	return a.timeout > b.timeout
end)

local matched = #entries
local out_entries = common.arr()
for i = 1, math.min(limit, matched) do
	out_entries[i] = entries[i]
end

if bus and bus.close then pcall(bus.close, bus) end

io.write(common.json_encode(common.obj({
	time = os.time(),
	summary = summary,
	devices = top_devices,
	matched = matched,
	limit = limit,
	entries = out_entries
})), "\n")
