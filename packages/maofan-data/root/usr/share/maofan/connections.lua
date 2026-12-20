#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"
local clients = require "clients"
local iputil = require "iputil"
local client_ips = require "client_ips"
local hostnames = require "hostnames"
local graph_mod = require "connections_graph"

local bus = common.ubus_connect()
local cfg = common.uci_cursor()

local function call(obj, method, args)
	return common.ubus_call(bus, obj, method, args)
end

local req = common.read_stdin_json(4096) or {}
local filter_ip_raw = type(req.ip) == "string" and common.trim(req.ip) or ""
local filter_ip_lc = filter_ip_raw:lower()
local filter_ip = iputil.normalize_ip(filter_ip_raw) or filter_ip_lc
local filter_proto = type(req.proto) == "string" and common.trim(req.proto):lower() or ""
local filter_state = type(req.state) == "string" and common.trim(req.state):lower() or ""
local filter_q = type(req.q) == "string" and common.trim(req.q):lower() or ""
local limit = tonumber(req.limit) or 200
if limit < 10 then limit = 200 end
if limit > 500 then limit = 500 end
limit = math.floor(limit)

-- A missing graph member is the legacy API. An empty graph member explicitly
-- disables graph work, which lets rpcd advertise the optional argument.
local graph_mode = nil
if type(req.graph) == "string" and req.graph ~= "" then
	if req.graph == "ip" or req.graph == "port" or req.graph == "subnet" then graph_mode = req.graph end
end
local graph_scope = (req.scope == "all") and "all" or "external"
local graph_target = type(req.target) == "string" and common.trim(req.target) or ""

local custom_by_mac = clients.custom(cfg)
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
			ip_map[lease_ip] = { ip = lease_ip, mac = lmac, name = (cust and cust.name) or hostnames.name(lease.hostname) or lmac, icon = cust and cust.icon or nil }
		elseif device.mac == lmac and not hostnames.name(device.name) then
			device.name = (cust and cust.name) or hostnames.name(lease.hostname) or device.name
		end
	end
end

local dump = call("network.interface", "dump", {})
local dump_list = type(dump.interface) == "table" and dump.interface or {}
local lan = nil
for _, item in ipairs(dump_list) do
	if type(item) == "table" and item.interface == "lan" then lan = item; break end
end
if not lan then lan = call("network.interface.lan", "status") end

local router_ips = wan_mod.collect_router_ips(dump_list)
for ip in pairs(wan_mod.collect_router_ips({ lan })) do router_ips[ip] = true end

local hostname_cache = hostnames.load(cfg, lan)
local local_names = hostnames.local_names(cfg, leases.dhcp_leases)
local neighbor_owners, resolved_by_mac = {}, {}
local neighbors = clients.neighbors(lan.l3_device or lan.device, false, dump_list, cfg)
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
	if proto == "udp" and dport == 443 then return "QUIC" end
	return SERVICE_PORTS[dport]
end

local function state_group(proto, raw_state, assured)
	if proto == "tcp" then
		if raw_state == "ESTABLISHED" then return "established" end
		if graph_mode and (raw_state == "SYN_SENT" or raw_state == "SYN_RECV") then return "connecting" end
		if raw_state == "TIME_WAIT" or raw_state == "CLOSE_WAIT" or raw_state == "FIN_WAIT" or raw_state == "LAST_ACK" or raw_state == "CLOSE" then return "closing" end
		return "other"
	end
	if proto == "udp" then return assured and "established" or "other" end
	return "other"
end

local ct_file = io.open("/proc/net/nf_conntrack", "r")
local summary = common.obj({
	total = 0, max = common.read_num("/proc/sys/net/netfilter/nf_conntrack_max") or 0,
	tcp = 0, tcp_established = 0, tcp_closing = 0,
	udp = 0, udp_assured = 0, other = 0
})
local by_device, entries = {}, {}
local graph = graph_mode and common.obj({
	devices = common.arr(), targets = common.arr(), edges = common.arr(), ignored = 0, excluded = 0, target_filtered = 0,
	target_count = 0, device_count = 0, sampled = false, accounting = false,
	omitted_devices = 0, omitted_targets = 0, omitted_edges = 0, omitted_flows = 0
}) or nil
local graph_devices, graph_targets, graph_edges = {}, {}, {}
local GRAPH_MAX_DEVICES, GRAPH_MAX_TARGETS, GRAPH_MAX_EDGES = 256, 512, 2048
local GRAPH_MAX_BASELINES, BASELINE_TTL = 16384, 180
local baselines, next_baselines, now = {}, {}, os.time()
local baseline_count, device_count, target_count, edge_count = 0, 0, 0, 0
local accounting_seen, accounting_missing = false, false
if graph then
	summary.tcp_connecting = 0
	local cached = common.cache_read("connections-graph-accounting", BASELINE_TTL, "v1")
	if type(cached) == "table" and type(cached.flows) == "table" then baselines = cached.flows end
	graph_mod.prune(baselines, now, BASELINE_TTL, GRAPH_MAX_BASELINES)
