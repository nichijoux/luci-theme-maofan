-- Short-lived rules for RFC 5780 changed-source replies. Keep the tag and
-- match fields in sync with maofan-stun/src/stun-firewall.h so that a killed
-- native probe and a killed Lua probe can use the same recovery path.
local dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = dir .. "/?.lua;" .. package.path
local common = require "common"
local iputil = require "iputil"
local nixio = common.nixio
local M = {}
local chains = { "input_wan_rule", "INPUT" }

local function ipv4(s)
	return type(s) == "string" and s:find(".", 1, true) and s ~= "0.0.0.0" and iputil.normalize_ip(s) == s
end

local function port(n)
	return type(n) == "number" and n >= 1 and n <= 65535 and n == math.floor(n)
end

local function valid(rule)
	return type(rule.dev) == "string" and #rule.dev <= 32 and rule.dev:match("^[A-Za-z0-9_.:%-]+$")
		and ipv4(rule.dest) and port(rule.dport) and rule.dport >= 1024 and port(rule.sport)
end

local function run(...)
	local args = { ... }
	for i, value in ipairs(args) do args[i] = common.shell_quote(value) end
	return common.run_cmd_status(table.concat(args, " ")) == 0
end

local function ipt(rule, chain, op, src)
	return run("iptables", "-w", "1", op, chain, "-i", rule.dev, "-d", rule.dest,
		"-s", src, "-p", "udp", "--sport", rule.sport, "--dport", rule.dport,
		"-m", "comment", "--comment", rule.tag, "-j", "ACCEPT")
end

local function install(rule)
	if run("nft", "insert", "rule", "inet", "fw4", "input",
		"iifname", '"' .. rule.dev .. '"', "ip", "daddr", rule.dest,
		"ip", "saddr", "{", rule.server, ",", rule.other, "}",
		"udp", "sport", rule.sport, "udp", "dport", rule.dport,
		"accept", "comment", '"' .. rule.tag .. '"') then return "nft" end
	for _, chain in ipairs(chains) do
		if ipt(rule, chain, "-I", rule.server) then
			if ipt(rule, chain, "-I", rule.other) then return chain end
			ipt(rule, chain, "-D", rule.server)
		end
	end
end

local function tagged_lines(cmd)
	return common.split_lines(common.run_cmd(cmd .. " 2>/dev/null | grep -F 'maofan-stun-tmp-'", 65536))
end

local function remove_nft(own_tag)
	for _, line in ipairs(tagged_lines("nft -a list chain inet fw4 input")) do
		local tag, pid, handle = line:match('comment "(maofan%-stun%-tmp%-(%d+)%-%d+)"%s+# handle (%d+)%s*$')
		if tag and (tag == own_tag or (not own_tag and not common.fs_access("/proc/" .. pid))) then
			run("nft", "delete", "rule", "inet", "fw4", "input", "handle", handle)
		end
	end
end

function M.cleanup()
	remove_nft()
	for _, chain in ipairs(chains) do
		for _, line in ipairs(tagged_lines("iptables -w 1 -S " .. chain)) do
			local tag, pid, dport = line:match('%-%-comment "?(maofan%-stun%-tmp%-(%d+)%-(%d+))"?%s+%-j ACCEPT%s*$')
			if tag and not common.fs_access("/proc/" .. pid) then
				-- Rebuild the exact rule. Never execute iptables output or use
				-- a mutable line number that could delete a different rule.
				local src = line:match(" %-s ([%d.]+)")
				local rule = { tag = tag, dev = line:match(" %-i (%S+)"), dest = line:match(" %-d ([%d.]+)"),
					sport = tonumber(line:match(" %-%-sport (%d+)")), dport = tonumber(line:match(" %-%-dport (%d+)")) }
				if valid(rule) and ipv4(src) and rule.dport == tonumber(dport) then ipt(rule, chain, "-D", src) end
			end
		end
	end
end

-- A pipe guard keeps cleanup independent of the probe's signal handlers.
-- If guard creation fails, continue the original probe with no rule at all.
function M.open(dev, dest, dport, server, other)
	if not (nixio and nixio.pipe and nixio.fork and nixio.waitpid and nixio.signal and other) then return nil end
	local rule = { dev = dev, dest = dest, dport = dport, server = server, other = other.address, sport = other.port }
	if not valid(rule) or not ipv4(server) or not ipv4(rule.other) or server == rule.other then return nil end
	rule.tag = "maofan-stun-tmp-" .. nixio.getpid() .. "-" .. dport
	local done, release = nixio.pipe()
	if not done then return nil end
	local ready, notify = nixio.pipe()
	if not ready then done:close(); release:close(); return nil end
	local pid = nixio.fork()
	if pid == 0 then
		ready:close()
		release:close()
		for _, sig in ipairs({ 1, 2, 13, 15 }) do nixio.signal(sig, "ign") end
		local mode = install(rule)
		if notify:write(mode and "1" or "0") and mode then
			nixio.poll({ { fd = done, events = nixio.poll_flags("in") } }, 25000)
		end
		if mode == "nft" then
			remove_nft(rule.tag)
		elseif mode then
			ipt(rule, mode, "-D", rule.server)
			ipt(rule, mode, "-D", rule.other)
		end
		os.exit(0)
	end
	done:close()
	notify:close()
	local active = pid and ready:read(1) == "1"
	ready:close()
	local function close()
		release:close()
		if pid then nixio.waitpid(pid) end
	end
	if not active then close(); return nil end
	return close
end

if (...) == "cleanup" then M.cleanup() end
return M
