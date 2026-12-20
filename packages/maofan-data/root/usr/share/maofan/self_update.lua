#!/usr/bin/lua
local _dir = (arg and arg[0] and arg[0]:match("^(.*)[/\\]")) or "/usr/share/maofan"
package.path = _dir .. "/?.lua;/usr/share/maofan/?.lua;" .. package.path

local common = require "common"

local M = {}

local DEFAULT_UPDATE_URL = "https://github.com/nichijoux/luci-theme-maofan/releases/latest"
local STATUS_PATH = "/tmp/maofan-update-status.json"
local STATUS_TMP = "/tmp/maofan-update-status.json.new"
local LOCK_DIR = "/tmp/maofan-update.lock"
local OPKG_STATUS_PATH = "/usr/lib/opkg/status"
local THEME_VERSION_PATH = "/usr/share/maofan/theme-version"
local MAX_IPK_BYTES = 10 * 1024 * 1024
local MAX_LOG_BYTES = 8192

local PACKAGE_ORDER = { "maofan-data", "luci-app-maofan", "luci-theme-maofan" }
local ALLOWED_PACKAGE_SET = {
	["maofan-data"] = true,
	["luci-app-maofan"] = true,
	["luci-theme-maofan"] = true
}
local GITHUB_ASSET_HOSTS = {
	["github.com"] = true,
	["api.github.com"] = true,
	["objects.githubusercontent.com"] = true,
	["release-assets.githubusercontent.com"] = true,
	["github-releases.githubusercontent.com"] = true,
	["codeload.github.com"] = true
}

local ACTIVE_STATES = {
	checking = true,
	downloading = true,
	verifying = true,
	installing = true
}

function M.resolve_update_url(raw)
	local url = common.trim(tostring(raw or ""))
	local lower = url:lower()
	if #url == 0
		or not lower:match("^https?://")
		or lower:match("^https?://[^/]*mao%.fan/")
		or lower:match("^https?://api%.github%.com/repos/nichijoux/luci%-theme%-maofan/releases/latest/?$")
		or lower:match("^https?://github%.com/nichijoux/luci%-theme%-maofan/releases/latest/?$")
		or lower:find("huladabang/luci-theme-maofan", 1, true)
	then
		return DEFAULT_UPDATE_URL
	end
	return url
end

function M.parse_version(raw)
	if type(raw) ~= "string" then
		return nil
	end
	local s = common.trim(raw)
	local maj, min, pat, rel = s:match("^[vV]?(%d+)%.(%d+)%.(%d+)%-r(%d+)$")
	if not maj then
		maj, min, pat = s:match("^[vV]?(%d+)%.(%d+)%.(%d+)$")
		rel = "0"
	end
	if not maj then
		return nil
	end
	return { tonumber(maj), tonumber(min), tonumber(pat), tonumber(rel) }
end

function M.compare_version(a, b)
	local pa = M.parse_version(a)
	local pb = M.parse_version(b)
	if not pa or not pb then
		return nil
	end
	for i = 1, 4 do
		if pa[i] ~= pb[i] then
			return pa[i] > pb[i] and 1 or -1
		end
	end
	return 0
end

function M.release_matches_tag(pkg_ver, tag_ver)
	local pv = common.trim(tostring(pkg_ver or "")):gsub("^[vV]", "")
	local tv = common.trim(tostring(tag_ver or "")):gsub("^[vV]", "")
	if #pv == 0 or #tv == 0 then
		return false
	end
	if pv == tv then
		return true
	end
	local base = pv:gsub("%-r%d+$", "")
	return base == tv
end

function M.url_parts(url)
	if type(url) ~= "string" or #url == 0 or #url > 2048 then
		return nil, nil
	end
	if url:find("[%z\1-\31\127%s'\"<>\\]") then
		return nil, nil
	end
	local scheme, authority = url:match("^(https?)://([^/?#]+)")
	if not scheme or not authority then
		return nil, nil
	end
	if authority:find("@", 1, true) then
		return nil, nil
	end
	local host = authority:gsub(":%d+$", ""):lower()
	if #host == 0 or not host:match("^[a-z0-9%.%-]+$") then
		return nil, nil
	end
	return scheme:lower(), host
end

