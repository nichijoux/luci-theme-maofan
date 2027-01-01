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

local req = common.read_stdin_json(4096)
if type(req) ~= "table" then req = {} end
local filter_ip_raw = common.trim(req.ip)
local filter_ip_lc = filter_ip_raw:lower()
local filter_ip = iputil.normalize_ip(filter_ip_raw) or filter_ip_lc
local filter_proto = common.trim(req.proto):lower()
local filter_state = common.trim(req.state):lower()
local filter_q = common.trim(req.q):lower()
local limit = tonumber(req.limit) or 200
if limit < 10 then limit = 200 end
if limit > 500 then limit = 500 end
limit = math.floor(limit)

-- A missing graph member is the legacy API. An empty graph member explicitly
-- disables graph work, which lets rpcd advertise the optional argument.
local graph_mode = (req.graph == "ip" or req.graph == "port" or req.graph == "subnet") and req.graph or nil
local graph_scope = (req.scope == "all") and "all" or "external"
local graph_target = common.trim(req.target)

local custom_by_mac = clients.custom(cfg)
local hints, leases = client_ips.discover(call)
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
local local_names = hostnames.local_names(cfg, leases)
local neighbors = clients.neighbors(lan.l3_device or lan.device, false, dump_list, cfg)
local daily = common.read_daily()
local known = type(daily.known_clients) == "table" and daily.known_clients or {}
client_ips.prune(known, os.time())
-- Build ownership once, then decorate the winning address. A newer lease
-- or neighbor must never inherit an older owner's label or icon.
local sources, ip_map = {}, {}
local owners = client_ips.build(neighbors, hints, known, leases, client_ips.static_hosts(cfg), router_ips, sources)
for ip, mac in pairs(owners) do
	local cust, source, hint = custom_by_mac[mac], sources[ip], hints[mac]
	local name = (cust and cust.name) or local_names[mac]
		or (source == neighbors[mac] and hostnames.lookup(hostname_cache, mac, source.ip))
		or hostnames.lookup(hostname_cache, mac, ip)
	if not name then
		if source == known[mac] then
			name = hostnames.name(source.name)
		else
			name = hostnames.name(hint and hint.name) or hostnames.name(source.hostname)
		end
	end
	ip_map[ip] = { mac = mac, name = name or mac, icon = cust and cust.icon }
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
local maximum = common.read_num("/proc/sys/net/netfilter/nf_conntrack_max") or 0
local function new_summary()
	return common.obj({ total = 0, max = maximum, tcp = 0, tcp_established = 0, tcp_closing = 0,
		tcp_connecting = graph_mode and 0 or nil, udp = 0, udp_assured = 0, other = 0 })
end
local summary, filtered_summary, matched = new_summary(), graph_mode and new_summary(), 0
local by_device, entries = {}, common.arr()
local graph = graph_mode and common.obj({
	devices = common.arr(), targets = common.arr(), edges = common.arr(), ignored = 0, excluded = 0, target_filtered = 0,
	target_count = 0, device_count = 0, sampled = false, accounting = false,
	omitted_devices = 0, omitted_targets = 0, omitted_edges = 0, omitted_flows = 0
}) or nil
local graph_devices, graph_targets, graph_edges = {}, {}, {}
local GRAPH_MAX_DEVICES, GRAPH_MAX_TARGETS, GRAPH_MAX_EDGES = 256, 512, 2048
local GRAPH_MAX_BASELINES, BASELINE_TTL = 16384, 180
local baselines, next_baselines, now, legacy_keys = {}, {}, os.time()
local baseline_count, device_count, target_count, edge_count = 0, 0, 0, 0
local accounting_seen, accounting_missing = false, false
if graph then
	local cached = common.cache_read("connections-graph-accounting", BASELINE_TTL, "v1")
	if type(cached) == "table" and type(cached.flows) == "table" then
		baselines, legacy_keys = cached.flows, not cached.compact
	end
	graph_mod.prune(baselines, now, BASELINE_TTL, GRAPH_MAX_BASELINES)
end

-- Keep the worst retained entry at the root. Cache the state rank once
-- and move children into the hole instead of swapping two entries per level.
local ranks = { established = 2, connecting = 1, other = 1, closing = 0 }
local function better(a, b)
	if a.rank ~= b.rank then return a.rank > b.rank end
	if a.bytes ~= b.bytes then return a.bytes > b.bytes end
	return a.timeout > b.timeout
end

