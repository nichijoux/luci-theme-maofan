#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local jobs = require "jobs"
local ct_acct = require "conntrack_accounting"
local ct_policy = require "ct_policy"
local wan_mod = require "wan"
local clients = require "clients"
local iputil = require "iputil"
local wifi = require "wifi"
local client_ips = require "client_ips"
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
local WALLPAPER_RETRY_STEPS = { 20, 60, 180, 900 }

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
	for _ = 1, 2 do
		bus = bus or common.ubus_connect()
		if not bus then break end
		local ok, result = pcall(bus.call, bus, obj, method, args or {})
		if ok and type(result) == "table" then return result end
		pcall(bus.close, bus)
		bus = nil
	end
	return {}
end

local function calc_cpu(now_ticks, prev_ticks)
	if not prev_ticks or #now_ticks < 4 or #now_ticks ~= #prev_ticks then return nil end
	local total, idle = 0, 0
	for i = 1, math.min(#now_ticks, 8) do
		local delta = now_ticks[i] - prev_ticks[i]
		if delta < 0 then return nil end
		total = total + delta
		if i == 4 or i == 5 then idle = idle + delta end
	end
	if total > 0 then return common.round((1 - idle / total) * 1000) / 10 end
end

local wan_sig
local wan_samples = common.series()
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
local next_wp_check, wp_attempts = 0, 0
local last_wan_state = {}
local wan_latencies = {}
local gateway_latency_ms = nil
local gateway_latency_ip = nil

-- Built-in conntrack per-device traffic fallback
local ct_config = ct_policy.config(cfg)
local byte_gap, count_gap = ct_config.poll, ct_config.count
local scan_seconds = 0
local accounting_source = "none"
local device_interval = DEVICE_INTERVAL
local nlbw_available = false
local last_nlbw_check_mono = -300
local ct_enabled_tried = false
local ct_flow_baselines = {}
local ct_totals = {}
-- Only deltas for the current nlbwmon interval, never cumulative second totals.
local supplement = {}
local fallback_macs = {}
local ss_bin, ss_state, ss_checked = nil, "unknown", -300
local ct_last_poll_mono, last_socket_poll = -60, -60
local lan_ip_to_mac = {}
local owner_signature, scanned_signature
local active_macs, conn_counts = {}, {}
local lan_self_ip = nil
local router_ip_set = {}

local function resolve_ss_bin(mono)
	if mono >= ss_checked and mono - ss_checked < 300 then return ss_bin end
	ss_checked = mono
	for _, p in ipairs({ "/usr/sbin/ss", "/sbin/ss", "/usr/bin/ss", "/bin/ss" }) do
		if common.fs_access(p, "x") then
			ss_bin = p
			return ss_bin
		end
	end
	ss_bin, ss_state = nil, "missing"
	return nil
end

local function sample_tproxy_sockets(mono)
	local bin = resolve_ss_bin(mono)
	if not bin then return nil end
	if not next(lan_ip_to_mac) then ss_state = "idle"; return nil end
	local raw = common.run_cmd(bin .. " -tin state established 2>/dev/null", 131073)
	if not raw or #raw == 0 then ss_state = "failed"; return nil end
	if #raw > 131072 then
		ss_state = "truncated"
		raw = raw:match("^(.*)\n") or ""
	elseif raw:find("bytes_", 1, true) then ss_state = "available"
	elseif raw:find(":%d+") then ss_state = "no_counters"
	else ss_state = "idle" end
	return ct_acct.parse_ss_tproxy(raw, lan_ip_to_mac, router_ip_set)
end

local normalize_ip = iputil.normalize_ip

local function refresh_router_ips(wan_info)
	router_ip_set = wan_mod.collect_router_ips((wan_info and wan_info.dump_list) or {})
	if lan_self_ip then router_ip_set[lan_self_ip] = true end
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

local daily = common.read_daily()
local daily_days = type(daily.days) == "table" and daily.days or {}
local wan_days = type(daily.wan_days) == "table" and daily.wan_days or {}
local wan_hourly_day = date_key(os.time())
local wan_hourly = common.traffic_pairs(24, daily.wan_hourly_day == wan_hourly_day and daily.wan_hourly)
local known_clients = type(daily.known_clients) == "table" and daily.known_clients or {}
daily = nil

local daily_dirty = client_ips.prune(known_clients, os.time())
local ram_dirty = false
local last_daily_day = date_key(os.time())
local last_daily_flush = os.time()

local function prune_daily_days(now_ts)
	local allowed = {}
	for _, k in ipairs(common.recent_dates(now_ts)) do allowed[k] = true end
	for _, days in ipairs({ daily_days, wan_days }) do
		for day in pairs(days) do
			if not allowed[day] then days[day], daily_dirty = nil, true end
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

local function write_daily(now, flush)
	local encoded = common.json_encode(build_daily_payload(now))
	ram_dirty = not common.writefile_atomic(DAILY_RAM_PATH, DAILY_RAM_TMP, encoded)
	if not flush then return end
	if not daily_dirty and common.fs_access(DAILY_FLASH_PATH) then
		last_daily_flush = now
		return
	end
	if not common.fs_access(DAILY_FLASH_DIR) then common.fs_mkdir(DAILY_FLASH_DIR, 755) end
	if common.writefile_atomic(DAILY_FLASH_PATH, DAILY_FLASH_TMP, encoded) then
		daily_dirty, last_daily_flush = false, now
	end
end

local function poll_known_clients(now_ts, wan_info)
	local lan = (wan_info and wan_info.by_name.lan) or ubus_call("network.interface.lan", "status")
	local lan_dev = lan.l3_device or lan.device
	local v4 = type(lan["ipv4-address"]) == "table" and lan["ipv4-address"][1]
	lan_self_ip = type(v4) == "table" and normalize_ip(v4.address) or nil

	local names, leases = client_ips.discover(ubus_call)
	local wifi_band = {}
	for _, radio in ipairs(clients.wifi(ubus_call, true, cfg)) do
		local rinfo = radio.info
		local band = wifi.band(rinfo.frequency)
		for _, st in ipairs(radio.assoc) do
			if type(st) == "table" and type(st.mac) == "string" then
				wifi_band[st.mac:lower()] = band
			end
		end
	end

	local neigh_map = clients.neighbors(lan_dev, true, wan_info and wan_info.dump_list, cfg)
	local local_names = hostnames.local_names(cfg, leases)
	local hostname_signature = hostnames.signature(cfg, lan)
	local hostname_cache = hostnames.refresh(cfg, ubus_call, lan, neigh_map, local_names, now_ts)
	local seen_now = {}
	for mac in pairs(wifi_band) do
		local n = neigh_map[mac] or {}
		seen_now[mac] = n
	end
	for mac, n in pairs(neigh_map) do
		if not seen_now[mac] then
			local prev_acc = (known_clients[mac] and known_clients[mac].access) or ""
			local was_wifi = prev_acc:find("Wi-Fi", 1, true) ~= nil
			if n._v4_active or n._v6_active or (n._v4_stale and not was_wifi) then
				seen_now[mac] = n
			end
		end
	end

	local changed = client_ips.prune(known_clients, now_ts)
	for mac, info in pairs(seen_now) do
		local prev = known_clients[mac] or {}
		local hint_ip = (names[mac] and type(names[mac].ipaddrs) == "table") and names[mac].ipaddrs[1] or nil
		local ip = normalize_ip(info.ip or hint_ip or prev.ip)
		local upstream_name = hostnames.lookup(hostname_cache, mac, ip, now_ts)
		local hint_name = hostnames.name(names[mac] and names[mac].name)
		local hname = local_names[mac] or upstream_name or hint_name or hostnames.history(prev, ip, hostname_signature, now_ts)
		local name_source = local_names[mac] and "local" or upstream_name and "upstream" or hint_name and "hint" or prev.name_source
		local name_resolved = upstream_name and hostname_cache[mac].updated or prev.name_resolved
		if wifi_band[mac] or ip or info.ipv6 or hname then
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
				device = (neigh_map[mac] and neigh_map[mac].device) or prev.device,
				access = access,
				last_seen = now_ts
			})
			client_ips.remember(known_clients[mac], prev, now_ts, neigh_map[mac], names[mac])
			changed = true
		end
	end

	active_macs = seen_now
	local static_hosts = client_ips.static_hosts(common.uci_cursor())
	local owners = client_ips.build(neigh_map, names, known_clients, leases, static_hosts, router_ip_set)
	if lan_self_ip then owners[lan_self_ip] = nil end
	owner_signature = client_ips.signature(owners, lan_ip_to_mac, owner_signature)
	lan_ip_to_mac = owners

	return changed
