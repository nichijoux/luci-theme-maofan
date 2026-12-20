assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local files = {}
local paths = {}
package.loaded.common = {
	obj = function(value) return value end,
	glob = function(pattern) return paths[pattern] or {} end,
	read_num = function(path) return tonumber(files[path]) end,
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
assert(board.cpu_temperature() == nil)
paths["/sys/class/thermal/thermal_zone*"] = { "zone0", "zone1", "zone2" }
files["zone0/type"], files["zone0/temp"] = "acpitz", 56000
assert(board.cpu_temperature() == 56)
files["zone1/type"], files["zone1/temp"] = "other", 44700
assert(board.cpu_temperature() == 44.7)
paths["/sys/class/hwmon/hwmon*"] = { "amd", "intel", "wifi" }
files["wifi/name"], files["wifi/temp1_input"] = "mt7915", 99000
for _, driver in ipairs({ "k10temp", "zenpower" }) do
	files["amd/name"], files["amd/temp1_input"] = driver, 40125
	assert(board.cpu_temperature() == 40.125)
end
files["amd/temp1_input"] = -3500
files["intel/name"] = "coretemp"
paths["intel/temp*_input"] = { "intel/temp1_input", "intel/temp2_input", "intel/temp3_input" }
files["intel/temp1_input"], files["intel/temp1_label"] = 38500, "Package id 0"
files["intel/temp2_input"], files["intel/temp3_input"] = 40500, 47500
assert(board.cpu_temperature() == 38.5, "prefer the Intel package over warmer cores")
files["intel/temp1_input"] = 200000
assert(board.cpu_temperature() == 47.5, "invalid package falls back to hottest core")
files["zone1/type"] = "x86_pkg_temp"
assert(board.cpu_temperature() == 44.7)
files["zone2/type"], files["zone2/temp"] = "soc-thermal", 51400
assert(board.cpu_temperature() == 51.4, "preserve native SoC detection")
print("Lua 5.1: DMI cleanup, meaningful models, CPU, architecture and distro fallbacks passed")
