#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"
local hardware_ports = require "hardware_ports"
local clients = require "clients"
local iputil = require "iputil"
local wifi = require "wifi"
local client_ips = require "client_ips"
local hostnames = require "hostnames"
local oui = require "oui"
local board_info = require "board_info"

local bus = common.ubus_connect()
local cfg = common.uci_cursor()

local function call(obj, method, args)
	return common.ubus_call(bus, obj, method, args)
end

local req = common.read_stdin_json(4096)
local include_history = (type(req) == "table" and req.history) and true or false

local now = os.time()
local board = call("system", "board")
local info = call("system", "info")

local wan_info = wan_mod.discover_wans(cfg, call)
local primary = wan_info.primary
local iface = (primary and primary.name) or "wan"
local lan = wan_info.by_name["lan"] or call("network.interface.lan", "status")
local hostname_signature = hostnames.signature(cfg, lan)
local hostname_cache = hostnames.load(cfg, lan, hostname_signature)

local _, counters = common.wan_counters(wan_info.wans)
local ticks, cpu_cores = common.cpu_ticks(true)
local cpu_freq_khz = common.read_num("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq")
	or common.read_num("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq")
local cpu_freq_mhz = (cpu_freq_khz ~= nil and cpu_freq_khz > 0) and common.round(cpu_freq_khz / 1000.0) or nil

local cpu_temp = board_info.cpu_temperature()

-- Storage fallback for ImmortalWrt 21.02 when ubus system.info omits .root
local storage = nil
if type(info.root) == "table" and info.root.total ~= nil then
	storage = common.obj({ bavail = info.root.avail, btotal = info.root.total, frsize = 1024 })
else
	local vfs = common.statvfs("/overlay") or common.statvfs("/")
	if vfs and vfs.blocks and (vfs.frsize or vfs.bsize) then
		storage = common.obj({ bavail = vfs.bavail, btotal = vfs.blocks, frsize = vfs.frsize or vfs.bsize })
	else
		local df_out = common.run_cmd("df -k /overlay 2>/dev/null || df -k / 2>/dev/null", 1024)
		local lines = common.split_lines(df_out)
		if lines[2] then
			local cols = common.split_ws(lines[2])
			local tot = tonumber(cols[2])
			local avail = tonumber(cols[4])
			if tot and avail and tot > 0 then
				storage = common.obj({ bavail = avail, btotal = tot, frsize = 1024 })
			end
		end
	end
end

local names, dhcp_leases = client_ips.discover(call)
local daily_raw = common.read_daily()
local known_map = type(daily_raw.known_clients) == "table" and daily_raw.known_clients or {}

local neigh_clients = clients.neighbors(lan.l3_device or lan.device, false, wan_info.dump_list, cfg)
for mac, entry in pairs(neigh_clients) do entry.name = (names[mac] and names[mac].name) or mac end
local custom_devices = clients.custom(cfg)

local dhcp_leases_map = {}
for _, lease in ipairs(dhcp_leases) do
	if type(lease) == "table" and type(lease.macaddr) == "string" then
		dhcp_leases_map[lease.macaddr:lower()] = lease
	end
end

