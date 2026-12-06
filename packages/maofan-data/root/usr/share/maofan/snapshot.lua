#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"
local hardware_ports = require "hardware_ports"
local clients = require "clients"
local oui = require "oui"
local upstream_names = require "upstream_names"

local HISTORY_PATH = "/tmp/maofan-history.json"
local bus = common.ubus_connect()
local cfg = common.uci_cursor()
local oui_index = oui.load(cfg)

local function call(obj, method, args)
	return common.ubus_call(bus, obj, method, args)
end

local req = common.read_stdin_json(4096)
local include_history = (type(req) == "table" and req.history) and true or false

local now = os.time()
-- Read mutable system and client data on every request so changes appear on the next poll.
local board = call("system", "board")
local info = call("system", "info")

local wan_info = wan_mod.discover_wans(cfg, call)
local primary = wan_info.primary
local iface = (primary and primary.name) or "wan"
local lan = wan_info.by_name["lan"] or call("network.interface.lan", "status")
local lan_self_ip = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil
local upstream_ctx = upstream_names.discover_context(cfg, wan_info, lan, lan_self_ip)
local upstream_cache = upstream_ctx.enabled and upstream_names.read_cache() or nil

local counters = nil
local seen_cdev = {}
local sum_rx, sum_tx, have_counters = 0, 0, false
for _, w in ipairs(wan_info.wans) do
	local wdev = w.device
	if w.up and type(wdev) == "string" and #wdev <= 32 and wdev:match("^[A-Za-z0-9_.:%-]+$") then
		local rx = common.read_num("/sys/class/net/" .. wdev .. "/statistics/rx_bytes")
		local tx = common.read_num("/sys/class/net/" .. wdev .. "/statistics/tx_bytes")
		if rx ~= nil and tx ~= nil then
			if not seen_cdev[wdev] then
				seen_cdev[wdev] = true
				sum_rx = sum_rx + rx
				sum_tx = sum_tx + tx
				have_counters = true
			end
		end
	end
end
if have_counters then
	counters = common.obj({ rx = sum_rx, tx = sum_tx })
end

