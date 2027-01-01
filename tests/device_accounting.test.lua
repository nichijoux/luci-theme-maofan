-- Drive the real collector loop and snapshot with deterministic clocks, procfs
-- and ubus. Keep the production aggregation, cache signatures and MAC lookup.
assert(_VERSION == "Lua 5.1")
local root = arg[1]
package.path = root .. "?.lua;" .. package.path
local common, clients = require "common", require "clients"
common.nixio = nil -- The fixture must not publish a collector PID on the test host.
local a, b, c = "aa:bb:cc:11:22:01", "aa:bb:cc:11:22:02", "aa:bb:cc:11:22:03"
local wrap = 4294967296
local usage = {
	columns = { "mac", "rx_bytes", "tx_bytes", "rx_pkts", "tx_pkts" },
	data = {
		{ a:upper(), wrap + 541, 2 * wrap + 882, wrap + 1, 2 * wrap + 2 },
		{ a, 3 * wrap + 100, -5, 9999, 1 },
		{ b, 120 * wrap, 2 * wrap + 90, wrap, 3 * wrap },
		{ "00:00:00:00:00:00", 1234, 0 }, { "bad", 0, 1234 }
	}
}
local files, objects, seq = {}, {}, 0
local function copy(t)
	if type(t) ~= "table" then return t end
	local out = {}
	for k, v in pairs(t) do out[k] = copy(v) end
	return out
end
local response
common.json_encode = function(item)
	if item.board or item.summary then response = item end
	seq = seq + 1
	objects[tostring(seq)] = copy(item)
	return tostring(seq)
end
common.json_parse = function(str) if str == "usage" then return usage end; return copy(objects[str]) end
common.writefile_atomic = function(path, _, data) files[path] = data; return true end
common.readfile = function(path) return files[path] end
common.run_cmd = function() return "usage" end
local cleaned = clients.accounting(true)
assert(cleaned[a].rx == 3 * wrap + 641 and cleaned[a].tx == 882, "clean each row before summing")
assert(cleaned[b].rx == 120 * wrap and cleaned[b].tx == 90, "valid large traffic and mismatched wraps")
assert(not cleaned.bad and not cleaned["00:00:00:00:00:00"])
usage = { columns = { "tx_bytes", "mac", "rx_bytes" }, data = { { 7, a, wrap + 28 } } }
assert(clients.accounting()[a].tx == 882, "snapshot uses the cleaned collector cache")
assert(clients.accounting(true)[a].rx == wrap + 28, "absent packet columns cannot imply a wrap")

local start, elapsed = 1800000000, 0
local dumps, queries, scans = 0, 0, 0
local stop = {}
local cfg = {}
function cfg:get(pkg, _, key)
	if pkg == "maofan" then return ({ auto_nat = "0", wallpaper_mode = "gradient" })[key] end
end
function cfg:foreach(pkg, section, cb)
	if pkg == "nlbwmon" then cb({ database_interval = "1" }) end
	if pkg == "firewall" and section == "zone" then
		cb({ name = "guest2", network = "guests" })
		cb({ name = "wan", network = "wan" })
	end
end
local main = { interface = "wan", up = true, proto = "dhcp", l3_device = "eth0",
	["ipv4-address"] = { { address = "192.168.2.8" } }, ["ipv6-address"] = { { address = "240e::8" } },
	route = { { target = "0.0.0.0", mask = 0, nexthop = "192.168.2.1" } } }
local networks = { main, { interface = "lan", l3_device = "br-lan" }, { interface = "guests", l3_device = "wlan0-1" } }
common.uci_cursor = function() return cfg end
common.ubus_connect = function() return { call = function(_, obj, method)
	if method == "dump" then dumps = dumps + 1; return { interface = networks } end
	if method == "info" then return { root = { total = 100, avail = 30 } } end
	return {}
end } end
common.read_stdin_json = function() return {} end
os.time = function() return start + elapsed end
common.readfile = function(path)
	if path == "/proc/uptime" then return tostring(1000 + elapsed) .. " 100" end
	if path:find("nf_conntrack_acct", 1, true) then return "1" end
	return files[path]
end
common.fs_access = function(path) return path == "/proc/net/nf_conntrack" or path == "/usr/sbin/ss" end
common.glob = function() return {} end
common.run_cmd = function(cmd)
	if cmd:find("accounting", 1, true) then
		queries = queries + 1
		usage = { columns = { "mac", "rx_bytes", "tx_bytes" }, data = {
			{ a, 1000 + elapsed * 10, 1000 + elapsed * 20 },
			{ b, elapsed < 60 and 0 or 100000 + elapsed * 50, 0 }
		} }
		return "usage"
	elseif cmd:find("ip neigh", 1, true) then
		return "192.168.1.2 dev br-lan lladdr " .. a .. " REACHABLE\n"
			.. "192.168.4.2 dev wlan0-1 lladdr " .. b .. " REACHABLE\n"
			.. "192.168.4.3 dev wlan0-1 lladdr " .. c .. " REACHABLE"
	elseif cmd:find("ss -tin", 1, true) then
		return "0 0 8.8.8.8:443 192.168.1.2:4000\n  bytes_sent:" .. elapsed * 13 .. " bytes_received:" .. elapsed * 5 .. "\n"
			.. "0 0 8.8.8.8:443 192.168.4.2:4000\n  bytes_sent:" .. elapsed * 45 .. " bytes_received:" .. elapsed * 8
	elseif cmd:find("/bin/ping", 1, true) then
		return elapsed >= 90 and "time=1.25 ms" or ""
	end
	error("unexpected shell command: " .. cmd)