end

local function has_traffic(t)
	return t and (t.rx > 0 or t.tx > 0)
end

local function ensure_conntrack_counters()
	if ct_enabled_tried then return end
	ct_enabled_tried = true
	local path = "/proc/sys/net/netfilter/nf_conntrack_acct"
	if common.read_str(path) == "0" then common.writefile(path, "1\n") end
end

local function need_byte_counters()
	if not nlbw_available then return true end
	-- An offline device in the 30-day ledger must not force full accounting.
	for mac in pairs(active_macs) do
		if not has_traffic(prev_totals and prev_totals[mac]) then return true end
	end
	for mac in pairs(conn_counts) do
		if not has_traffic(prev_totals and prev_totals[mac]) then return true end
	end
	return false
end

local function uptime()
	return tonumber((common.readfile("/proc/uptime") or ""):match("^%s*(%S+)") or "")
end

local function poll_conntrack_accounting(mono, sockets_only, bytes)
	if not sockets_only and not common.fs_access("/proc/net/nf_conntrack") then
		resolve_ss_bin(mono)
		if not nlbw_available then return false end
		sockets_only = true
	end
	if not nlbw_available then
		ensure_conntrack_counters()
	end
	local has_any_bytes = false
	local ss_flows = sample_tproxy_sockets(mono) or {}
	local target = nlbw_available and supplement or ct_totals
	local scratch = {}
	local function sample(flow, socket)
		has_any_bytes = true
		local source = flow or socket
		local key = source.mac .. "|" .. source.key
		local drx, dtx = ct_acct.sample_conntrack_flow(ct_flow_baselines, key, flow and flow.rx, flow and flow.tx, mono, socket)
		local total = target[source.mac] or { rx = 0, tx = 0 }
		total.rx, total.tx, total.seen = total.rx + drx, total.tx + dtx, mono
		target[source.mac] = total
	end
	local function account(mac, line, original, reply)
		if nlbw_available and has_traffic(prev_totals and prev_totals[mac]) then return end
		if not original.bytes and not (reply and reply.bytes) then ensure_conntrack_counters(); return end
		local flow = ct_acct.parse_conntrack_line(line, lan_ip_to_mac, router_ip_set, original, reply, scratch)
		if not flow then return end
		local socket = ss_flows[flow.tcp_key]
		if socket then ss_flows[flow.tcp_key] = nil end
		sample(flow, socket)
	end
	if not sockets_only then
		if bytes == nil then bytes = need_byte_counters() end
		local start = uptime()
		local counts = client_ips.counts(lan_ip_to_mac, bytes and account, true, owner_signature)
		local finish = uptime()
		if not counts then return false end
		conn_counts = counts
		if start and finish then scan_seconds = math.max(0, finish - start) end
	end
	-- Unmatched transparent sockets still supplement nlbwmon as before.
	for _, socket in pairs(ss_flows) do sample(nil, socket) end
	-- Do not reuse an old baseline spanning intervals already counted by nlbwmon.
	ct_acct.prune_conntrack_flows(ct_flow_baselines, mono, nlbw_available)
	local acct_now = common.read_str("/proc/sys/net/netfilter/nf_conntrack_acct") or ""
	return has_any_bytes or acct_now == "1"