local proc_stat = common.split_lines(common.trim(common.readfile("/proc/stat") or ""))
local cpu_line = proc_stat[1] or ""
local cpu_parts = common.split_ws(cpu_line)
local ticks = common.arr()
for i = 2, #cpu_parts do
	ticks[#ticks + 1] = tonumber(cpu_parts[i]) or 0
end
local cpu_cores = 0
for _, line in ipairs(proc_stat) do
	if line:match("^cpu[0-9]+%s") then
		cpu_cores = cpu_cores + 1
	end
end

local cpu_freq_khz = common.read_num("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq")
	or common.read_num("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq")
local cpu_freq_mhz = (cpu_freq_khz ~= nil and cpu_freq_khz > 0) and common.round(cpu_freq_khz / 1000.0) or nil

local cpu_temps = {}
local all_temps = {}
for _, z in ipairs(common.glob("/sys/class/thermal/thermal_zone*")) do
	local t = common.read_num(z .. "/temp")
	if t ~= nil and t > 0 and t < 200000 then
		local val = t / 1000.0
		local ztype = (common.read_str(z .. "/type") or ""):lower()
		all_temps[#all_temps + 1] = val
		if ztype:find("cpu", 1, true) or ztype:find("soc", 1, true) then
			cpu_temps[#cpu_temps + 1] = val
		end
	end
end
local function max_num(list)
	if #list == 0 then return nil end
	local m = list[1]
	for i = 2, #list do if list[i] > m then m = list[i] end end
	return m
end
local cpu_temp = (#cpu_temps > 0) and max_num(cpu_temps) or max_num(all_temps)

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

local hints = call("luci-rpc", "getHostHints")
local names = {}
for mac, v in pairs(hints) do
	names[tostring(mac):lower()] = v
end

local daily_raw = common.json_parse(common.readfile("/tmp/maofan-daily.json") or "")
	or common.json_parse(common.readfile("/etc/maofan/daily-stats.json") or "")
local known_map = (type(daily_raw) == "table" and type(daily_raw.known_clients) == "table") and daily_raw.known_clients or {}

local neigh_clients = clients.neighbors(lan.l3_device)
for mac, entry in pairs(neigh_clients) do entry.name = (names[mac] and names[mac].name) or mac end
local custom_devices = clients.custom(cfg)

local lease_data = call("luci-rpc", "getDHCPLeases")
local dhcp_leases_map = {}
for _, lease in ipairs(lease_data.dhcp_leases or {}) do
	if type(lease) == "table" and lease.macaddr then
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
for _, cached_radio in ipairs(clients.wifi(call)) do
	local radio, rinfo, assoc = cached_radio.device, cached_radio.info, cached_radio.assoc
	local freq = tonumber(rinfo.frequency) or 0
	local band = (freq >= 5000) and "5 GHz" or "2.4 GHz"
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
		if type(station) == "table" and station.mac then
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

-- Fast per-IP active connection counter
local conn_by_ip = common.cache_read("conn-by-ip", 20)
if type(conn_by_ip) ~= "table" then
	conn_by_ip = {}
	local f = io.open("/proc/net/nf_conntrack", "r")
	if f then
		for line in f:lines() do
			local src, dst = line:match("%ssrc=([0-9a-fA-F:.]+)%s+dst=([0-9a-fA-F:.]+)")
			if src and dst then
				conn_by_ip[src] = (conn_by_ip[src] or 0) + 1
				if dst ~= src then conn_by_ip[dst] = (conn_by_ip[dst] or 0) + 1 end
			end
		end
		f:close()
		common.cache_write("conn-by-ip", common.obj(conn_by_ip))
	end
end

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
		local active_conns = n.ip and (conn_by_ip[n.ip] or 0) or 0
		if n._v4_active or n._v6_active or (n._v4_stale and (not was_wifi or active_conns > 0)) then
			online_map[mac] = n
		end
	end
end

local client_list = common.arr()
local probe_candidates = {}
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

	local cust = custom_devices[mac]
	local lease = dhcp_leases_map[mac]
	local local_name = upstream_names.pick_best_name(
		mac, ip,
		names[mac] and names[mac].name,
		lease and lease.hostname,
		static_hosts[mac] and static_hosts[mac].name
	)
	if ip and ip ~= lan_self_ip then
		probe_candidates[#probe_candidates + 1] = { mac = mac, ip = ip, has_local_name = (local_name ~= nil) }
	end
	local up_name, up_source = nil, nil
	if not local_name and upstream_ctx.enabled then
		up_name, up_source = upstream_names.lookup_cached(upstream_cache, mac, ip, now)
	end
	local known_name = (not local_name and not up_name and type(known_map[mac]) == "table")
		and upstream_names.pick_best_name(mac, ip, known_map[mac].name) or nil
	local orig_name = local_name or up_name or known_name or mac
	local display_name = (cust and cust.name) or orig_name
	local w = wireless[mac]
	local ccount = ip and (conn_by_ip[ip] or 0) or 0

	client_list[#client_list + 1] = common.obj({
		mac = client.mac,
		name = display_name,
		hostname = orig_name,
		name_source = (not local_name and up_name) and up_source or nil,
		custom_name = cust and cust.name or nil,
		icon = cust and cust.icon or nil,
		ip = ip,
		ipv6 = client.ipv6,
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
if upstream_ctx.active and upstream_names.has_pending_clients(probe_candidates, upstream_cache, upstream_ctx, now) and
	not common.lock_busy(upstream_names.LOCK_PATH) and common.fs_access("/usr/libexec/maofan-run", "x") then
	os.execute("/usr/libexec/maofan-run --locked names </dev/null >/dev/null 2>&1 &")
end

local totals = clients.accounting()
local accounting_available = totals ~= nil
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

-- 7-day daily ledger
local daily_dates = common.arr()
for i = 6, 0, -1 do
	daily_dates[#daily_dates + 1] = os.date("%Y-%m-%d", now - i * 86400)
end

local daily_days = (type(daily_raw) == "table" and type(daily_raw.days) == "table") and daily_raw.days or {}
local today_key = daily_dates[7]
local today_totals = common.obj()
if type(daily_days[today_key]) == "table" then
	for mac, pair in pairs(daily_days[today_key]) do
		if type(pair) == "table" and #pair >= 2 then
			today_totals[mac] = common.obj({ rx = tonumber(pair[1]) or 0, tx = tonumber(pair[2]) or 0 })
		end
	end
end

local daily_by_mac = common.obj()
for i = 1, #daily_dates do
	local dk = daily_dates[i]
	local bucket = daily_days[dk]
	if type(bucket) == "table" then
		for mac, pair in pairs(bucket) do
			if type(pair) == "table" and #pair >= 2 then
				if not daily_by_mac[mac] then
					local s7 = common.arr()
					for j = 1, 7 do s7[j] = common.arr({ 0, 0 }) end
					daily_by_mac[mac] = s7
				end
				daily_by_mac[mac][i] = common.arr({ tonumber(pair[1]) or 0, tonumber(pair[2]) or 0 })
			end
		end
	end
end

local wan_days_raw = (type(daily_raw) == "table" and type(daily_raw.wan_days) == "table") and daily_raw.wan_days or {}
local home_daily = common.arr()
for i = 1, #daily_dates do
	local dk = daily_dates[i]
	local wd = wan_days_raw[dk]
	local rx, tx = 0, 0
	if type(wd) == "table" and #wd >= 2 and ((tonumber(wd[1]) or 0) + (tonumber(wd[2]) or 0)) > 0 then
		rx = tonumber(wd[1]) or 0
		tx = tonumber(wd[2]) or 0
	elseif type(daily_days[dk]) == "table" then
		for _, pair in pairs(daily_days[dk]) do
			if type(pair) == "table" and #pair >= 2 then
				rx = rx + (tonumber(pair[1]) or 0)
				tx = tx + (tonumber(pair[2]) or 0)
			end
		end
	end
	home_daily[#home_daily + 1] = common.arr({ rx, tx })
end

local home_hourly = common.arr()
if type(daily_raw) == "table" and daily_raw.wan_hourly_day == today_key and type(daily_raw.wan_hourly) == "table" and #daily_raw.wan_hourly == 24 then
	for h = 1, 24 do
		local hp = daily_raw.wan_hourly[h]
		if type(hp) == "table" and #hp >= 2 then
			home_hourly[h] = common.arr({ tonumber(hp[1]) or 0, tonumber(hp[2]) or 0 })
		else
			home_hourly[h] = common.arr({ 0, 0 })
		end
	end
else
	for h = 1, 24 do home_hourly[h] = common.arr({ 0, 0 }) end
end
local current_hour = (os.date("*t", now)).hour or 0

-- Offline clients
local self_macs = {}
for _, p in ipairs(common.glob("/sys/class/net/*/address")) do
	local a = (common.read_str(p) or ""):lower()
	if a:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") and a ~= "00:00:00:00:00:00" then
		self_macs[a] = true
	end
end

local online_macs = {}
for _, cl in ipairs(client_list) do online_macs[cl.mac] = true end

local offline_candidates = {}
for mac in pairs(known_map) do offline_candidates[tostring(mac):lower()] = true end
for mac in pairs(dhcp_leases_map) do offline_candidates[tostring(mac):lower()] = true end
for mac in pairs(static_hosts) do offline_candidates[tostring(mac):lower()] = true end
for mac in pairs(custom_devices) do offline_candidates[tostring(mac):lower()] = true end
for mac, tot in pairs(totals) do
	if ((tot.rx or 0) + (tot.tx or 0)) > 0 then offline_candidates[mac] = true end
end
for mac, series in pairs(daily_by_mac) do
	local sum7 = 0
	for _, pt in ipairs(series) do sum7 = sum7 + (pt[1] or 0) + (pt[2] or 0) end
	if sum7 > 0 then offline_candidates[mac] = true end
end

local offline_list = common.arr()
for mac in pairs(offline_candidates) do
	if mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") and not online_macs[mac] and not self_macs[mac] then
		local known = type(known_map[mac]) == "table" and known_map[mac] or {}
		local cust = custom_devices[mac]
		local lease = dhcp_leases_map[mac]
		local shost = static_hosts[mac]
		local hint = names[mac]
		local hint_ip = (hint and type(hint.ipaddrs) == "table" and #hint.ipaddrs > 0) and hint.ipaddrs[1] or nil
		local ip = known.ip or (lease and lease.ipaddr) or (shost and shost.ip) or hint_ip
		local local_name = upstream_names.pick_best_name(
			mac, ip,
			hint and hint.name,
			lease and lease.hostname,
			shost and shost.name
		)
		local up_name, up_source = nil, nil
		if not local_name and upstream_ctx.enabled then
			up_name, up_source = upstream_names.lookup_cached(upstream_cache, mac, ip, now)
		end
		local known_name = (not local_name and not up_name) and upstream_names.pick_best_name(mac, ip, known.name) or nil
		local orig_name = local_name or up_name or known_name or mac
		local display_name = (cust and cust.name) or orig_name
		if not (lan_self_ip and ip == lan_self_ip) then
			local has_traffic = ((totals[mac] and ((totals[mac].rx or 0) + (totals[mac].tx or 0)) or 0) > 0) or
				((today_totals[mac] and ((today_totals[mac].rx or 0) + (today_totals[mac].tx or 0)) or 0) > 0)
			if not has_traffic and daily_by_mac[mac] then
				for _, pt in ipairs(daily_by_mac[mac]) do
					if ((pt[1] or 0) + (pt[2] or 0)) > 0 then has_traffic = true; break end
				end
			end
			if ip or display_name ~= mac or has_traffic or lease or shost or cust then
				local last_seen = type(known.last_seen) == "number" and known.last_seen or nil
				offline_list[#offline_list + 1] = common.obj({
					mac = mac,
					name = display_name,
					hostname = orig_name,
					name_source = (not local_name and up_name) and up_source or nil,
					custom_name = cust and cust.name or nil,
					icon = cust and cust.icon or nil,
					ip = ip,
					ipv6 = known.ipv6,
					device = lan.l3_device or "br-lan",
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
	local ta = totals[a.mac] and ((totals[a.mac].rx or 0) + (totals[a.mac].tx or 0)) or 0
	local tb = totals[b.mac] and ((totals[b.mac].rx or 0) + (totals[b.mac].tx or 0)) or 0
	return ta > tb
end)

-- Resolve both active and historical clients through the same cached OUI index.
for _, list in ipairs({ client_list, offline_list }) do
	for _, client in ipairs(list) do
		local hint = names[client.mac]
		local brand = oui.lookup(oui_index, client.mac, hint and hint.vendor)
		if brand then
			client.oui_icon = brand.icon
			client.oui_vendor = brand.vendor
		end
	end
end

local stun_host = (cfg and cfg:get("maofan", "main", "stun_host")) or "stun6.gou.fan"
local raw_nat = common.json_parse(common.readfile("/tmp/maofan-nat.json") or "")
local function match_wan_nat(raw_n, w, shost)
	if type(raw_n) ~= "table" or not w then return nil end
	local entry = type(raw_n.wans) == "table" and raw_n.wans[w.name] or nil
	if not entry and not raw_n.wans then entry = raw_n end
	if type(entry) ~= "table" then return nil end
	if entry.wan_ip ~= w.ip or entry.device ~= w.device or entry.server ~= shost then return nil end
	return entry
end

local cache = common.json_parse(common.readfile(HISTORY_PATH) or "")
local cache_valid = false
if type(cache) == "table" then
	local max_stale = (tonumber(cache.interval) or 3) * 10
	if max_stale < 30 then max_stale = 30 end
	local sig_ok = cache.wan_sig == wan_info.signature
	if cache.wan_sig == nil then
		sig_ok = cache.wan == iface
	end
	if sig_ok and (now - (tonumber(cache.updated) or 0)) <= max_stale then
		cache_valid = true
	end
end

local device_cache = common.json_parse(common.readfile("/tmp/maofan-devices.json") or "")
if cache_valid and type(device_cache) == "table" and device_cache.updated == cache.device_updated then
	cache.devices = device_cache.devices
end

local cached_rates = nil
if cache_valid and type(cache.devices) == "table" then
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
	(cache_valid and cache.accounting_source == "conntrack") or
	(common.fs_access("/proc/net/nf_conntrack") and (common.read_str("/proc/sys/net/netfilter/nf_conntrack_acct") or "") == "1")
) then
	accounting_available = true
	nlbw_period = "近 7 天"
	for mac, series in pairs(daily_by_mac) do
		local rx7, tx7 = 0, 0
		for _, pt in ipairs(series) do
			rx7 = rx7 + (pt[1] or 0)
			tx7 = tx7 + (pt[2] or 0)
		end
		if rx7 > 0 or tx7 > 0 then
			totals[mac] = common.obj({ rx = rx7, tx = tx7 })
		end
	end
end

local wans_out = common.arr()
for _, w in ipairs(wan_info.wans) do
	local wlat = nil
	if cache_valid and type(cache.wan_latencies) == "table" and type(cache.wan_latencies[w.name]) == "table" and cache.wan_latencies[w.name].ip == w.gateway then
		wlat = cache.wan_latencies[w.name].ms
	elseif cache_valid and w.name == iface and cache.gateway_latency_ip == w.gateway then
		wlat = cache.gateway_latency_ms
	end
	local wrate = (cache_valid and type(cache.wan_rates) == "table") and cache.wan_rates[w.name] or nil
	local wnat = match_wan_nat(raw_nat, w, stun_host)
	wans_out[#wans_out + 1] = common.obj({
		name = w.name,
		label = w.label,
		role = w.role,
		bypass = w.bypass,
		up = w.up,
		device = w.device,
		proto = w.proto,
		ip = w.ip,
		gateway = w.gateway,
		gateway_latency_ms = wlat,
		dns = w.dns,
		ipv6 = w.ipv6,
		ipv6_addr = w.ipv6_addr,
		ipv6_prefix = w.ipv6_prefix,
		rate = wrate,
		nat = wnat
	})
end

local primary_out = nil
for _, wo in ipairs(wans_out) do
	if wo.name == iface then primary_out = wo; break end
end
local nat = primary_out and primary_out.nat or nil
if not nat then
	for _, wo in ipairs(wans_out) do
		if wo.nat then nat = wo.nat; break end
	end
end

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

local cfg_wan = common.trim(tostring((cfg and cfg:get("maofan", "main", "wan")) or "auto"))
if #cfg_wan == 0 then cfg_wan = "auto" end
local cfg_nav = common.trim(tostring((cfg and cfg:get("maofan", "main", "nav_layout")) or "side")):lower()
local cfg_temp = common.trim(tostring((cfg and cfg:get("maofan", "main", "temp_layout")) or "grid")):lower()
local cfg_brand = common.trim(tostring((cfg and cfg:get("maofan", "main", "brand_title")) or ""))
local cfg_wp = common.trim(tostring((cfg and cfg:get("maofan", "main", "wallpaper_mode")) or "bing")):lower()
if #cfg_wp == 0 then cfg_wp = "bing" end
local cfg_upd = ((cfg and cfg:get("maofan", "main", "update_check")) or "1") ~= "0"
local cfg_upd_url = common.trim(tostring((cfg and cfg:get("maofan", "main", "update_url")) or ""))
if #cfg_upd_url == 0 then cfg_upd_url = "https://mao.fan/openwrt/theme/latest.json" end

local response = common.obj({
	time = now,
	uptime = info.uptime,
	board = common.obj({
		model = board.model,
	}),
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
		dns = (primary_out and primary_out.dns) or common.arr(),
		ipv6 = primary_out and primary_out.ipv6 or nil,
		ipv6_addr = primary_out and primary_out.ipv6_addr or nil,
		ipv6_prefix = primary_out and primary_out.ipv6_prefix or nil,
	}),
	wans = wans_out,
	counters = counters,
	latest_rate = cache_valid and cache.wan_latest or nil,
	cpu = ticks,
	cpu_cores = (cpu_cores > 0) and cpu_cores or nil,
	cpu_freq_mhz = cpu_freq_mhz,
	cpu_percent = cache_valid and cache.cpu_percent or nil,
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
	update = common.obj({
		enabled = cfg_upd,
		url = cfg_upd_url
	}),
	settings = common.obj({
		wan = cfg_wan,
		nav_layout = (cfg_nav == "top") and "top" or "side",
		temp_layout = (cfg_temp == "stack") and "stack" or "grid",
		brand_title = cfg_brand,
		wallpaper_mode = cfg_wp,
		oui_icons = ((cfg and cfg:get("maofan", "main", "oui_icons")) or "1") ~= "0",
		oui_available = oui_index.available == true,
		upstream_names = upstream_ctx.enabled,
		upstream_dns = upstream_ctx.configured_server,
		upstream_server_auto = upstream_ctx.primary_server,
		upstream_active = upstream_ctx.active,
		update_check = cfg_upd,
		interfaces = interfaces_out
	})
})

if include_history and cache_valid then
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