end
local function flow(ip, rate)
	return "ipv4 2 tcp 6 120 ESTABLISHED src=" .. ip .. " dst=8.8.8.8 sport=4000 dport=443 bytes=" .. elapsed * 9
		.. " src=8.8.8.8 dst=" .. ip .. " sport=443 dport=4000 bytes=" .. elapsed * rate
end
local native_open = io.open
io.open = function(path, mode)
	if path ~= "/proc/net/nf_conntrack" then return native_open(path, mode) end
	scans = scans + 1
	local rows = { flow("192.168.1.2", 1000), flow("192.168.4.2", 30), flow("192.168.4.3", 60) }
	return { lines = function()
		local i = 0
		return function() i = i + 1; return rows[i] end
	end, close = function() end }
end
clients.wifi = function() return {} end
package.loaded.hardware_ports = { collect = function() return {}, {} end }
package.loaded.oui = { load = function() return {} end, lookup = function() end }
io.write = function() end
common.sleep = function(interval)
	if elapsed == 0 then assert(dumps == 1 and queries == 1 and scans == 1, "no duplicate probes at startup") end
	if elapsed == 30 or elapsed == 60 or elapsed == 90 then
		dofile(root .. "snapshot.lua")
		local acc = response.accounting
		assert(acc.source == "nlbwmon" and acc.period == "本月")
		assert(acc.today[a].rx == elapsed * 13 and acc.today[a].tx == elapsed * 20, "ss uses max, covered CT is ignored")
		assert(acc.totals[a].rx == 1000 + elapsed * 10 and not acc.totals[a].period)
		assert(acc.totals[c].period == "近 7 天" and acc.totals[c].rx == elapsed * 60, "missing MAC")
		assert(acc.today[c].tx == elapsed * 9 and acc.rates[c].rx == 60)
		assert(#response.clients == 3 and response.clients[1].conns == 1)
		if elapsed == 30 then
			assert(acc.totals[b].period == "近 7 天" and acc.totals[b].rx == 1350 and acc.today[b].tx == 270, "empty MAC uses CT plus matched ss once")
			assert(response.wan.gateway_latency_miss == 3 and response.wans[1].gateway_latency_miss == 3)
			main.route[1].nexthop = "192.168.2.99"
			dofile(root .. "snapshot.lua")
			assert(not response.wan.gateway_latency_miss, "gateway changes invalidate old misses")
			main.route[1].nexthop = "192.168.2.1"
			common.read_stdin_json = function() return { ip = b, graph = "ip" } end
			dofile(root .. "connections.lua")
			assert(response.matched == 1 and response.graph.devices[1].mac == b, "guest bridge graph uses the same MAC")
			assert(response.entries[1].src_ip == "192.168.4.2")
			common.read_stdin_json = function() return {} end
		elseif elapsed == 60 then
			assert(acc.today[b].rx == 2700 and acc.totals[b].rx == 103000, "rebase on recovery")
		else
			assert(acc.today[b].rx == 4200, "only the new nlbwmon interval is credited")
			assert(response.wan.gateway_latency_miss == 0 and response.wan.gateway_latency_ms == 1.3)
			error(stop)
		end
	end
	elapsed = elapsed + interval
	assert(elapsed <= 90)
end
local ok, err = pcall(dofile, root .. "collector.lua")
assert(not ok and err == stop, tostring(err))

-- Large tables use a 15 s scan. Publish rates only after a fresh scan.
-- Simulate an nlbwmon outage, recovery and a second failure. No transition
-- can import cumulative bytes already charged to the previous source.
local real_read, real_cmd = common.readfile, common.run_cmd
common.readfile = function(path)
	if path:find("nf_conntrack_count", 1, true) then return "6000" end
	return real_read(path)
end
common.run_cmd = function(cmd)
	if cmd:find("accounting", 1, true) and (elapsed < 300 or elapsed >= 360) then
		queries = queries + 1
		return ""
	end
	if cmd:find("ss -tin", 1, true) then return "" end
	return real_cmd(cmd)
end
files, elapsed, scans, queries = {}, 0, 0, 0
common.sleep = function(interval)
	local history = objects[files["/tmp/maofan-history.json"]]
	if elapsed < 300 then
		assert(history.accounting_source == "conntrack" and history.device_interval == 15)
		assert(scans == math.floor(elapsed / 15) + 1 and queries == 1)
		if elapsed >= 15 then
			local rates = objects[files["/tmp/maofan-devices.json"]].devices[a]
			assert(rates.rx == 1000 and rates.tx == 9, "no zeroes or spikes between slow scans")
		end
	elseif elapsed == 300 then
		assert(history.accounting_source == "nlbwmon" and queries == 2)
		local ledger = objects[files["/tmp/maofan-daily.json"]]
		assert(ledger.days[ledger.today][a][1] == 300000, "settle the final interval on nlbwmon recovery")
	elseif elapsed == 330 then
		assert(objects[files["/tmp/maofan-devices.json"]].devices[a].rx == 10)
		local ledger = objects[files["/tmp/maofan-daily.json"]]
		assert(ledger.days[ledger.today][a][1] == 300300, "no historic nlbwmon bytes after the switch")
	elseif elapsed == 360 then
		assert(history.accounting_source == "conntrack" and scans == 25 and queries == 4)
	elseif elapsed == 375 then
		assert(objects[files["/tmp/maofan-devices.json"]].devices[a].rx == 1000)
		error(stop)
	end
	elapsed = elapsed + interval
	assert(elapsed <= 375)
end
ok, err = pcall(dofile, root .. "collector.lua")
assert(not ok and err == stop, tostring(err))
common.readfile, common.run_cmd = real_read, real_cmd

-- Full nlbwmon coverage should only need one count scan per 30 seconds.
-- A static-only device must neither force byte parsing nor break cache hits.
local original_get, original_foreach = cfg.get, cfg.foreach
function cfg:get(pkg, section, key)
	if key == "ct_count_interval" then return "30" end
	return original_get(self, pkg, section, key)
end
function cfg:foreach(pkg, section, cb)
	if pkg == "dhcp" and section == "host" then cb({ mac = "aa:bb:cc:11:22:04", ip = "192.168.1.100" }) end
	return original_foreach(self, pkg, section, cb)
end
local sockets = 0
common.run_cmd = function(cmd)
	if cmd:find("ss -tin", 1, true) then sockets = sockets + 1 end
	local output = real_cmd(cmd)
	if cmd:find("accounting", 1, true) then
		usage.data[2][2] = 1000
		usage.data[3] = { c, 100, 200 }
	end
	return output
end
files, elapsed, scans = {}, 0, 0
common.sleep = function(interval)
	dofile(root .. "snapshot.lua")
	assert(scans == 1 + math.floor(elapsed / 30), "collector and snapshot share static leases and count TTL")
	if elapsed == 30 then
		assert(sockets == 6 and response.accounting.today[a].rx == 390, "socket sampling remains independent")
		assert(response.accounting.ss_state == "available")
		error(stop)
	end
	elapsed = elapsed + interval
end
ok, err = pcall(dofile, root .. "collector.lua")
assert(not ok and err == stop, tostring(err))
cfg.get, cfg.foreach, common.run_cmd = original_get, original_foreach, real_cmd

-- A slow WAN chart must not impose a 30-second gap on fallback counters.
local real_access = common.fs_access
common.fs_access = function(path) return path == "/proc/net/nf_conntrack" end
common.run_cmd = function(cmd)
	if cmd:find("accounting", 1, true) then return "" end
	assert(not cmd:find("ss -tin", 1, true))
	return real_cmd(cmd)
end
function cfg:get(pkg, section, key)
	if key == "interval" then return "30" end
	return original_get(self, pkg, section, key)
end
files, elapsed, scans = {}, 0, 0
common.sleep = function(interval)
	assert(interval == 6 and scans == 1 + elapsed / 6)
	if elapsed == 30 then
		dofile(root .. "snapshot.lua")
		assert(response.accounting.ss_state == "missing" and response.accounting.source == "conntrack")
		assert(response.accounting.today[a].rx == 30000)
		error(stop)
	end
	elapsed = elapsed + interval
end
ok, err = pcall(dofile, root .. "collector.lua")
assert(not ok and err == stop, tostring(err))
cfg.get, common.run_cmd, common.fs_access = original_get, real_cmd, real_access

-- With nlbwmon present, enable kernel counters only if a real connection
-- lacks both byte fields and a usable nlbwmon total. Never write persistently.
local count, missing = 0, false
local readfile = common.readfile
common.readfile = function(path)
	if path:find("nf_conntrack_acct", 1, true) then return "0" end
	return readfile(path)
end
common.writefile = function(path, data)
	assert(path == "/proc/sys/net/netfilter/nf_conntrack_acct" and data == "1\n")
	count = count + 1
end
io.open = function(path, mode)
	if path ~= "/proc/net/nf_conntrack" then return native_open(path, mode) end
	local line = flow(missing and "192.168.4.3" or "192.168.1.2", 60):gsub("bytes=%d+", "")
	return { lines = function() return (line .. "\n" .. line):gmatch("[^\n]+") end, close = function() end }
end
common.sleep = function() error(stop) end
for _, enabled in ipairs({ false, true }) do
	files, elapsed, missing = {}, 0, enabled
	ok, err = pcall(dofile, root .. "collector.lua")
	assert(not ok and err == stop, tostring(err))
	assert(count == (enabled and 1 or 0))
end
