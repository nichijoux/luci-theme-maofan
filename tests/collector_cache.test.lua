assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local common = require "common"
local wan = { signature = "wan:eth0", primary = { name = "wan" } }
local data, devices, reads = {}, {}, 0
common.readfile = function(path)
	if path == "/tmp/maofan-history.json" then return "history" end
	assert(path == "/tmp/maofan-devices.json")
	reads = reads + 1
	return "devices"
end
common.json_parse = function(str)
	return str == "history" and data or devices
end
data = { wan_sig = wan.signature, updated = 100, device_updated = 95 }
devices = { updated = 95, devices = { phone = { rx = 999 } } }
assert(not common.read_history(wan, 99), "future history after a clock rollback")
assert(not common.read_history(wan, 131), "stale live rates")
assert(not common.read_history({ signature = "wan:eth1" }, 101), "different WAN")
assert(reads == 0, "invalid history never loads the device payload")
assert(common.read_history(wan, 900, 900).devices.phone.rx == 999, "warm restart")
data = { wan = "wan", updated = 100, device_updated = 100 }
assert(not common.read_history(wan, 101).devices, "do not mix two generations")
data.interval = 30
assert(common.read_history(wan, 400) and not common.read_history(wan, 401))

-- Repeated expiry must not leave holes in the JSON array. Retain the
-- cutoff timestamp, even when the indices have moved past the initial window.
local rows = common.series()
assert(common.json_encode(rows) == "[]")
for t = 1, 10000 do
	rows:append(t, t * 2, t * 3)
	rows:trim(t - 4, 3)
end
local history = common.json_encode({ wan_samples = rows })
assert(history == '{"wan_samples":[[9998,19996,29994],[9999,19998,29997],[10000,20000,30000]]}')
rows:trim(10000, 10)
assert(common.json_encode(rows) == "[[10000,20000,30000]]")
rows:trim(20000, 10)
assert(common.json_encode(rows) == "[]" and not next(rows.blocks) and not next(rows.times))
rows:append(2, 0, 0)
assert(common.json_encode(rows) == "[[2,0,0]]")

-- Partial head and tail blocks must also work when several full blocks
-- roll out at once, or several samples arrive between two serializations.
local reference = common.arr()
rows = common.series()
for t = 1, 4096 do
	rows:append(t, 3 * t, 0)
	reference[#reference + 1] = { t, 3 * t, 0 }
	local limit = t % 557 == 0 and 4 or 260
	rows:trim(t - 500, limit)
	while #reference > limit do table.remove(reference, 1) end
	if t % 31 == 0 or t % 64 <= 1 or t % 557 == 0 then
		assert(common.json_encode(rows) == common.json_encode(reference))
	end
end

local payload = '{"updated":100,"wan":"wan","wan_samples":[[1,2,3],[4,5,6]],"cpu_percent":11}'
common.readfile = function() return payload end
common.json_parse = function(raw) return { updated = 100, wan = "wan", raw = raw } end
assert(common.read_history(wan, 110, nil, true).raw == payload)
assert(common.read_history(wan, 110, nil, false).raw ==
	'{"updated":100,"wan":"wan","wan_samples":[],"cpu_percent":11}')

-- If a process disappears before printing its status, callers cannot assume
-- dnsmasq, opkg or the firewall finished successfully.
local output, closed
io.popen = function()
	closed = false
	return { read = function(_, limit) return output:sub(1, limit) end, close = function() closed = true end }
end
output = "ok\n__MF_RC__0"
local rc, body = common.run_cmd_status("mock")
assert(rc == 0 and body == "ok" and closed)
output = "error\n__MF_RC__7"
assert(common.run_cmd_status("mock") == 7)
output = "partial output"
assert(common.run_cmd_status("mock") ~= 0)
assert(common.run_cmd_status("mock", 2) ~= 0 and closed)
assert(common.run_cmd("mock", 7) == "partial")
