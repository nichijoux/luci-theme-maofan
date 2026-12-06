#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local ct_acct = require "conntrack_accounting"
local wan_mod = require "wan"
local clients = require "clients"
local hostnames = require "hostnames"
local collector_pid = common.nixio and common.nixio.getpid()
if collector_pid then common.writefile("/tmp/maofan-collector.pid", tostring(collector_pid)) end

local HISTORY_PATH = "/tmp/maofan-history.json"
local HISTORY_TMP = "/tmp/maofan-history.json.new"
local DAILY_RAM_PATH = "/tmp/maofan-daily.json"
local DAILY_RAM_TMP = "/tmp/maofan-daily.json.new"
local DAILY_FLASH_DIR = "/etc/maofan"
local DAILY_FLASH_PATH = "/etc/maofan/daily-stats.json"
local DAILY_FLASH_TMP = "/etc/maofan/daily-stats.json.new"
local DAILY_KEEP_DAYS = 7
local CLIENT_KEEP_DAYS = 30
local CLIENT_MAX_KNOWN = 128
local DAILY_FLUSH_INTERVAL = 21600 -- 6 hours to minimize flash writes
local NAT_PATH = "/tmp/maofan-nat.json"
local NAT_LOCK = "/tmp/maofan-nat.lock"
local DEVICE_INTERVAL = 30
local DEVICE_HISTORY_POINTS = 16
local DEVICE_TTL = 1800
local PING_INTERVAL = 15
local NAT_REFRESH_INTERVAL = 43200 -- 12 hours
local NAT_RETRY_COOLDOWN = 300
local WALLPAPER_PATH = "/tmp/maofan-wallpapers.json"
local WALLPAPER_LOCK = "/tmp/maofan-wallpapers.lock"
local WALLPAPER_REFRESH_INTERVAL = 21600 -- 6 hours
local WALLPAPER_RETRY_COOLDOWN = 900 -- 15 minutes

local cfg = common.uci_cursor()
local stun_host = (cfg and cfg:get("maofan", "main", "stun_host")) or "stun6.gou.fan"
local auto_nat = ((cfg and cfg:get("maofan", "main", "auto_nat")) or "1") ~= "0"
local wallpaper_mode = common.trim(tostring((cfg and cfg:get("maofan", "main", "wallpaper_mode")) or "bing")):lower()

local interval = tonumber((cfg and cfg:get("maofan", "main", "interval")) or 3) or 3
if interval < 1 then interval = 3 end
if interval > 30 then interval = 30 end

local history_minutes = tonumber((cfg and cfg:get("maofan", "main", "history_minutes")) or 15) or 15
if history_minutes < 1 then history_minutes = 15 end
if history_minutes > 60 then history_minutes = 60 end

local history_seconds = history_minutes * 60
local max_samples = math.floor(history_seconds / interval) + 2

local bus = common.ubus_connect()

local function ubus_call(obj, method, args)
	if not bus then
		bus = common.ubus_connect()
	end
	if not bus then
		return {}
	end
	local ok, res = pcall(bus.call, bus, obj, method, args or {})
	if ok and type(res) == "table" then
		return res
	end
	pcall(bus.close, bus)
	bus = common.ubus_connect()
	if not bus then
		return {}
	end
	local ok2, res2 = pcall(bus.call, bus, obj, method, args or {})
	if ok2 and type(res2) == "table" then
		return res2
	end
	return {}
end

local function read_uptime()
	local raw = common.readfile("/proc/uptime")
	if not raw then return nil end
	local first = raw:match("^%s*(%S+)")
	return tonumber(first)
end

