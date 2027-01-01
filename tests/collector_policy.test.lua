assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local ips, policy = require "client_ips", require "ct_policy"
local now, mac = 1800000000, "aa:bb:cc:dd:00:01"
local record = { ip = "192.168.0.4", ipv6 = "fd00::1", addresses = {}, last_seen = now - 86399 }
for i = 1, 177 do record.addresses[i] = string.format("fd00::%x", i) end
local known = { [mac] = record }
assert(ips.prune(known, now))
assert(#record.addresses == 9 and record.address_seen["fd00::1"] == now - 86399)
local current = { ip = record.ip, last_seen = now }
ips.remember(current, record, now, { ip = record.ip, ipv6 = "fd00::ff" })
assert(current.address_seen["fd00::1"] == now - 86399 and current.ipv6 == "fd00::ff")
known[mac] = current
assert(ips.prune(known, now + 1) and #current.addresses == 2)
assert(not ips.build({}, {}, known)["fd00::1"])
assert(ips.prune(known, now + 86400) and not current.ipv6 and current.ip and current.last_seen == now)
local live = { addresses = {} }
for i = 1, 12 do live.addresses[i] = string.format("fd00::%x", i) end
ips.remember(current, current, now, live)
assert(#current.addresses == 13, "all active addresses survive the historical cap")
for i = 1, 177 do
	ips.remember(current, current, now + i, { ipv6 = string.format("fd01::%x", i) })
end
assert(#current.addresses == 9 and current.address_seen["fd01::b1"] and not current.address_seen["fd01::a9"])
assert(ips.prune(known, now) and current.address_seen["fd01::b1"] == now, "clock rollback")
local old = { ["fd00::1"] = mac }
assert(ips.signature({ ["fd00::1"] = mac }, old, "cached") == "cached")
assert(ips.signature({}, old, "cached") == "")
assert(ips.signature({ ["fd00::1"] = "other" }, old, "cached") == "fd00::1=other")
local static = ips.static_hosts({ foreach = function(_, pkg, section, cb)
	assert(pkg == "dhcp" and section == "host")
	cb({ mac = mac:upper(), ip = "192.168.0.10" })
end })
assert(ips.build({}, {}, {}, {}, static)["192.168.0.10"] == mac)
assert(ips.build({ other = { ip = "192.168.0.10" } }, {}, {}, {}, static)["192.168.0.10"] == "other")

local config = policy.config(nil)
assert(config.poll == 6 and config.count == 15 and config.device == 12)
assert(policy.gaps(config, 1000, 0.05) == 6)
assert(policy.gaps(config, 2500, 0.05) == 9)
assert(policy.gaps(config, 300, 0.6) == 12)
local bytes, count = policy.gaps(config, 6000, 2)
assert(bytes == 15 and count == 40)
config = policy.config({ get = function(_, _, _, key)
	return ({ ct_poll_interval = "2", ct_device_interval = "-1", ct_count_interval = "120", ct_adaptive = "0" })[key]
end })
assert(config.device == 8 and config.count == 60 and policy.gaps(config, 6000, 3) == 2)