end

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
local matched, filtered_summary = 0, graph and common.obj({ total = 0, max = summary.max, tcp = 0, tcp_established = 0, tcp_connecting = 0, tcp_closing = 0, udp = 0, udp_assured = 0, other = 0 }) or nil

local function retain(proto, state, grp, src, sport, dst, dport, svc, name, timeout, bytes)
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
		local i = #entries + 1; entries[i] = entry
		while i > 1 do
			local parent = math.floor(i / 2)
			if not better(entries[parent], entry) then break end
			entries[i], entries[parent] = entries[parent], entry; i = parent
		end
	else
		entries[1] = entry
		local i = 1
		while i * 2 <= #entries do
			local child = i * 2
			if child < #entries and better(entries[child], entries[child + 1]) then child = child + 1 end
			if not better(entry, entries[child]) then break end
			entries[i], entries[child] = entries[child], entry; i = child
		end
	end
end

local function add_rate(item, field, value)
	local unknown = field .. "_unknown"
	if value == nil then item[unknown] = true
	else item[field] = (item[field] or 0) + value end
end
local function add_protocol(target, label)
	if not label or target.protocols_seen[label] then return end
	local count = 0; for _ in pairs(target.protocols_seen) do count = count + 1 end
	if count < 16 then target.protocols_seen[label] = true; target.protocols[#target.protocols + 1] = label end
end
local function add_graph(flow, attr, target_key, target_label, svc, original_delta, reply_delta, elapsed)
	local dev = graph_devices[attr.device_key]
	local target = graph_targets[target_key]
	local edge_key = attr.device_key .. ">" .. target_key
	local edge = graph_edges[edge_key]
	-- Check all budgets before allocating any node: no empty orphan can reach sorting.
	local capped = false
	if not dev and device_count >= GRAPH_MAX_DEVICES then graph.omitted_devices = graph.omitted_devices + 1; capped = true end
	if not target and target_count >= GRAPH_MAX_TARGETS then graph.omitted_targets = graph.omitted_targets + 1; capped = true end
	if not edge and edge_count >= GRAPH_MAX_EDGES then graph.omitted_edges = graph.omitted_edges + 1; capped = true end
	if capped then graph.omitted_flows = graph.omitted_flows + 1; return end
	if not dev then dev = {}; graph_devices[attr.device_key] = dev; device_count = device_count + 1 end
	if not target then target = {}; graph_targets[target_key] = target; target_count = target_count + 1 end
	if not edge then edge = {}; graph_edges[edge_key] = edge; edge_count = edge_count + 1 end
	if not dev.count then
		dev.key, dev.ip, dev.mac, dev.name, dev.icon, dev.is_router = attr.device_key, attr.device_ip, attr.device_mac, attr.device_name, attr.device_icon, attr.is_router
		dev.count, dev.bytes, dev.protocols_seen = 0, 0, {}
		dev.protocols = common.arr(); dev.established, dev.connecting, dev.closing = 0, 0, 0
	end
	if not target.count then
		target.key, target.label, target.ip = target_key, target_label, attr.target_ip
		target.count, target.device_count, target.bytes, target.protocols_seen = 0, 0, 0, {}
		target.protocols = common.arr(); target.devices_seen = {}
		target.established, target.connecting, target.closing = 0, 0, 0
	end
	if not edge.count then
		edge.key, edge.source, edge.target = edge_key, attr.device_key, target_key
		edge.count, edge.bytes, edge.established, edge.connecting, edge.closing = 0, 0, 0, 0, 0
	end
	local bytes = flow.bytes or 0
	local rx, tx
	if attr.sends_original then tx, rx = original_delta, reply_delta else rx, tx = original_delta, reply_delta end
	if elapsed and elapsed > 0 then
		if rx ~= nil then rx = rx / elapsed end
		if tx ~= nil then tx = tx / elapsed end
	end
	for _, item in ipairs({ dev, target, edge }) do
		item.count = item.count + 1; item.bytes = item.bytes + bytes
		add_rate(item, "rx_rate", rx); add_rate(item, "tx_rate", tx)
	end
	if not target.devices_seen[attr.device_key] then target.devices_seen[attr.device_key] = true; target.device_count = target.device_count + 1 end
	if flow.group == "established" then dev.established, target.established, edge.established = dev.established + 1, target.established + 1, edge.established + 1
	elseif flow.group == "connecting" then dev.connecting, target.connecting, edge.connecting = dev.connecting + 1, target.connecting + 1, edge.connecting + 1
	elseif flow.group == "closing" then dev.closing, target.closing, edge.closing = dev.closing + 1, target.closing + 1, edge.closing + 1 end
	local port = attr.target_port
	local protocol_label = string.upper(flow.proto) .. (port and (":" .. tostring(port)) or "")
	if svc then protocol_label = protocol_label .. " " .. svc end
	add_protocol(target, protocol_label)
end


local lan_ip_fallback = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil
local filter_mac = ip_map[filter_ip] and ip_map[filter_ip].mac or nil
if filter_ip_lc:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then filter_mac = filter_ip_lc end

local function count_summary(sum, flow)
	sum.total = sum.total + 1
	if flow.proto == "tcp" then
		sum.tcp = sum.tcp + 1
		if flow.group == "established" then sum.tcp_established = sum.tcp_established + 1
		elseif flow.group == "connecting" then sum.tcp_connecting = sum.tcp_connecting + 1
		elseif flow.group == "closing" then sum.tcp_closing = sum.tcp_closing + 1 end
	elseif flow.proto == "udp" then
		sum.udp = sum.udp + 1
		if flow.assured then sum.udp_assured = sum.udp_assured + 1 end
	else sum.other = sum.other + 1 end
end

local function legacy_attribute(flow)
	local src, dst = flow.original.src, flow.original.dst
	local owner, dev = src, ip_map[src]
	if not dev and ip_map[dst] then owner, dev = dst, ip_map[dst] end
	if not dev and flow.reply then
		if ip_map[flow.reply.src] then owner, dev = flow.reply.src, ip_map[flow.reply.src]
		elseif ip_map[flow.reply.dst] then owner, dev = flow.reply.dst, ip_map[flow.reply.dst] end
	end
	local router = not dev and (router_ips[src] or router_ips[dst] or src == "127.0.0.1" or src == "::1") and true or false
	return {
		device_key = router and "__router__" or (dev and dev.mac or owner),
		device_ip = router and (lan_ip_fallback or src) or owner,
		device_mac = dev and dev.mac, device_name = router and "路由器自身" or (dev and dev.name or owner),
		device_icon = router and "router" or (dev and dev.icon), is_router = router
	}
end

local function matches_filter_mac(flow, attr)
	if not filter_mac then return false end
	if attr.device_mac == filter_mac then return true end
	local orig, rep = flow.original, flow.reply
	local function own(ip) local c = ip and ip_map[ip]; return c and c.mac == filter_mac end
	return own(orig.src) or own(orig.dst) or (rep and (own(rep.src) or own(rep.dst))) or false
end

local function matches(flow, attr, src, sport, dst, dport, svc)
	if filter_ip ~= "" then
		if filter_ip == "__router__" then
			if not attr.is_router then return false end
		elseif not matches_filter_mac(flow, attr) then
			local rsrc = not graph and flow.reply and flow.reply.src or nil
			local rdst = not graph and flow.reply and flow.reply.dst or nil
			if src ~= filter_ip and dst ~= filter_ip and rsrc ~= filter_ip and rdst ~= filter_ip
				and attr.device_mac ~= filter_ip_lc
				and (not graph or attr.device_key ~= filter_ip) then return false end
		end
	end
	if filter_proto ~= "" and filter_proto ~= "all" and flow.proto ~= filter_proto then return false end
	if filter_state ~= "" and filter_state ~= "all" and flow.group ~= filter_state
		and (not graph or flow.state:lower() ~= filter_state) then return false end
	if filter_q ~= "" then
		local hay = (attr.device_name .. " " .. src .. ":" .. tostring(sport or "") .. " " ..
			dst .. ":" .. tostring(dport or "") .. " " .. flow.proto .. " " .. tostring(svc or "") .. " " .. tostring(attr.device_mac or "")):lower()
		if not hay:find(filter_q, 1, true) then return false end
	end
	return true
end

local function sample_flow(flow)
	local original, reply, elapsed = flow.original_bytes ~= nil and 0 or nil, flow.reply_bytes ~= nil and 0 or nil, 0
	-- Sample independently of filters so changing the view does not lose its baseline.
	if (original ~= nil or reply ~= nil) and (next_baselines[flow.key] or baseline_count < GRAPH_MAX_BASELINES) then
		if not next_baselines[flow.key] then
			baseline_count = baseline_count + 1
			next_baselines[flow.key] = baselines[flow.key]
		end
		original, reply, elapsed = graph_mod.sample(next_baselines, flow.key, flow.original_bytes, flow.reply_bytes, now)
	end
	return original, reply, elapsed
end

if ct_file then
	for line in ct_file:lines() do
		local flow = graph_mod.parse_line(line, false)
		if flow then
			flow.group = state_group(flow.proto, flow.state, flow.assured)
			count_summary(summary, flow)
			local attr = graph and graph_mod.attribute(flow, ip_map, router_ips, lan_ip_fallback) or legacy_attribute(flow)
			local agg = by_device[attr.device_key]
			if not agg then
				agg = common.obj({ key = attr.device_key, ip = attr.device_ip, mac = attr.device_mac, name = attr.device_name,
					icon = attr.device_icon, is_router = attr.is_router, count = 0, tcp = 0, udp = 0 })
				by_device[attr.device_key] = agg
			end
			agg.count = agg.count + 1
			if flow.proto == "tcp" then agg.tcp = agg.tcp + 1 elseif flow.proto == "udp" then agg.udp = agg.udp + 1 end

			local src, sport, dst, dport = flow.original.src, flow.original.sport, flow.original.dst, flow.original.dport
			local target_key, original_delta, reply_delta, elapsed
			local pass = true
			if graph then
				src, sport, dst, dport = attr.device_ip, attr.device_port, attr.target_ip, attr.target_port
				target_key = graph_mod.target_key(graph_mode, dst, dport)
				original_delta, reply_delta, elapsed = sample_flow(flow)
				local ignored = graph_mod.is_ignored_ip(flow.original.src) or graph_mod.is_ignored_ip(flow.original.dst)
				if flow.reply then ignored = ignored or graph_mod.is_ignored_ip(flow.reply.src) or graph_mod.is_ignored_ip(flow.reply.dst) end
				if ignored then graph.ignored = graph.ignored + 1; pass = false
				elseif graph_scope == "external" and attr.target_local then graph.excluded = graph.excluded + 1; pass = false
				elseif graph_target ~= "" and graph_target ~= target_key then graph.target_filtered = graph.target_filtered + 1; pass = false end
			end
			local svc = dport and guess_service(flow.proto, dport) or nil
			-- One decision drives the list, summary and graph, even when graph budgets fill.
			if pass and matches(flow, attr, src, sport, dst, dport, svc) then
				matched = matched + 1
				if graph then
					count_summary(filtered_summary, flow)
					accounting_seen = true
					if not flow.accounting then accounting_missing = true end
					if elapsed > 0 and (original_delta ~= nil or reply_delta ~= nil) then graph.sampled = true end
					add_graph(flow, attr, target_key, graph_mod.target_label(graph_mode, dst, dport), svc, original_delta, reply_delta, elapsed)
				end
				retain(flow.proto, flow.state ~= "" and flow.state or (flow.assured and "ASSURED" or "ACTIVE"), flow.group,
					src, sport, dst, dport, svc, attr.device_name, flow.timeout, flow.bytes)
			end
		end
	end
	ct_file:close()
end

if graph then
	common.cache_write("connections-graph-accounting", { flows = next_baselines }, "v1")
	graph.accounting = accounting_seen and not accounting_missing
	local function sort_nodes(a, b) if a.count ~= b.count then return a.count > b.count end return a.key < b.key end
	local function finalize(item)
		item.protocols_seen, item.devices_seen = nil, nil
		if item.rx_rate_unknown then item.rx_rate = nil end
		if item.tx_rate_unknown then item.tx_rate = nil end
		item.rx_rate_unknown, item.tx_rate_unknown = nil, nil
	end
	local list = {}; for _, item in pairs(graph_devices) do finalize(item); list[#list + 1] = item end; table.sort(list, sort_nodes); for i = 1, #list do graph.devices[i] = list[i] end
	list = {}; for _, item in pairs(graph_targets) do finalize(item); list[#list + 1] = item end; table.sort(list, sort_nodes); for i = 1, #list do graph.targets[i] = list[i] end
	list = {}; for _, item in pairs(graph_edges) do finalize(item); list[#list + 1] = item end; table.sort(list, sort_nodes); for i = 1, #list do graph.edges[i] = list[i] end
	graph.target_count, graph.device_count = target_count, device_count
end

local devices_ranked = {}
for _, v in pairs(by_device) do devices_ranked[#devices_ranked + 1] = v end
table.sort(devices_ranked, function(a, b)
	if graph and a.count == b.count then return a.key < b.key end
	return a.count > b.count
end)
local top_devices = common.arr()
for i = 1, math.min(14, #devices_ranked) do top_devices[i] = devices_ranked[i] end

table.sort(entries, better)
local out_entries = common.arr()
for i = 1, #entries do entries[i].state_group = nil; out_entries[i] = entries[i] end
if bus and bus.close then pcall(bus.close, bus) end
local output = common.obj({ summary = summary, devices = top_devices, matched = matched, entries = out_entries })
if graph then output.graph, output.filtered_summary = graph, filtered_summary end
io.write(common.json_encode(output), "\n")