end

-- A recovered MAC establishes a fresh nlbwmon baseline. Its first nonzero
-- total may include traffic we have already credited to the daily ledger.
local function device_delta(mac, cur, before, extra)
	local rx, tx = 0, 0
	local valid = cur and before and cur.rx >= before.rx and cur.tx >= before.tx
	if nlbw_available and fallback_macs[mac] and has_traffic(cur) then
		fallback_macs[mac] = nil
		valid = false
	elseif valid then
		rx, tx = cur.rx - before.rx, cur.tx - before.tx
	end
	if extra then
		if nlbw_available and not has_traffic(cur) and has_traffic(extra) then fallback_macs[mac] = true end
		-- The same traffic may also be visible through ss. Never sum sources.
		rx, tx = math.max(rx, extra.rx), math.max(tx, extra.tx)
	end
	if valid or extra then return rx, tx end
end

local function clone_ct_totals(mono)
	local out = {}
	for mac, v in pairs(ct_totals) do
		if mono - v.seen > DEVICE_TTL then ct_totals[mac] = nil
		else out[mac] = { rx = v.rx, tx = v.tx } end
	end
	return out
end

write_daily(os.time())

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
			local age = now - (tonumber(wnat.time) or 0)
			local ttl = (wnat.error or not wnat.public_ip) and NAT_RETRY_COOLDOWN or NAT_REFRESH_INTERVAL
			if age < 0 or age >= ttl then
				need = true
				break
			end
		end
	end

	if not need then return end
	last_nat_attempt_mono = mono or 0
	if jobs.blocked("nat", now, reconnected) then return end
	os.execute("/usr/libexec/rpcd/maofan call nat_start </dev/null >/dev/null 2>&1")
