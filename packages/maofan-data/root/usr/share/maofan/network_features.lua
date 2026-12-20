local dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = dir .. "/?.lua;" .. package.path

local common = require "common"
local M = {}
local TCP = "/proc/sys/net/ipv4/tcp_congestion_control"
local TCP_AVAILABLE = "/proc/sys/net/ipv4/tcp_available_congestion_control"
local SYSCTL = "/etc/sysctl.conf"
local FIREWALL = "/etc/init.d/firewall"
local TURBOACC = "/etc/init.d/turboacc"
local FIELDS = { offload = true, congestion = true, fullcone = true }
local ENGINES = { fast_classifier = "sfe", shortcut_fe_cm = "sfe", mediatek_hnat = "hw" }
local OFFLOAD_LABELS = { hw = "硬件加速", sfe = "SFE 加速", sw = "软件流量卸载", off = "未开启加速" }

local function is_on(value)
	if type(value) == "string" then value = value:lower() end
	return value == true or value == 1 or value == "1" or value == "on" or value == "true" or value == "yes" or value == "y"
end

local function configured(cfg)
	local defaults, turbo
	if cfg then
		cfg:foreach("firewall", "defaults", function(s) defaults = defaults or s end)
		cfg:foreach("turboacc", "turboacc", function(s)
			if s[".name"] == "config" or s.fastpath or s.sw_flow or s.hw_flow or s.sfe_flow
				or s.flow_offloading or s.flow_offloading_hw or s.fast_classifier or s.shortcut_fe or s.fullcone or s.fullcone_nat then
				turbo = s
			end
		end)
	end
	return defaults, turbo
end

local function flow_mode(fw)
	return is_on(fw.flow_offloading) and (is_on(fw.flow_offloading_hw) and "hw" or "sw") or "off"
end

local function turbo_enabled(script)
	local start = script and ("\n" .. script):match("\nSTART=['\"]?(%d+)")
	return start and common.fs_access("/etc/rc.d/S" .. start .. "turboacc", "x") or false
end

local function offload_mode(fw, turbo)
	local path = type(turbo.fastpath) == "string" and turbo.fastpath:lower() or nil
	if path == "flow_offloading" then
		local hw = turbo.fastpath_fo_hw
		if hw == nil then hw = fw.flow_offloading_hw end
		return is_on(hw) and "hw" or "sw"
	elseif path == "disabled" or path == "none" or path == "off" or path == "0" then
		return "off"
	elseif ENGINES[path] then
		return ENGINES[path]
	elseif path == "hw" or path == "hnat" or path == "flow_offloading_hw" then
		return "hw"
	elseif path == "sfe" or path == "shortcut_fe" or path == "shortcut-fe" then
		return "sfe"
	elseif path == "sw" then
		return "sw"
	end
	-- Older TurboACC uses flags instead of a fastpath selector. The HW flag
	-- modifies flow offloading; it cannot enable it when the base flag is off.
	local sw = turbo.flow_offloading
	if sw == nil then sw = turbo.sw_flow end
	if is_on(turbo.sfe_flow) or is_on(turbo.fast_classifier) or is_on(turbo.shortcut_fe) then return "sfe" end
	if (sw == nil or is_on(sw)) and is_on(turbo.hw_flow) then return "hw" end
	if is_on(sw) then
		return is_on(turbo.flow_offloading_hw) and "hw" or "sw"
	end
	if sw ~= nil or turbo.sfe_flow ~= nil or turbo.fast_classifier ~= nil or turbo.shortcut_fe ~= nil then return "off" end
	return flow_mode(fw)
end

local function runtime_mode(cfg, turbo, mode)
	local hook = (common.read_str("/sys/kernel/debug/hnat/hook_toggle") or ""):lower()
	if hook == "enabled" or is_on(hook) then return "hw", "hnat", "HNAT 硬件加速" end
	local ecm = "/sys/kernel/debug/ecm/"
	if common.fs_access("/sys/module/ecm") then
		local nss = cfg and cfg.get and cfg:get("nss", "general", "enabled")
		local v4 = common.read_str(ecm .. "front_end_ipv4_stop")
		local v6 = common.read_str(ecm .. "front_end_ipv6_stop")
		local stopped = (v4 == "1" and v6 ~= "0") or (v6 == "1" and v4 ~= "0")
		if nss ~= "0" and not stopped then
			if is_on(nss) or common.fs_access("/sys/module/qca_nss_drv") or common.fs_access("/sys/module/qca_nss_ppe")
				or common.fs_access(ecm .. "ecm_nss_ipv4") or common.fs_access(ecm .. "ecm_ppe_ipv4") then
				return "hw", "nss", "NSS 硬件加速"
			end
			if mode ~= "hw" and not (turbo and mode == "off") then return "sfe", "ecm", "ECM 加速" end
		end
	end
	if turbo then
		if turbo.fastpath == "mediatek_hnat" and (hook == "disabled" or hook == "0" or turbo.fastpath_mh_eth_hnat == "0") then
			return "off"
		end
		return
	end
	-- These are explicit runtime switches. A module's presence alone only
	-- proves support (e.g. shortcut_fe can be loaded without a classifier).
	for _, module in ipairs({ "fast_classifier", "shortcut_fe_cm" }) do
		if is_on(common.read_str("/sys/module/" .. module .. "/parameters/enabled")) then return "sfe" end
	end
