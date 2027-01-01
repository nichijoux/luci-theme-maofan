-- Exercise the actual RPC with an in-memory UCI cursor and service failures.
assert(_VERSION == "Lua 5.1")
local root = arg[1]
package.path = root .. "?.lua;" .. package.path
local common = require "common"
local mac, other = "aa:bb:cc:dd:ee:01", "aa:bb:cc:dd:ee:02"
local dhcp, gateway = "/etc/config/dhcp", "/etc/config/device-gateway"
local files, hosts, rules, commands, request, result, fail, busy
local cfg, stop = {}, {}
function cfg:get(pkg)
	if pkg == "network" then return { "192.168.1.1/24", "192.168.2.1/24" } end
end
function cfg:foreach(pkg, kind, fn)
	local list = kind == "host" and hosts or kind == "rule" and rules or {}
	for _, item in pairs(list) do fn(item) end
end
local function sections(pkg) return pkg == "dhcp" and hosts or rules end
function cfg:set(pkg, sid, key, value)
	if fail == pkg .. "." .. key then return false end
	sections(pkg)[sid][key] = value
end
function cfg:delete(pkg, sid, key)
	local list = sections(pkg)
	if key then list[sid][key] = nil else list[sid] = nil end
end
function cfg:add(pkg)
	sections(pkg).new = { [".name"] = "new" }
	return "new"
end
function cfg:commit(pkg)
	files["/etc/config/" .. pkg] = "new"
	return fail ~= pkg
end
common.read_stdin_json = function() return request end
common.uci_cursor = function() return cfg end
common.fs_access = function() return files[gateway] ~= nil end
common.nixio = { open = function() return { lock = function() return not busy end } end }
common.readfile = function(path) return files[path] end
common.writefile = function(path, data) files[path] = data; return true end
common.run_cmd_status = function(cmd)
	commands[#commands + 1] = cmd
	if #commands == 1 and fail == "reload" then return 1, "reload failed" end
	return 0, ""
end
io.write = function() end
common.json_encode = function(value) result = value; return "" end
os.exit = function() error(stop) end

local function run(mode, data)
	request, result, arg[1] = data, nil, mode
	data.mac = mac
	local ok, err = pcall(dofile, root .. "static_ip.lua")
	assert(not ok and err == stop and result, tostring(err))
	return result
end
local function reset()
	files, commands, rules, fail, busy = { [dhcp] = "original" }, {}, {}, nil, false
	hosts = { one = { [".name"] = "one", ip = "192.168.1.7", mac = mac } }
end

reset()
assert(run("get", {}).binding.bound)
busy = true
assert(not run("save", { action = "delete" }).ok and hosts.one)
busy = false
for _, ip in ipairs({ "1.2.3.500", "010.0.0.1", "192.168.1.1", "192.168.2.1" }) do
	assert(not run("save", { ip = ip }).ok, "must reject invalid or local IP " .. ip)
end
hosts.two = { [".name"] = "two", ip = "192.168.1.9", mac = other }
assert(not run("save", { ip = hosts.two.ip }).ok and files[dhcp] == "original")
assert(run("save", { ip = "192.168.1.8" }).ok and hosts.one.ip == "192.168.1.8")

reset()
hosts.one.mac = mac .. " " .. other
assert(not run("save", { ip = "192.168.1.8" }).ok)
assert(run("save", { action = "delete" }).ok)
assert(#hosts.one.mac == 1 and hosts.one.mac[1] == other)

for _, action in ipairs({ "delete", "save" }) do
	reset()
	fail = "reload"
	assert(not run("save", { action = action, ip = "192.168.1.8" }).ok, "reload failures cannot report success")
	assert(files[dhcp] == "original" and #commands == 2, "restore and reload the saved configuration")
end

reset()
files[gateway] = "rules"
fail = "device-gateway"
assert(not run("save", { ip = "192.168.1.8" }).ok)
assert(files[gateway] == "rules" and files[dhcp] == "original")
fail = false
assert(run("save", { ip = "192.168.1.8", dns_mode = "custom", dns = "1.1.1.1, 8.8.8.8 1.1.1.1" }).ok)
assert(#rules.new.dns == 2 and rules.new.dns[1] == "1.1.1.1")

reset()
files[gateway], fail = "rules", "reload"
assert(not run("save", { ip = "192.168.1.8" }).ok)
assert(files[gateway] == "rules" and files[dhcp] == "original" and #commands == 3)
reset()
files[dhcp] = nil
assert(not run("save", { action = "delete" }).ok and hosts.one, "no change without a backup")

reset()
fail = "dhcp.ip"
assert(not run("save", { ip = "192.168.1.9" }).ok and #commands == 0)
reset()
files[gateway], fail = "rules", "device-gateway.dns_mode"
assert(not run("save", { ip = "192.168.1.9" }).ok and files[dhcp] == "original" and #commands == 0)
reset()
files[gateway] = "rules"
rules.other = { [".name"] = "other", mac = other, ip = "192.168.1.50" }
assert(not run("save", { ip = rules.other.ip }).ok and files[dhcp] == "original")
rules.other.enabled = "0"
assert(run("save", { ip = rules.other.ip }).ok and run("get", {}).binding.source == "device-gateway")
assert(run("save", { action = "delete" }).ok and not rules.new and rules.other)
