-- Lua 5.1 tests for upstream_names.lua, bypass-mode snapshot inheritance, and settings_save.
local root = "packages/maofan-data/root/usr/share/maofan/"
package.path = root .. "?.lua;" .. package.path

local original_common = assert(loadfile(root .. "common.lua"))()
local upstream = assert(loadfile(root .. "upstream_names.lua"))()

-- 1. IPv4 & server address validation
assert(upstream.is_ipv4("192.168.1.1") == true)
assert(upstream.is_ipv4("0.0.0.0") == true)
assert(upstream.is_ipv4("255.255.255.255") == true)
assert(upstream.is_ipv4("192.168.1.256") == false)
assert(upstream.is_ipv4("192.168.01.1") == false)
assert(upstream.is_ipv4("192.168.1") == false)
assert(upstream.is_ipv4("foo.bar.baz.qux") == false)

assert(upstream.is_private_ipv4("192.168.1.1") == true)
assert(upstream.is_private_ipv4("10.0.0.5") == true)
assert(upstream.is_private_ipv4("172.16.0.1") == true)
assert(upstream.is_private_ipv4("172.31.255.254") == true)
assert(upstream.is_private_ipv4("172.32.0.1") == false)
assert(upstream.is_private_ipv4("100.64.1.2") == true)
assert(upstream.is_private_ipv4("169.254.1.2") == true)
assert(upstream.is_private_ipv4("127.0.0.1") == false)
assert(upstream.is_private_ipv4("223.5.5.5") == false)
assert(upstream.is_private_ipv4("8.8.8.8") == false)

local ip, port = upstream.parse_server_addr("192.168.1.1")
assert(ip == "192.168.1.1" and port == 53)
ip, port = upstream.parse_server_addr("192.168.1.254:5353")
assert(ip == "192.168.1.254" and port == 5353)
assert(upstream.parse_server_addr("") == nil)
assert(upstream.parse_server_addr("192.168.1.1:0") == nil)
assert(upstream.parse_server_addr("192.168.1.1:70000") == nil)
assert(upstream.parse_server_addr("192.168.1.1;id") == nil)
assert(upstream.parse_server_addr("bad.host") == nil)