end

local function flowcone_active(cfg)
	local enabled = false
	if cfg then
		cfg:foreach("flowcone", "flowcone", function(s)
			if is_on(s.enable_v4) or is_on(s.enable_v6) or is_on(s.enabled) then enabled = true end
		end)
	end
	return enabled and (common.fs_access("/var/run/flowcone.dev") or common.fs_access("/tmp/run/flowcone.dev"))
end

local function offload_support()
	local support = { sw = false, sfe = false, hw = false }
	local modules = {
		sw = { "xt_FLOWOFFLOAD", "nft_flow_offload", "nf_flow_table" },
		sfe = { "fast_classifier", "shortcut_fe", "shortcut_fe_cm", "shortcut_fe_ipv6" },
		hw = { "mtkhnat", "mediatek_hnat", "qca_nss_drv", "qca_nss_ppe" }
	}
	local loaded = {}
	for name in (common.readfile("/proc/modules") or ""):gmatch("([^\n]+)") do
		local module = name:match("^(%S+)%s")
		if module then loaded[module:gsub("%-", "_")] = true end
	end
	for mode, names in pairs(modules) do
		for _, name in ipairs(names) do
			if loaded[name] or common.fs_access("/sys/module/" .. name) then support[mode] = true end
		end
	end
	return common.obj(support)
end

function M.collect(cfg)
	local fw, turbo = configured(cfg)
	fw = fw or {}
	if turbo and (not turbo_enabled(common.readfile(TURBOACC))
		or (turbo.enabled ~= nil and not is_on(turbo.enabled))) then turbo = nil end
	local mode = offload_mode(fw, turbo or {})
	local source = turbo and "turboacc" or "firewall"
	local runtime, provider, label = runtime_mode(cfg, turbo, mode)
	if runtime then mode, source = runtime, "runtime" end
	local supported = offload_support()
	if runtime and runtime ~= "off" then supported[runtime] = true end
	local cca = common.read_str(TCP) or ""
	local bbr = cca:match("^bbr[23]?$") ~= nil
	local fullcone = turbo and (turbo.fullcone or turbo.fullcone_nat) or fw.fullcone
	local flowcone = flowcone_active(cfg)
	return common.obj({
		offload = common.obj({ enabled = mode ~= "off", mode = mode, label = label or OFFLOAD_LABELS[mode],
			source = source, provider = provider, supported = supported }),
		congestion = common.obj({ enabled = bbr, algo = cca ~= "" and cca or nil,
			label = cca ~= "" and (cca:upper() .. (bbr and " 拥塞控制" or " 算法")) or nil }),
		fullcone = common.obj({ enabled = flowcone or fullcone == "1" or fullcone == "2",
			label = flowcone and "FlowCone" or "FullCone NAT", provider = flowcone and "flowcone" or nil })
	})
end

local function module_available(file, name)
	local kernel = common.read_str("/proc/sys/kernel/osrelease")
	return common.fs_access("/sys/module/" .. name) or
		(kernel and common.fs_access("/lib/modules/" .. kernel .. "/" .. file .. ".ko"))
end

local function context(cfg)
	local fw, turbo = configured(cfg)
	local script = turbo and common.readfile(TURBOACC)
	local enabled = turbo_enabled(script) and (turbo.enabled == nil or is_on(turbo.enabled))
	-- The ImmortalWrt 21.02 service owns these keys and reapplies them at boot.
	local known = enabled and turbo[".name"] == "config" and script:find("fastpath_fo_hw", 1, true)
		and script:find("tcpcca", 1, true) and script:find("firewall.@defaults[0].fullcone", 1, true)
	return {
		fw = fw,
		fw4 = common.fs_access("/sbin/fw4", "x"),
		turbo = known and turbo or nil,
		managed_elsewhere = enabled and not known
	}
