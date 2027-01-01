-- Exercise the real connections.lua entry point and helper in a Lua 5.1 VM.
assert(_VERSION == "Lua 5.1", "a real Lua 5.1 runtime is required")
local selected, legacy_path = arg[1], arg[2]
local root = "packages/maofan-data/root/usr/share/maofan/"
package.path = root .. "?.lua;" .. package.path
local common = require "common"
local graph = require "connections_graph"
local native_open, native_write = io.open, io.write
local encode = common.json_encode
local request, lines, output, output_json, cache, now = {}, {}, nil, nil, nil, 1000
local reads, writes, closed = 0, 0, 0
local hints, leases, neighbors, custom = {}, {}, {}, {}
local encoded = {}
local function copy(value)
	if type(value) ~= "table" then return value end
	local result = setmetatable({}, getmetatable(value))
	for key, item in pairs(value) do result[key] = copy(item) end
	return result
end
local function equal(actual, expected, path)
	path = path or "response"
	assert(type(actual) == type(expected), path .. ": type mismatch")
	if type(actual) ~= "table" then assert(actual == expected, path .. ": " .. tostring(actual) .. " ~= " .. tostring(expected)); return end
	for key, value in pairs(expected) do equal(actual[key], value, path .. "." .. key) end
	for key in pairs(actual) do assert(expected[key] ~= nil, path .. ": unexpected field " .. key) end
end
local lan = { interface = "lan", l3_device = "br-lan", ["ipv4-address"] = { { address = "192.168.1.1" } },
	["ipv6-address"] = { { address = "fd00::1" } } }
local wan = { interface = "wan", ["ipv4-address"] = { { address = "203.0.113.1" } },
	["ipv6-address"] = { { address = "2001:db8::1" } } }
local mac = "aa:bb:cc:00:00:01"
local function reset()
	request, lines, output, output_json, cache, now = {}, {}, nil, nil, nil, 1000
	reads, writes, closed, encoded = 0, 0, 0, {}
	hints = { [mac] = { name = "Laptop", ipaddrs = { "192.168.1.10" }, ip6addrs = { "2001:db8::10" } } }
	leases, neighbors, custom = {}, {}, {}
end
reset()
common.ubus_connect = function() return { close = function() closed = closed + 1 end } end
common.uci_cursor = function() return {} end
common.ubus_call = function(_, object, method)
	if object == "luci-rpc" and method == "getHostHints" then return hints end
	if object == "luci-rpc" and method == "getDHCPLeases" then return { dhcp_leases = leases } end
	if object == "network.interface" and method == "dump" then return { interface = { lan, wan } } end
	if object == "network.interface.lan" then return lan end
	error("unexpected ubus call: " .. object .. "." .. method)
end
common.read_stdin_json = function(maximum) assert(maximum == 4096); return request end
common.read_num = function(path) assert(path == "/proc/sys/net/netfilter/nf_conntrack_max"); return 65536 end
-- Keep common.cache_read/cache_write real. Virtualize only boot-local file IO
-- and JSON decoding, with deep copies to model independent RPC processes.
common.readfile = function(path)
	if path == "/tmp/maofan-daily.json" or path == "/etc/maofan/daily-stats.json" then return nil end
	assert(path == "/tmp/maofan-cache-connections-graph-accounting.json", path)
	reads = reads + 1
	return cache
end
common.writefile_atomic = function(path, temporary, value)
	assert(path == "/tmp/maofan-cache-connections-graph-accounting.json" and temporary:find(path, 1, true) == 1)
	writes = writes + 1
	cache = value
	return true
end
common.json_encode = function(value)
	local json = encode(value)
	if value.summary then output, output_json = value, json
	else encoded[json] = copy(value) end
	return json
end
common.json_parse = function(value) return copy(encoded[value]) end
os.time = function() return now end
io.open = function(path, mode)
	if path ~= "/proc/net/nf_conntrack" then return native_open(path, mode) end
	if lines == false then return nil end
	return { lines = function()
		local index = 0
		return function() index = index + 1; return lines[index] end
	end, close = function() end }