function M.is_allowed_asset_url(asset_url, update_url)
	local ascheme, ahost = M.url_parts(asset_url)
	local uscheme, uhost = M.url_parts(update_url)
	if not ascheme or not ahost or not uscheme or not uhost then
		return false
	end
	if uscheme == "https" and ascheme ~= "https" then
		return false
	end
	if GITHUB_ASSET_HOSTS[ahost] then
		return true
	end
	if ahost == uhost then
		return true
	end
	return false
end

function M.parse_opkg_status(raw)
	local installed = {}
	if type(raw) ~= "string" or #raw == 0 then
		return installed
	end
	local pkg, ver, status = nil, nil, nil
	local function flush()
		if pkg and ALLOWED_PACKAGE_SET[pkg] and status and status:find("installed", 1, true) then
			installed[pkg] = ver or ""
		end
		pkg, ver, status = nil, nil, nil
	end
	for _, line in ipairs(common.split_lines(raw)) do
		if #common.trim(line) == 0 then
			flush()
		else
			local k, v = line:match("^([A-Za-z0-9%-]+):%s*(.*)$")
			if k == "Package" then
				pkg = common.trim(v)
			elseif k == "Version" then
				ver = common.trim(v)
			elseif k == "Status" then
				status = v
			end
		end
	end
	flush()
	return installed
end