end

-- Warm restore recent RAM history on service reload/restart
local init_wan_info = wan_mod.discover_wans(cfg, ubus_call)
wan_sig = init_wan_info.signature
local existing = common.read_history(init_wan_info, os.time(), history_seconds)
if existing then
	if type(existing.wan_samples) == "table" then
		local now = os.time()
		for _, pt in ipairs(existing.wan_samples) do
			local ts = type(pt) == "table" and tonumber(pt[1])
			if ts and ts <= now and now - ts <= history_seconds and tonumber(pt[2]) and tonumber(pt[3]) then
				wan_samples:append(ts, tonumber(pt[2]), tonumber(pt[3]))
			end
		end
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

existing = nil

local function write_history(now, mono, wan_info)
	local primary = wan_info.primary
	local primary_name = primary and primary.name
	local wan_names = common.arr()
	for i, w in ipairs(wan_info.wans) do wan_names[i] = w.name end
	local exported_lat = common.obj()
	for name, st in pairs(wan_latencies) do
		exported_lat[name] = common.obj({ ms = st.ms, ip = st.ip, miss = st.miss })
	end
	local payload = common.obj({
		version = 2,
		updated = now,
		uptime = mono,
		interval = interval,
		wan = primary_name or "wan",
		wan_sig = wan_sig,
		wans = wan_names,
		device = primary and primary.device,
		up_devices = wan_info.up_devices,
		cpu_percent = cpu_percent,
		gateway_latency_ms = gateway_latency_ms,
		gateway_latency_ip = gateway_latency_ip,
		gateway_latency_miss = primary_name and wan_latencies[primary_name] and wan_latencies[primary_name].miss or nil,
		wan_latencies = exported_lat,
		wan_rates = wan_rates,
		wan_latest = wan_latest,
		wan_samples = wan_samples,
		accounting_source = accounting_source,
		ct_count_gap = count_gap,
		ct_byte_gap = byte_gap,
		ct_scan_ms = common.round(scan_seconds * 1000),
		ss_state = ss_state,
		device_interval = device_interval,
		device_updated = device_updated
	})
	common.writefile_atomic(HISTORY_PATH, HISTORY_TMP, common.json_encode(payload))
end