end
io.write = function() end
package.loaded.clients = {
	custom = function() return custom end,
	neighbors = function(device) assert(device == "br-lan"); return neighbors end
}
package.loaded.hostnames = {
	name = function(value) return type(value) == "string" and value ~= "" and value or nil end,
	load = function() return {} end,
	local_names = function() return {} end,
	lookup = function() return nil end
}
local function flow(options)
	local f = options or {}
	local proto, src, dst = f.proto or "tcp", f.src or "192.168.1.10", f.dst or "8.8.8.8"
	local sport, dport = f.sport or 50000, f.dport or 443
	local original = f.original == nil and 1000 or f.original
	local reply = f.reply == nil and 3000 or f.reply
	return table.concat({ src:find(":", 1, true) and "ipv6 10" or "ipv4 2", proto, proto == "tcp" and "6" or proto == "udp" and "17" or "1",
		tostring(f.timeout or 120), proto == "tcp" and (f.state or "ESTABLISHED") or "",
		"src=" .. src, "dst=" .. dst, "sport=" .. sport, "dport=" .. dport, "packets=2", original ~= false and ("bytes=" .. original) or "",
		"src=" .. (f.reply_src or dst), "dst=" .. (f.reply_dst or src), "sport=" .. (f.reply_sport or dport),
		"dport=" .. (f.reply_dport or sport), "packets=4", reply ~= false and ("bytes=" .. reply) or "",
		f.assured == false and "" or "[ASSURED]" }, " ")
end
local function run(options, input, timestamp, script)
	request, lines = options or {}, input == nil and {} or input
	now = timestamp or now
	output, output_json = nil, nil
	assert(loadfile(script or (root .. "connections.lua")))()
	assert(output and output_json, "entry point must encode a response")
	return output
end
local function cached_flows()
	local saved = assert(common.cache_read("connections-graph-accounting", 180, "v1"))
	return assert(saved.flows)