local function read_cpu_ticks()
	local raw = common.readfile("/proc/stat")
	if not raw then return nil end
	local line = raw:match("^([^\n]+)")
	if not line then return nil end
	local parts = common.split_ws(line)
	if #parts < 5 then return nil end
	local ticks = {}
	for i = 2, #parts do
		ticks[#ticks + 1] = tonumber(parts[i]) or 0
	end
	return ticks
end

local function calc_cpu(now_ticks, prev_ticks)
	if not now_ticks or not prev_ticks or #now_ticks ~= #prev_ticks then
		return nil
	end
	local total = 0
	local limit = math.min(#now_ticks, 8)
	local diffs = {}
	for i = 1, limit do
		local d = now_ticks[i] - prev_ticks[i]
		if d < 0 then return nil end
		diffs[i] = d
		total = total + d
	end
	if total <= 0 then return nil end
	local idle = diffs[4] + (diffs[5] or 0)
	local pct = 100.0 * (1.0 - idle / total)
	if pct < 0 then pct = 0 end
	if pct > 100 then pct = 100 end
	return common.round(pct * 10.0) / 10.0
end

local function read_nlbw_totals()
	return clients.accounting(true)
end

local function load_existing(now, wan_info)
	local raw = common.readfile(HISTORY_PATH)
	if not raw then return nil end
	local data = common.json_parse(raw)
	if type(data) ~= "table" then return nil end
	local primary_name = (wan_info and wan_info.primary and wan_info.primary.name) or "wan"
	if data.wan_sig ~= nil then
		if data.wan_sig ~= wan_info.signature then return nil end
	elseif data.wan ~= primary_name then
		return nil
	end
	if now - (tonumber(data.updated) or 0) > history_seconds then
		return nil
	end
	return data
end

local wan_device = nil
local wan_names = common.arr()
local wan_sig = ""
local wan_up_devices = common.arr()
local wan_samples = common.arr()
local wan_latest = nil
local wan_rates = common.obj()
local prev_wan_counters = {}
local prev_cpu = nil
local cpu_percent = nil

local devices = {}
local device_updated = nil
local prev_totals = nil
local prev_totals_mono = nil
local last_device_poll_mono = -DEVICE_INTERVAL
local last_nat_attempt_mono = -NAT_RETRY_COOLDOWN
local last_wp_attempt_mono = -WALLPAPER_RETRY_COOLDOWN
local last_wan_state = {}
local wan_latencies = {}
local gateway_latency_ms = nil
local gateway_latency_ip = nil

-- Built-in conntrack per-device traffic fallback
local CT_POLL_INTERVAL = 6
local CT_DEVICE_INTERVAL = 12
local accounting_source = "none"
local nlbw_probe_done = false
local nlbw_available = false
local last_nlbw_check_mono = -300
local ct_enabled_tried = false
local ct_flow_baselines = {}
local ct_totals = {}
local tproxy_flow_baselines = {}
local tproxy_totals = {}
local prev_tproxy_totals = nil
local ss_bin = false
local ct_last_poll_mono = -CT_POLL_INTERVAL
local lan_ip_to_mac = {}
local lan_self_ip = nil
local router_ip_set = {}

local function resolve_ss_bin()
	if ss_bin ~= false then return ss_bin end
	for _, p in ipairs({ "/usr/sbin/ss", "/sbin/ss", "/usr/bin/ss", "/bin/ss" }) do
		if common.fs_access(p, "x") then
			ss_bin = p
			return ss_bin
		end
	end
	ss_bin = nil
	return nil
end

local function sample_tproxy_sockets()
	local bin = resolve_ss_bin()
	if not bin or not next(lan_ip_to_mac) then return nil end
	local raw = common.run_cmd(bin .. " -tin state established 2>/dev/null", 131072)
	if not raw or #raw == 0 then return nil end
	return ct_acct.parse_ss_tproxy(raw, lan_ip_to_mac, router_ip_set)
end

local function normalize_ip(ip)
	return ip and ip:find(":", 1, true) and ip:lower() or ip
end

local function refresh_router_ips(wan_info)
	local ips = wan_mod.collect_router_ips((wan_info and wan_info.dump_list) or {})
	local next_ips = {}
	for ip in pairs(ips) do next_ips[normalize_ip(ip)] = true end
	if lan_self_ip then next_ips[normalize_ip(lan_self_ip)] = true end
	router_ip_set = next_ips
end

local function probe_all_gateways(mono, wan_info)
	local active = {}
	for _, w in ipairs((wan_info and wan_info.wans) or {}) do
		active[w.name] = true
		local gw = w.gateway
		if not w.up or not gw or not gw:match("^%d+%.%d+%.%d+%.%d+$") then
			wan_latencies[w.name] = { ms = nil, ip = nil, miss = 0, last_mono = mono or 0 }
		else
			local st = wan_latencies[w.name] or { ms = nil, ip = gw, miss = 0, last_mono = -PING_INTERVAL }
			if st.ip ~= gw then
				st.ip = gw
				st.ms = nil
				st.miss = 0
				st.last_mono = -PING_INTERVAL
			end
			local ping_gap = (st.miss >= 3) and (PING_INTERVAL * 4) or PING_INTERVAL
			if mono ~= nil and (mono - st.last_mono) >= ping_gap then
				st.last_mono = mono
				local iface_opt = (type(w.device) == "string" and #w.device <= 32 and w.device:match("^[A-Za-z0-9_.:%-]+$"))
					and ("-I " .. w.device .. " ") or ""
				local out = common.run_cmd("/bin/ping -c 1 -W 1 " .. iface_opt .. gw .. " 2>/dev/null", 4096)
				local tms = out:match("time[=<]([0-9.]+)%s*ms")
				if tms and tonumber(tms) then
					st.ms = common.round(tonumber(tms) * 10.0) / 10.0
					st.miss = 0
				else
					st.miss = st.miss + 1
					if st.miss >= 3 then st.ms = nil end
				end
			end
			wan_latencies[w.name] = st
		end
	end
	for k in pairs(wan_latencies) do
		if not active[k] then wan_latencies[k] = nil end
	end
	local p = wan_info and wan_info.primary or nil
	if p and wan_latencies[p.name] then
		gateway_latency_ms = wan_latencies[p.name].ms
		gateway_latency_ip = wan_latencies[p.name].ip
	else
		gateway_latency_ms = nil
		gateway_latency_ip = nil
	end
end

local function date_key(ts)
	return os.date("%Y-%m-%d", ts)
end

local function recent_date_keys(now_ts)
	local out = {}
	for i = DAILY_KEEP_DAYS - 1, 0, -1 do
		out[#out + 1] = date_key(now_ts - i * 86400)
	end
	return out
end

local function empty_hourly()
	local arr = common.arr()
	for h = 1, 24 do
		arr[h] = common.arr({ 0, 0 })
	end
	return arr
end

local function load_daily_state(now_ts)
	local today_k = date_key(now_ts)
	local state = {
		days = common.obj(),
		wan_days = common.obj(),
		wan_hourly_day = today_k,
		wan_hourly = empty_hourly(),
		known_clients = common.obj()
	}
	for _, p in ipairs({ DAILY_RAM_PATH, DAILY_FLASH_PATH }) do
		local raw = common.readfile(p)
		if raw then
			local parsed = common.json_parse(raw)
			if type(parsed) == "table" then
				if type(parsed.days) == "table" then state.days = common.obj(parsed.days) end
				if type(parsed.wan_days) == "table" then state.wan_days = common.obj(parsed.wan_days) end
				if parsed.wan_hourly_day == today_k and type(parsed.wan_hourly) == "table" and #parsed.wan_hourly == 24 then
					local hh = common.arr()
					for h = 1, 24 do
						local hp = parsed.wan_hourly[h]
						hh[h] = common.arr({
							type(hp) == "table" and (tonumber(hp[1]) or 0) or 0,
							type(hp) == "table" and (tonumber(hp[2]) or 0) or 0
						})
					end
					state.wan_hourly = hh
				end
				if type(parsed.known_clients) == "table" then state.known_clients = common.obj(parsed.known_clients) end
				return state
			end
		end
	end
	return state
end

local daily_init = load_daily_state(os.time())
local daily_days = daily_init.days
local wan_days = daily_init.wan_days
local wan_hourly_day = daily_init.wan_hourly_day
local wan_hourly = daily_init.wan_hourly
local known_clients = daily_init.known_clients
local daily_dirty = false
local last_daily_day = date_key(os.time())
local last_daily_flush = os.time()

local function prune_daily_days(now_ts)
	local allowed = {}
	for _, k in ipairs(recent_date_keys(now_ts)) do
		allowed[k] = true
	end
	for d in pairs(daily_days) do
		if not allowed[d] then
			daily_days[d] = nil
			daily_dirty = true
		end
	end
	for d in pairs(wan_days) do
		if not allowed[d] then
			wan_days[d] = nil
			daily_dirty = true
		end
	end
	local cutoff_client = now_ts - CLIENT_KEEP_DAYS * 86400
	local macs = {}
	for mac, item in pairs(known_clients) do
		if type(item) ~= "table" or (tonumber(item.last_seen) or 0) < cutoff_client then
			known_clients[mac] = nil
			daily_dirty = true
		else
			macs[#macs + 1] = mac
		end
	end
	if #macs > CLIENT_MAX_KNOWN then
		table.sort(macs, function(a, b)
			local la = (known_clients[a] and tonumber(known_clients[a].last_seen)) or 0
			local lb = (known_clients[b] and tonumber(known_clients[b].last_seen)) or 0
			return la > lb
		end)
		for i = CLIENT_MAX_KNOWN + 1, #macs do
			known_clients[macs[i]] = nil
		end
		daily_dirty = true
	end
end

local function build_daily_payload(now_ts)
	prune_daily_days(now_ts)
	return common.obj({
		version = 2,
		updated = now_ts,
		today = date_key(now_ts),
		days = common.obj(daily_days),
		wan_days = common.obj(wan_days),
		wan_hourly_day = wan_hourly_day,
		wan_hourly = wan_hourly,
		known_clients = common.obj(known_clients)
	})
end

local function write_daily_ram(now_ts)
	common.writefile_atomic(DAILY_RAM_PATH, DAILY_RAM_TMP, common.json_encode(build_daily_payload(now_ts)))
end

local function flush_daily_flash(now_ts)
	if not daily_dirty and common.fs_access(DAILY_FLASH_PATH) then
		return
	end
	if not common.fs_access(DAILY_FLASH_DIR) then
		common.fs_mkdir(DAILY_FLASH_DIR, 755)
	end
	if common.writefile_atomic(DAILY_FLASH_PATH, DAILY_FLASH_TMP, common.json_encode(build_daily_payload(now_ts))) then
		daily_dirty = false
		last_daily_flush = now_ts
	end
end

local function poll_known_clients(now_ts)
	local lan = ubus_call("network.interface.lan", "status")
	local lan_dev = lan.l3_device
	lan_self_ip = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil
	if not lan_dev then return false end

	local hints = ubus_call("luci-rpc", "getHostHints")
	local names = {}
	for mac, v in pairs(hints) do
		names[tostring(mac):lower()] = v
	end

	local wifi_band = {}
	for _, radio in ipairs(clients.wifi(ubus_call, true)) do
		local rinfo = radio.info
		local band = ((tonumber(rinfo.frequency) or 0) >= 5000) and "5 GHz" or "2.4 GHz"
		for _, st in ipairs(radio.assoc) do
			if type(st) == "table" and st.mac then
				wifi_band[st.mac:lower()] = band
			end
		end
	end

	local neigh_map = clients.neighbors(lan_dev, true)
	local leases = (ubus_call("luci-rpc", "getDHCPLeases")).dhcp_leases or {}
	local local_names = hostnames.local_names(cfg, leases)
	local hostname_cache = hostnames.refresh(cfg, ubus_call, lan, neigh_map, local_names, now_ts)
	local hostname_signature = hostnames.signature(cfg, lan)
	local seen_now = {}
	for mac in pairs(wifi_band) do
		local n = neigh_map[mac] or {}
		seen_now[mac] = { ip = n.ip, ipv6 = n.ipv6 }
	end
	for mac, n in pairs(neigh_map) do
		if not seen_now[mac] then
			local prev_acc = (known_clients[mac] and known_clients[mac].access) or ""
			local was_wifi = prev_acc:find("Wi-Fi", 1, true) ~= nil
			if n._v4_active or n._v6_active or (n._v4_stale and not was_wifi) then
				seen_now[mac] = { ip = n.ip, ipv6 = n.ipv6 }
			end
		end
	end

	local changed = false
	for mac, info in pairs(seen_now) do
		local prev = known_clients[mac] or {}
		local hint_ip = (names[mac] and type(names[mac].ipaddrs) == "table") and names[mac].ipaddrs[1] or nil
		local ip = info.ip or hint_ip or prev.ip
		local ipv6 = info.ipv6 or prev.ipv6
		local upstream_name = hostnames.lookup(hostname_cache, mac, ip, now_ts)
		local hint_name = hostnames.name(names[mac] and names[mac].name)
		local hname = local_names[mac] or upstream_name or hint_name or hostnames.history(prev, ip, hostname_signature, now_ts)
		local name_source = local_names[mac] and "local" or upstream_name and "upstream" or hint_name and "hint" or prev.name_source
		local name_resolved = upstream_name and hostname_cache[mac].updated or prev.name_resolved
		if wifi_band[mac] or ip or hname then
			local access
			if wifi_band[mac] then
				access = "Wi-Fi · " .. wifi_band[mac]
			elseif prev.access and not prev.access:find("Wi-Fi", 1, true) then
				access = prev.access
			else
				access = "有线"
			end
			known_clients[mac] = common.obj({
				name = hname,
				name_source = name_source,
				name_resolved = name_source == "upstream" and name_resolved or nil,
				name_signature = name_source == "upstream" and hostname_signature or nil,
				ip = ip,
				ipv6 = ipv6,
				access = access,
				last_seen = now_ts
			})
			changed = true
		end
	end

	local next_ip_map = {}
	for mac, item in pairs(known_clients) do
		if type(item) == "table" then
			if item.ip and item.ip ~= lan_self_ip then next_ip_map[item.ip] = mac end
			if item.ipv6 and item.ipv6 ~= lan_self_ip and item.ipv6:lower():sub(1, 5) ~= "fe80:" then
				next_ip_map[item.ipv6:lower()] = mac
			end
		end
	end
	for _, lease in ipairs(leases) do
		if type(lease) == "table" and lease.ipaddr and lease.macaddr and lease.ipaddr ~= lan_self_ip then
			next_ip_map[lease.ipaddr] = lease.macaddr:lower()
		end
	end
	for mac, n in pairs(neigh_map) do
		if n.ip and n.ip ~= lan_self_ip then next_ip_map[n.ip] = mac end
		if n.ipv6 and n.ipv6:lower():sub(1, 5) ~= "fe80:" then
			next_ip_map[n.ipv6:lower()] = mac
		end
	end
	lan_ip_to_mac = next_ip_map

	return changed
end

local function poll_conntrack_accounting(mono)
	if not common.fs_access("/proc/net/nf_conntrack") then return false end
	if not nlbw_available and not ct_enabled_tried then
		ct_enabled_tried = true
		local acct = common.read_str("/proc/sys/net/netfilter/nf_conntrack_acct") or ""
		if acct == "0" then
			common.writefile("/proc/sys/net/netfilter/nf_conntrack_acct", "1\n")
		end
	end
	local f = io.open("/proc/net/nf_conntrack", "r")
	if not f then return false end
	local conn_by_ip = {}

	local has_any_bytes = false
	local ss_flows = sample_tproxy_sockets()
	local matched_ss = {}
	for line in f:lines() do
		local src, dst, reply_src, reply_dst = ct_acct.conntrack_endpoints(line)
		if src then conn_by_ip[src] = (conn_by_ip[src] or 0) + 1 end
		if dst and dst ~= src then conn_by_ip[dst] = (conn_by_ip[dst] or 0) + 1 end
		if reply_src and reply_src ~= src and reply_src ~= dst then
			conn_by_ip[reply_src] = (conn_by_ip[reply_src] or 0) + 1
		end
		if reply_dst and reply_dst ~= src and reply_dst ~= dst and reply_dst ~= reply_src then
			conn_by_ip[reply_dst] = (conn_by_ip[reply_dst] or 0) + 1
		end
		if #line > 0 and not nlbw_available then
			local flow = ct_acct.parse_conntrack_line(line, lan_ip_to_mac, router_ip_set)
			if flow then
				has_any_bytes = true
				local rx, tx = flow.rx, flow.tx
				local sflow = ss_flows and flow.tcp_key and ss_flows[flow.tcp_key] or nil
				if sflow then
					matched_ss[flow.tcp_key] = true
					if sflow.rx > rx then rx = sflow.rx end
					if sflow.tx > tx then tx = sflow.tx end
				end
				local drx, dtx = ct_acct.sample_conntrack_flow(ct_flow_baselines, flow.tcp_key or flow.key,
					rx, tx, mono)
				if not ct_totals[flow.mac] then ct_totals[flow.mac] = { rx = 0, tx = 0 } end
				if drx > 0 then ct_totals[flow.mac].rx = ct_totals[flow.mac].rx + drx end
				if dtx > 0 then ct_totals[flow.mac].tx = ct_totals[flow.mac].tx + dtx end
			end
		end
	end
	f:close()
	if ss_flows then
		if not nlbw_available then
			for tcp_key, sflow in pairs(ss_flows) do
				if not matched_ss[tcp_key] then
					has_any_bytes = true
					local drx, dtx = ct_acct.sample_conntrack_flow(ct_flow_baselines, sflow.key,
						sflow.rx, sflow.tx, mono)
					if not ct_totals[sflow.mac] then ct_totals[sflow.mac] = { rx = 0, tx = 0 } end
					if drx > 0 then ct_totals[sflow.mac].rx = ct_totals[sflow.mac].rx + drx end
					if dtx > 0 then ct_totals[sflow.mac].tx = ct_totals[sflow.mac].tx + dtx end
				end
			end
		else
			for _, sflow in pairs(ss_flows) do
				local drx, dtx = ct_acct.sample_conntrack_flow(tproxy_flow_baselines, sflow.key,
					sflow.rx, sflow.tx, mono)
				if not tproxy_totals[sflow.mac] then tproxy_totals[sflow.mac] = { rx = 0, tx = 0 } end
				if drx > 0 then tproxy_totals[sflow.mac].rx = tproxy_totals[sflow.mac].rx + drx end
				if dtx > 0 then tproxy_totals[sflow.mac].tx = tproxy_totals[sflow.mac].tx + dtx end
			end
			ct_acct.prune_conntrack_flows(tproxy_flow_baselines, mono)
		end
	end
	common.cache_write("conn-by-ip", common.obj(conn_by_ip))
	ct_acct.prune_conntrack_flows(ct_flow_baselines, mono)
	local acct_now = common.read_str("/proc/sys/net/netfilter/nf_conntrack_acct") or ""
	return has_any_bytes or acct_now == "1"
end

local function clone_totals_map(src_map)
	local out = {}
	for mac, v in pairs(src_map) do
		out[mac] = { rx = v.rx, tx = v.tx }
	end
	return out
end

local function clone_ct_totals()
	return clone_totals_map(ct_totals)
end

write_daily_ram(os.time())

local function maybe_trigger_nat(now, mono, wan_info)
	local reconnected = false
	local online_wans = {}
	local active = {}

	for _, w in ipairs((wan_info and wan_info.wans) or {}) do
		active[w.name] = true
		local is_up = w.up and true or false
		local wan_uptime = w.uptime
		local prev_st = last_wan_state[w.name]
		if is_up then
			if prev_st and prev_st.up == false then
				reconnected = true
			elseif prev_st and prev_st.uptime ~= nil and wan_uptime ~= nil and (wan_uptime + 10) < prev_st.uptime then
				reconnected = true
			end
			if w.ip and w.device then
				online_wans[#online_wans + 1] = w
			end
		end
		last_wan_state[w.name] = {
			up = is_up,
			uptime = wan_uptime or (prev_st and prev_st.uptime) or nil
		}
	end
	for k in pairs(last_wan_state) do
		if not active[k] then last_wan_state[k] = nil end
	end

	if not auto_nat or #online_wans == 0 then return end
	if common.lock_busy(NAT_LOCK) then return end
	if not reconnected and mono ~= nil and (mono - last_nat_attempt_mono) < NAT_RETRY_COOLDOWN then
		return
	end

	local nat = common.json_parse(common.readfile(NAT_PATH) or "")
	local need = reconnected or type(nat) ~= "table"
	if not need then
		for _, w in ipairs(online_wans) do
			local wnat = type(nat.wans) == "table" and nat.wans[w.name] or nil
			if not wnat and not nat.wans and nat.wan_ip == w.ip and nat.device == w.device then
				wnat = nat
			end
			if type(wnat) ~= "table" or wnat.wan_ip ~= w.ip or wnat.device ~= w.device or wnat.server ~= stun_host then
				need = true
				break
			end
			if wnat.error or not wnat.public_ip then
				if (now - (tonumber(wnat.time) or 0)) >= NAT_RETRY_COOLDOWN then
					need = true
					break
				end
			elseif (now - (tonumber(wnat.time) or 0)) >= NAT_REFRESH_INTERVAL then
				need = true
				break
			end
		end
	end

	if not need then return end
	last_nat_attempt_mono = mono or 0
	os.execute("/usr/libexec/rpcd/maofan call nat_start </dev/null >/dev/null 2>&1")
end

-- Warm restore recent RAM history on service reload/restart
local init_wan_info = wan_mod.discover_wans(cfg, ubus_call)
wan_names = common.arr()
for i, w in ipairs(init_wan_info.wans) do wan_names[i] = w.name end
wan_sig = init_wan_info.signature
wan_up_devices = init_wan_info.up_devices
local existing = load_existing(os.time(), init_wan_info)
if existing then
	wan_device = existing.device
	if type(existing.wan_samples) == "table" then
		local cutoff = os.time() - history_seconds
		for _, pt in ipairs(existing.wan_samples) do
			if type(pt) == "table" and #pt >= 3 and (tonumber(pt[1]) or 0) >= cutoff then
				wan_samples[#wan_samples + 1] = common.arr({ pt[1], pt[2], pt[3] })
			end
		end
	end
	local saved_devices = common.json_parse(common.readfile("/tmp/maofan-devices.json") or "")
	if type(saved_devices) == "table" and saved_devices.updated == existing.device_updated then
		existing.devices = saved_devices.devices
	end
	if type(existing.devices) == "table" then
		local now_ts = os.time()
		for mac, item in pairs(existing.devices) do
			if type(item) == "table" then
				local hist = common.arr()
				if type(item.history) == "table" then
					for _, h in ipairs(item.history) do
						if type(h) == "table" then
							hist[#hist + 1] = common.arr({ tonumber(h[1]) or 0, tonumber(h[2]) or 0 })
						end
					end
				end
				devices[mac] = {
					rx = item.rx,
					tx = item.tx,
					history = hist,
					seen = item.seen or now_ts
				}
			end
		end
	end
	device_updated = existing.device_updated
	cpu_percent = existing.cpu_percent
end

local function write_history(now, mono, primary_name)
	local exported_lat = common.obj()
	for name, st in pairs(wan_latencies) do
		exported_lat[name] = common.obj({ ms = st.ms, ip = st.ip })
	end
	local payload = common.obj({
		version = 2,
		updated = now,
		uptime = mono,
		interval = interval,
		wan = primary_name or "wan",
		wan_sig = wan_sig,
		wans = wan_names,
		device = wan_device,
		up_devices = wan_up_devices,
		cpu_percent = cpu_percent,
		gateway_latency_ms = gateway_latency_ms,
		gateway_latency_ip = gateway_latency_ip,
		wan_latencies = exported_lat,
		wan_rates = wan_rates,
		wan_latest = wan_latest,
		wan_samples = wan_samples,
		accounting_source = accounting_source,
		device_interval = (accounting_source == "conntrack") and CT_DEVICE_INTERVAL or DEVICE_INTERVAL,
		device_updated = device_updated
	})
	common.writefile_atomic(HISTORY_PATH, HISTORY_TMP, common.json_encode(payload))
end

local devices_encoded = nil

while true do
	local now = os.time()
	local mono = read_uptime()

	-- 1. Aggregated multi-WAN / bypass LAN counters & rate history
	local wan_info = wan_mod.discover_wans(cfg, ubus_call)
	refresh_router_ips(wan_info)
	local primary = wan_info.primary
	if wan_sig ~= nil and wan_info.signature ~= wan_sig then
		wan_samples = common.arr()
		wan_latest = nil
		prev_wan_counters = {}
	end
	wan_names = common.arr()
	for i, w in ipairs(wan_info.wans) do wan_names[i] = w.name end
	wan_sig = wan_info.signature
	wan_up_devices = wan_info.up_devices
	wan_device = primary and primary.device or nil

	local cur_devs = {}
	local seen_dev = {}
	for _, w in ipairs(wan_info.wans) do
		local dev = w.device
		if w.up and type(dev) == "string" and #dev <= 32 and dev:match("^[A-Za-z0-9_.:%-]+$") and not seen_dev[dev] then
			seen_dev[dev] = true
			local rx = common.read_num("/sys/class/net/" .. dev .. "/statistics/rx_bytes")
			local tx = common.read_num("/sys/class/net/" .. dev .. "/statistics/tx_bytes")
			if rx ~= nil and tx ~= nil then
				cur_devs[#cur_devs + 1] = { dev = dev, rx = rx, tx = tx }
			end
		end
	end

	if #cur_devs > 0 and mono ~= nil then
		local res = wan_mod.sample_wan_counters(prev_wan_counters, cur_devs, mono, interval)
		prev_wan_counters = res.next_prev

		local next_rates = common.obj()
		for _, w in ipairs(wan_info.wans) do
			if w.up and w.device and res.per_dev[w.device] then
				local r = res.per_dev[w.device]
				next_rates[w.name] = common.obj({ time = now, rx = r.rx, tx = r.tx })
			end
		end
		wan_rates = next_rates

		if res.has_sample then
			wan_latest = common.obj({ time = now, rx = res.total_rx_rate, tx = res.total_tx_rate })
			wan_samples[#wan_samples + 1] = common.arr({ now, res.total_rx_rate, res.total_tx_rate })

			local lt_now = os.date("*t", now)
			local cur_day = string.format("%04d-%02d-%02d", lt_now.year, lt_now.month, lt_now.day)
			if wan_hourly_day ~= cur_day then
				wan_hourly_day = cur_day
				wan_hourly = empty_hourly()
			end
			local hr_idx = (lt_now.hour or 0) + 1
			if hr_idx >= 1 and hr_idx <= 24 and (res.total_drx > 0 or res.total_dtx > 0) then
				wan_hourly[hr_idx][1] = wan_hourly[hr_idx][1] + res.total_drx
				wan_hourly[hr_idx][2] = wan_hourly[hr_idx][2] + res.total_dtx
				local wd = wan_days[cur_day] or common.arr({ 0, 0 })
				wd[1] = wd[1] + res.total_drx
				wd[2] = wd[2] + res.total_dtx
				wan_days[cur_day] = common.arr({ wd[1], wd[2] })
				daily_dirty = true
			end
		end
	else
		prev_wan_counters = {}
		wan_rates = common.obj()
		wan_latest = nil
	end

	local cutoff = now - history_seconds
	while #wan_samples > max_samples or (#wan_samples > 0 and wan_samples[1][1] < cutoff) do
		table.remove(wan_samples, 1)
	end

	-- 2. CPU utilization
	local ticks = read_cpu_ticks()
	if ticks then
		local pct = calc_cpu(ticks, prev_cpu)
		if pct ~= nil then cpu_percent = pct end
		prev_cpu = ticks
	end

	-- 3. Per-device accounting rate, known-client roster & daily stats
	if mono ~= nil and (not nlbw_probe_done or (not nlbw_available and (mono - last_nlbw_check_mono) >= 300)) then
		last_nlbw_check_mono = mono
		nlbw_probe_done = true
		local probe = read_nlbw_totals()
		if probe ~= nil then
			if accounting_source ~= "nlbwmon" then
				prev_totals = probe
				prev_totals_mono = mono
			end
			nlbw_available = true
			accounting_source = "nlbwmon"
		else
			nlbw_available = false
			if not next(lan_ip_to_mac) then
				poll_known_clients(now)
			end
			if poll_conntrack_accounting(mono) then
				accounting_source = "conntrack"
				ct_last_poll_mono = mono
			end
		end
	end

	if mono ~= nil then
		local ct_cnt = common.read_num("/proc/sys/net/netfilter/nf_conntrack_count") or 0
		local ct_gap = (ct_cnt > 5000) and 15 or CT_POLL_INTERVAL
		if (mono - ct_last_poll_mono) >= ct_gap then
			ct_last_poll_mono = mono
			if poll_conntrack_accounting(mono) and not nlbw_available then
				accounting_source = "conntrack"
			end
		end
	end

	local eff_dev_interval = (accounting_source == "conntrack") and CT_DEVICE_INTERVAL or DEVICE_INTERVAL
	if mono ~= nil and (mono - last_device_poll_mono) >= eff_dev_interval then
		last_device_poll_mono = mono
		local roster_changed = poll_known_clients(now)
		local totals = nil
		if nlbw_available then
			totals = read_nlbw_totals()
			if totals == nil then
				nlbw_available = false
				prev_totals = nil
				prev_totals_mono = nil
				if poll_conntrack_accounting(mono) then
					accounting_source = "conntrack"
					totals = clone_ct_totals()
				end
			end
		elseif accounting_source == "conntrack" then
			totals = clone_ct_totals()
		end

		local today_k = date_key(now)
		local need_daily_write = roster_changed or daily_dirty
		local cur_tproxy = nlbw_available and clone_totals_map(tproxy_totals) or nil
		if totals ~= nil then
			if prev_totals ~= nil and prev_totals_mono ~= nil then
				local dt_dev = mono - prev_totals_mono
				local min_dt = (accounting_source == "conntrack") and 8 or 20
				if not daily_days[today_k] then
					daily_days[today_k] = common.obj()
				end
				if dt_dev >= min_dt and dt_dev <= 120 then
					local day_bucket = daily_days[today_k]
					local day_changed = false
					local all_macs = {}
					for mac in pairs(totals) do all_macs[mac] = true end
					if cur_tproxy then
						for mac in pairs(cur_tproxy) do all_macs[mac] = true end
					end
					for mac in pairs(all_macs) do
						local cur = totals[mac]
						local before = prev_totals[mac]
						local tp_cur = cur_tproxy and cur_tproxy[mac] or nil
						local tp_prev = prev_tproxy_totals and prev_tproxy_totals[mac] or nil
						local tp_drx = (tp_cur and tp_prev and tp_cur.rx >= tp_prev.rx) and (tp_cur.rx - tp_prev.rx) or 0
						local tp_dtx = (tp_cur and tp_prev and tp_cur.tx >= tp_prev.tx) and (tp_cur.tx - tp_prev.tx) or 0
						if not before and not (tp_cur and tp_prev) then
							if not devices[mac] then
								devices[mac] = { rx = nil, tx = nil, history = common.arr(), seen = now }
							else
								devices[mac].seen = now
							end
						else
							local drx = (cur and before and cur.rx >= before.rx) and (cur.rx - before.rx) or 0
							local dtx = (cur and before and cur.tx >= before.tx) and (cur.tx - before.tx) or 0
							if tp_drx > drx then drx = tp_drx end
							if tp_dtx > dtx then dtx = tp_dtx end
							if (cur and before and cur.rx >= before.rx and cur.tx >= before.tx) or tp_drx > 0 or tp_dtx > 0 then
								local rx_rate = common.round(drx / dt_dev)
								local tx_rate = common.round(dtx / dt_dev)
								local entry = devices[mac] or { rx = nil, tx = nil, history = common.arr(), seen = now }
								entry.rx = rx_rate
								entry.tx = tx_rate
								entry.seen = now
								entry.history[#entry.history + 1] = common.arr({ rx_rate, tx_rate })
								while #entry.history > DEVICE_HISTORY_POINTS do
									table.remove(entry.history, 1)
								end
								devices[mac] = entry

								if drx > 0 or dtx > 0 then
									local acc = day_bucket[mac] or common.arr({ 0, 0 })
									acc[1] = acc[1] + drx
									acc[2] = acc[2] + dtx
									day_bucket[mac] = common.arr({ acc[1], acc[2] })
									day_changed = true
								end
							end
						end
					end
					device_updated = now
					if day_changed then
						daily_dirty = true
						need_daily_write = true
					end
				end
			end
			prev_totals = totals
			prev_tproxy_totals = cur_tproxy
			prev_totals_mono = mono

			for mac, entry in pairs(devices) do
				if now - (tonumber(entry.seen) or 0) > DEVICE_TTL then
					devices[mac] = nil
				end
			end
		end

		local encoded = common.json_encode({ updated = device_updated, devices = common.obj(devices) })
		if encoded ~= devices_encoded then
			if common.writefile_atomic("/tmp/maofan-devices.json", "/tmp/maofan-devices.json.new", encoded) then
				devices_encoded = encoded
			end
		end
		if need_daily_write then
			write_daily_ram(now)
		end
		if today_k ~= last_daily_day then
			last_daily_day = today_k
			write_daily_ram(now)
			flush_daily_flash(now)
		elseif (now - last_daily_flush) >= DAILY_FLUSH_INTERVAL then
			flush_daily_flash(now)
		end
	end

	-- 4. Gateway ICMP latency probe
	probe_all_gateways(mono, wan_info)

	-- 5. Auto NAT & public IPv4 refresh
	maybe_trigger_nat(now, mono, wan_info)

	-- 6. Refresh Bing daily wallpaper URL cache in RAM
	if wallpaper_mode == "bing" and wan_info.any_up and mono ~= nil and
		(mono - last_wp_attempt_mono) >= WALLPAPER_RETRY_COOLDOWN and not common.lock_busy(WALLPAPER_LOCK) then
		local wp_need = true
		local wp = common.json_parse(common.readfile(WALLPAPER_PATH) or "")
		if type(wp) == "table" and type(wp.items) == "table" and #wp.items > 0 and
			(now - (tonumber(wp.updated) or 0)) < WALLPAPER_REFRESH_INTERVAL then
			wp_need = false
		end
		if wp_need then
			last_wp_attempt_mono = mono
			os.execute("/usr/libexec/maofan-run --locked wallpapers </dev/null >/dev/null 2>&1 &")
		end
	end

	write_history(now, mono, primary and primary.name or nil)
	common.sleep(interval)
end
