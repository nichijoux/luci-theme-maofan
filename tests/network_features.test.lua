assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local files, paths = {}, {}
package.loaded.common = {
	obj = function(value) return value end,
	arr = function() return {} end,
	readfile = function(path) return files[path] end,
	read_str = function(path) return files[path] end,
	fs_access = function(path) return paths[path] or false end
}
local features = require "network_features"
local function collect(fw, turbo, service)
	files["/etc/init.d/turboacc"] = service and "START='99'\n" or nil
	paths["/etc/rc.d/S99turboacc"] = service or nil
	local cfg = { foreach = function(_, package, section, callback)
		if package == "firewall" and fw then callback(fw) end
		if package == "turboacc" and turbo then callback(turbo) end
	end }
	return features.collect(cfg)
end
local function expect(mode, fw, turbo, service)
	local value = collect(fw, turbo, service).offload
	assert(value.mode == mode, "expected " .. mode .. ", got " .. tostring(value.mode))
	assert(value.enabled == (mode ~= "off"))
	return value
end

expect("off")
expect("off", { flow_offloading_hw = "1" })
expect("off", { flow_offloading = "0", flow_offloading_hw = "1" })
expect("sw", { flow_offloading = "1" })
expect("hw", { flow_offloading = "1", flow_offloading_hw = "1" })
expect("hw", { flow_offloading = "true", flow_offloading_hw = "yes" })
for _, pair in ipairs({
	{ "flow_offloading", "sw" }, { "fast_classifier", "sfe" }, { "shortcut_fe_cm", "sfe" },
	{ "mediatek_hnat", "hw" }, { "sfe", "sfe" }, { "hw", "hw" }, { "disabled", "off" }
}) do
	expect(pair[2], {}, { [".name"] = "config", fastpath = pair[1] }, true)
end
expect("sw", { flow_offloading_hw = "1" }, { fastpath = "flow_offloading", fastpath_fo_hw = "0" }, true)
expect("hw", {}, { fastpath = "flow_offloading", fastpath_fo_hw = "1" }, true)
expect("sw", {}, { sw_flow = "1", hw_flow = "0" }, true)
expect("hw", {}, { sw_flow = "1", hw_flow = "1" }, true)
expect("hw", {}, { hw_flow = "1" }, true)
expect("off", {}, { sw_flow = "0", hw_flow = "1" }, true)
expect("off", {}, { flow_offloading = "0", flow_offloading_hw = "1" }, true)
expect("hw", {}, { flow_offloading = "1", flow_offloading_hw = "1" }, true)
expect("sfe", {}, { sfe_flow = "1", sw_flow = "0" }, true)
expect("sfe", {}, { fast_classifier = "1" }, true)
expect("sfe", {}, { shortcut_fe = "1" }, true)
-- The selector is authoritative, even if old flags are left behind.
expect("sw", {}, { fastpath = "flow_offloading", hw_flow = "1", sfe_flow = "1" }, true)
expect("off", { flow_offloading = "1" }, { fastpath = "disabled", sfe_flow = "1" }, true)
-- Disabled/uninstalled services and disabled UCI sections cannot override firewall.
expect("sw", { flow_offloading = "1" }, { fastpath = "sfe" }, false)
expect("hw", { flow_offloading = "1", flow_offloading_hw = "1" }, { fastpath = "sfe", enabled = "0" }, true)
expect("off", {}, { fastpath = "sfe" }, false)
-- Loaded modules only prove support, even if all engines are present.
for _, name in ipairs({ "xt_FLOWOFFLOAD", "nf_flow_table", "shortcut_fe", "fast_classifier", "mtkhnat" }) do
	paths["/sys/module/" .. name] = true
end
local support = expect("off", { flow_offloading = "0" }).supported
assert(support.sw and support.sfe and support.hw)
expect("sw", { flow_offloading = "1" })
files["/sys/module/fast_classifier/parameters/enabled"] = "0"
expect("off")
files["/sys/module/fast_classifier/parameters/enabled"] = "Y"
assert(expect("sfe").source == "runtime")
expect("off", {}, { fastpath = "disabled" }, true)
files["/sys/module/fast_classifier/parameters/enabled"] = nil
paths = {}
files["/proc/modules"] = "shortcut_fe 1 0 - Live 0x0\nxt_FLOWOFFLOAD 1 0 - Live 0x0\n"
support = expect("off").supported
assert(support.sfe and support.sw and not support.hw)
files["/proc/modules"] = "not_shortcut_fe 1 0 - Live 0x0\n"
assert(not expect("off").supported.sfe, "module matching uses exact names")
files["/proc/sys/net/ipv4/tcp_congestion_control"] = "bbr"
local state = collect({ fullcone = "1" })
assert(state.congestion.enabled and state.fullcone.enabled, "other feature detection remains intact")
print("Lua 5.1: firewall/TurboACC selection, service state, module support and runtime enablement passed")