function M.detect_installed(fs_override)
	local readfile = (fs_override and fs_override.readfile) or common.readfile
	local fs_access = (fs_override and fs_override.fs_access) or common.fs_access
	local opkg_map = M.parse_opkg_status(readfile(OPKG_STATUS_PATH) or "")
	local markers = {
		["maofan-data"] = "/usr/share/maofan/snapshot.lua",
		["luci-app-maofan"] = "/www/luci-static/resources/view/maofan/overview.js",
		["luci-theme-maofan"] = "/usr/lib/lua/luci/view/themes/maofan/header.htm"
	}
	local packages = {}
	local current_version = nil
	for _, name in ipairs(PACKAGE_ORDER) do
		local ver = opkg_map[name]
		if ver ~= nil or fs_access(markers[name]) then
			packages[#packages + 1] = name
			if not current_version and type(ver) == "string" and M.parse_version(ver) then
				current_version = ver
			end
		end
	end
	if #packages == 0 then
		packages[1] = "maofan-data"
	end
	if not current_version then
		local tv = common.trim(readfile(THEME_VERSION_PATH) or "")
		if M.parse_version(tv) then
			current_version = tv
		end
	end
	return packages, current_version
end

function M.select_release_assets(release, wanted_packages, update_url)
	if type(release) ~= "table" then
		return nil, "发布信息格式无效"
	end
	local tag_raw = common.trim(tostring(release.version or release.tag_name or ""))
	local tag_ver = tag_raw:gsub("^[vV]", "")
	if not M.parse_version(tag_ver) then
		return nil, "发布版本号无效：" .. (tag_raw ~= "" and tag_raw or "空")
	end
	if type(release.assets) ~= "table" or #release.assets == 0 then
		return nil, "该发布版本未包含可下载的 .ipk 安装包"
	end

	local wanted_set = {}
	for _, name in ipairs(wanted_packages or {}) do
		if ALLOWED_PACKAGE_SET[name] then
			wanted_set[name] = true
		end
	end

	local matched = {}
	local checksums_asset = nil
	for _, asset in ipairs(release.assets) do
		if type(asset) == "table" and type(asset.name) == "string" then
			local aname = common.trim(asset.name)
			local aurl = common.trim(tostring(asset.browser_download_url or asset.url or ""))
			if aname == "SHA256SUMS" then
				if M.is_allowed_asset_url(aurl, update_url) then
					checksums_asset = { name = aname, url = aurl }
				end
			else
				local pkg, ver = aname:match("^([a-z0-9%-]+)_([0-9]+%.[0-9]+%.[0-9]+%-r[0-9]+)_all%.ipk$")
				if pkg and wanted_set[pkg] then
					if matched[pkg] then
						return nil, "发布附件中存在重复的安装包：" .. pkg
					end
					if not M.is_allowed_asset_url(aurl, update_url) then
						return nil, "安装包下载地址不受信任：" .. aname
					end
					local digest = nil
					if type(asset.digest) == "string" then
						local hex = asset.digest:match("^sha256:([0-9a-fA-F]+)$")
						if hex and #hex == 64 then
							digest = hex:lower()
						end
					end
					matched[pkg] = {
						package = pkg,
						version = ver,
						name = aname,
						url = aurl,
						size = tonumber(asset.size) or nil,
						sha256 = digest
					}
				end
			end
		end
	end

	local ordered = {}
	local pkg_ver = nil
	for _, name in ipairs(PACKAGE_ORDER) do
		if wanted_set[name] then
			local item = matched[name]
			if not item then
				return nil, "发布版本缺少所需的安装包：" .. name
			end
			if not pkg_ver then
				pkg_ver = item.version
			elseif pkg_ver ~= item.version then
				return nil, "发布版本中各 .ipk 版本不一致，已拒绝安装"
			end
			ordered[#ordered + 1] = item
		end
	end

	if #ordered == 0 or not pkg_ver then
		return nil, "未匹配到需要更新的 MaoFan 安装包"
	end
	if not M.release_matches_tag(pkg_ver, tag_ver) then
		return nil, "安装包版本（" .. pkg_ver .. "）与发布标签（" .. tag_ver .. "）不匹配"
	end

	return {
		tag_version = tag_ver,
		version = pkg_ver,
		packages = ordered,
		checksums_asset = checksums_asset,
		release_url = common.trim(tostring(release.release_url or release.html_url or ""))
	}, nil
end

function M.parse_sha256sums(raw)
	if type(raw) ~= "string" then
		return nil, "SHA256SUMS 内容为空"
	end
	local sums = {}
	for _, line in ipairs(common.split_lines(raw)) do
		local trimmed = common.trim(line)
		if #trimmed > 0 then
			local hash, fname = trimmed:match("^([0-9a-fA-F]+)%s+%*?([^%s]+)$")
			if not hash or #hash ~= 64 or not fname then
				return nil, "SHA256SUMS 格式无效"
			end
			if sums[fname] then
				return nil, "SHA256SUMS 存在重复条目：" .. fname
			end
			sums[fname] = hash:lower()
		end
	end
	return sums, nil
end

function M.parse_ipk_control(raw)
	if type(raw) ~= "string" or #raw == 0 then
		return nil, nil
	end
	local pkg, ver = nil, nil
	for _, line in ipairs(common.split_lines(raw)) do
		local k, v = line:match("^([A-Za-z0-9%-]+):%s*(.*)$")
		if k == "Package" and not pkg then
			pkg = common.trim(v)
		elseif k == "Version" and not ver then
			ver = common.trim(v)
		end
	end
	return pkg, ver
end

local function trim_log(s)
	s = tostring(s or "")
	if #s <= MAX_LOG_BYTES then
		return s
	end
	return "...(已截断)\n" .. s:sub(#s - MAX_LOG_BYTES + 1)
end

local function write_status(st)
	st.updated_at = os.time()
	return common.writefile_atomic(STATUS_PATH, STATUS_TMP, common.json_encode(st))
end

local function find_http_client()
	if common.fs_access("/usr/bin/curl", "x") then
		return { kind = "curl", bin = "/usr/bin/curl" }
	elseif common.fs_access("/bin/uclient-fetch", "x") then
		return { kind = "uclient-fetch", bin = "/bin/uclient-fetch" }
	elseif common.fs_access("/usr/bin/uclient-fetch", "x") then
		return { kind = "uclient-fetch", bin = "/usr/bin/uclient-fetch" }
	elseif common.fs_access("/usr/bin/wget", "x") then
		return { kind = "wget", bin = "/usr/bin/wget" }
	elseif common.fs_access("/bin/wget", "x") then
		return { kind = "wget", bin = "/bin/wget" }
	end
	return nil
end

-- Only read the canonical release of this repository. No URL or command
-- arguments come from the RPC caller.
local releases = "https://github.com/nichijoux/luci-theme-maofan/releases/"
function M.release_tag(raw)
	local url = common.trim(raw or "")
	if url:sub(1, 1) == "<" then
		url = url:match('<meta%s+property="og:url"%s+content="([^"]+)"') or ""
		if url:sub(1, 1) == "/" then url = "https://github.com" .. url end
	end
	local prefix = releases .. "tag/"
	if url:sub(1, #prefix) ~= prefix then return nil end
	local tag = url:sub(#prefix + 1)
	if #tag <= 48 and M.parse_version(tag) and not tag:find("%s") then return tag end
end

local function latest_tag(client)
	if not client then return nil end
	local cmd = common.shell_quote(client.bin)
	if client.kind == "curl" then
		cmd = cmd .. " -fsSI --max-time 5 -o /dev/null -w '%{redirect_url}'"
	else
		-- uclient-fetch follows the redirect. Only retain the page header.
		cmd = cmd .. " -q -T 5 -O -"
	end
	return M.release_tag(common.run_cmd(cmd .. " " .. common.shell_quote(releases .. "latest") .. " 2>/dev/null", 65536))
end

function M.latest()
	return common.cached("release-latest", 60, releases, function()
		local tag = latest_tag(find_http_client())
		if not tag then return common.obj({ available = false }) end
		return common.obj({ tag_name = tag, html_url = releases .. "tag/" .. tag })
	end)
end

local function format_download_error(out, rc, context)
	local low = tostring(out or ""):lower()
	if low:find("certificate", 1, true) or low:find("ssl", 1, true) or low:find("tls", 1, true) then
		return context .. "失败：HTTPS 证书校验或 SSL 异常，请确认路由器已安装 ca-bundle"
	end
	if low:find("timed out", 1, true) or low:find("timeout", 1, true) or rc == 28 then
		return context .. "超时：路由器连接 GitHub 超时，请检查网络或代理设置"
	end
	if low:find("resolve", 1, true) or low:find("name or service", 1, true) or low:find("bad address", 1, true) then
		return context .. "失败：路由器无法解析下载域名，请检查 DNS 设置"
	end
	if low:find("404", 1, true) then
		return context .. "失败：未找到对应的发布资源（HTTP 404）"
	end
	if low:find("403", 1, true) or low:find("429", 1, true) then
		return context .. "失败：GitHub 访问频率受限（HTTP 403/429），请稍后重试"
	end
	return context .. "失败（退出码 " .. tostring(rc) .. "），请检查路由器网络或改用手动上传安装"
end

local function download_file(client, url, dest, timeout_sec, is_json)
	local cmd
	if client.kind == "curl" then
		local hdr = is_json and " -H 'Accept: application/vnd.github+json'" or ""
		cmd = common.shell_quote(client.bin)
			.. " -fsSL -A 'maofan-updater'" .. hdr
			.. " --connect-timeout 12 --max-time " .. tostring(timeout_sec)
			.. " -o " .. common.shell_quote(dest)
			.. " " .. common.shell_quote(url)
	elseif client.kind == "uclient-fetch" then
		cmd = common.shell_quote(client.bin)
			.. " -T " .. tostring(timeout_sec)
			.. " -U 'maofan-updater'"
			.. " -O " .. common.shell_quote(dest)
			.. " " .. common.shell_quote(url)
	else
		cmd = common.shell_quote(client.bin)
			.. " -q -T " .. tostring(timeout_sec)
			.. " -U 'maofan-updater'"
			.. " -O " .. common.shell_quote(dest)
			.. " " .. common.shell_quote(url)
	end
	local rc, out = common.run_cmd_status(cmd, 65536)
	return rc == 0, rc, out
end

-- Build URLs from a validated tag and known package names, never from
-- links in the page. Older releases have per-file digests but no manifest.
function M.github_release(tag, raw, legacy)
	if type(tag) ~= "string" or not M.parse_version(tag) or tag:find("%s") then return nil end
	if type(raw) ~= "string" or #raw > 262144 then return nil end
	local sums = {}
	if legacy then
		for attrs in raw:gmatch("<clipboard%-copy%s+([^>]+)>") do
			local name = attrs:match('aria%-label="Copy to clipboard digest for ([%w%.%-_]+_all%.ipk)"')
			local hash = attrs:match('value="sha256:([%x]+)"')
			if name and hash and #hash == 64 then
				if sums[name] then return nil end
				sums[name] = hash
			end
		end
	else
		sums = M.parse_sha256sums(raw)
		if not sums then return nil end
	end
	local assets = {}
	for name, hash in pairs(sums) do
		local pkg = name:match("^([a-z0-9%-]+)_%d+%.%d+%.%d+%-r%d+_all%.ipk$")
		if pkg and ALLOWED_PACKAGE_SET[pkg] then
			assets[#assets + 1] = { name = name, digest = "sha256:" .. hash,
				browser_download_url = releases .. "download/" .. tag .. "/" .. name }
		end
	end
	if #assets == 0 then return nil end
	return { tag_name = tag, html_url = releases .. "tag/" .. tag, assets = assets }
end

local function fetch_release(client, url, dir)
	local path = dir .. "/release.json"
	if url ~= DEFAULT_UPDATE_URL then
		local ok, rc, out = download_file(client, url, path, 25, true)
		if not ok then return nil, format_download_error(out, rc, "获取版本信息") end
		return common.json_parse(common.readfile(path) or "")
	end
	-- Recheck at install time. Neither the browser nor its cached version
	-- controls which files the router downloads.
	local tag = latest_tag(client)
	if not tag then return nil, "无法读取 GitHub 正式发布页，请检查路由器网络" end
	local manifest = releases .. "download/" .. tag .. "/SHA256SUMS"
	local ok = download_file(client, manifest, path, 15, false)
	if not ok then
		path = dir .. "/assets.html"
		local loaded, rc, out = download_file(client, releases .. "expanded_assets/" .. tag, path, 15, false)
		if not loaded then return nil, format_download_error(out, rc, "获取附件校验值") end
	end
	local f = io.open(path, "rb")
	if not f then return nil, "无法读取附件校验值" end
	local data = f:read(262145)
	f:close()
	local result = M.github_release(tag, data, not ok)
	if not result then return nil, "未获取到有效的 SHA-256 校验值，请前往发布页手动下载" end
	return result
end

local function file_size(path)
	local f = io.open(path, "rb")
	if not f then
		return nil
	end
	local size = f:seek("end")
	f:close()
	return size
end

local function free_kb(path)
	local vfs = common.statvfs(path)
	if vfs and vfs.bavail and (vfs.frsize or vfs.bsize) then
		return math.floor((vfs.bavail * (vfs.frsize or vfs.bsize)) / 1024)
	end
	local rc, out = common.run_cmd_status("df -k " .. common.shell_quote(path), 4096)
	if rc == 0 then
		local lines = common.split_lines(out)
		if lines[2] then
			local cols = common.split_ws(lines[2])
			return tonumber(cols[4])
		end
	end
	return nil
end

local function find_sha256sum()
	if common.fs_access("/usr/bin/sha256sum", "x") then
		return "/usr/bin/sha256sum"
	elseif common.fs_access("/bin/sha256sum", "x") then
		return "/bin/sha256sum"
	end
	local rc, out = common.run_cmd_status("command -v sha256sum", 256)
	if rc == 0 and #out > 0 then
		return common.split_lines(out)[1]
	end
	return nil
end

local function compute_sha256(bin, path)
	local rc, out = common.run_cmd_status(common.shell_quote(bin) .. " " .. common.shell_quote(path), 512)
	if rc ~= 0 then
		return nil
	end
	local hex = out:match("^([0-9a-fA-F]+)%s+")
	if hex and #hex == 64 then
		return hex:lower()
	end
	return nil
end

local function verify_ipk_archive(ipk_path, expected_pkg, expected_ver, work_dir)
	local sz = file_size(ipk_path)
	if not sz or sz <= 0 then
		return false, "下载的安装包为空：" .. expected_pkg
	end
	if sz > MAX_IPK_BYTES then
		return false, "安装包体积超出安全限制：" .. expected_pkg
	end
	local inspect_dir = work_dir .. "/inspect-" .. expected_pkg
	local rc, out = common.run_cmd_status(
		"mkdir -p " .. common.shell_quote(inspect_dir)
		.. " && tar -xzf " .. common.shell_quote(ipk_path) .. " -C " .. common.shell_quote(inspect_dir),
		16384
	)
	if rc ~= 0 then
		return false, "安装包压缩结构校验失败（" .. expected_pkg .. "）：" .. common.trim(out)
	end
	if not common.fs_access(inspect_dir .. "/debian-binary")
		or not common.fs_access(inspect_dir .. "/control.tar.gz")
		or not common.fs_access(inspect_dir .. "/data.tar.gz")
	then
		return false, "安装包缺少必要元数据文件：" .. expected_pkg
	end
	local ctl_dir = inspect_dir .. "/ctl"
	local rc2 = common.run_cmd_status(
		"mkdir -p " .. common.shell_quote(ctl_dir)
		.. " && tar -xzf " .. common.shell_quote(inspect_dir .. "/control.tar.gz") .. " -C " .. common.shell_quote(ctl_dir),
		8192
	)
	if rc2 ~= 0 then
		return false, "无法读取安装包 control 信息：" .. expected_pkg
	end
	local ctl_raw = common.readfile(ctl_dir .. "/control")
	local got_pkg, got_ver = M.parse_ipk_control(ctl_raw)
	if got_pkg ~= expected_pkg or got_ver ~= expected_ver then
		return false, "安装包元数据不匹配：期望 " .. expected_pkg .. " " .. expected_ver
			.. "，实际 " .. tostring(got_pkg) .. " " .. tostring(got_ver)
	end
	return true, nil
end

function M.status()
	local running = common.lock_busy(LOCK_DIR)
	local data = common.json_parse(common.readfile(STATUS_PATH) or "")
	if type(data) ~= "table" then
		local pkgs, cur = M.detect_installed()
		return common.obj({
			running = running,
			state = running and "checking" or "idle",
			step = running and "正在初始化更新任务…" or "",
			progress = running and 5 or 0,
			current_version = cur,
			packages = common.arr(pkgs)
		})
	end
	if ACTIVE_STATES[data.state] and not running then
		data.state = "error"
		data.error = data.error or "更新任务意外中断或超时，请查看日志或稍后重试"
		data.step = "更新中断"
		write_status(data)
	end
	data.running = running and (ACTIVE_STATES[data.state] == true)
	return data
end

function M.prepare(req)
	local requested = ""
	if type(req) == "table" and req.target_version ~= nil then
		requested = common.trim(tostring(req.target_version)):gsub("^[vV]", "")
		if #requested > 0 and not M.parse_version(requested) then
			return false, "目标版本号格式无效"
		end
	end
	local pkgs, cur = M.detect_installed()
	local now = os.time()
	local st = common.obj({
		state = "checking",
		step = "正在连接发布源获取最新版本信息…",
		progress = 5,
		current_version = cur,
		target_version = (#requested > 0) and requested or nil,
		requested_version = (#requested > 0) and requested or nil,
		packages = common.arr(pkgs),
		updated_packages = common.arr(),
		verified = false,
		error = nil,
		log = "",
		started_at = now,
		updated_at = now
	})
	if not write_status(st) then
		return false, "无法写入更新状态文件"
	end
	return true, nil
end

function M.run()
	local st = common.json_parse(common.readfile(STATUS_PATH) or "")
	local pkgs, cur = M.detect_installed()
	if type(st) ~= "table" then
		st = common.obj({
			state = "checking",
			step = "正在连接发布源获取最新版本信息…",
			progress = 5,
			current_version = cur,
			packages = common.arr(pkgs),
			updated_packages = common.arr(),
			verified = false,
			log = "",
			started_at = os.time()
		})
	end
	st.current_version = cur or st.current_version
	st.packages = common.arr(pkgs)
	local log_lines = {}
	local work_dir = nil

	local function append_log(line)
		if type(line) == "string" and #line > 0 then
			log_lines[#log_lines + 1] = line
			st.log = trim_log(table.concat(log_lines, "\n"))
		end
	end

	local function cleanup()
		if work_dir and #work_dir > 0 then
			os.execute("rm -rf " .. common.shell_quote(work_dir) .. " >/dev/null 2>&1")
		end
	end

	local function fail(msg, detail)
		if detail and #common.trim(detail) > 0 then
			append_log(common.trim(detail))
		end
		st.state = "error"
		st.step = "更新失败"
		st.error = msg
		write_status(st)
		cleanup()
		return 1
	end

	local function set_stage(state, progress, step)
		st.state = state
		st.progress = progress
		st.step = step
		st.error = nil
		write_status(st)
	end

	-- Preflight: HTTP client, opkg, and disk space
	local client = find_http_client()
	if not client then
		return fail("路由器缺少下载工具（curl / uclient-fetch / wget），无法自动下载更新")
	end
	local has_opkg = common.fs_access("/bin/opkg", "x") or common.fs_access("/usr/bin/opkg", "x")
	if not has_opkg then
		local rc_o = common.run_cmd_status("command -v opkg", 256)
		has_opkg = (rc_o == 0)
	end
	if not has_opkg then
		return fail("未找到 opkg 包管理器，无法自动安装更新")
	end

	local tmp_kb = free_kb("/tmp")
	if tmp_kb and tmp_kb < 1536 then
		return fail("临时目录 /tmp 可用空间不足（当前约 " .. tostring(tmp_kb) .. " KB，至少需要 1536 KB）")
	end
	local root_kb = free_kb("/overlay") or free_kb("/")
	if root_kb and root_kb < 300 then
		return fail("路由器存储可用空间不足（当前约 " .. tostring(root_kb) .. " KB，至少需要 300 KB）")
	end

	local rc_mk, mk_out = common.run_cmd_status("mktemp -d /tmp/maofan-update.XXXXXX", 512)
	if rc_mk ~= 0 or #mk_out == 0 then
		return fail("无法创建临时下载目录", mk_out)
	end
	work_dir = common.split_lines(mk_out)[1]

	local cfg = common.uci_cursor()
	local update_url = M.resolve_update_url(cfg and cfg:get("maofan", "main", "update_url") or "")
	append_log("[MaoFan] 检查发布源：" .. update_url)
	set_stage("checking", 10, "正在获取最新发布信息…")

	local release, meta_err = fetch_release(client, update_url, work_dir)
	if not release then return fail(meta_err or "无法解析发布信息") end
	local plan, plan_err = M.select_release_assets(release, pkgs, update_url)
	if not plan then
		return fail(plan_err or "无法解析发布附件")
	end

	st.target_version = plan.version
	if st.current_version then
		local cmp = M.compare_version(plan.version, st.current_version)
		if cmp and cmp <= 0 then
			return fail("当前版本（v" .. st.current_version .. "）已是最新，无需更新（线上版本 v" .. plan.version .. "）")
		end
	end
	if st.requested_version and #st.requested_version > 0 then
		if not M.release_matches_tag(plan.version, st.requested_version) then
			append_log("[MaoFan] 线上最新版本为 v" .. plan.version .. "（请求版本 v" .. st.requested_version .. "）")
		end
	end

	append_log("[MaoFan] 发现可安装版本 v" .. plan.version .. "，准备更新 " .. tostring(#plan.packages) .. " 个软件包")

	-- Download optional SHA256SUMS first if present
	local sha_map = nil
	if plan.checksums_asset then
		set_stage("downloading", 18, "正在下载校验清单 SHA256SUMS…")
		local sum_path = work_dir .. "/SHA256SUMS"
		local ok_sum, rc_sum, out_sum = download_file(client, plan.checksums_asset.url, sum_path, 30, false)
		if not ok_sum then
			return fail(format_download_error(out_sum, rc_sum, "下载 SHA256SUMS"), out_sum)
		end
		local parsed_sums, sum_err = M.parse_sha256sums(common.readfile(sum_path) or "")
		if not parsed_sums then
			return fail(sum_err or "SHA256SUMS 校验清单无效")
		end
		sha_map = parsed_sums
		append_log("[MaoFan] 已获取 SHA256SUMS 校验清单")
	end

	-- Download each .ipk
	local downloaded = {}
	local total_pkgs = #plan.packages
	for idx, item in ipairs(plan.packages) do
		local pct = 20 + math.floor(((idx - 1) / total_pkgs) * 45)
		set_stage("downloading", pct, "正在下载 " .. item.name .. " (" .. tostring(idx) .. "/" .. tostring(total_pkgs) .. ")…")
		local dest = work_dir .. "/" .. item.name
		local ok_dl, rc_dl, out_dl = download_file(client, item.url, dest, 60, false)
		if not ok_dl then
			return fail(format_download_error(out_dl, rc_dl, "下载 " .. item.name), out_dl)
		end
		append_log("[MaoFan] 已下载 " .. item.name)
		downloaded[#downloaded + 1] = { item = item, path = dest }
	end

	-- Verify checksums and IPK control headers
	set_stage("verifying", 70, "正在校验安装包完整性…")
	local sha_bin = find_sha256sum()
	if update_url == DEFAULT_UPDATE_URL and not sha_bin then return fail("未找到 sha256sum，无法校验安装包") end
	local verified_count = 0
	for _, entry in ipairs(downloaded) do
		local item = entry.item
		local expected_hash = nil
		if sha_map then
			expected_hash = sha_map[item.name]
			if not expected_hash then
				return fail("SHA256SUMS 缺少条目：" .. item.name)
			end
		elseif item.sha256 then
			expected_hash = item.sha256
		end
		if update_url == DEFAULT_UPDATE_URL and not expected_hash then return fail("缺少校验值：" .. item.name) end
		if expected_hash and sha_bin then
			local actual_hash = compute_sha256(sha_bin, entry.path)
			if not actual_hash then
				return fail("无法计算安装包校验值：" .. item.name)
			end
			if actual_hash ~= expected_hash then
				return fail("SHA-256 校验失败：" .. item.name .. "（文件可能已损坏或被篡改）")
			end
			verified_count = verified_count + 1
		end
		local ok_ipk, ipk_err = verify_ipk_archive(entry.path, item.package, item.version, work_dir)
		if not ok_ipk then
			return fail(ipk_err or ("安装包校验失败：" .. item.name))
		end
	end
	st.verified = (verified_count == #downloaded)
	append_log(st.verified and "[MaoFan] SHA-256 与安装包元数据校验全部通过" or "[MaoFan] 安装包压缩结构与元数据校验全部通过")

	-- Install via opkg
	set_stage("installing", 82, "正在通过 opkg 安装更新，请勿断电…")
	local quoted_paths = {}
	local names_out = common.arr()
	for _, entry in ipairs(downloaded) do
		quoted_paths[#quoted_paths + 1] = common.shell_quote(entry.path)
		names_out[#names_out + 1] = entry.item.name
	end
	local args_str = table.concat(quoted_paths, " ")
	local rc_inst, out_inst = common.run_cmd_status("opkg install " .. args_str, 131072)
	if #common.trim(out_inst) > 0 then
		append_log(common.trim(out_inst))
	end
	if rc_inst ~= 0 then
		local low_inst = out_inst:lower()
		local disk_full = low_inst:find("no space left", 1, true) ~= nil
		if not disk_full then
			append_log("[MaoFan] opkg 标准安装返回 " .. tostring(rc_inst) .. "，尝试 --nodeps 兼容模式…")
			set_stage("installing", 90, "正在尝试兼容模式安装更新…")
			local rc_nd, out_nd = common.run_cmd_status("opkg install --nodeps " .. args_str, 131072)
			if #common.trim(out_nd) > 0 then
				append_log(common.trim(out_nd))
			end
			rc_inst = rc_nd
		end
	end
	if rc_inst ~= 0 then
		return fail("opkg 安装失败（退出码 " .. tostring(rc_inst) .. "），请展开日志排查或手动上传安装")
	end

	-- Clear LuCI caches
	os.execute("rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache >/dev/null 2>&1")
	cleanup()

	st.state = "done"
	st.progress = 100
	st.step = "更新完成，请刷新页面生效"
	st.error = nil
	st.updated_packages = names_out
	append_log("[MaoFan] 已成功更新至 v" .. plan.version)
	write_status(st)
	return 0
end

local mode = (...)
if mode == "latest" then
	io.write(common.json_encode(M.latest()), "\n")
elseif mode == "status" then
	io.write(common.json_encode(M.status()), "\n")
elseif mode == "prepare" then
	local req = common.read_stdin_json(4096)
	local ok, reason = M.prepare(req)
	if not ok then
		io.write(common.json_encode(common.obj({ started = false, reason = reason or "无法启动更新任务" })), "\n")
		os.exit(1)
	end
	os.exit(0)
elseif mode == "run" then
	os.exit(M.run())
end

return M
