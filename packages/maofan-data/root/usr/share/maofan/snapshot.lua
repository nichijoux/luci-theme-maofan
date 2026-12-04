#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"
local wan_mod = require "wan"

local HISTORY_PATH = "/tmp/maofan-history.json"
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

local counters = nil
local wan_counters = {}
local seen_cdev = {}
local sum_rx, sum_tx, have_counters = 0, 0, false
for _, w in ipairs(wan_info.wans) do
	local wdev = w.device
	if w.up and type(wdev) == "string" and #wdev <= 32 and wdev:match("^[A-Za-z0-9_.:%-]+$") then
		local rx = common.read_num("/sys/class/net/" .. wdev .. "/statistics/rx_bytes")
		local tx = common.read_num("/sys/class/net/" .. wdev .. "/statistics/tx_bytes")
		if rx ~= nil and tx ~= nil then
			wan_counters[w.name] = common.obj({ rx = rx, tx = tx })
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

local hints = call("luci-rpc", "getHostHints")
local names = {}
for mac, v in pairs(hints) do
	names[tostring(mac):lower()] = v
end

local STATE_RANK = {
	REACHABLE = 5,
	DELAY = 4,
	PROBE = 3,
	STALE = 2,
	PERMANENT = 1
}

local function is_ipv4(addr)
	return type(addr) == "string" and addr:match("^%d+%.%d+%.%d+%.%d+$") ~= nil
end

local function is_link_local6(addr)
	return type(addr) == "string" and addr:lower():sub(1, 5) == "fe80:"
end

local daily_raw = common.json_parse(common.readfile("/tmp/maofan-daily.json") or "")
	or common.json_parse(common.readfile("/etc/maofan/daily-stats.json") or "")
local known_map = (type(daily_raw) == "table" and type(daily_raw.known_clients) == "table") and daily_raw.known_clients or {}

local neigh_clients = {}
local neigh_out = common.run_cmd("ip neigh show 2>/dev/null")
if #neigh_out > 0 then
	for _, line in ipairs(common.split_lines(neigh_out)) do
		local addr, dev, mac_raw = line:match("^([0-9a-fA-F:.]+)%s+dev%s+([A-Za-z0-9_.:%-]+).*lladdr%s+([0-9a-fA-F:]+)")
		local state = line:match("%s+(REACHABLE)%s*$") or line:match("%s+(STALE)%s*$") or line:match("%s+(DELAY)%s*$") or line:match("%s+(PROBE)%s*$") or line:match("%s+(PERMANENT)%s*$")
			or line:match("%s+(REACHABLE)%s+") or line:match("%s+(STALE)%s+") or line:match("%s+(DELAY)%s+") or line:match("%s+(PROBE)%s+") or line:match("%s+(PERMANENT)%s+")
		if addr and dev and mac_raw and #mac_raw == 17 and state and dev == lan.l3_device then
			local mac = mac_raw:lower()
			local rank = STATE_RANK[state] or 0
			local is_active = (state == "REACHABLE" or state == "DELAY" or state == "PROBE" or state == "PERMANENT")
			local is_router = line:find(" router ", 1, true) ~= nil

			local entry = neigh_clients[mac]
			if not entry then
				entry = {
					mac = mac,
					name = (names[mac] and names[mac].name) or mac,
					ip = nil,
					ipv6 = nil,
					device = dev,
					state = state,
					_rank = rank,
					_v4rank = -1,
					_v6rank = -1,
					_v4_active = false,
					_v4_stale = false,
					_v6_active = false
				}
				neigh_clients[mac] = entry
			end

			if rank > entry._rank then
				entry.state = state
				entry._rank = rank
			end

			if is_ipv4(addr) then
				if rank > entry._v4rank or entry.ip == nil then
					entry.ip = addr
					entry._v4rank = rank
				end
				if is_active then entry._v4_active = true
				elseif state == "STALE" then entry._v4_stale = true end
			else
				local v6rank = (is_link_local6(addr) and 0 or 10) + rank
				if v6rank > entry._v6rank or entry.ipv6 == nil then
					entry.ipv6 = addr
					entry._v6rank = v6rank
				end
				if is_active and not is_router then entry._v6_active = true end
			end
		end
	end