local function update_rates(now, dt, day, totals, extras)
	local bucket = daily_days[day] or common.obj()
	daily_days[day] = bucket
	local function update(mac)
		local rx, tx = device_delta(mac, totals[mac], prev_totals[mac], extras[mac])
		local entry = devices[mac] or { history = common.arr() }
		entry.seen, devices[mac] = now, entry
		if not rx then entry.rx, entry.tx = nil, nil; return end
		entry.rx, entry.tx = common.round(rx / dt), common.round(tx / dt)
		local hist = entry.history
		hist[#hist + 1] = common.arr({ entry.rx, entry.tx })
		while #hist > DEVICE_HISTORY_POINTS do table.remove(hist, 1) end
		if rx > 0 or tx > 0 then
			local acc = bucket[mac] or common.arr({ 0, 0 })
			acc[1], acc[2] = acc[1] + rx, acc[2] + tx
			bucket[mac], daily_dirty, ram_dirty = acc, true, true
		end
	end
	for mac in pairs(totals) do update(mac) end
	for mac in pairs(extras) do if not totals[mac] then update(mac) end end
end

local function poll_connections(mono, due)
	local bytes = need_byte_counters()
	local gap = bytes and byte_gap or count_gap
	if (due and bytes) or owner_signature ~= scanned_signature or mono - ct_last_poll_mono >= gap then
		ct_last_poll_mono, last_socket_poll, scanned_signature = mono, mono, owner_signature
		if poll_conntrack_accounting(mono, false, bytes) and not nlbw_available then accounting_source = "conntrack" end
		local count = common.read_num("/proc/sys/net/netfilter/nf_conntrack_count") or 0
		byte_gap, count_gap = ct_policy.gaps(ct_config, count, scan_seconds)
	elseif not bytes and (due or mono - last_socket_poll >= ct_config.poll) and resolve_ss_bin(mono) then
		last_socket_poll = mono
		poll_conntrack_accounting(mono, true)
	end
	device_interval = accounting_source == "conntrack" and math.max(byte_gap, ct_config.device) or DEVICE_INTERVAL
end

local function poll_devices(now, mono, wan_info)
	local probe = not nlbw_available and mono - last_nlbw_check_mono >= 300
	local due = mono - last_device_poll_mono >= device_interval
	local roster_changed, totals, recovered
	if due or (probe and not next(lan_ip_to_mac)) then roster_changed = poll_known_clients(now, wan_info) end
	-- One query per tick, including startup and transitions between sources.
	if probe or (nlbw_available and due) then
		totals = clients.accounting(true)
		last_nlbw_check_mono = mono
		if totals and accounting_source == "conntrack" then
			-- Finish the last conntrack interval before rebasing to nlbwmon.
			recovered, due = totals, true
		elseif nlbw_available ~= (totals ~= nil) then
			nlbw_available = totals ~= nil
			accounting_source = nlbw_available and "nlbwmon" or "none"
			prev_totals, prev_totals_mono = totals, mono
			supplement, fallback_macs = {}, {}
			due = true
		end
	end

	-- Sample before publishing a rate. On large tables a 15 s scan cannot
	-- supply a 12 s device interval without inserting false zeroes.
	poll_connections(mono, due)
	if not due then return end
	last_device_poll_mono = mono
	if accounting_source == "conntrack" then totals = clone_ct_totals(mono) end
	local day, changed = date_key(now), false
	if totals then
		local dt = prev_totals_mono and mono - prev_totals_mono
		if prev_totals and dt and dt >= (nlbw_available and 20 or 8) and dt <= 120 then
			update_rates(now, dt, day, totals, supplement)
			changed = true
		end
		prev_totals, prev_totals_mono = recovered or totals, mono
		for mac, entry in pairs(devices) do
			if now - (tonumber(entry.seen) or 0) > DEVICE_TTL then devices[mac], changed = nil, true end
		end
	end
	supplement = {}
	if recovered then
		nlbw_available, accounting_source, device_interval = true, "nlbwmon", DEVICE_INTERVAL
		ct_totals = {}
	end
	if changed then
		local encoded = common.json_encode({ updated = now, devices = common.obj(devices) })
		if common.writefile_atomic("/tmp/maofan-devices.json", "/tmp/maofan-devices.json.new", encoded) then
			device_updated = now
		end
	end
	local flush = day ~= last_daily_day or now - last_daily_flush >= DAILY_FLUSH_INTERVAL
	if roster_changed then daily_dirty = true end
	if roster_changed or ram_dirty or flush then write_daily(now, flush) end
	last_daily_day = day
end

while true do
	local now = os.time()
	local mono = uptime()

	-- 1. Aggregated multi-WAN / bypass LAN counters & rate history
	local wan_info = init_wan_info or wan_mod.discover_wans(cfg, ubus_call)
	init_wan_info = nil
	refresh_router_ips(wan_info)
	if wan_info.signature ~= wan_sig or (wan_samples.times[wan_samples.last] or 0) > now then
		wan_samples = common.series()
		wan_latest = nil
		prev_wan_counters = {}
	end
	wan_sig = wan_info.signature

	local cur_devs = common.wan_counters(wan_info.wans)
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

		wan_latest = nil
		if res.has_sample then
			wan_latest = common.obj({ time = now, rx = res.total_rx_rate, tx = res.total_tx_rate })
			wan_samples:append(now, res.total_rx_rate, res.total_tx_rate)

			local lt_now = os.date("*t", now)
			local cur_day = string.format("%04d-%02d-%02d", lt_now.year, lt_now.month, lt_now.day)
			if wan_hourly_day ~= cur_day then
				wan_hourly_day = cur_day
				wan_hourly = common.traffic_pairs(24)
			end
			local hr_idx = (lt_now.hour or 0) + 1
			if hr_idx >= 1 and hr_idx <= 24 and (res.total_drx > 0 or res.total_dtx > 0) then
				wan_hourly[hr_idx][1] = wan_hourly[hr_idx][1] + res.total_drx
				wan_hourly[hr_idx][2] = wan_hourly[hr_idx][2] + res.total_dtx
				local wd = wan_days[cur_day] or common.arr({ 0, 0 })
				wd[1] = wd[1] + res.total_drx
				wd[2] = wd[2] + res.total_dtx
				wan_days[cur_day] = common.arr(wd)
				daily_dirty, ram_dirty = true, true
			end
		end
	else
		prev_wan_counters = {}
		wan_rates = common.obj()
		wan_latest = nil
	end

	wan_samples:trim(now - history_seconds, max_samples)

	-- 2. CPU utilization
	local ticks = common.cpu_ticks()
	if #ticks >= 4 then
		cpu_percent = calc_cpu(ticks, prev_cpu) or cpu_percent
		prev_cpu = ticks
	end

	-- 3. Per-device accounting rate, known-client roster & daily stats
	if mono then poll_devices(now, mono, wan_info) end

	-- 4. Gateway ICMP latency probe
	probe_all_gateways(mono, wan_info)

	-- 5. Auto NAT & public IPv4 refresh
	maybe_trigger_nat(now, mono, wan_info)

	-- 6. Refresh Bing daily wallpaper URL cache in RAM
	if wallpaper_mode == "bing" and wan_info.any_up and mono and mono >= next_wp_check and not common.lock_busy(WALLPAPER_LOCK) then
		local wp = common.json_parse(common.readfile(WALLPAPER_PATH) or "")
		local age = type(wp) == "table" and now - (tonumber(wp.updated) or 0)
		if age and age >= 0 and age < WALLPAPER_REFRESH_INTERVAL and type(wp.items) == "table" and #wp.items > 0 then
			wp_attempts = 0
			next_wp_check = mono + math.min(900, WALLPAPER_REFRESH_INTERVAL - age)
		else
			wp_attempts = math.min(wp_attempts + 1, #WALLPAPER_RETRY_STEPS)
			next_wp_check = mono + WALLPAPER_RETRY_STEPS[wp_attempts]
			if not jobs.blocked("wallpapers", now) then
				os.execute("/usr/libexec/maofan-run --locked wallpapers </dev/null >/dev/null 2>&1 &")
			end
		end
	end

	write_history(now, mono, wan_info)
	-- A long WAN interval must not force the same interval on short flows.
	local remaining = interval
	local step = math.min(ct_config.poll, ct_config.count)
	while mono and remaining > step do
		common.sleep(step)
		remaining = remaining - step
		mono = uptime()
		if mono then poll_connections(mono, false) end
	end
	common.sleep(remaining)
end