local static_hosts = {}
if cfg then
	cfg:foreach("dhcp", "host", function(s)
		local macs = {}
		if type(s.mac) == "table" then
			macs = s.mac
		elseif type(s.mac) == "string" then
			macs = common.split_ws(s.mac)
		end
		local sip = (type(s.ip) == "string" and #common.trim(s.ip) > 0) and common.trim(s.ip) or nil
		local sname = (type(s.name) == "string" and #common.trim(s.name) > 0) and common.trim(s.name) or nil
		for _, m in ipairs(macs) do
			static_hosts[tostring(m):lower()] = { ip = sip, name = sname }
		end
	end)
end

local function detect_wifi_gen(sta)
	local rx = type(sta.rx) == "table" and sta.rx or {}
	local tx = type(sta.tx) == "table" and sta.tx or {}
	if rx.eht or tx.eht then return "Wi-Fi 7" end
	if rx.he or tx.he then return "Wi-Fi 6" end
	if rx.vht or tx.vht then return "Wi-Fi 5" end
	if rx.ht or tx.ht then return "Wi-Fi 4" end
	return nil
end

local function format_wifi_encryption(enc)
	if type(enc) ~= "table" then return nil end
	if not enc.enabled then return "无加密" end
	local wpa = type(enc.wpa) == "table" and enc.wpa or {}
	local auth = type(enc.authentication) == "table" and enc.authentication or {}
	local has1, has2, has3 = false, false, false
	for _, v in ipairs(wpa) do
		local n = tonumber(v)
		if n == 1 then has1 = true end
		if n == 2 then has2 = true end
		if n == 3 then has3 = true end
	end
	local has_sae, has_owe = false, false
	for _, a in ipairs(auth) do
		local la = tostring(a):lower()
		if la:find("sae", 1, true) then has_sae = true end
		if la == "owe" then has_owe = true end
	end
	if has2 and (has3 or has_sae) then return "WPA2/WPA3" end
	if has3 or has_sae then return "WPA3" end
	if has1 and has2 then return "WPA/WPA2" end
	if has2 then return "WPA2" end
	if has1 then return "WPA" end
	if has_owe then return "OWE" end
	if enc.wep then return "WEP" end
	return "已加密"
end

local wireless = {}
local radios = common.arr()
for _, cached_radio in ipairs(clients.wifi(call, false, cfg)) do
	local radio, rinfo, assoc = cached_radio.device, cached_radio.info, cached_radio.assoc
	local band = wifi.band(rinfo.frequency)
	if rinfo.mode == "Master" and type(rinfo.ssid) == "string" and #rinfo.ssid > 0 then
		radios[#radios + 1] = common.obj({
			device = radio,
			ssid = rinfo.ssid,
			band = band,
			channel = rinfo.channel,
			frequency = rinfo.frequency,
			htmode = rinfo.htmode,
			encryption = format_wifi_encryption(rinfo.encryption),
			clients = #assoc
		})
	end
	for _, station in ipairs(assoc) do
		if type(station) == "table" and type(station.mac) == "string" then
			local rx_rate = (type(station.rx) == "table" and station.rx.rate) and (common.round(station.rx.rate / 100.0) / 10.0) or nil
			local tx_rate = (type(station.tx) == "table" and station.tx.rate) and (common.round(station.tx.rate / 100.0) / 10.0) or nil
			wireless[station.mac:lower()] = common.obj({
				band = band,
				signal = station.signal,
				noise = station.noise,
				connected_time = station.connected_time,
				wifi_gen = detect_wifi_gen(station),
				mhz = (type(station.rx) == "table" and station.rx.mhz) or (type(station.tx) == "table" and station.tx.mhz) or nil,
				nss = (type(station.rx) == "table" and station.rx.nss) or (type(station.tx) == "table" and station.tx.nss) or nil,
				rx_rate = rx_rate,
				tx_rate = tx_rate
			})
		end
	end
end
table.sort(radios, function(a, b) return (tonumber(a.frequency) or 0) > (tonumber(b.frequency) or 0) end)

-- Wi-Fi temperature
local wifi_temps = common.arr()
for _, h in ipairs(common.glob("/sys/class/ieee80211/phy*/device/hwmon/hwmon*/temp1_input")) do
	local t = common.read_num(h)
	if t ~= nil and t > 0 and t < 200000 then
		wifi_temps[#wifi_temps + 1] = common.obj({ band = "Wi-Fi", temp = t / 1000.0 })
	end
end
if #wifi_temps == 0 then
	for _, h in ipairs(common.glob("/sys/class/hwmon/hwmon*")) do
		local hname = (common.read_str(h .. "/name") or ""):lower()
		if hname:match("mt7[69]") or hname:find("iwl", 1, true) or hname:match("ath%d") or
			hname:find("wifi", 1, true) or hname:find("wlan", 1, true) or hname:find("phy", 1, true) then
			local t = common.read_num(h .. "/temp1_input")
			if t ~= nil and t > 0 and t < 200000 then
				wifi_temps[#wifi_temps + 1] = common.obj({ band = hname, temp = t / 1000.0 })
			end
		end
	end
end
if #wifi_temps == 0 and #radios > 0 then
	local iwpriv = common.fs_access("/usr/sbin/iwpriv", "x") and "/usr/sbin/iwpriv"
		or (common.fs_access("/sbin/iwpriv", "x") and "/sbin/iwpriv" or nil)
	if iwpriv then
		local seen_bands = {}
		for _, r in ipairs(radios) do
			if #r.device <= 24 and r.device:match("^[A-Za-z0-9_.%-]+$") and not seen_bands[r.band] then
				local out = common.cached("iwpriv-" .. r.device, 15, nil, function()
					return common.run_cmd(iwpriv .. " " .. r.device .. " stat 2>/dev/null", 8192)
				end)
				local tv = tonumber(out:match("CurrentTemperature%s*=%s*(%-?%d+)"))
				if tv and tv > 0 and tv < 150 then
					wifi_temps[#wifi_temps + 1] = common.obj({ band = r.band, temp = tv })
					seen_bands[r.band] = true
				end
			end
		end
	end
end
local wifi_temp = nil
for _, x in ipairs(wifi_temps) do
	if wifi_temp == nil or x.temp > wifi_temp then wifi_temp = x.temp end
end

local features = require("network_features").collect(cfg)

-- Count all address families once per device, including translated reply tuples.
local router_ips = wan_mod.collect_router_ips(wan_info.dump_list)
for ip in pairs(wan_mod.collect_router_ips({ lan })) do router_ips[ip] = true end
local owners = client_ips.build(neigh_clients, names, known_map, dhcp_leases, static_hosts, router_ips)
local conn_by_mac = client_ips.counts(owners) or {}

-- Build verified online clients list
local online_map = {}
for mac in pairs(wireless) do
	local n = neigh_clients[mac]
	online_map[mac] = n or {
		mac = mac,
		name = (names[mac] and names[mac].name) or mac,
		ip = nil,
		ipv6 = nil,
		device = lan.l3_device or "br-lan",
		state = "REACHABLE"
	}
	if online_map[mac].state == "STALE" then
		online_map[mac].state = "REACHABLE"
	end
end
for mac, n in pairs(neigh_clients) do
	if not online_map[mac] then
		local known_acc = (known_map[mac] and known_map[mac].access) or ""
		local was_wifi = known_acc:find("Wi-Fi", 1, true) ~= nil
		local active_conns = conn_by_mac[mac] or 0
		if n._v4_active or n._v6_active or (n._v4_stale and (not was_wifi or active_conns > 0)) then
			online_map[mac] = n
		end
	end
end

local client_list = common.arr()
for mac, client in pairs(online_map) do
	local ip = client.ip
	if not ip and names[mac] and type(names[mac].ipaddrs) == "table" and #names[mac].ipaddrs > 0 then
		ip = names[mac].ipaddrs[1]
	end
	if not ip and dhcp_leases_map[mac] and dhcp_leases_map[mac].ipaddr then
		ip = dhcp_leases_map[mac].ipaddr
	end
	if not ip and static_hosts[mac] and static_hosts[mac].ip then
		ip = static_hosts[mac].ip
	end
	if not ip and client.ipv6 then
		ip = client.ipv6
	end

	ip = iputil.normalize_ip(ip)
	local addresses = client_ips.addresses(client, names[mac], known_map[mac], dhcp_leases_map[mac], static_hosts[mac])
	local ipv6 = client_ips.primary_v6(client.ipv6, addresses)
	if not ip then ip = ipv6 end
	local cust = custom_devices[mac]
	local lease = dhcp_leases_map[mac]
	local known = type(known_map[mac]) == "table" and known_map[mac] or {}
	local orig_name = hostnames.name(static_hosts[mac] and static_hosts[mac].name) or hostnames.name(lease and lease.hostname)
		or hostnames.lookup(hostname_cache, mac, ip, now) or hostnames.name(names[mac] and names[mac].name)
		or hostnames.history(known, ip, hostname_signature, now) or mac
	local display_name = (cust and cust.name) or orig_name
	local w = wireless[mac]
	local ccount = conn_by_mac[mac] or 0

	client_list[#client_list + 1] = common.obj({
		mac = client.mac,
		name = display_name,
		hostname = orig_name,
		custom_name = cust and cust.name or nil,
		icon = cust and cust.icon or nil,
		ip = ip,
		ipv6 = ipv6,
		addresses = common.arr(addresses),
		device = client.device,
		state = client.state,
		online = true,
		last_seen = now,
		access = w and ("Wi-Fi · " .. w.band) or "有线／待识别",
		signal = w and w.signal or nil,
		wireless = w,
		dhcp_expires = lease and lease.expires or nil,
		dhcp_static = static_hosts[mac] ~= nil,
		conns = ccount
	})
end

local totals = clients.accounting()
local accounting_available = totals ~= nil
local accounting_source = accounting_available and "nlbwmon" or "none"
totals = totals or common.obj()

local ports, usb_ports = hardware_ports.collect(cfg, wan_info.wans, lan, wan_info.role)

local nlbw_period = "本期"
if cfg then
	cfg:foreach("nlbwmon", "nlbwmon", function(s)
		local iv = common.trim(tostring(s.database_interval or ""))
		if iv == "1" or iv:match("^%d+%-%d+%-%d+/1m$") or iv:match("^%d+$") then
			nlbw_period = "本月"
		elseif iv == "1d" then
			nlbw_period = "今日"
		end
	end)
end

-- Populate chart rows and the fallback totals in the same pass over each
-- day's ledger. Prefer WAN counters, which can include unassigned traffic.
local daily_dates = common.recent_dates(now)
local today_key = daily_dates[#daily_dates]
local daily_days = type(daily_raw.days) == "table" and daily_raw.days or {}
local wan_days = type(daily_raw.wan_days) == "table" and daily_raw.wan_days or {}
local daily_by_mac, today_totals, home_daily = common.obj(), common.obj(), common.arr()
local weekly = {}
for i, day in ipairs(daily_dates) do
	local rx, tx = 0, 0
	local bucket = daily_days[day]
	if type(bucket) == "table" then
		for mac, pair in pairs(bucket) do
			if type(pair) == "table" and #pair >= 2 then
				local a, b = tonumber(pair[1]) or 0, tonumber(pair[2]) or 0
				if not weekly[mac] then
					daily_by_mac[mac] = common.traffic_pairs(#daily_dates)
					weekly[mac] = { rx = 0, tx = 0 }
				end
				local point, total = daily_by_mac[mac][i], weekly[mac]
				point[1], point[2] = a, b
				total.rx, total.tx = total.rx + a, total.tx + b
				rx, tx = rx + a, tx + b
				if day == today_key then today_totals[mac] = common.obj({ rx = a, tx = b }) end
			end
		end
	end
	local wan = wan_days[day]
	if type(wan) == "table" and #wan >= 2 then
		local a, b = tonumber(wan[1]) or 0, tonumber(wan[2]) or 0
		if a + b > 0 then rx, tx = a, b end
	end
	home_daily[i] = common.arr({ rx, tx })
end
local home_hourly = common.traffic_pairs(24, daily_raw.wan_hourly_day == today_key and daily_raw.wan_hourly)
local current_hour = os.date("*t", now).hour or 0

local function volume(total)
	return total and ((total.rx or 0) + (total.tx or 0)) or 0
end

-- Offline clients
local self_macs = {}
for _, p in ipairs(common.glob("/sys/class/net/*/address")) do
	local a = (common.read_str(p) or ""):lower()
	if a:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") and a ~= "00:00:00:00:00:00" then
		self_macs[a] = true
	end
end

local offline_candidates = {}
for _, source in ipairs({ known_map, dhcp_leases_map, static_hosts, custom_devices }) do
	for mac in pairs(source) do offline_candidates[tostring(mac):lower()] = true end
end
for _, source in ipairs({ totals, weekly }) do
	for mac, total in pairs(source) do
		if volume(total) > 0 then offline_candidates[mac] = true end
	end
end

local offline_list = common.arr()
for mac in pairs(offline_candidates) do
	if mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") and not online_map[mac] and not self_macs[mac] then
		local known = type(known_map[mac]) == "table" and known_map[mac] or {}
		local cust = custom_devices[mac]
		local lease = dhcp_leases_map[mac]
		local shost = static_hosts[mac]
		local hint = names[mac]
		local hint_ip = (hint and type(hint.ipaddrs) == "table" and #hint.ipaddrs > 0) and hint.ipaddrs[1] or nil
		local ip = iputil.normalize_ip(known.ip or (lease and lease.ipaddr) or (shost and shost.ip) or hint_ip)
		local orig_name = hostnames.name(shost and shost.name) or hostnames.name(lease and lease.hostname)
			or hostnames.lookup(hostname_cache, mac, ip, now) or hostnames.name(hint and hint.name)
			or hostnames.name(known.name) or mac
		local display_name = (cust and cust.name) or orig_name
		if not router_ips[ip] then
			local has_traffic = volume(totals[mac]) > 0 or volume(weekly[mac]) > 0
			if ip or display_name ~= mac or has_traffic or lease or shost or cust then
				local last_seen = type(known.last_seen) == "number" and known.last_seen or nil
				offline_list[#offline_list + 1] = common.obj({
					mac = mac,
					name = display_name,
					hostname = orig_name,
					custom_name = cust and cust.name or nil,
					icon = cust and cust.icon or nil,
					ip = ip,
					ipv6 = iputil.normalize_ip(known.ipv6),
					device = known.device or lan.l3_device or lan.device or "br-lan",
					state = "OFFLINE",
					online = false,
					last_seen = last_seen,
					access = known.access or "历史记录",
					signal = nil,
					wireless = nil,
					dhcp_expires = lease and lease.expires or nil,
					dhcp_static = static_hosts[mac] ~= nil,
					conns = 0
				})
			end
		end
	end
end
table.sort(offline_list, function(a, b)
	local la, lb = a.last_seen or 0, b.last_seen or 0
	if la ~= lb then return la > lb end
	return volume(totals[a.mac]) > volume(totals[b.mac])
end)

local stun_host = (cfg and cfg:get("maofan", "main", "stun_host")) or "stun6.gou.fan"
local raw_nat = common.json_parse(common.readfile("/tmp/maofan-nat.json") or "")
local function match_wan_nat(raw_n, w, shost)
	if type(raw_n) ~= "table" or not w then return nil end
	local entry = type(raw_n.wans) == "table" and raw_n.wans[w.name] or nil
	if not entry and not raw_n.wans then entry = raw_n end
	if type(entry) ~= "table" then return nil end
	if not tonumber(entry.time) or tonumber(entry.time) > now then return nil end
	if entry.wan_ip ~= w.ip or entry.device ~= w.device or entry.server ~= shost then return nil end
	return entry
end

local cache = common.read_history(wan_info, now, nil, include_history)
local cached_rates = nil
if cache and type(cache.devices) == "table" then
	cached_rates = common.obj()
	for mac, item in pairs(cache.devices) do
		if type(item) == "table" and (item.rx ~= nil or item.tx ~= nil) then
			local h_arr = common.arr()
			if type(item.history) == "table" then
				for _, pt in ipairs(item.history) do
					if type(pt) == "table" then h_arr[#h_arr + 1] = common.arr({ pt[1], pt[2] }) end
				end
			end
			cached_rates[mac] = common.obj({
				rx = item.rx,
				tx = item.tx,
				h = h_arr
			})
		end
	end
end

if not accounting_available and (
	(cache and cache.accounting_source == "conntrack") or
	(common.fs_access("/proc/net/nf_conntrack") and (common.read_str("/proc/sys/net/netfilter/nf_conntrack_acct") or "") == "1")
) then
	accounting_available = true
	accounting_source = "conntrack"
	nlbw_period = "近 7 天"
end
if accounting_available then
	-- A missing/empty MAC can use the daily ledger even while nlbwmon is
	-- serving other devices. Label the shorter period on that device only.
	for mac, sum in pairs(weekly) do
		local total = totals[mac]
		if (not total or (total.rx == 0 and total.tx == 0)) and (sum.rx > 0 or sum.tx > 0) then
			sum.period = "近 7 天"
			totals[mac] = common.obj(sum)
		end
	end
end

local wans_out, primary_out, nat = common.arr()
for _, w in ipairs(wan_info.wans) do
	local wlat, misses
	if cache and w.up and w.gateway then
		local entry = type(cache.wan_latencies) == "table" and cache.wan_latencies[w.name]
		if type(entry) == "table" and entry.ip == w.gateway then
			wlat, misses = entry.ms, entry.miss
		elseif w.name == iface and cache.gateway_latency_ip == w.gateway then
			wlat, misses = cache.gateway_latency_ms, cache.gateway_latency_miss
		end
	end
	local wrate = (cache and type(cache.wan_rates) == "table") and cache.wan_rates[w.name] or nil
	local entry = common.obj({
		name = w.name, label = w.label, role = w.role, bypass = w.bypass,
		up = w.up, device = w.device, proto = w.proto, ip = w.ip, gateway = w.gateway,
		gateway_latency_ms = wlat, gateway_latency_miss = misses, dns = w.dns,
		ipv6 = w.ipv6, ipv6_addr = w.ipv6_addr, ipv6_prefix = w.ipv6_prefix,
		rate = wrate, nat = match_wan_nat(raw_nat, w, stun_host)
	})
	wans_out[#wans_out + 1] = entry
	if not primary_out and w.name == iface then primary_out = entry end
	nat = nat or entry.nat
end
nat = (primary_out and primary_out.nat) or nat

local interfaces_out = common.arr()
for _, item in ipairs(wan_info.dump_list or {}) do
	if type(item) == "table" and item.interface and item.interface ~= "loopback" then
		interfaces_out[#interfaces_out + 1] = common.obj({
			name = item.interface,
			up = item.up and true or false,
			proto = item.proto,
			device = item.l3_device or item.device
		})
	end
end

local settings = common.dashboard_settings(cfg)
local oui_index = oui.load(cfg)
settings.oui_available, settings.interfaces = oui_index.available == true, interfaces_out
-- Keep optional metadata even when disabled so enabling the setting can redraw
-- both views immediately. This does not cache any client or system data.
for _, list in ipairs({ client_list, offline_list }) do
	for _, client in ipairs(list) do
		local matched = oui.lookup(oui_index, client.mac)
		if matched then
			client.oui_icon = matched.icon
			client.oui_vendor = matched.vendor
		end
	end
end
local cfg_upd_url = common.resolve_update_url(cfg and cfg:get("maofan", "main", "update_url"))

local response = common.obj({
	time = now,
	uptime = info.uptime,
	board = board_info.collect(board),
	wan = common.obj({
		name = iface,
		role = wan_info.role,
		bypass = wan_info.bypass,
		up = (wan_info.total_count > 0) and wan_info.any_up or nil,
		device = primary_out and primary_out.device or nil,
		proto = primary_out and primary_out.proto or nil,
		ip = primary_out and primary_out.ip or nil,
		gateway = primary_out and primary_out.gateway or nil,
		gateway_latency_ms = primary_out and primary_out.gateway_latency_ms or nil,
		gateway_latency_miss = primary_out and primary_out.gateway_latency_miss or nil,
		dns = (primary_out and primary_out.dns) or common.arr(),
		ipv6 = primary_out and primary_out.ipv6 or nil,
		ipv6_addr = primary_out and primary_out.ipv6_addr or nil,
		ipv6_prefix = primary_out and primary_out.ipv6_prefix or nil,
	}),
	wans = wans_out,
	counters = counters,
	latest_rate = cache and cache.wan_latest or nil,
	cpu = ticks,
	cpu_cores = cpu_cores,
	cpu_freq_mhz = cpu_freq_mhz,
	cpu_percent = cache and cache.cpu_percent or nil,
	memory = info.memory,
	storage = storage,
	temperature = cpu_temp,
	temperatures = common.obj({
		cpu = cpu_temp,
		wifi = wifi_temp,
		wifi_details = wifi_temps
	}),
	features = features,
	connections = common.obj({
		count = common.read_num("/proc/sys/net/netfilter/nf_conntrack_count"),
		max = common.read_num("/proc/sys/net/netfilter/nf_conntrack_max")
	}),
	radios = radios,
	clients = client_list,
	offline_clients = offline_list,
	traffic_stats = common.obj({
		dates = daily_dates,
		daily = home_daily,
		hourly = home_hourly,
		current_hour = current_hour
	}),
	accounting = common.obj({
		available = accounting_available,
		source = accounting_source,
		period = nlbw_period,
		totals = totals,
		today = today_totals,
		daily = common.obj({
			dates = daily_dates,
			by_mac = daily_by_mac
		}),
		rates = cached_rates
	}),
	ports = ports,
	usb_ports = usb_ports,
	nat = nat,
	nat_running = common.fs_access("/tmp/maofan-nat.lock"),
	update_running = common.lock_busy("/tmp/maofan-update.lock"),
	update = common.obj({
		enabled = settings.update_check,
		url = cfg_upd_url
	}),
	settings = settings
})

if include_history and cache then
	local wan_hist = common.arr()
	if type(cache.wan_samples) == "table" then
		for _, pt in ipairs(cache.wan_samples) do
			if type(pt) == "table" then
				wan_hist[#wan_hist + 1] = common.arr({ pt[1], pt[2], pt[3] })
			end
		end
	end
	response.history = common.obj({
		wan = wan_hist,
	})
end

if bus and bus.close then pcall(bus.close, bus) end
io.write(common.json_encode(response), "\n")