else
	local arp_raw = common.readfile("/proc/net/arp") or ""
	for _, line in ipairs(common.split_lines(arp_raw)) do
		local addr, _, flags, mac_raw, _, dev = line:match("^(%d+%.%d+%.%d+%.%d+)%s+(%S+)%s+(%S+)%s+([0-9a-fA-F:]+)%s+(%S+)%s+(%S+)")
		if addr and mac_raw and #mac_raw == 17 and dev == lan.l3_device and flags ~= "0x0" then
			local mac = mac_raw:lower()
			neigh_clients[mac] = {
				mac = mac,
				name = (names[mac] and names[mac].name) or mac,
				ip = addr,
				ipv6 = nil,
				device = dev,
				state = "REACHABLE",
				_rank = 5,
				_v4rank = 5,
				_v6rank = -1,
				_v4_active = true,
				_v4_stale = false,
				_v6_active = false
			}
		end
	end
end

local custom_devices = {}
if cfg then
	cfg:foreach("maofan", "device", function(s)
		if type(s.mac) == "string" then
			local nm = (type(s.name) == "string" and #common.trim(s.name) > 0) and common.trim(s.name) or nil
			local ic = (type(s.icon) == "string" and #common.trim(s.icon) > 0) and common.trim(s.icon) or nil
			custom_devices[s.mac:lower()] = { name = nm, icon = ic }
		end
	end)
end

local dhcp_leases_map = {}
for _, lease in ipairs((call("luci-rpc", "getDHCPLeases")).dhcp_leases or {}) do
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
for _, radio in ipairs((call("iwinfo", "devices")).devices or {}) do
	local rinfo = call("iwinfo", "info", { device = radio })
	local assoc = (call("iwinfo", "assoclist", { device = radio })).results or {}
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
				local out = common.run_cmd(iwpriv .. " " .. r.device .. " stat 2>/dev/null", 8192)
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

-- Network acceleration, TCP congestion control, and FullCone NAT (supports both 21.02 & newer TurboACC)
local function collect_features()
	local fw_sw, fw_hw, fw_fc = false, false, false
	local ta_has_fp, ta_fp = false, ""
	local ta_has_fc, ta_fc = false, false

	if cfg then
		cfg:foreach("firewall", "defaults", function(s)
			if s.flow_offloading == "1" then fw_sw = true end
			if s.flow_offloading_hw == "1" then fw_hw = true end
			if s.fullcone == "1" or s.fullcone == "2" then fw_fc = true end
		end)
		cfg:foreach("turboacc", "turboacc", function(s)
			if s.fastpath ~= nil and #common.trim(tostring(s.fastpath)) > 0 then
				ta_has_fp = true
				ta_fp = common.trim(tostring(s.fastpath)):lower()
			elseif s.hw_flow == "1" then
				ta_has_fp = true
				ta_fp = "hw"
			elseif s.sfe_flow == "1" then
				ta_has_fp = true
				ta_fp = "sfe"
			elseif s.sw_flow == "1" then
				ta_has_fp = true
				ta_fp = "sw"
			elseif s.sw_flow == "0" or s.hw_flow == "0" or s.sfe_flow == "0" then
				ta_has_fp = true
				ta_fp = "off"
			end

			local fc_raw = s.fullcone or s.fullcone_nat
			if fc_raw ~= nil and #common.trim(tostring(fc_raw)) > 0 then
				ta_has_fc = true
				local fc_val = common.trim(tostring(fc_raw))
				ta_fc = (fc_val == "1" or fc_val == "2")
			end
		end)
	end

	local offload
	if ta_has_fp and (ta_fp == "none" or ta_fp == "0" or ta_fp == "off") then
		offload = common.obj({ enabled = false, mode = "off", label = "未开启加速" })
	elseif fw_hw or ta_fp == "hw" or ta_fp == "hnat" or ta_fp == "flow_offloading_hw" then
		offload = common.obj({ enabled = true, mode = "hw", label = "硬件加速" })
	elseif ta_fp:find("shortcut_fe", 1, true) or ta_fp == "sfe" then
		offload = common.obj({ enabled = true, mode = "sfe", label = "SFE 加速" })
	elseif fw_sw or ta_fp == "flow_offloading" or ta_fp == "sw" then
		offload = common.obj({ enabled = true, mode = "sw", label = "软件流量卸载" })
	else
		offload = common.obj({ enabled = false, mode = "off", label = "未开启加速" })
	end

	local cca = (common.read_str("/proc/sys/net/ipv4/tcp_congestion_control") or ""):lower()
	local congestion = common.obj({
		enabled = (cca == "bbr" or cca == "bbr2" or cca == "bbr3"),
		algo = #cca > 0 and cca or nil,
		label = #cca > 0 and (cca:upper() .. (cca:sub(1, 3) == "bbr" and " 拥塞控制" or " 算法")) or nil
	})

	if ta_has_fc then fw_fc = ta_fc end
	local fullcone = common.obj({
		enabled = fw_fc,
		label = "FullCone NAT"
	})

	return common.obj({ offload = offload, congestion = congestion, fullcone = fullcone })
end
local features = collect_features()

-- Fast per-IP active connection counter
local conn_by_ip = {}
local raw_ct = common.readfile("/proc/net/nf_conntrack")
if raw_ct then
	for _, line in ipairs(common.split_lines(raw_ct)) do
		local s_ip, d_ip = line:match("%ssrc=([0-9a-fA-F:.]+)%s+dst=([0-9a-fA-F:.]+)")
		if s_ip and d_ip then
			conn_by_ip[s_ip] = (conn_by_ip[s_ip] or 0) + 1
			if d_ip ~= s_ip then
				conn_by_ip[d_ip] = (conn_by_ip[d_ip] or 0) + 1
			end
		end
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
	local orig_name = (names[mac] and names[mac].name) or (lease and lease.hostname) or (static_hosts[mac] and static_hosts[mac].name) or mac
	local display_name = (cust and cust.name) or orig_name
	local w = wireless[mac]
	local ccount = ip and (conn_by_ip[ip] or 0) or 0

	client_list[#client_list + 1] = common.obj({
		mac = client.mac,
		name = display_name,
		hostname = orig_name,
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

local usage = common.json_parse(common.run_cmd("/usr/libexec/maofan-run accounting 2>/dev/null"))
local totals = common.obj()
if type(usage) == "table" and type(usage.columns) == "table" then
	local cols = {}
	for i, k in ipairs(usage.columns) do cols[k] = i end
	for _, row in ipairs(usage.data or {}) do
		if type(row) == "table" then
			local mac = tostring(row[cols.mac] or ""):lower()
			if #mac > 0 and mac ~= "00:00:00:00:00:00" then
				if not totals[mac] then totals[mac] = common.obj({ rx = 0, tx = 0 }) end
				totals[mac].rx = totals[mac].rx + (tonumber(row[cols.rx_bytes]) or 0)
				totals[mac].tx = totals[mac].tx + (tonumber(row[cols.tx_bytes]) or 0)
			end
		end
	end
end

local function parse_hex(s)
	if type(s) ~= "string" then return 0 end
	local h = common.trim(s):lower():match("^0x(%x+)$")
	if h then return tonumber(h, 16) or 0 end
	return tonumber(s) or 0
end

local function bit_test(mask, bit_idx)
	local p = 2 ^ bit_idx
	return math.floor(mask / p) % 2 == 1
end

local function bit_or(a, b)
	if common.nixio and common.nixio.bit and common.nixio.bit.bor then
		return common.nixio.bit.bor(a, b)
	end
	local r, m = 0, 1
	while a > 0 or b > 0 do
		if (a % 2 == 1) or (b % 2 == 1) then r = r + m end
		a, b, m = math.floor(a / 2), math.floor(b / 2), m * 2
	end
	return r
end

local function read_netdev_port(dev, label, role, media)
	local carrier = common.read_num("/sys/class/net/" .. dev .. "/carrier")
	local up = (carrier == 1)
	local speed = up and common.read_num("/sys/class/net/" .. dev .. "/speed") or nil
	if speed ~= nil and speed <= 0 then speed = nil end
	local duplex = up and common.read_str("/sys/class/net/" .. dev .. "/duplex") or nil
	return common.obj({
		name = dev,
		label = label,
		role = role,
		media = media or "rj45",
		up = up,
		speed = speed,
		duplex = duplex
	})
end

local function read_switch_links(swname)
	local links = {}
	if #swname > 32 or not swname:match("^[A-Za-z0-9_.%-]+$") then return links end
	local out = common.run_cmd("/sbin/swconfig dev " .. swname .. " show 2>/dev/null", 65536)
	if #out == 0 then return links end
	local cur = nil
	for _, line in ipairs(common.split_lines(out)) do
		local pm = line:match("^Port%s+(%d+):")
		if pm then
			cur = tonumber(pm)
		elseif cur ~= nil then
			local lstate = line:match("link:.*link:(%a+)")
			if lstate == "up" or lstate == "down" then
				local up = (lstate == "up")
				local spd = up and tonumber(line:match("speed:(%d+)base")) or nil
				local duplex = nil
				if up then
					if line:find("full-duplex", 1, true) then duplex = "full"
					elseif line:find("half-duplex", 1, true) then duplex = "half" end
				end
				links[cur] = { up = up, speed = spd, duplex = duplex }
			end
		end
	end
	return links
end

local function is_physical_wired_dev(name, switch_cpu_devs)
	if type(name) ~= "string" or #name == 0 or switch_cpu_devs[name] then return false end
	if name:find(".", 1, true) or name:find(":", 1, true) or #name > 32 or not name:match("^[A-Za-z0-9_%-]+$") then
		return false
	end
	local ln = name:lower()
	for _, pfx in ipairs({ "lo", "br-", "veth", "docker", "tun", "tap", "wg", "tailscale", "utun", "sit", "gre", "ip6tnl", "pppoe", "ifb", "dummy", "mihomo", "clash", "sing" }) do
		if ln == pfx or (pfx ~= "lo" and ln:sub(1, #pfx) == pfx) then return false end
	end
	if ln:match("^wlan") or ln:match("^phy%d") or ln:match("^ra%d") or ln:match("^rai%d") or ln:match("^rax%d") or
		ln:match("^apcli") or ln:match("^wds") or ln:match("^wl%d") or ln:match("^ath%d") or ln:match("^wifi") or ln:match("^mesh") then
		return false
	end
	local base = "/sys/class/net/" .. name
	if not common.fs_access(base .. "/carrier") then return false end
	if common.fs_access(base .. "/wireless") or common.fs_access(base .. "/phy80211") then return false end
	local ntype = common.read_num(base .. "/type")
	if ntype ~= nil and ntype ~= 1 then return false end
	return true
end

local function collect_ports(wans, lan_status, uplink_role)
	local ports = common.arr()
	local seen = {}
	local wan_phys_devs = {}
	local board_cfg = common.json_parse(common.readfile("/etc/board.json") or "")

	local switch_cpu_devs = {}
	local sfp_masks = {}
	if type(board_cfg) == "table" and type(board_cfg.switch) == "table" then
		for sw, swcfg in pairs(board_cfg.switch) do
			if type(swcfg) == "table" and type(swcfg.ports) == "table" then
				for _, p in ipairs(swcfg.ports) do
					if type(p) == "table" and type(p.device) == "string" then
						switch_cpu_devs[p.device] = sw
					end
				end
			end
		end
	end
	if type(board_cfg) == "table" and type(board_cfg.led) == "table" then
		for key, led in pairs(board_cfg.led) do
			if type(led) == "table" and led.type == "switch" and led.trigger and led.port_mask then
				local lname = (tostring(key) .. " " .. tostring(led.name or "")):lower()
				if lname:find("sfp", 1, true) or lname:find("fiber", 1, true) or lname:find("optical", 1, true) then
					sfp_masks[led.trigger] = bit_or(sfp_masks[led.trigger] or 0, parse_hex(led.port_mask))
				end
			end
		end
	end

	local function resolve_wan_phys(w)
		local d = wan_mod.strip_vlan((w and w.phys_device) or (w and type(w.status) == "table" and w.status.device) or nil)
		if not d and w and w.name and cfg then
			local uci_dev = cfg:get("network", w.name, "device") or cfg:get("network", w.name, "ifname")
			if type(uci_dev) == "string" then d = wan_mod.strip_vlan(uci_dev) end
		end
		return d
	end

	-- 1. WAN ports
	if uplink_role ~= "lan" then
		for _, w in ipairs(wans or {}) do
			local wd = resolve_wan_phys(w)
			if type(wd) == "string" and #wd > 0 then wan_phys_devs[wd] = true end
		end
		if cfg then
			cfg:foreach("network", "interface", function(s)
				local iname = s[".name"]
				if iname and iname ~= "loopback" and iname ~= "lan" then
					local raw_d = type(s.device) == "string" and s.device or (type(s.ifname) == "string" and s.ifname or nil)
					local d = wan_mod.strip_vlan(raw_d)
					if type(d) == "string" and is_physical_wired_dev(d, switch_cpu_devs) then
						wan_phys_devs[d] = true
					end
				end
			end)
		end

		local wan_count = #(wans or {})
		for _, w in ipairs(wans or {}) do
			local wan_dev = resolve_wan_phys(w)
			if type(wan_dev) == "string" and not seen[wan_dev] and common.fs_access("/sys/class/net/" .. wan_dev .. "/carrier") and not switch_cpu_devs[wan_dev] then
				local label = (wan_count > 1) and w.label or "WAN"
				ports[#ports + 1] = read_netdev_port(wan_dev, label, "wan", "rj45")
				seen[wan_dev] = true
			end
		end
		if #ports == 0 and type(board_cfg) == "table" and type(board_cfg.network) == "table" and type(board_cfg.network.wan) == "table" then
			local fallback_wan = wan_mod.strip_vlan(board_cfg.network.wan.device)
			if type(fallback_wan) == "string" and common.fs_access("/sys/class/net/" .. fallback_wan .. "/carrier") and not switch_cpu_devs[fallback_wan] then
				ports[#ports + 1] = read_netdev_port(fallback_wan, "WAN", "wan", "rj45")
				seen[fallback_wan] = true
			end
		end
	end

	-- 2. DSA / bridge / standalone LAN ports
	local dsa_lans = {}
	local function add_lan_port(name)
		if type(name) ~= "string" or seen[name] or wan_phys_devs[name] then return end
		if not is_physical_wired_dev(name, switch_cpu_devs) then return end
		dsa_lans[#dsa_lans + 1] = name
		seen[name] = true
	end

	local lan_dev = (type(lan_status) == "table" and (lan_status.l3_device or lan_status.device)) or "br-lan"
	if type(lan_dev) == "string" and #lan_dev <= 32 and lan_dev:match("^[A-Za-z0-9_%-]+$") then
		if common.fs_access("/sys/class/net/" .. lan_dev .. "/brif") then
			for _, p in ipairs(common.glob("/sys/class/net/" .. lan_dev .. "/brif/*")) do
				local segs = common.split_sep(p, "/")
				add_lan_port(segs[#segs])
			end
		else
			add_lan_port(lan_dev)
		end
		if cfg then
			cfg:foreach("network", "device", function(s)
				if s.name == lan_dev then
					local plist = type(s.ports) == "table" and s.ports or (type(s.ports) == "string" and common.split_ws(s.ports) or {})
					for _, p in ipairs(plist) do add_lan_port(p) end
				end
			end)
			-- 21.02 legacy interface.lan.ifname fallback
			local lan_ifname = cfg:get("network", "lan", "ifname")
			if type(lan_ifname) == "table" then
				for _, p in ipairs(lan_ifname) do add_lan_port(p) end
			elseif type(lan_ifname) == "string" then
				for _, p in ipairs(common.split_ws(lan_ifname)) do add_lan_port(p) end
			end
		end
	end

	for _, path in ipairs(common.glob("/sys/class/net/*/carrier")) do
		local segs = common.split_sep(path, "/")
		local name = segs[5]
		if name and name:match("^lan%d+$") then
			add_lan_port(name)
		end
	end

	if #dsa_lans == 0 and type(board_cfg) == "table" and type(board_cfg.network) == "table" and type(board_cfg.network.lan) == "table" then
		for _, p in ipairs(board_cfg.network.lan.ports or {}) do
			add_lan_port(p)
		end
	end

	table.sort(dsa_lans, function(a, b)
		local na, nb = a:match("^lan(%d+)$"), b:match("^lan(%d+)$")
		if na and nb then return tonumber(na) < tonumber(nb) end
		if na and not nb then return true end
		if not na and nb then return false end
		local ea, eb = a:match("^eth(%d+)$"), b:match("^eth(%d+)$")
		if ea and eb then return tonumber(ea) < tonumber(eb) end
		return a < b
	end)

	local max_lan_num = 0
	for _, devname in ipairs(dsa_lans) do
		local m = devname:match("^lan(%d+)$")
		local label = m and ("LAN" .. m) or ("LAN (" .. devname .. ")")
		if m and tonumber(m) > max_lan_num then max_lan_num = tonumber(m) end
		ports[#ports + 1] = read_netdev_port(devname, label, "lan", "rj45")
	end

	-- 3. External swconfig switch ports
	if type(board_cfg) == "table" and type(board_cfg.switch) == "table" and common.fs_access("/sbin/swconfig", "x") then
		for sw, swcfg in pairs(board_cfg.switch) do
			local links = read_switch_links(sw)
			local mask = sfp_masks[sw] or 0
			local sw_ports = {}
			for _, p in ipairs((type(swcfg) == "table" and swcfg.ports) or {}) do
				if type(p) == "table" and type(p.device) ~= "string" and p.num ~= nil then
					sw_ports[#sw_ports + 1] = p
				end
			end
			table.sort(sw_ports, function(a, b) return tonumber(a.num) < tonumber(b.num) end)
			for _, p in ipairs(sw_ports) do
				local pnum = tonumber(p.num)
				local is_sfp = bit_test(mask, pnum)
				local role = (p.role == "wan") and "wan" or "lan"
				local label
				if is_sfp then
					label = "SFP+"
				elseif role == "wan" then
					label = "WAN"
				else
					max_lan_num = max_lan_num + 1
					label = "LAN" .. tostring(max_lan_num)
				end
				local st = links[pnum] or { up = false, speed = nil, duplex = nil }
				ports[#ports + 1] = common.obj({
					name = sw .. ":p" .. tostring(pnum),
					label = label,
					role = role,
					media = is_sfp and "sfp" or "rj45",
					up = st.up and true or false,
					speed = st.speed,
					duplex = st.duplex
				})
			end
		end
	end

	return ports
end

local ports = collect_ports(wan_info.wans, lan, wan_info.role)

local function collect_usb_ports()
	local hubs = {}
	local attached = {}
	for _, p in ipairs(common.glob("/sys/bus/usb/devices/*")) do
		local segs = common.split_sep(p, "/")
		local name = segs[#segs]
		if name and not name:find(":", 1, true) then
			local cls = common.read_str(p .. "/bDeviceClass")
			if cls then
				local spd = common.read_num(p .. "/speed")
				if name:match("^usb%d+$") then
					local mc = common.read_num(p .. "/maxchild") or 1
					hubs[#hubs + 1] = { name = name, bus = tonumber(name:sub(4)) or 0, speed = spd or 480, maxchild = mc > 0 and mc or 1 }
				elseif name:match("^%d+%-%d+") then
					if cls ~= "09" then
						local bus_s, rest = name:match("^(%d+)%-(.+)$")
						local port_s = rest and rest:match("^(%d+)") or "1"
						local prod = common.read_str(p .. "/product")
						local mfg = common.read_str(p .. "/manufacturer")
						local label
						if prod then
							if mfg and not prod:lower():find(mfg:lower(), 1, true) then
								label = mfg .. " " .. prod
							else
								label = prod
							end
						else
							label = mfg or ("USB 设备 " .. name)
						end
						attached[#attached + 1] = {
							name = name,
							bus = tonumber(bus_s) or 0,
							port_num = tonumber(port_s) or 1,
							speed = spd or 480,
							product = label
						}
					end
				end
			end
		end
	end
	if #hubs == 0 then return common.arr() end

	local max_usb3, max_usb2, has_usb3 = 0, 0, false
	for _, h in ipairs(hubs) do
		if h.speed >= 5000 then
			has_usb3 = true
			if h.maxchild > max_usb3 then max_usb3 = h.maxchild end
		else
			if h.maxchild > max_usb2 then max_usb2 = h.maxchild end
		end
	end
	local slot_count = (max_usb3 > 0) and max_usb3 or max_usb2
	if slot_count < #attached then slot_count = #attached end
	if slot_count > 4 then slot_count = 4 end

	local result = common.arr()
	for i = 1, slot_count do
		local dev_found = nil
		for _, a in ipairs(attached) do
			if a.port_num == i then dev_found = a; break end
		end
		if not dev_found and slot_count == 1 and #attached > 0 then
			dev_found = attached[1]
		end
		local gen_label = has_usb3 and "USB 3.0" or "USB 2.0"
		result[#result + 1] = common.obj({
			name = "usb" .. tostring(i),
			label = (slot_count == 1) and gen_label or ("USB " .. tostring(i)),
			role = "usb",
			media = "usb",
			up = dev_found ~= nil,
			speed = dev_found and dev_found.speed or nil,
			usb_gen = dev_found and ((dev_found.speed >= 5000) and "USB 3.0" or "USB 2.0") or gen_label,
			product = dev_found and dev_found.product or nil
		})
	end
	return result
end

local usb_ports = collect_usb_ports()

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
local lan_self_ip = (type(lan["ipv4-address"]) == "table" and type(lan["ipv4-address"][1]) == "table") and lan["ipv4-address"][1].address or nil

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
		local orig_name = (hint and hint.name) or (lease and lease.hostname) or (shost and shost.name) or known.name or mac
		local display_name = (cust and cust.name) or orig_name
		local hint_ip = (hint and type(hint.ipaddrs) == "table" and #hint.ipaddrs > 0) and hint.ipaddrs[1] or nil
		local ip = known.ip or (lease and lease.ipaddr) or (shost and shost.ip) or hint_ip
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

local accounting_available = (usage ~= nil)
local accounting_source = accounting_available and "nlbwmon" or "none"
if not accounting_available and (
	(cache_valid and cache.accounting_source == "conntrack") or
	(common.fs_access("/proc/net/nf_conntrack") and (common.read_str("/proc/sys/net/netfilter/nf_conntrack_acct") or "") == "1")
) then
	accounting_available = true
	accounting_source = "conntrack"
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
		phys_device = w.phys_device,
		proto = w.proto,
		metric = w.metric,
		uptime = w.uptime,
		ip = w.ip,
		gateway = w.gateway,
		gateway_latency_ms = wlat,
		dns = w.dns,
		ipv6 = w.ipv6,
		ipv6_addr = w.ipv6_addr,
		ipv6_prefix = w.ipv6_prefix,
		counters = wan_counters[w.name],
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
		release = type(board.release) == "table" and board.release.description or nil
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
		online_count = wan_info.online_count,
		total_count = wan_info.total_count,
		multi = (wan_info.total_count > 1),
		devices = wan_info.up_devices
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
		source = accounting_source,
		period = nlbw_period,
		interval = cache_valid and (cache.device_interval or 30) or 30,
		updated = cache_valid and cache.device_updated or nil,
		totals = totals,
		today = today_totals,
		daily = common.obj({
			dates = daily_dates,
			by_mac = daily_by_mac
		}),
		rates = cached_rates
	}),
	collector = common.obj({
		running = cache_valid,
		interval = cache_valid and cache.interval or nil,
		updated = cache_valid and cache.updated or nil,
		samples = (cache_valid and type(cache.wan_samples) == "table") and #cache.wan_samples or 0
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
		interval = cache.interval,
		wan = wan_hist,
		devices = type(cache.devices) == "table" and common.obj(cache.devices) or common.obj()
	})
end

if bus and bus.close then pcall(bus.close, bus) end
io.write(common.json_encode(response), "\n")
