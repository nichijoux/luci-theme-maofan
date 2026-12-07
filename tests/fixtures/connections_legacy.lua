#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"
local clients = require "clients"
local iputil = require "iputil"
local client_ips = require "client_ips"
local ct = require "conntrack_accounting"
local hostnames = require "hostnames"

local bus = common.ubus_connect()
local cfg = common.uci_cursor()

local function call(obj, method, args)
	return common.ubus_call(bus, obj, method, args)
end

local req = common.read_stdin_json(4096) or {}
local filter_ip = type(req.ip) == "string" and common.trim(req.ip) or ""
filter_ip = iputil.normalize_ip(filter_ip) or filter_ip:lower()
local filter_proto = type(req.proto) == "string" and common.trim(req.proto):lower() or ""
local filter_state = type(req.state) == "string" and common.trim(req.state):lower() or ""
local filter_q = type(req.q) == "string" and common.trim(req.q):lower() or ""
local limit = tonumber(req.limit) or 200
if limit < 10 then limit = 200 end
if limit > 500 then limit = 500 end
limit = math.floor(limit)

-- Custom device names/icons from /etc/config/maofan
local custom_by_mac = clients.custom(cfg)

-- Build IP -> device metadata map from host hints, DHCP leases, and neighbor table
local ip_map = {}
local hints = call("luci-rpc", "getHostHints")
for mac, v in pairs(hints) do
	if type(v) == "table" then
		local lmac = tostring(mac):lower()
		local cust = custom_by_mac[lmac]
		local label = (cust and cust.name) or hostnames.name(v.name) or lmac
		local ic = cust and cust.icon or nil
		for _, ip in ipairs(client_ips.addresses(v)) do
			ip_map[ip] = { ip = ip, mac = lmac, name = label, icon = ic }
		end
	end
end

local leases = call("luci-rpc", "getDHCPLeases")
for _, lease in ipairs(leases.dhcp_leases or {}) do
	local lease_ip = type(lease) == "table" and iputil.normalize_ip(lease.ipaddr)
	if lease_ip and lease.macaddr then
		local lmac = lease.macaddr:lower()
		local cust = custom_by_mac[lmac]
		local device = ip_map[lease_ip]
		if not device or device.mac ~= lmac then
			ip_map[lease_ip] = {
				ip = lease_ip,
				mac = lmac,
				name = (cust and cust.name) or hostnames.name(lease.hostname) or lmac,
				icon = cust and cust.icon or nil
			}
		elseif device.mac == lmac and not hostnames.name(device.name) then
			device.name = (cust and cust.name) or hostnames.name(lease.hostname) or device.name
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
for ip in pairs(wan_mod.collect_router_ips({ lan })) do router_ips[ip] = true end

local hostname_cache = hostnames.load(cfg, lan)
local local_names = hostnames.local_names(cfg, leases.dhcp_leases)
local neighbor_owners, resolved_by_mac = {}, {}
local neighbors = clients.neighbors(lan.l3_device)
for mac, n in pairs(neighbors) do
	local cust = custom_by_mac[mac]
	resolved_by_mac[mac] = hostnames.lookup(hostname_cache, mac, n.ip)
	for _, ip in ipairs(client_ips.addresses(n)) do
		neighbor_owners[ip] = mac
		if not ip_map[ip] or ip_map[ip].mac ~= mac then
			ip_map[ip] = { ip = ip, mac = mac, name = (cust and cust.name) or mac, icon = cust and cust.icon }
		end
	end
end

local daily = common.json_parse(common.readfile("/tmp/maofan-daily.json") or "")
	or common.json_parse(common.readfile("/etc/maofan/daily-stats.json") or "")
local known = type(daily) == "table" and type(daily.known_clients) == "table" and daily.known_clients or {}
for ip, mac in pairs(client_ips.build(neighbors, hints, known, leases.dhcp_leases, nil, router_ips)) do
	if not ip_map[ip] then
		local cust = custom_by_mac[mac]
		local previous = type(known[mac]) == "table" and known[mac] or {}
		ip_map[ip] = { ip = ip, mac = mac, name = (cust and cust.name) or hostnames.name(previous.name) or mac, icon = cust and cust.icon }
	end
end
for ip in pairs(router_ips) do ip_map[ip] = nil end

for ip, device in pairs(ip_map) do
	local cust = custom_by_mac[device.mac]
	device.name = (cust and cust.name) or local_names[device.mac]
		or (neighbor_owners[ip] == device.mac and resolved_by_mac[device.mac])
		or hostnames.lookup(hostname_cache, device.mac, ip) or hostnames.name(device.name) or device.mac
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

