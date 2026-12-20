assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local common = require "common"
local commands = {}
common.run_cmd_status = function(cmd)
	commands[#commands + 1] = cmd
	return 0
end
common.fs_access = function(path) return path == "/proc/123" end
common.run_cmd = function(cmd)
	if cmd:match("^nft ") then
		return [[
			udp dport 42110 accept comment "maofan-stun-tmp-123-42110" # handle 31
			udp dport 42111 accept comment "maofan-stun-tmp-124-42111" # handle 32
			udp dport 42112 accept comment "unrelated-maofan-stun-tmp-125-42112" # handle 33
			udp dport 42113 accept comment "maofan-stun-tmp-126-42113-other" # handle 34
		]]
	end
	if cmd:find("input_wan_rule", 1, true) then return "" end
	assert(cmd:find("-S INPUT", 1, true))
	return [[
		-A INPUT -s 192.0.2.5/32 -d 10.0.0.2/32 -i pppoe-wan -p udp -m udp --sport 3480 --dport 42110 -m comment --comment maofan-stun-tmp-123-42110 -j ACCEPT
		-A INPUT -s 192.0.2.6/32 -d 10.0.0.2/32 -i pppoe-wan -p udp -m udp --sport 3481 --dport 42111 -m comment --comment "maofan-stun-tmp-124-42111" -j ACCEPT
		-A INPUT -s 192.0.2.6/32 -d 10.0.0.2/32 -i bad;dev -p udp -m udp --sport 3481 --dport 42111 -m comment --comment maofan-stun-tmp-124-42111 -j ACCEPT
		-A INPUT -s 192.0.2.6/32 -d 10.0.0.2/32 -i eth1 -p udp -m udp --sport 3481 --dport 42111 -m comment --comment maofan-stun-tmp-124-42112 -j ACCEPT
	]]
end
common.nixio = {
	pipe = function() error("invalid rules must not start a guard") end,
	fork = function() end, waitpid = function() end, signal = function() end
}
local fw = require "stun_firewall"
local other = { address = "192.0.2.6", port = 3481 }
for _, dev in ipairs({ "", "eth0*", "eth0;id", string.rep("a", 33) }) do
	assert(not fw.open(dev, "10.0.0.2", 42000, "192.0.2.5", other))
end
for _, port in ipairs({ 0, 53, 443, "1234", 1200.1, 65536 }) do
	assert(not fw.open("eth0", "10.0.0.2", port, "192.0.2.5", other))
end
assert(not fw.open("eth0", "0.0.0.0", 42000, "192.0.2.5", other))
assert(not fw.open("eth0", "10.0.0.2", 42000, "192.0.2.6", other))
assert(not fw.open("eth0", "10.0.0.2", 42000, "192.0.2.5", { address = "bad", port = 80 }))
assert(#commands == 0)
fw.cleanup()
assert(#commands == 2, table.concat(commands, "\n"))
assert(commands[1] == "'nft' 'delete' 'rule' 'inet' 'fw4' 'input' 'handle' '32'")
assert(commands[2] == "'iptables' '-w' '1' '-D' 'INPUT' '-i' 'pppoe-wan' '-d' '10.0.0.2' '-s' '192.0.2.6' '-p' 'udp' '--sport' '3481' '--dport' '42111' '-m' 'comment' '--comment' 'maofan-stun-tmp-124-42111' '-j' 'ACCEPT'")