local function retain(flow, src, sport, dst, dport, svc, name)
	local rank, bytes, timeout = ranks[flow.group], flow.bytes, flow.timeout
	local n, root = #entries, entries[1]
	if n >= limit and (rank < root.rank or (rank == root.rank and
		(bytes < root.bytes or (bytes == root.bytes and timeout <= root.timeout)))) then return end
	local entry = n >= limit and root or common.obj()
	entry.rank, entry.proto = rank, flow.proto
	entry.state = flow.state ~= "" and flow.state or (flow.assured and "ASSURED" or "ACTIVE")
	entry.src_ip, entry.src_port, entry.dst_ip, entry.dst_port = src, sport, dst, dport
	entry.service, entry.device_name, entry.timeout, entry.bytes = svc, name, timeout, bytes
	local i = 1
	if n < limit then
		i = n + 1
		while i > 1 do
			local parent = math.floor(i / 2)
			if not better(entries[parent], entry) then break end
			entries[i], i = entries[parent], parent
		end
	else
		while i * 2 <= n do
			local child = i * 2
			if child < n and better(entries[child], entries[child + 1]) then child = child + 1 end
			if not better(entry, entries[child]) then break end
			entries[i], i = entries[child], child
		end
	end
	entries[i] = entry
end

local function counters(key)
	return { key = key, count = 0, bytes = 0, established = 0, connecting = 0, closing = 0, rx_rate = 0, tx_rate = 0 }
end

local function accumulate(item, flow, rx, tx)
	item.count = item.count + 1
	item.bytes = item.bytes + flow.bytes
	if flow.group ~= "other" then item[flow.group] = item[flow.group] + 1 end
	-- One missing counter makes the whole direction unknown.
	item.rx_rate = rx and item.rx_rate and item.rx_rate + rx
	item.tx_rate = tx and item.tx_rate and item.tx_rate + tx
end

local function add_graph(flow, attr, target_key, svc, original_delta, reply_delta, elapsed)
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
	if not dev then
		dev = counters(attr.device_key)
		dev.ip, dev.mac, dev.name = attr.device_ip, attr.device_mac, attr.device_name
		dev.icon, dev.is_router, dev.protocols = attr.device_icon, attr.is_router, common.arr()
		graph_devices[dev.key], device_count = dev, device_count + 1
	end
	if not target then
		target = counters(target_key)
		target.label, target.ip, target.device_count = target_key, attr.target_ip, 0
		target.protocols, target.protocols_seen = common.arr(), {}
		graph_targets[target_key], target_count = target, target_count + 1
	end
	if not edge then
		edge = counters(edge_key)
		edge.source, edge.target = attr.device_key, target_key
		graph_edges[edge_key], edge_count = edge, edge_count + 1
		target.device_count = target.device_count + 1
	end
	local rx, tx
	if attr.sends_original then tx, rx = original_delta, reply_delta else rx, tx = original_delta, reply_delta end
	if elapsed and elapsed > 0 then
		if rx ~= nil then rx = rx / elapsed end
		if tx ~= nil then tx = tx / elapsed end
	end
	accumulate(dev, flow, rx, tx)
	accumulate(target, flow, rx, tx)
	accumulate(edge, flow, rx, tx)
	if #target.protocols < 16 then
		local port = attr.target_port
		local label = flow.proto:upper() .. (port and ":" .. port or "") .. (svc and " " .. svc or "")
		if not target.protocols_seen[label] then
			target.protocols_seen[label] = true
			target.protocols[#target.protocols + 1] = label
		end
	end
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
			next_baselines[flow.key] = baselines[flow.key] or (legacy_keys and baselines[graph_mod.legacy_key(flow)]) or nil
		end
		original, reply, elapsed = graph_mod.sample(next_baselines, flow.key, flow.original_bytes, flow.reply_bytes, now)
	end
	return original, reply, elapsed
end

if ct_file then
	local first, second = {}, {}
	for line in ct_file:lines() do
		local flow = graph_mod.parse_line(line, false, not graph, first, second)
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
				target_key = graph_mod.target_key(graph_mode, dst, dport, true)
				original_delta, reply_delta, elapsed = sample_flow(flow)
				if graph_mod.ignored(flow) then graph.ignored = graph.ignored + 1; pass = false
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
					add_graph(flow, attr, target_key, svc, original_delta, reply_delta, elapsed)
				end
				retain(flow, src, sport, dst, dport, svc, attr.device_name)
			end
		end
	end
	ct_file:close()
end

if graph then
	common.cache_write("connections-graph-accounting", { flows = next_baselines, compact = true }, "v1")
	graph.accounting = accounting_seen and not accounting_missing
	local function sort_nodes(a, b) if a.count ~= b.count then return a.count > b.count end return a.key < b.key end
	local function collect(items, list)
		for _, item in pairs(items) do
			item.protocols_seen = nil
			list[#list + 1] = item
		end
		table.sort(list, sort_nodes)
	end
	collect(graph_devices, graph.devices)
	collect(graph_targets, graph.targets)
	collect(graph_edges, graph.edges)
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
for i = 1, #entries do entries[i].rank = nil end
if bus and bus.close then pcall(bus.close, bus) end
local output = common.obj({ summary = summary, devices = top_devices, matched = matched, entries = entries })
if graph then output.graph, output.filtered_summary = graph, filtered_summary end
io.write(common.json_encode(output), "\n")