end
local function size(value) local n = 0; for _ in pairs(value) do n = n + 1 end; return n end
local function sum(items, field) local n = 0; for _, item in ipairs(items) do n = n + (item[field or "count"] or 0) end; return n end
local function schema(result)
	local g = assert(result.graph)
	assert(result.summary.max == 65536 and result.filtered_summary.max == result.summary.max and result.filtered_summary.total == result.matched)
	for _, name in ipairs({ "ignored", "excluded", "target_filtered", "target_count", "device_count", "omitted_devices", "omitted_targets", "omitted_edges", "omitted_flows" }) do
		assert(type(g[name]) == "number", "graph." .. name)
	end
	assert(type(g.sampled) == "boolean" and type(g.accounting) == "boolean")
	local devices, targets = {}, {}
	for _, item in ipairs(g.devices) do devices[item.key] = true; assert(item.ip and item.name and type(item.is_router) == "boolean") end
	for _, item in ipairs(g.targets) do targets[item.key] = true; assert(item.label and item.ip and item.device_count > 0 and type(item.protocols) == "table") end
	for _, collection in ipairs({ g.devices, g.targets, g.edges }) do
		for _, item in ipairs(collection) do
			assert(type(item.key) == "string" and item.count > 0 and type(item.bytes) == "number")
			for _, state in ipairs({ "established", "connecting", "closing" }) do assert(type(item[state]) == "number") end
			assert(not item.protocols_seen and not item.devices_seen and not item.rx_rate_unknown and not item.tx_rate_unknown)
			assert(item.rx_rate == nil or type(item.rx_rate) == "number")
			assert(item.tx_rate == nil or type(item.tx_rate) == "number")
		end
	end
	for _, edge in ipairs(g.edges) do assert(devices[edge.source] and targets[edge.target], "edge endpoints must exist") end
	assert(g.device_count == #g.devices and g.target_count == #g.targets)
	assert(sum(g.edges) + g.omitted_flows == result.matched, "every matched flow is aggregated or omitted exactly once")
	assert(sum(g.devices) == sum(g.edges) and sum(g.targets) == sum(g.edges))
	for key in pairs(g) do assert(key:sub(1, 1) ~= "_", "internal fields must not escape") end
end
-- Optional offline benchmarks. Separate warmup, instruction counting and
-- correctness checks from the timed seven samples. All file I/O is virtual.
if selected == "benchmark" then
	local mode = arg[2] or "graph"
	local input, times, report = {}, {}, { mode = mode }
	local function measure(fn, repeats, verify)
		repeats = repeats or 1
		local result
		for i = 0, 7 do
			collectgarbage()
			local start = os.clock()
			for j = 1, repeats do result = fn(i) end
			if i > 0 then times[i] = (os.clock() - start) * 1000 / repeats end
			if verify then verify(result, i) end
		end
		table.sort(times)
		report.median_ms = times[4]
		if debug and debug.sethook then
			local blocks = 0
			debug.sethook(function() blocks = blocks + 1 end, "", 1000)
			for j = 1, repeats do fn(8) end
			debug.sethook()
			report.lua_instructions_approx = math.floor(1000 * blocks / repeats)
		end
		return result
	end

	if mode == "history" then
		local capacity, clock = 3600, 1700000000
		local rows = common.series and common.series() or common.arr()
		local payload = { wan_samples = rows, wan = "wan", interval = 1 }
		common.json_encode = encode
		local function tick()
			clock = clock + 1
			payload.updated = clock
			local rx, tx = clock % 4096, clock % 256
			if common.series then
				rows:append(clock, rx, tx)
				rows:trim(clock - capacity + 1, capacity)
			else
				rows[#rows + 1] = common.arr({ clock, rx, tx })
				if #rows > capacity then table.remove(rows, 1) end
			end
		end
		for i = 1, capacity do tick() end
		local text = measure(function() tick(); return encode(payload) end, 10)
		local last = clock - (report.lua_instructions_approx and 10 or 0)
		for t = last - capacity + 1, last do
			input[#input + 1] = string.format("[%d,%d,%d]", t, t % 4096, t % 256)
		end
		assert(text:find('"wan_samples":[' .. table.concat(input, ",") .. ']', 1, true))
		report.samples, report.bytes = capacity, #text
	else
		for i = 1, 4096 do
			local v6 = i % 2 == 0
			input[i] = flow({
				src = v6 and "2001:0db8:0000:0000:0000:0000:0000:0010" or "192.168.1.10",
				dst = v6 and string.format("2606:4700:0000:0000:0000:0000:0000:%04x", mode == "churn" and i or i % 400 + 1)
					or "198.51.100." .. (i % 250),
				proto = i % 3 == 0 and "udp" or "tcp", sport = 10000 + i, reply = i * 100
			})
		end
		report.flows = #input
		if mode == "accounting" or mode == "count" then
			local ips, ct = require "client_ips", require "conntrack_accounting"
			local owners = { ["2001:db8::10"] = mac, ["192.168.1.10"] = mac }
			local router, baselines = {}, {}
			lines, common.cache_read, common.cache_write = input, function() end, function() end
			local function sample(client, line, ...)
				local item = assert(ct.parse_conntrack_line(line, owners, router, ...))
				ct.sample_conntrack_flow(baselines, client .. "|" .. (item.tcp_key or item.key), item.rx, item.tx, now)
			end
			local counts = measure(function(i)
				now = i * 6
				return ips.counts(owners, mode == "accounting" and sample or nil)
			end)
			assert(counts[mac] == #input and (mode == "count" or size(baselines) == #input))
		else
			assert(mode == "legacy" or mode == "graph" or mode == "churn")
			if os.getenv("MAOFAN_BENCH_JSONC") == "1" then
				common.json_parse = require("luci.jsonc").parse
				common.json_encode = function(value)
					local text = encode(value)
					if value.summary then output, output_json = value, text end
					return text
				end
			end
			local opts = mode == "legacy" and {} or { graph = "port", limit = 200 }
			measure(function(i)
				local data = run(opts, input, 1000 + i * 3)
				if cache then encoded = { [cache] = encoded[cache] } end
				return data
			end, 1, function(result, i)
				assert(result.matched == #input and #result.entries == 200)
				if mode ~= "legacy" then
					schema(result)
					assert(result.graph.sampled == (i > 0))
				end
			end)
			if cache then report.cache_bytes = #cache end
		end
	end
	native_write(encode(report), "\n")
	return
end
local cases = {}
function cases.modes()
	local input = { flow(), flow({ dport = 80, sport = 50001 }), flow({ dst = "8.8.8.9", sport = 50002 }),
		flow({ src = "2001:DB8::10", dst = "2001:4860::8888", sport = 50003 }) }
	local expected = { ip = 3, port = 4, subnet = 2 }
	for _, mode in ipairs({ "ip", "port", "subnet" }) do
		reset()
		local result = run({ graph = mode }, input)
		schema(result)
		assert(result.matched == 4 and #result.entries == 4 and result.graph.target_count == expected[mode])
		assert(result.graph.accounting and not result.graph.sampled)
		assert(result.graph.device_count == 1 and result.graph.devices[1].key == mac)
		assert(result.graph.devices[1].established == 4 and result.graph.devices[1].connecting == 0)
		for _, item in ipairs(result.graph.targets) do assert(item.established == item.count) end
		assert(reads == 1 and writes == 1 and closed == 1)
	end
	assert(graph.target_key("port", "2001:4860::8888", 443) == "[2001:4860::8888]:443")
	assert(graph.target_key("subnet", "2001:4860::8888", 443) == "2001:4860::8888")
	assert(output_json:find('"edges":[', 1, true), "native JSON array schema")
end
function cases.full_scan()
	local input = {}
	for i = 1, 650 do input[i] = flow({ sport = 40000 + i, original = i * 10, reply = i * 20 }) end
	for _, mode in ipairs({ "ip", "port", "subnet" }) do
		reset()
		local result = run({ graph = mode }, input)
		schema(result)
		assert(result.summary.total == 650 and result.matched == 650 and #result.entries == 200)
		assert(result.graph.edges[1].count == 650 and result.graph.edges[1].bytes == 30 * 650 * 651 / 2)
		assert(result.entries[1].bytes == 650 * 30 and result.entries[200].bytes == 451 * 30, "bounded list keeps best 200")
	end
end
function cases.rates()
	local first = flow({ original = 1000, reply = 2000 })
	local result = run({ graph = "ip" }, { first }, 1000)
	assert(not result.graph.sampled and result.graph.accounting)
	assert(result.graph.edges[1].rx_rate == 0 and result.graph.edges[1].tx_rate == 0, "first sample is zero")
	local second = flow({ original = 1900, reply = 5600 })
	result = run({ graph = "ip" }, { second }, 1003)
	for _, node in ipairs({ result.graph.edges[1], result.graph.devices[1], result.graph.targets[1] }) do
		assert(node.tx_rate == 300 and node.rx_rate == 1200, "byte deltas must be divided by 3 actual seconds")
	end
	assert(result.graph.sampled)
	result = run({ graph = "ip" }, { flow({ original = 3400, reply = 8600 }) }, 1008)
	assert(result.graph.edges[1].tx_rate == 300 and result.graph.edges[1].rx_rate == 600, "irregular five-second interval")
	schema(result)
end
function cases.new_and_reset()
	run({ graph = "ip" }, { flow(), flow({ sport = 50001, original = 10000, reply = 10000 }) }, 1000)
	local result = run({ graph = "ip" }, { flow({ original = 1600, reply = 4200 }),
		flow({ sport = 50001, original = 5, reply = 12000 }), flow({ sport = 50002, original = 900000, reply = 800000 }) }, 1003)
	assert(result.graph.sampled and result.graph.edges[1].tx_rate == 200 and result.graph.edges[1].rx_rate == 400,
		"new flows and a reset in either direction contribute zero")
	result = run({ graph = "ip" }, { flow({ sport = 50002, original = 900300, reply = 800600 }) }, 1006)
	assert(result.graph.edges[1].tx_rate == 100 and result.graph.edges[1].rx_rate == 200)
	assert(size(cached_flows()) == 1, "closed flows must be removed from baseline cache immediately")
end
function cases.zero_interval()
	local first = flow({ original = 1000, reply = 2000 })
	run({ graph = "ip" }, { first }, 1000)
	local result = run({ graph = "ip" }, { flow({ original = 1300, reply = 2600 }) }, 1000)
	assert(not result.graph.sampled and result.graph.edges[1].tx_rate == 0 and result.graph.edges[1].rx_rate == 0)
	result = run({ graph = "ip" }, { flow({ original = 1900, reply = 3800 }) }, 1003)
	assert(result.graph.sampled and result.graph.edges[1].tx_rate == 300 and result.graph.edges[1].rx_rate == 600,
		"same-second requests must not consume bytes before a valid interval")
	result = run({ graph = "ip" }, { first }, 999)
	assert(not result.graph.sampled and result.graph.edges[1].tx_rate == 0, "clock rollback invalidates prior cache")
end
function cases.accounting()
	local unknown = flow({ original = false, reply = false })
	local result = run({ graph = "ip" }, { unknown }, 1000)
	assert(not result.graph.accounting and not result.graph.sampled)
	for _, collection in ipairs({ result.graph.devices, result.graph.targets, result.graph.edges }) do
		assert(collection[1].rx_rate == nil and collection[1].tx_rate == nil, "missing accounting remains unknown")
	end
	assert(size(cached_flows()) == 0)
	result = run({ graph = "ip" }, { unknown }, 1003)
	assert(not result.graph.sampled and not result.graph.accounting)
	result = run({ graph = "ip" }, { flow({ original = false }) }, 1006)
	assert(not result.graph.accounting and result.graph.edges[1].tx_rate == nil and result.graph.edges[1].rx_rate == 0)
	result = run({ graph = "ip" }, { flow({ original = false, reply = 3600 }) }, 1009)
	assert(result.graph.sampled and not result.graph.accounting and result.graph.edges[1].rx_rate == 200)
	reset()
	result = run({ graph = "ip" }, { flow(), flow({ sport = 50001, original = false, reply = false }) })
	assert(not result.graph.accounting and result.graph.edges[1].rx_rate == nil and result.graph.edges[1].tx_rate == nil,
		"partial aggregates must not claim complete accounting or report understated rates")
	schema(result)
end
function cases.baseline_cap()
	local input = {}
	for i = 1, 17000 do input[i] = flow({ sport = 10000 + i, original = i, reply = i * 2 }) end
	local result = run({ graph = "ip" }, input, 1000)
	assert(result.graph.edges[1].count == 17000 and size(cached_flows()) == 16384)
	local second = {}
	for i = 1, #input do second[i] = flow({ sport = 10000 + i, original = i + 300, reply = i * 2 + 600 }) end
	result = run({ graph = "ip" }, second, 1003)
	assert(result.graph.edges[1].tx_rate == 1638400 and result.graph.edges[1].rx_rate == 3276800)
	assert(size(cached_flows()) == 16384, "persisted baseline hard cap")
	result = run({ graph = "ip" }, { flow({ sport = 65000 }) }, 1006)
	assert(size(cached_flows()) == 1 and not result.graph.sampled, "churn evicts vanished baselines and admits new flows")
	local baselines = { stale = { seen = 800 }, future = { seen = 1100 }, malformed = "bad" }
	for i = 1, 16390 do baselines[string.format("f%05d", i)] = { seen = 990 + i / 100000, original = 1, reply = 2 } end
	assert(graph.prune(baselines, 1000, 180, 16384) == 16384 and size(baselines) == 16384)
	assert(not baselines.stale and not baselines.future and not baselines.malformed and not baselines.f00001 and baselines.f16390,
		"loaded cache trims stale/future/invalid entries and evicts oldest overflow")
	common.cache_write("connections-graph-accounting", { flows = baselines }, "v1")
	result = run({ graph = "ip" }, { flow() }, 1000)
	assert(size(cached_flows()) == 1 and not result.graph.sampled, "oversized old cache cannot survive a full scan")
end
function cases.cache_expiry()
	local input = { flow() }
	local old_key = "tcp|192.168.1.10|50000|8.8.8.8|443|8.8.8.8|443|192.168.1.10|50000"
	common.cache_write("connections-graph-accounting", { flows = {
		[old_key] = { original = 400, reply = 2100, seen = 1000 }
	} }, "v1")
	local edge = run({ graph = "ip" }, input, 1003).graph.edges[1]
	assert(edge.tx_rate == 200 and edge.rx_rate == 300, "migrate existing mirrored flow keys without a rate gap")
	reset()
	run({ graph = "ip" }, input, 1000)
	local result = run({ graph = "ip" }, { flow({ original = 2000, reply = 5000 }) }, 1181)
	assert(not result.graph.sampled and result.graph.edges[1].tx_rate == 0)
	common.cache_write("connections-graph-accounting", { flows = { [graph.parse_line(input[1]).key] = { original = 0, reply = 0, seen = 1181 } } }, "old-version")
	result = run({ graph = "ip" }, input, 1184)
	assert(not result.graph.sampled, "signature mismatch invalidates cache")
	result = run({ graph = "ip" }, {}, 1187)
	assert(size(cached_flows()) == 0 and not result.graph.accounting and not result.graph.sampled)
	schema(result)
	assert(output_json:find('"devices":[]', 1, true) and output_json:find('"entries":[]', 1, true))
end
function cases.scope_and_ignored()
	local input = { flow(), flow({ dst = "10.1.2.3" }), flow({ dst = "fd00::9" }), flow({ dst = "100.64.0.2" }) }
	local ignored = { "127.0.0.2", "224.0.0.1", "239.255.255.250", "::1", "ff02::1", "::ffff:127.0.0.2", "::ffff:224.0.0.1" }
	for _, ip in ipairs(ignored) do
		input[#input + 1] = flow({ src = ip })
		input[#input + 1] = flow({ dst = ip })
	end
	local result = run({ graph = "ip" }, input)
	assert(result.matched == 1 and result.graph.excluded == 3 and result.graph.ignored == #ignored * 2)
	assert(result.summary.total == #input and result.summary.max == 65536)
	schema(result)
	result = run({ graph = "ip", scope = "all" }, input)
	assert(result.matched == 4 and #result.entries == 4 and result.graph.excluded == 0 and result.graph.ignored == #ignored * 2)
	schema(result)
	result = run({ graph = "ip", target = "1.1.1.1" }, input)
	assert(result.matched == 0 and result.graph.excluded == 3 and result.graph.target_filtered == 1,
		"external scope exclusions and target mismatches are separate counters")
end
function cases.directions()
	local input = {
		flow({ src = "8.8.8.8", dst = "203.0.113.1", sport = 443, dport = 12345, reply_src = "192.168.1.10", reply_dst = "8.8.8.8", reply_sport = 12345, reply_dport = 443 }),
		flow({ src = "203.0.113.1", dst = "1.1.1.1", sport = 50001, dport = 53, reply_src = "1.1.1.1", reply_dst = "192.168.1.10" }),
		flow({ src = "9.9.9.9", dst = "192.168.1.10", sport = 22, dport = 50002 }),
		flow({ src = "203.0.113.1", dst = "4.4.4.4", sport = 50003 })
	}
	local result = run({ graph = "port" }, input, 1000)
	assert(result.graph.device_count == 2)
	local by_target = {}; for _, item in ipairs(result.entries) do by_target[item.dst_ip] = item end
	assert(by_target["8.8.8.8"].src_ip == "192.168.1.10" and by_target["8.8.8.8"].dst_port == 443 and by_target["8.8.8.8"].service == "HTTPS")
	assert(by_target["1.1.1.1"].service == "DNS" and by_target["1.1.1.1"].device_name == "Laptop")
	assert(by_target["9.9.9.9"].service == "SSH" and by_target["9.9.9.9"].src_port == 50002)
	for i, line in ipairs(input) do input[i] = line:gsub("bytes=1000", "bytes=1600"):gsub("bytes=3000", "bytes=4200") end
	result = run({ graph = "port" }, input, 1003)
	for _, edge in ipairs(result.graph.edges) do
		if edge.target == "8.8.8.8:443" or edge.target == "9.9.9.9:22" then assert(edge.rx_rate == 200 and edge.tx_rate == 400)
		else assert(edge.rx_rate == 400 and edge.tx_rate == 200) end
	end
	result = run({ graph = "port", target = "8.8.8.8:443", ip = mac, q = "HTTPS" }, input, 1006)
	assert(result.matched == 1 and #result.entries == 1 and result.entries[1].dst_port == 443)
	assert(result.devices[1].key == mac and result.devices[1].count == 3, "device chips use graph attribution")
	schema(result)
	result = run({ graph = "port", ip = "__router__" }, input, 1009)
	assert(result.matched == 1 and result.entries[1].device_name == "路由器自身")
end
function cases.filters()
	local input = { flow({ state = "SYN_SENT", dst = "8.8.8.8", sport = 50001 }), flow({ state = "SYN_RECV", sport = 50002 }),
		flow({ state = "TIME_WAIT", sport = 50003 }), flow({ sport = 50004 }), flow({ proto = "udp", dport = 443, sport = 50005 }),
		flow({ proto = "icmp", dst = "9.9.9.9" }) }
	for _, state in ipairs({ "connecting", "SYN_SENT", "syn_recv", "closing", "ESTABLISHED" }) do
		local result = run({ graph = "ip", state = state }, input)
		local count = (state == "connecting" or state == "ESTABLISHED") and 2 or 1
		assert(result.matched == count and #result.entries == count, "shared state filter: " .. state)
		assert(sum(result.graph.edges) == count)
		schema(result)
	end
	local result = run({ graph = "ip" }, input)
	for _, node in ipairs({ result.graph.devices[1], result.graph.targets[1] }) do
		assert(node.established == 2 and node.connecting == 2 and node.closing == 1, "node states aggregate alongside edges")
	end
	assert(result.filtered_summary.tcp_connecting == 2 and result.filtered_summary.udp_assured == 1 and result.filtered_summary.other == 1)
	for _, ip in ipairs({ mac:upper(), "192.168.1.10", "8.8.8.8" }) do
		result = run({ graph = "ip", ip = ip, proto = "TCP", state = "connecting", q = "laptop", target = "8.8.8.8" }, input)
		assert(result.matched == 2 and result.filtered_summary.tcp == 2 and result.summary.total == 6)
		schema(result)
	end
	result = run({ graph = "port", proto = "udp", q = "quic", target = "8.8.8.8:443" }, input)
	assert(result.matched == 1 and result.entries[1].service == "QUIC")
	result = run({ graph = "ip", q = "[" }, input)
	assert(result.matched == 0, "search treats pattern punctuation literally")
	local v6 = { flow({ src = "2001:DB8::10", dst = "2001:4860::8888" }) }
	result = run({ graph = "port", ip = "2001:DB8::10", target = "[2001:4860::8888]:443" }, v6)
	assert(result.matched == 1 and result.entries[1].src_ip == "2001:db8::10")
	result = run({ graph = "subnet", target = "8.8.8.0/24" }, { flow(), flow({ dst = "8.8.8.9" }), flow({ dst = "8.8.9.1" }) })
	assert(result.matched == 2 and result.graph.targets[1].key == "8.8.8.0/24")
end
function cases.device_cap()
	local input = {}
	for i = 1, 270 do input[i] = flow({ src = "10.0." .. math.floor(i / 250) .. "." .. (i % 250 + 1), sport = 40000 + i }) end
	local result = run({ graph = "ip" }, input)
	schema(result)
	assert(result.graph.device_count == 256 and result.graph.omitted_flows == 14 and result.graph.omitted_devices == 14)
	assert(not result.graph.sampled and result.matched == 270 and #result.entries == 200, "caps do not masquerade as valid rate samples")
end
function cases.target_cap()
	local input = {}
	for i = 1, 520 do input[i] = flow({ dst = "8.8." .. math.floor(i / 250) .. "." .. (i % 250 + 1), sport = 40000 + i }) end
	-- At target cap, a new source must not be preallocated as an empty device.
	input[#input + 1] = flow({ src = "10.0.0.2", dst = "9.9.9.9" })
	input[#input + 1] = flow({ dst = "8.8.0.2", sport = 65000 })
	local result = run({ graph = "ip" }, input)
	schema(result)
	assert(result.graph.target_count == 512 and result.graph.device_count == 1 and result.graph.omitted_flows == 9)
	assert(result.graph.omitted_targets == 9 and result.matched == 522)
end
function cases.edge_cap()
	local input = {}
	for device = 1, 64 do
		for target = 1, 32 do input[#input + 1] = flow({ src = "10.0.0." .. device, dst = "8.8.8." .. target }) end
	end
	-- Exercise both new-device and new-target allocation at an exhausted edge cap.
	input[#input + 1] = flow({ src = "10.0.0.65", dst = "9.9.9.9" })
	input[#input + 1] = flow({ src = "10.0.0.1", dst = "9.9.9.8" })
	input[#input + 1] = flow({ src = "10.0.0.1", dst = "8.8.8.1", sport = 50001 })
	local result = run({ graph = "ip" }, input)
	schema(result)
	assert(#result.graph.edges == 2048 and result.graph.device_count == 64 and result.graph.target_count == 32)
	assert(result.graph.omitted_flows == 2 and result.graph.omitted_edges == 2 and result.matched == 2051)
	assert(sum(result.graph.edges) == 2049, "existing edge still accepts flows at capacity")
end
function cases.legacy()
	assert(legacy_path, "pass the pre-graph connections.lua reference")
	local input = { flow(), flow({ state = "SYN_SENT", sport = 50001 }), flow({ state = "SYN_RECV", sport = 50002 }),
		flow({ state = "TIME_WAIT", sport = 50003 }), flow({ proto = "udp", sport = 50004 }), flow({ proto = "udp", assured = false, sport = 50005 }),
		flow({ src = "8.8.8.8", dst = "192.168.1.10", sport = 22, dport = 50006 }), flow({ src = "127.0.0.1", dst = "8.8.4.4", sport = 50007 }),
		flow({ src = "2001:DB8::10", dst = "2001:4860::8888", sport = 50008 }), flow({ original = false, reply = false, sport = 50009 }),
		flow({ proto = "icmp", sport = 50010 }), "", "not a valid conntrack line" }
	for i = 1, 530 do input[#input + 1] = flow({ sport = 10000 + i, original = i * 3, reply = i * 7, timeout = i }) end
	for _, opts in ipairs({ {}, { scope = "external", target = "nonexistent" }, { graph = "" }, { graph = "invalid" },
		{ ip = mac:upper() }, { ip = "__router__" }, { ip = "2001:DB8::10" }, { ip = "192.168.1.10", proto = "TCP" },
		{ state = "established" }, { state = "other" }, { state = "connecting" }, { state = "SYN_SENT" }, { state = "closing" },
		{ q = "HTTPS" }, { q = "Laptop" }, { limit = 10 }, { limit = 9 }, { limit = 500 }, { limit = 999 } }) do
		local expected = run(opts, input, 1000, legacy_path)
		local actual = run(opts, input, 1000)
		equal(actual, expected)
		assert(actual.graph == nil and actual.filtered_summary == nil and actual.summary.tcp_connecting == nil)
	end
	assert(reads == 0 and writes == 0, "legacy callers must not access graph cache")
	local expected = run({}, false, 1000, legacy_path)
	equal(run({}, false, 1000), expected)
end
assert(cases[selected], "unknown test case " .. tostring(selected))
cases[selected]()
native_write(encode({ case = selected, runtime = _VERSION, passed = true }), "\n")