local ct_file = io.open("/proc/net/nf_conntrack", "r")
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
local function grp_rank(g)
	if g == "established" then return 2 end
	if g == "closing" then return 0 end
	return 1
end

local function better(a, b)
	local sa, sb = grp_rank(a.state_group), grp_rank(b.state_group)
	if sa ~= sb then return sa > sb end
	if a.bytes ~= b.bytes then return a.bytes > b.bytes end
	return a.timeout > b.timeout
end

local matched = 0
-- Worst retained connection at the root; only K retained objects are allocated.
local function retain(proto, state, grp, src, sport, dst, dport, svc, name, timeout, bytes)
	matched = matched + 1
	local root = entries[1]
	local rank = grp_rank(grp)
	if #entries >= limit then
		local rr = grp_rank(root.state_group)
		if rank < rr or (rank == rr and (bytes < root.bytes or (bytes == root.bytes and timeout <= root.timeout))) then return end
	end
	local entry = (#entries >= limit) and root or common.obj()
	entry.proto, entry.state, entry.state_group = proto, state, grp
	entry.src_ip, entry.src_port, entry.dst_ip, entry.dst_port = src, sport, dst, dport
	entry.service, entry.device_name, entry.timeout, entry.bytes = svc, name, timeout, bytes
	if #entries < limit then
		local i = #entries + 1
		entries[i] = entry
		while i > 1 do
			local parent = math.floor(i / 2)
			if not better(entries[parent], entry) then break end
			entries[i], entries[parent] = entries[parent], entry
			i = parent
		end
	else
		entries[1] = entry
		local i = 1
		while i * 2 <= #entries do
			local child = i * 2
			if child < #entries and better(entries[child], entries[child + 1]) then child = child + 1 end
			if not better(entry, entries[child]) then break end
			entries[i], entries[child] = entries[child], entry
			i = child
		end
	end
end

local lan_ip_fallback = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil
local filter_ip_lc = filter_ip:lower()
local filter_mac = ip_map[filter_ip] and ip_map[filter_ip].mac
if filter_ip_lc:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then filter_mac = filter_ip_lc end

if ct_file then
	for line in ct_file:lines() do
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
				local total_bytes, assured = 0, false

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
								src_ip = iputil.normalize_ip(v)
							elseif k == "dst" and dst_ip == nil then
								dst_ip = iputil.normalize_ip(v)
							elseif k == "sport" and src_port == nil then
								src_port = tonumber(v)
							elseif k == "dport" and dst_port == nil then
								dst_port = tonumber(v)
							elseif k == "bytes" then
								total_bytes = total_bytes + (tonumber(v) or 0)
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

					local owner_ip, dev = src_ip, nil
					local _, _, reply_src, reply_dst = ct.conntrack_endpoints(line)
					local endpoints = { src_ip, dst_ip, reply_src, reply_dst }
					local filter_device_match = false
					for _, ip in pairs(endpoints) do
						local candidate = ip_map[ip]
						if candidate and not dev then owner_ip, dev = ip, candidate end
						if filter_mac and candidate and candidate.mac == filter_mac then filter_device_match = true end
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
						elseif not filter_device_match and src_ip ~= filter_ip and dst_ip ~= filter_ip
							and reply_src ~= filter_ip and reply_dst ~= filter_ip then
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
						retain(proto, (#raw_state > 0) and raw_state or (assured and "ASSURED" or "ACTIVE"),
							grp, src_ip, src_port, dst_ip, dst_port, svc, dev_name, timeout, total_bytes)
					end
				end
			end
		end
	end

	ct_file:close()
end

local devices_ranked = {}
for _, v in pairs(by_device) do
	devices_ranked[#devices_ranked + 1] = v
end
table.sort(devices_ranked, function(a, b) return a.count > b.count end)

local top_devices = common.arr()
for i = 1, math.min(14, #devices_ranked) do
	top_devices[i] = devices_ranked[i]
end

table.sort(entries, better)
local out_entries = common.arr()
for i = 1, #entries do
	entries[i].state_group = nil
	out_entries[i] = entries[i]
end

if bus and bus.close then pcall(bus.close, bus) end

io.write(common.json_encode(common.obj({
	summary = summary,
	devices = top_devices,
	matched = matched,
	entries = out_entries
})), "\n")
