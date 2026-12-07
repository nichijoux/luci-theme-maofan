assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local files = {}
package.loaded.common = {
	obj = function(value) return value end,
	readfile = function(path) return files[path] end,
	read_str = function(path) return files[path] end
}
local board = require "board_info"
for _, value in ipairs({ "Default string Default string", "To Be Filled By O.E.M. To be filled by O.E.M.",
	"System Manufacturer System Product Name System Version", "N/A", "None", "unknown", "NOT SPECIFIED", "",
	"None None", "None / Default string / O.E.M.", "(None) [Default string] {O.E.M.}", " : None ; O.E.M. | " }) do
	assert(board.clean(value) == nil, "placeholder removed: " .. value)
end
assert(board.clean(nil) == nil and board.clean(123) == nil)
assert(board.clean("  Acme  Default string  Mini PC ") == "Acme Mini PC")
assert(board.clean("ACME O.E.M.") == "ACME")
assert(board.clean("ACME / None / O.E.M.") == "ACME")
for _, value in ipairs({ "NoneSuch", "OEMBoard", "UnknownBox", "Not SpecifiedPro", "Default stringer", "ACME_None" }) do
	assert(board.clean(value) == value, "meaningful word preserved: " .. value)
end
assert(board.clean("ASUS PRIME B660M-A D4") == "ASUS PRIME B660M-A D4")
assert(board.collect({ model = "FriendlyElec NanoPi R4S" }).model == "FriendlyElec NanoPi R4S")
assert(board.collect({}).model == "OpenWrt")
files["/proc/cpuinfo"] = "processor : 0\nmodel name : Intel(R) N100\nmodel name : Intel(R) N100\n"
local result = board.collect({ model = "Default string Default string", release = {
	architecture = "x86_64", description = "ImmortalWrt 21.02-SNAPSHOT"
} })
assert(result.model == "Intel(R) N100 · x86_64" and result.cpu_model == "Intel(R) N100")
assert(result.arch == "x86_64" and result.distro == "ImmortalWrt 21.02-SNAPSHOT")
files["/sys/class/dmi/id/product_name"] = "To Be Filled By O.E.M."
files["/sys/class/dmi/id/board_name"] = "Q670 Mini PC"
files["/sys/class/dmi/id/sys_vendor"] = "Default string"
assert(board.collect({}).model == "Q670 Mini PC")
files["/sys/class/dmi/id/sys_vendor"] = "Acme"
assert(board.collect({}).model == "Acme Q670 Mini PC")
files["/sys/class/dmi/id/board_name"] = "Acme Q670 Mini PC"
assert(board.collect({}).model == "Acme Q670 Mini PC", "vendor is not repeated")
files = {}
assert(board.collect({ system = "ARMv8 Processor", release = { target = "rockchip/armv8" } }).model
	== "ARMv8 Processor · rockchip/armv8")
assert(board.collect({ release = { target = "x86/64", distribution = "OpenWrt" } }).model == "x86/64 · OpenWrt")
assert(board.collect({ release = { description = "ImmortalWrt 21.02" } }).model == "ImmortalWrt 21.02")
files["/proc/cpuinfo"] = "Processor : 0\nHardware : Rockchip RK3568\n"
assert(board.collect({}).model == "Rockchip RK3568", "numeric core indexes are not CPU names")
print("Lua 5.1: DMI cleanup, meaningful models, CPU, architecture and distro fallbacks passed")