end

local function describe(ctx, key)
	local fw, turbo = ctx.fw or {}, ctx.turbo or {}
	local value, choices, reason = "", common.arr(), nil
	if key == "congestion" then
		value = common.read_str(TCP) or ""
		for name in (common.read_str(TCP_AVAILABLE) or ""):gmatch("[%w_%-]+") do
			choices[#choices + 1] = name
		end
	elseif key == "offload" then
		value = ENGINES[turbo.fastpath] and turbo.fastpath or offload_mode(fw, turbo)
		choices[1] = "off"
		if value == "sw" or value == "hw" or module_available("xt_FLOWOFFLOAD", "xt_FLOWOFFLOAD")
			or (ctx.fw4 and module_available("nft_flow_offload", "nft_flow_offload")) then
			choices[#choices + 1] = "sw"
			choices[#choices + 1] = "hw"
		end
		if ctx.turbo then
			if module_available("fast-classifier", "fast_classifier") then choices[#choices + 1] = "fast_classifier" end
			if module_available("shortcut-fe-cm", "shortcut_fe_cm") then choices[#choices + 1] = "shortcut_fe_cm" end
			if module_available("mtkhnat", "mtkhnat") then choices[#choices + 1] = "mediatek_hnat" end
		end
		if value == "off" and #choices == 1 then reason = "固件未提供流量卸载。" end
	else
		value = turbo.fullcone or fw.fullcone or "0"
		if value ~= "1" and value ~= "2" then value = "0" end
		choices[1] = "0"
		local supported
		if ctx.fw4 then
			supported = common.fs_access("/usr/share/firewall4/templates/zone-fullcone.uc")
				and module_available("nft-fullcone", "nft_fullcone")
		else
			local binary = common.readfile("/sbin/fw3") or ""
			supported = binary:find("fullcone\0", 1, true) and module_available("xt_FULLCONENAT", "xt_FULLCONENAT")
		end
		if supported then choices[#choices + 1] = "1" end
		if value == "0" and not supported then reason = "固件未提供可用的 FullCone NAT。" end
	end
	if key ~= "congestion" and (not ctx.fw or not common.fs_access(FIREWALL, "x")) then
		reason = "无法读取防火墙配置或防火墙服务不可用。"
	end
	if ctx.managed_elsewhere then reason = "此版本的 TurboACC 管理该设置，请在 TurboACC 中修改。" end
	if value == "" or #choices == 0 then reason = reason or "固件未提供此设置。" end
	return common.obj({ ok = true, value = value, choices = choices, reason = reason })
end

local function write_tcp(value)
	return common.writefile(TCP, value .. "\n") and common.read_str(TCP) == value
end

local function persist_tcp(value)
	local text = common.readfile(SYSCTL)
	if not text and common.fs_access(SYSCTL) then return false end
	-- OpenWrt loads this file after /etc/sysctl.d/*.conf.
	local lines = {}
	for _, line in ipairs(common.split_lines(text or "")) do
		if not line:match("^[ \t]*%-?net[./]ipv4[./]tcp_congestion_control[ \t]*=") then
			lines[#lines + 1] = line .. "\n"
		end
	end
	lines[#lines + 1] = "net.ipv4.tcp_congestion_control=" .. value .. "\n"
	return common.writefile_atomic(SYSCTL, SYSCTL .. ".maofan-new", table.concat(lines))
end

local function commit_options(cfg, package, section, values)
	if not cfg then return false end
	for key, value in pairs(values) do
		local ok
		if value == false then
			ok = not cfg:get(package, section, key) or cfg:delete(package, section, key)
		else
			ok = cfg:set(package, section, key, value)
		end
		if not ok then return false end
	end
	return cfg:commit(package)
end

local function rollback_message(message, restored)
	return message .. (restored and "，已恢复原设置。" or "，恢复原设置失败，请检查路由器配置。")
end

local function reload_firewall(ctx)
	if ctx.fw4 and common.run_cmd_status("/sbin/fw4 check") ~= 0 then return false end
	return common.run_cmd_status(FIREWALL .. " reload") == 0
end

local function start_turboacc(tcp_before)
	local started = common.run_cmd_status(TURBOACC .. " start") == 0
	if tcp_before and common.read_str(TCP) ~= tcp_before then
		return write_tcp(tcp_before) and started
	end
	return started
end

local function restore_firewall(ctx)
	local cfg = common.uci_cursor()
	local fw = configured(cfg) or {}
	local restore = {}
	for _, option in ipairs({ "flow_offloading", "flow_offloading_hw", "fullcone" }) do
		if fw[option] ~= ctx.fw[option] then restore[option] = ctx.fw[option] or false end
	end
	return not next(restore) or (commit_options(cfg, "firewall", ctx.fw[".name"], restore) and reload_firewall(ctx))
end

local function apply_setting(cfg, ctx, key, value, before)
	if key == "congestion" then
		if ctx.turbo and next(cfg:changes("turboacc") or {}) then return "TurboACC 有未提交的更改，请先处理这些更改。" end
		if not write_tcp(value) then return "内核未接受所选拥塞控制算法。" end
		local saved
		if ctx.turbo then
			saved = commit_options(cfg, "turboacc", "config", { tcpcca = value })
		else
			saved = persist_tcp(value)
		end
		if not saved then return rollback_message("无法保存拥塞控制算法", write_tcp(before)) end
		return
	end

	if next(cfg:changes("firewall") or {}) or (ctx.turbo and next(cfg:changes("turboacc") or {})) then
		return "防火墙或 TurboACC 有未提交的更改，请先处理这些更改。"
	end
	local package = ctx.turbo and "turboacc" or "firewall"
	local section = ctx.turbo and "config" or ctx.fw[".name"]
	local changes
	if key == "fullcone" then
		changes = { fullcone = value }
	elseif ctx.turbo then
		changes = {
			fastpath = value == "off" and "disabled" or (ENGINES[value] and value or "flow_offloading"),
			fastpath_fo_hw = value == "hw" and "1" or "0"
		}
	else
		changes = { flow_offloading = value == "off" and "0" or "1", flow_offloading_hw = value == "hw" and "1" or "0" }
	end
	local old = {}
	for option in pairs(changes) do old[option] = cfg:get(package, section, option) or false end
	local tcp_before = ctx.turbo and common.read_str(TCP)
	if not commit_options(cfg, package, section, changes) then return "无法保存网络配置。" end

	local applied
	if ctx.turbo then
		applied = start_turboacc(tcp_before)
		local fw = configured(common.uci_cursor()) or {}
		if key == "offload" then
			local mode = (value == "sw" or value == "hw") and value or "off"
			applied = applied and flow_mode(fw) == mode
		else
			applied = applied and fw.fullcone == value
		end
	else
		applied = reload_firewall(ctx)
	end
	if applied and key == "fullcone" and value == "1" then
		local command = ctx.fw4 and "/usr/sbin/nft list table inet fw4" or "iptables-save -t nat"
		local rc, rules = common.run_cmd_status(command)
		local target = ctx.fw4 and " fullcone" or "-j FULLCONENAT"
		applied = rc == 0 and rules:find(target, 1, true)
	end
	if not applied then
		local restored = commit_options(common.uci_cursor(), package, section, old)
		if restored and ctx.turbo then
			local started = start_turboacc(tcp_before)
			restored = restore_firewall(ctx) and started
		elseif restored then
			restored = reload_firewall(ctx)
		end
		return rollback_message("应用网络设置失败", restored)
	end
end

local function failure(message)
	return common.obj({ ok = false, error = message })
end

local function rpc(mode, request)
	if type(request) ~= "table" or not FIELDS[request.key] then return failure("无效的网络设置。") end
	local key = request.key
	local cfg = common.uci_cursor()
	if not cfg then return failure("无法读取 UCI 配置。") end
	local ctx = context(cfg)
	local setting = describe(ctx, key)
	if mode == "get" then return setting end
	if setting.reason then return failure(setting.reason) end
	if request.previous ~= setting.value then return failure("设置已发生变化，请重新打开后再修改。") end
	if request.value == setting.value then return common.obj({ ok = true, features = M.collect(cfg) }) end
	local allowed = false
	for _, value in ipairs(setting.choices) do
		if value == request.value then allowed = true end
	end
	if not allowed then return failure("此固件不支持所选设置。") end
	local err = apply_setting(cfg, ctx, key, request.value, setting.value)
	if err then return failure(err) end
	return common.obj({ ok = true, features = M.collect(common.uci_cursor()) })
end

local mode = (...)
if mode == "get" or mode == "save" then
	local request = common.read_stdin_json(4096)
	local lock, result
	if mode == "save" then
		lock = common.nixio and common.nixio.open("/var/lock/maofan-network.lock", "w", 600)
		if not lock or not lock:lock("tlock") then result = failure("网络设置正在应用或无法加锁，请稍后重试。") end
	end
	result = result or rpc(mode, request)
	if lock then lock:close() end
	io.write(common.json_encode(result), "\n")
end

return M