-- 2. Hostname cleaning and placeholder filtering
assert(upstream.is_placeholder_name("*", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == true)
assert(upstream.is_placeholder_name("AA:BB:CC:DD:EE:FF", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == true)
assert(upstream.is_placeholder_name("192.168.1.10", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == true)
assert(upstream.is_placeholder_name("localhost", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == true)
assert(upstream.is_placeholder_name("iPhone-15", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == false)

assert(upstream.clean_hostname("iPhone-15.lan.", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == "iPhone-15")
assert(upstream.clean_hostname("NAS.home.arpa", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == "NAS")
assert(upstream.clean_hostname("MacBook-Pro.local", "aa:bb:cc:dd:ee:ff", "192.168.1.10") == "MacBook-Pro")
assert(upstream.clean_hostname("_gateway.lan", "aa:bb:cc:dd:ee:ff", "192.168.1.1") == nil)
assert(upstream.pick_best_name("aa:bb:cc:dd:ee:ff", "192.168.1.10", "", "*", "aa:bb:cc:dd:ee:ff", "Living-TV") == "Living-TV")
assert(upstream.pick_best_name("aa:bb:cc:dd:ee:ff", "192.168.1.10", "192.168.1.10", "unknown") == nil)

-- 3. DNS PTR build & parse (including compression pointers and malformed guards)
local function encode_labels(name)
	local out = {}
	for part in name:gmatch("[^%.]+") do
		out[#out + 1] = string.char(#part) .. part
	end
	out[#out + 1] = "\0"
	return table.concat(out)
end

local function make_ptr_reply(txid, qip, target_name, rcode, compressed)
	local qwire = encode_labels(upstream.reverse_ipv4_ptr(qip))
	local flags = string.char(129, 128 + (rcode or 0))
	local ancount = (rcode and rcode ~= 0) and "\0\0" or "\0\1"
	local pkt = string.char(math.floor(txid / 256), txid % 256) .. flags .. "\0\1" .. ancount .. "\0\0\0\0" .. qwire .. "\0\12\0\1"
	if rcode and rcode ~= 0 then return pkt end
	local rdata
	if compressed then
		-- Encode first label inline, then pointer to offset 12 (the question name) or suffix
		local suf = encode_labels("lan")
		local base_off = #pkt + 12 -- after answer header (2 ptr + 2 type + 2 class + 4 ttl + 2 rdlen)
		local first = string.char(#target_name) .. target_name
		local ptr_pos = base_off + #first + 2 -- not used; put suffix before pointer cleanly:
		-- Simpler valid compression: put "lan\0" inside answer via two-part label referencing itself? No, reference question or earlier!
		-- Put target as full label + pointer to ".arpa" inside question (offset 12 + offset of "arpa")
		local arpa_rel = qwire:find("\4arpa\0", 1, true) - 1
		local arpa_off = 12 + arpa_rel
		rdata = string.char(#target_name) .. target_name .. "\4home" .. string.char(192 + math.floor(arpa_off / 256), arpa_off % 256)
	else
		rdata = encode_labels(target_name)
	end
	local ans = "\192\12\0\12\0\1\0\0\0\60" .. string.char(math.floor(#rdata / 256), #rdata % 256) .. rdata
	return pkt .. ans
end

local qpkt = upstream.build_ptr_query(0x1234, "192.168.1.42", false)
assert(#qpkt > 12)
assert(qpkt:byte(1) == 0x12 and qpkt:byte(2) == 0x34)
local rep1 = make_ptr_reply(0x1234, "192.168.1.42", "iPhone-15.lan", 0, false)
local parsed_name, parsed_tx = upstream.parse_ptr_response(rep1, 0x1234)
assert(parsed_name == "iPhone-15.lan" and parsed_tx == 0x1234)
assert(upstream.parse_ptr_response(rep1, 0x9999) == nil)

local rep_comp = make_ptr_reply(0x2222, "192.168.1.42", "Synology", 0, true)
local comp_name = upstream.parse_ptr_response(rep_comp, 0x2222)
assert(comp_name == "Synology.home.arpa", "got: " .. tostring(comp_name))
assert(upstream.clean_hostname(comp_name) == "Synology")

local rep_nx = make_ptr_reply(0x3333, "192.168.1.42", "x", 3, false)
assert(upstream.parse_ptr_response(rep_nx, 0x3333) == nil)

-- Malformed compression loop must return nil safely
local loop_pkt = "\1\2\129\128\0\0\0\1\0\0\0\0\192\12\0\12\0\1\0\0\0\1\0\2\192\24"
assert(upstream.parse_ptr_response(loop_pkt, 258) == nil)

-- 4. NetBIOS NBSTAT build & parse
local function pad15(s)
	return (s .. string.rep(" ", 15)):sub(1, 15)
end
local function make_nbstat_reply(txid, entries)
	local rdata = string.char(#entries)
	for _, e in ipairs(entries) do
		local fhi = e.group and 0x84 or 0x04
		rdata = rdata .. pad15(e.name) .. string.char(e.suffix or 0, fhi, 0)
	end
	local name_wire = "\32CK" .. string.rep("A", 30) .. "\0"
	local hdr = string.char(math.floor(txid / 256), txid % 256) .. "\132\0\0\0\0\1\0\0\0\0"
	local rr = name_wire .. "\0\33\0\1\0\0\0\0" .. string.char(math.floor(#rdata / 256), #rdata % 256) .. rdata
	return hdr .. rr
end

local nbq = upstream.build_nbstat_query(0x4567)
assert(#nbq == 50)
local nbr = make_nbstat_reply(0x4567, {
	{ name = "WORKGROUP", suffix = 0, group = true },
	{ name = "DESKTOP-WIN11", suffix = 0, group = false },
	{ name = "DESKTOP-WIN11", suffix = 32, group = false }
})
local nb_name, nb_tx = upstream.parse_nbstat_response(nbr, 0x4567)
assert(nb_name == "DESKTOP-WIN11" and nb_tx == 0x4567)

local nbr_fb = make_nbstat_reply(0x4568, {
	{ name = "\1\2__MSBROWSE__\2", suffix = 1, group = true },
	{ name = "WORKGROUP", suffix = 0, group = true },
	{ name = "SAMBA-NAS", suffix = 32, group = false }
})
assert(upstream.parse_nbstat_response(nbr_fb, 0x4568) == "SAMBA-NAS")

-- 5. Context discovery (bypass vs main router vs explicit server vs disabled)
local function make_cfg(map)
	return {
		get = function(_, pkg, sec, opt)
			local key = pkg .. "." .. sec .. "." .. opt
			return map[key]
		end
	}
end

local bypass_ctx = upstream.discover_context(
	make_cfg({}),
	{ bypass = true, role = "lan", primary = { gateway = "192.168.1.1", dns = { "192.168.1.1", "223.5.5.5" } } },
	{ ["dns-server"] = { "192.168.1.2", "192.168.1.254", "8.8.8.8" } },
	"192.168.1.2"
)
assert(bypass_ctx.active == true and bypass_ctx.enabled == true)
assert(#bypass_ctx.servers == 2)
assert(bypass_ctx.servers[1].ip == "192.168.1.1" and bypass_ctx.servers[1].port == 53)
assert(bypass_ctx.servers[2].ip == "192.168.1.254" and bypass_ctx.servers[2].port == 53)

local main_ctx = upstream.discover_context(
	make_cfg({}),
	{ bypass = false, role = "wan", primary = { gateway = "100.64.0.1", dns = { "223.5.5.5" } } },
	{ ["dns-server"] = {} },
	"192.168.1.1"
)
assert(main_ctx.active == false)

local dhcp_ignored_ctx = upstream.discover_context(
	make_cfg({ ["dhcp.lan.ignore"] = "1" }),
	{ bypass = false, role = "wan", primary = { gateway = "203.0.113.1" } },
	{ route = { { target = "0.0.0.0", mask = 0, nexthop = "192.168.10.1" } } },
	"192.168.10.2"
)
assert(dhcp_ignored_ctx.active == true and dhcp_ignored_ctx.servers[1].ip == "192.168.10.1")

local explicit_ctx = upstream.discover_context(
	make_cfg({ ["maofan.main.upstream_dns"] = "192.168.1.99:5353" }),
	{ bypass = false, role = "wan", primary = {} },
	{},
	"192.168.1.2"
)
assert(explicit_ctx.active == true and explicit_ctx.servers[1].ip == "192.168.1.99" and explicit_ctx.servers[1].port == 5353)
assert(explicit_ctx.primary_server == "192.168.1.99:5353")

local disabled_ctx = upstream.discover_context(
	make_cfg({ ["maofan.main.upstream_names"] = "0" }),
	{ bypass = true, role = "lan", primary = { gateway = "192.168.1.1" } },
	{},
	"192.168.1.2"
)
assert(disabled_ctx.active == false and disabled_ctx.enabled == false)

-- 6. Batched probe_ips across Phase 1 (PTR) and Phase 2 (mDNS + NetBIOS)
local queue = {}
local sent_log = {}
local mock_tr = {
	send = function(data, dst_ip, dst_port)
		sent_log[#sent_log + 1] = { ip = dst_ip, port = dst_port }
		local txid = data:byte(1) * 256 + data:byte(2)
		if dst_ip == "192.168.1.1" and dst_port == 53 then
			-- Decode queried IP from packet labels (offset 13)
			local qn = upstream.decode_dns_name(data, 13, 0)
			if qn == "10.1.168.192.in-addr.arpa" then
				queue[#queue + 1] = { make_ptr_reply(txid, "192.168.1.10", "iPhone-15.lan", 0, false), dst_ip, dst_port }
			elseif qn == "11.1.168.192.in-addr.arpa" then
				queue[#queue + 1] = { make_ptr_reply(txid, "192.168.1.11", "x", 3, false), dst_ip, dst_port }
			elseif qn == "12.1.168.192.in-addr.arpa" then
				queue[#queue + 1] = { make_ptr_reply(txid, "192.168.1.12", "x", 3, false), dst_ip, dst_port }
			end
		elseif dst_ip == "192.168.1.11" and dst_port == 5353 then
			-- Simulate responder that replies with txid=0
			queue[#queue + 1] = { make_ptr_reply(0, "192.168.1.11", "MacBook-Air.local", 0, false), "192.168.1.11", 5353 }
		elseif dst_ip == "192.168.1.12" and dst_port == 137 then
			queue[#queue + 1] = { make_nbstat_reply(txid, {
				{ name = "WORKGROUP", suffix = 0, group = true },
				{ name = "GAMING-PC", suffix = 0, group = false }
			}), "192.168.1.12", 137 }
		end
		return true
	end,
	recv = function()
		if #queue == 0 then return nil end
		local item = table.remove(queue, 1)
		return item[1], item[2], item[3]
	end,
	close = function() end
}

local probed = upstream.probe_ips(
	{ "192.168.1.10", "192.168.1.11", "192.168.1.12", "8.8.8.8" },
	{ { ip = "192.168.1.1", port = 53 } },
	{ transport = mock_tr, seed = 100 }
)
assert(probed["192.168.1.10"].name == "iPhone-15" and probed["192.168.1.10"].source == "ptr")
assert(probed["192.168.1.11"].name == "MacBook-Air" and probed["192.168.1.11"].source == "mdns")
assert(probed["192.168.1.12"].name == "GAMING-PC" and probed["192.168.1.12"].source == "nbns")
assert(probed["8.8.8.8"] == nil)

-- 7. Cache refresh, TTL, MAC change invalidation, and offline lookup
local mem_files = {}
local orig_read, orig_write_atomic, orig_parse = original_common.readfile, original_common.writefile_atomic, original_common.json_parse
local cache_table = nil
local fake_common = {}
for k, v in pairs(original_common) do fake_common[k] = v end
fake_common.readfile = function(p) return mem_files[p] end
fake_common.writefile_atomic = function(p, _, content) mem_files[p] = content; return true end
fake_common.json_parse = function(raw)
	if raw == nil then return nil end
	return cache_table
end
fake_common.json_encode = function(val)
	cache_table = val
	return "ENCODED"
end
package.loaded.common = fake_common
local upstream_mem = assert(loadfile(root .. "upstream_names.lua"))()

local probe_calls = 0
local orig_probe = upstream_mem.probe_ips
upstream_mem.probe_ips = function(ips, servers, opts)
	probe_calls = probe_calls + 1
	local out = {}
	for _, x in ipairs(ips) do
		if x == "192.168.1.10" then out[x] = { name = "Office-PC", source = "ptr", server = "192.168.1.1" } end
	end
	return out
end

local c_list = {
	{ mac = "aa:bb:cc:00:00:10", ip = "192.168.1.10", has_local_name = false },
	{ mac = "aa:bb:cc:00:00:20", ip = "192.168.1.20", has_local_name = false },
	{ mac = "aa:bb:cc:00:00:30", ip = "192.168.1.30", has_local_name = true }
}
local cache1, did1 = upstream_mem.refresh(c_list, bypass_ctx, { cache_path = "/mem/up.json", now = 1000 })
assert(did1 == true and probe_calls == 1)
local n1, s1 = upstream_mem.lookup_cached(cache1, "aa:bb:cc:00:00:10", "192.168.1.10", 1010)
assert(n1 == "Office-PC" and s1 == "ptr")
-- Offline fallback by MAC even when IP is nil
local n_off, s_off = upstream_mem.lookup_cached(cache1, "aa:bb:cc:00:00:10", nil, 1500)
assert(n_off == "Office-PC" and s_off == "ptr")
-- Within HIT_TTL & MISS_TTL -> no redundant probe
assert(upstream_mem.has_pending_clients(c_list, cache1, bypass_ctx, 1020) == false)
local _, did2 = upstream_mem.refresh(c_list, bypass_ctx, { cache_path = "/mem/up.json", now = 1020 })
assert(did2 == false and probe_calls == 1)
-- After MISS_TTL (60s), unnamed IP 192.168.1.20 becomes pending again
assert(upstream_mem.has_pending_clients(c_list, cache1, bypass_ctx, 1065) == true)
-- MAC takeover on 192.168.1.10 invalidates cached IP entry
local takeover = { { mac = "aa:bb:cc:00:00:99", ip = "192.168.1.10", has_local_name = false } }
assert(upstream_mem.has_pending_clients(takeover, cache1, bypass_ctx, 1020) == true)
assert(upstream_mem.lookup_cached(cache1, "aa:bb:cc:00:00:99", "192.168.1.10", 1020) == nil)
upstream_mem.probe_ips = orig_probe

-- 8. End-to-end snapshot.lua & settings_save.lua integration in bypass mode
local exit_reply = {}
local req_obj, resp_obj, saved_uci, unlinked, executed_cmds
local function setup_entry(cfg_map, extra)
	extra = extra or {}
	req_obj, resp_obj, saved_uci, unlinked, executed_cmds = {}, nil, {}, {}, {}
	local cfg = {
		get = function(_, pkg, sec, opt)
			if not opt then return sec end
			return cfg_map[pkg .. "." .. sec .. "." .. opt] or cfg_map[opt]
		end,
		set = function(_, _, _, opt, val) saved_uci[opt] = val end,
		delete = function(_, _, sec, opt) saved_uci[opt or sec] = "deleted" end,
		commit = function() return true end,
		foreach = function() end
	}
	local cmn = {}
	for k, v in pairs(original_common) do cmn[k] = v end
	cmn.uci_cursor = function() return cfg end
	cmn.read_stdin_json = function() return req_obj end
	cmn.json_encode = function(v) resp_obj = v; return "{}" end
	cmn.fs_unlink = function(p) unlinked[p] = true end
	cmn.ubus_connect = function() return nil end
	cmn.ubus_call = function(_, _, method)
		if method == "info" then return { root = { total = 1024, avail = 512 }, uptime = 1000 } end
		if method == "getHostHints" then return extra.hints or {} end
		return {}
	end
	cmn.cached = function(_, _, _, collect) return collect() end
	cmn.cache_read = function() return {} end
	cmn.read_num = function() return nil end
	cmn.read_str = function() return nil end
	cmn.glob = function() return {} end
	cmn.fs_access = function(p) return extra.fs and extra.fs[p] or false end
	cmn.readfile = function(p)
		if p == "/proc/stat" then return "cpu 1 0 0 1\ncpu0 1 0 0 1\n" end
		if p == "/tmp/maofan-daily.json" and extra.daily then return "DAILY" end
		if p == "/tmp/maofan-upstream-names.json" and extra.up_cache then return "UPCACHE" end
		return nil
	end
	cmn.json_parse = function(raw)
		if raw == "DAILY" then return extra.daily end
		if raw == "UPCACHE" then return extra.up_cache end
		return nil
	end
	package.loaded.common = cmn
	package.loaded.upstream_names = nil
	return cmn, cfg
end

local function run_script(name)
	local ow, oe, oex = io.write, os.exit, os.execute
	io.write = function() end
	os.exit = function() error(exit_reply) end
	os.execute = function(cmd) executed_cmds[#executed_cmds + 1] = cmd; return 0 end
	local ok, err = pcall(dofile, root .. name .. ".lua")
	io.write, os.exit, os.execute = ow, oe, oex
	assert(ok or err == exit_reply, tostring(err))
	return resp_obj
end

-- settings_save validates upstream_dns and restarts collector on change
setup_entry({ wan = "auto", wallpaper_mode = "bing", upstream_names = "1", upstream_dns = "" })
req_obj = { wan = "auto", wallpaper_mode = "bing", upstream_names = true, upstream_dns = "192.168.1.1:53" }
local sres = run_script("settings_save")
assert(sres.ok == true)
assert(saved_uci.upstream_names == "1" and saved_uci.upstream_dns == "192.168.1.1")
assert(sres.settings.upstream_names == true and sres.settings.upstream_dns == "192.168.1.1")
assert(sres.restarted == true and unlinked["/tmp/maofan-upstream-names.json"] == true)

setup_entry({ wan = "auto", wallpaper_mode = "bing" })
req_obj = { wan = "auto", wallpaper_mode = "bing", upstream_names = true, upstream_dns = "999.1.1.1" }
local bad_res = run_script("settings_save")
assert(bad_res.ok == false and bad_res.error:find("格式不正确", 1, true) ~= nil)

-- snapshot.lua inherits upstream names on bypass router while respecting custom names & toggle
local mac_a = "aa:bb:cc:00:00:01"
local mac_b = "aa:bb:cc:00:00:02"
local mac_off = "aa:bb:cc:00:00:03"
local now_ts = os.time()
local up_cache_fixture = {
	updated = now_ts,
	servers_sig = "192.168.1.1:53",
	by_ip = {
		["192.168.1.10"] = { name = "iPhone-15", source = "ptr", mac = mac_a, ts = now_ts },
		["192.168.1.11"] = { name = "NAS-Box", source = "mdns", mac = mac_b, ts = now_ts }
	},
	by_mac = {
		[mac_a] = { name = "iPhone-15", source = "ptr", ip = "192.168.1.10", ts = now_ts },
		[mac_b] = { name = "NAS-Box", source = "mdns", ip = "192.168.1.11", ts = now_ts },
		[mac_off] = { name = "Bedroom-TV", source = "nbns", ip = "192.168.1.12", ts = now_ts }
	}
}
setup_entry({ upstream_names = "1", upstream_dns = "" }, {
	hints = { [mac_a] = { name = mac_a } }, -- placeholder MAC name must be ignored
	daily = { known_clients = { [mac_off] = { ip = "192.168.1.12", last_seen = now_ts - 600 } } },
	up_cache = up_cache_fixture
})
package.loaded.wan = {
	discover_wans = function()
		return {
			bypass = true,
			role = "lan",
			primary = { name = "lan", role = "lan", bypass = true, up = true, gateway = "192.168.1.1", dns = {} },
			by_name = { lan = { l3_device = "br-lan", ["ipv4-address"] = { { address = "192.168.1.2" } } } },
			wans = {},
			dump_list = {},
			total_count = 1,
			any_up = true
		}
	end
}
package.loaded.clients = {
	neighbors = function()
		return {
			[mac_a] = { mac = mac_a, ip = "192.168.1.10", state = "REACHABLE", _v4_active = true },
			[mac_b] = { mac = mac_b, ip = "192.168.1.11", state = "REACHABLE", _v4_active = true }
		}
	end,
	custom = function() return { [mac_b] = { name = "客厅 NAS" } } end,
	wifi = function() return {} end,
	accounting = function() return {} end
}
package.loaded.hardware_ports = { collect = function() return {}, {} end }
package.loaded.network_features = { collect = function() return {} end }
package.loaded.oui = { load = function() return { available = false } end, lookup = function() return nil end }

local snap = run_script("snapshot")
local by_mac = {}
for _, c in ipairs(snap.clients) do by_mac[c.mac] = c end
assert(by_mac[mac_a].name == "iPhone-15" and by_mac[mac_a].hostname == "iPhone-15" and by_mac[mac_a].name_source == "ptr")
assert(by_mac[mac_b].name == "客厅 NAS" and by_mac[mac_b].hostname == "NAS-Box" and by_mac[mac_b].name_source == "mdns")
assert(#snap.offline_clients == 1 and snap.offline_clients[1].name == "Bedroom-TV" and snap.offline_clients[1].name_source == "nbns")
assert(snap.settings.upstream_names == true and snap.settings.upstream_active == true and snap.settings.upstream_server_auto == "192.168.1.1")

-- When disabled, upstream cache is not applied
setup_entry({ upstream_names = "0" }, {
	hints = {},
	daily = { known_clients = { [mac_off] = { ip = "192.168.1.12", last_seen = now_ts - 600 } } },
	up_cache = up_cache_fixture
})
local snap_off = run_script("snapshot")
local by_mac_off = {}
for _, c in ipairs(snap_off.clients) do by_mac_off[c.mac] = c end
assert(by_mac_off[mac_a].name == mac_a and by_mac_off[mac_a].name_source == nil)
assert(snap_off.settings.upstream_names == false and snap_off.settings.upstream_active == false)

print("upstream hostname resolution and bypass snapshot inheritance passed")
