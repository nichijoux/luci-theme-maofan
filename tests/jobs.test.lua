assert(_VERSION == "Lua 5.1")
local root = arg[1]
package.path = root .. "?.lua;" .. package.path
local common, jobs = require "common", require "jobs"
local log = "1000 127 dependency\n900 127 dependency\n800 0 ok\n"
common.readfile = function() return log end
assert(jobs.blocked("nat", 4599, true) and not jobs.blocked("nat", 4600))
assert(not jobs.blocked("accounting", 500), "clock rollback")
log = "1000 28 network_timeout\n900 126 launch\n"
assert(jobs.blocked("nat", 1001) and not jobs.blocked("nat", 1001, true))
assert(not jobs.blocked("wallpapers", 1001))
assert(jobs.all().nat.retry_after == 1300)
log = "1001 0 ok\n" .. log
assert(not jobs.blocked("nat", 1002))
log = "{}"
assert(not jobs.status("nat") and not jobs.status("../test"))

local probe, previous, result, code, writable
local wan = { name = "wan", up = true, ip = "192.168.20.2", device = "ext" }
package.loaded.wan = { discover_wans = function() return { wans = { wan }, primary = wan } end }
package.loaded.stun_firewall = { cleanup = function() end }
common.nixio = nil
common.uci_cursor, common.ubus_connect = function() end, function() end
common.fs_access = function() return probe ~= nil end
common.readfile = function() return "previous" end
common.run_cmd = function() return "probe" end
common.json_parse = function(text)
	if text == "previous" then return previous end
	return probe
end
common.writefile_atomic = function(_, _, data) result = data; return writable end
local stop = {}
os.exit = function(rc) code = rc; error(stop) end
io.write = function() end
local function run(expected)
	code, result = 0, nil
	local ok, err = pcall(dofile, root .. "stun.lua")
	assert(ok or err == stop, tostring(err))
	assert(code == expected, code .. " ~= " .. expected)
end
writable = true
run(127)
probe = { error = "probe failure" }
run(65)
previous = { server = "stun6.gou.fan", device = "ext", wan_ip = wan.ip, public_ip = "203.0.113.4" }
probe = { error = "timeout", code = "timeout" }
run(28)
assert(not result, "preserved successful probe still reports latest failure")
probe = { type = "open", public_ip = "203.0.113.5", ok = true }
run(0)
writable = false
run(74)
