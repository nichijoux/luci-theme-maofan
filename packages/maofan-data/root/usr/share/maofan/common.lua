-- MaoFan shared Lua 5.1 utilities for ImmortalWrt 21.02-SNAPSHOT
local M = {}

local ok_nixio, nixio = pcall(require, "nixio")
local ok_fs, nfs = pcall(require, "nixio.fs")
if not ok_fs and ok_nixio and type(nixio.fs) == "table" then ok_fs, nfs = true, nixio.fs end
local ok_jsonc, jsonc = pcall(require, "luci.jsonc")
local ok_ubus, ubus = pcall(require, "ubus")
local ok_uci, uci = pcall(require, "uci")

M.nixio = ok_nixio and nixio or nil

local ARR_MT = { __maofan_json = "array" }
local OBJ_MT = { __maofan_json = "object" }
local SERIES_MT, BLOCK = {}, 64
SERIES_MT.__index = SERIES_MT

function M.arr(t)
	return setmetatable(t or {}, ARR_MT)
end

function M.obj(t)
	return setmetatable(t or {}, OBJ_MT)
end

function M.trim(s)
	if type(s) ~= "string" then
		return ""
	end
	return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

function M.truncate_utf8(s, max_bytes)
	if #s <= max_bytes then
		return s
	end
	local last = max_bytes
	while last > 0 do
		local next_byte = s:byte(last + 1)
		if next_byte < 128 or next_byte >= 192 then
			break
		end
		last = last - 1
	end
	return s:sub(1, last)
end

function M.split_lines(s)
	if type(s) ~= "string" or s == "" then return {} end
	local out = M.split_sep(s, "\n")
	if out[#out] == "" then out[#out] = nil end
	for i, line in ipairs(out) do
		if line:sub(-1) == "\r" then out[i] = line:sub(1, -2) end
	end
	return out
end

function M.split_ws(s)
	local out = {}
	if type(s) ~= "string" then
		return out
	end
	for tok in s:gmatch("%S+") do
		out[#out + 1] = tok
	end
	return out
end

function M.split_sep(s, sep)
	local out = {}
	if type(s) ~= "string" then
		return out
	end
	local start = 1
	local slen = #sep
	if slen == 0 then return { s } end
	while true do
		local idx = s:find(sep, start, true)
		if not idx then
			out[#out + 1] = s:sub(start)
			break
		end
		out[#out + 1] = s:sub(start, idx - 1)
		start = idx + slen
	end
	return out
end

function M.readfile(path)
	local f = io.open(path, "rb")
	if not f then
		return nil
	end
	local data = f:read("*a")
	f:close()
	return data
end

function M.writefile(path, content)
	local f = io.open(path, "wb")
	if not f then
		return false
	end
	local ok = f:write(content)
	local closed = f:close()
	return ok ~= nil and closed == true
end

function M.writefile_atomic(path, tmp_path, content)
	if not M.writefile(tmp_path, content) then
		os.remove(tmp_path)
		return false
	end
	local ok = os.rename(tmp_path, path)
	if not ok then
		os.remove(tmp_path)
		return false
	end
	return true
end

function M.read_num(path)
	local v = M.readfile(path)
	if not v then
		return nil
	end
	return tonumber(M.trim(v))
end

function M.read_str(path)
	local v = M.readfile(path)
	if not v then
		return nil
	end
	return M.trim(v)
end

function M.fs_access(path, mode)
	if nfs and nfs.access then
		if mode then
			return nfs.access(path, mode) and true or false
		end
		return nfs.access(path) and true or false
	end
	local f = io.open(path, "r")
	if f then
		f:close()
		return true
	end
	return false
end

function M.fs_mkdir(path, mode)
	if nfs and nfs.mkdir then
		return nfs.mkdir(path, mode or 755)
	end
	return os.execute("mkdir -p '" .. path:gsub("'", "'\\''") .. "'") == 0
end

function M.fs_unlink(path)
	if nfs and nfs.unlink then
		return nfs.unlink(path)
	end
	return os.remove(path)
end

function M.glob(pattern)
	local out = {}
	if nfs and nfs.glob then
		local it = nfs.glob(pattern)
		if it then
			for p in it do
				out[#out + 1] = p
			end
		end
	end
	table.sort(out)
	return out
end

local function command_output(cmd, limit)
	local pipe = io.popen(cmd, "r")
	if not pipe then return nil end
	local output = pipe:read(limit)
	pipe:close()
	return output or ""
end

function M.run_cmd(cmd, max_bytes)
	return command_output(cmd, max_bytes or 2097152) or ""
end

function M.run_cmd_status(cmd, max_bytes)
	max_bytes = max_bytes or 262144
	-- Group compound commands so even an early exit yields a status.
	local raw = command_output("( " .. cmd .. " ) 2>&1; printf '\\n__MF_RC__%d' $?", max_bytes + 1)
	if not raw then return -1, "无法启动系统命令" end
	if #raw > max_bytes then return -1, "系统命令输出超过限制" end
	local body, code = raw:match("^(.*)\n__MF_RC__(%d+)%s*$")
	if not code then return -1, "无法确认系统命令执行结果" end
	return tonumber(code), M.trim(body)
end

function M.shell_quote(s)
	return "'" .. tostring(s):gsub("'", "'\\''") .. "'"
end

function M.json_parse(s)
	if type(s) ~= "string" or #s == 0 then
		return nil
	end
	if ok_jsonc and jsonc and jsonc.parse then
		local ok, res = pcall(jsonc.parse, s)
		if ok then
			return res
		end
	end
	return nil
end

local escape_map = {
	['"'] = '\\"',
	['\\'] = '\\\\',
	['\b'] = '\\b',
	['\f'] = '\\f',
	['\n'] = '\\n',
	['\r'] = '\\r',
	['\t'] = '\\t'
}

for i = 0, 31 do
	local c = string.char(i)
	escape_map[c] = escape_map[c] or string.format("\\u%04x", i)
end

local function encode_string(s)
	return '"' .. s:gsub('[%z\1-\31\\"]', escape_map) .. '"'
end

local function is_array(t)
	local mt = getmetatable(t)
	if mt == ARR_MT then
		return true
	end
	if mt == OBJ_MT then
		return false
	end
	local n = 0
	for k in pairs(t) do
		if type(k) ~= "number" or k < 1 or math.floor(k) ~= k then
			return false
		end
		n = n + 1
	end
	if n == 0 then
		return false
	end
	return n == #t
end

-- Keep a small token buffer even for large flow caches. A single Lua table
-- containing every field, comma and value can be larger than the JSON itself.
function M.json_encode(value)
	local buf, chunks, fields, n, cached = {}, {}, {}, 0, 0
	local function emit(v)
		if n >= 2048 then
			chunks[#chunks + 1] = table.concat(buf, "", 1, n)
			n = 0
		end
		local tv = type(v)
		n = n + 1
		if tv == "string" then buf[n] = encode_string(v)
		elseif tv == "number" then
			if v ~= v or v == math.huge or v == -math.huge then buf[n] = "null"
			elseif math.floor(v) ~= v or math.abs(v) > 9007199254740992 then buf[n] = tostring(v)
			elseif v > 0 and v < 2147483648 then buf[n] = string.format("%d", v)
			else buf[n] = string.format("%.0f", v) end
		elseif tv == "boolean" then buf[n] = v and "true" or "false"
		elseif tv ~= "table" then buf[n] = "null"
		elseif getmetatable(v) == SERIES_MT then
			buf[n] = "["
			local first = math.ceil(v.first / BLOCK)
			for i = first, math.ceil(v.last / BLOCK) do
				if i > first then n = n + 1; buf[n] = "," end
				n = n + 1
				buf[n] = v.blocks[i]
			end
			n = n + 1
			buf[n] = "]"
		elseif is_array(v) then
			buf[n] = "["
			for i = 1, #v do
				if i > 1 then n = n + 1; buf[n] = "," end
				emit(v[i])
			end
			n = n + 1
			buf[n] = "]"
		else
			buf[n] = "{"
			local first = true
			for k, item in pairs(v) do
				if type(k) == "string" or type(k) == "number" then
					local field = fields[k]
					if not field then
						field = encode_string(tostring(k)) .. ":"
						if cached < 128 and #field <= 32 then
							fields[k], cached = field, cached + 1
						end
					end
					if not first then n = n + 1; buf[n] = "," end
					first = false
					n = n + 1
					buf[n] = field
					emit(item)
				end
			end
			n = n + 1
			buf[n] = "}"
		end
	end
	emit(value)
	if #chunks == 0 then return table.concat(buf) end
	chunks[#chunks + 1] = table.concat(buf, "", 1, n)
	return table.concat(chunks)
end

-- Keep immutable WAN samples as small JSON blocks of numeric triples. Each
-- tick edits at most the first and last blocks, never the complete window.
function M.series()
	return setmetatable({ first = 1, last = 0, times = {}, blocks = {} }, SERIES_MT)
end

function SERIES_MT:append(time, rx, tx)
	local i = self.last + 1
	local index = math.ceil(i / BLOCK)
	local chunk = self.blocks[index]
	-- The common integral case needs no table or recursive encoder per point.
	local row
	if time == math.floor(time) and rx == math.floor(rx) and tx == math.floor(tx)
		and math.abs(time) <= 9007199254740992 and math.abs(rx) <= 9007199254740992 and math.abs(tx) <= 9007199254740992 then
		row = string.format("[%.0f,%.0f,%.0f]", time, rx, tx)
	else
		row = M.json_encode(M.arr({ time, rx, tx }))
	end
	self.times[i], self.last = time, i
	self.blocks[index] = chunk and (chunk .. "," .. row) or row
end

function SERIES_MT:trim(cutoff, limit)
	local i, last = self.first, self.last
	while i <= last and (i <= last - limit or self.times[i] < cutoff) do
		local index = math.ceil(i / BLOCK)
		local chunk = self.blocks[index]
		local comma = chunk:find(",[", 1, true)
		self.blocks[index] = comma and chunk:sub(comma + 1)
		self.times[i], i = nil, i + 1
	end
	self.first = i
	if i > last then self.first, self.last = 1, 0 end
end

function M.reply(payload)
	io.write(M.json_encode(payload), "\n")
	os.exit(0)
end

function M.fail(message)
	M.reply({ ok = false, error = message })
end

function M.read_stdin_json(max_bytes)
	max_bytes = max_bytes or 8192
	local is_tty = false
	if ok_nixio and nixio and nixio.stdin and nixio.stdin.isatty then
		local ok, res = pcall(function() return nixio.stdin:isatty() end)
		if ok and res then
			is_tty = true
		end
	end
	if is_tty then
		return nil
	end
	local raw = io.stdin:read(max_bytes)
	if not raw or #M.trim(raw) == 0 then
		return nil
	end
	return M.json_parse(raw)
end

function M.ubus_connect()
	if not ok_ubus or not ubus then
		return nil
	end
	local ok, conn = pcall(ubus.connect)
	if ok then
		return conn
	end
	return nil
end

function M.ubus_call(conn, obj, method, args)
	if not conn then
		return {}
	end
	local ok, res = pcall(conn.call, conn, obj, method, args or {})
	if ok and type(res) == "table" then
		return res
	end
	return {}
end

function M.uci_cursor()
	if not ok_uci or not uci then
		return nil
	end
	return uci.cursor()
end

function M.sleep(seconds)
	if seconds <= 0 then
		return
	end
	local sec = math.floor(seconds)
	local nsec = math.floor((seconds - sec) * 1e9)
	if ok_nixio and nixio and nixio.nanosleep then
		pcall(nixio.nanosleep, sec, nsec)
	else
		os.execute("sleep " .. tostring(sec > 0 and sec or 1))
	end
end

function M.round(n)
	return math.floor(n + 0.5)
end

function M.clean_name(val)
	if type(val) ~= "string" then return "" end
	return M.truncate_utf8(M.trim(val:gsub("[%z\1-\31\127]", "")), 48)
end

-- Save and snapshot expose the same preference names and JSON types.
function M.dashboard_settings(cfg, changes)
	local function get(key, fallback)
		if changes and changes[key] ~= nil then return changes[key] end
		return (cfg and cfg:get("maofan", "main", key)) or fallback
	end
	local function text(key, fallback)
		return M.trim(tostring(get(key, fallback))):lower()
	end
	local wan = M.trim(tostring(get("wan", "auto")))
	local wp = text("wallpaper_mode", "bing")
	local update, icons = get("update_check", "1"), get("oui_icons", "0")
	return M.obj({
		wan = wan ~= "" and wan or "auto",
		wifi_query = require("wifi").mode(get("wifi_query", "auto")),
		nav_layout = text("nav_layout", "side") == "top" and "top" or "side",
		temp_layout = text("temp_layout", "grid") == "stack" and "stack" or "grid",
		brand_title = M.clean_name(tostring(get("brand_title", "")):gsub("[<>]", "")),
		wallpaper_mode = (wp == "local" or wp == "gradient" or wp == "custom") and wp or "bing",
		update_check = update ~= false and update ~= 0 and update ~= "0",
		oui_icons = icons == true or icons == 1 or icons == "1"
	})
end

M.DEFAULT_UPDATE_URL = "https://github.com/nichijoux/luci-theme-maofan/releases/latest"
function M.resolve_update_url(raw)
	local url = M.trim(tostring(raw or ""))
	local lower = url:lower()
	if #url == 0
		or not lower:match("^https?://")
		or lower:match("^https?://[^/]*mao%.fan/")
		or lower:match("^https?://api%.github%.com/repos/nichijoux/luci%-theme%-maofan/releases/latest/?$")
		or lower:match("^https?://github%.com/nichijoux/luci%-theme%-maofan/releases/latest/?$")
		or lower:find("huladabang/luci-theme-maofan", 1, true)
	then
		return M.DEFAULT_UPDATE_URL
	end
	return url
end

function M.valid_wan_token(tok)
	return type(tok) == "string" and #tok > 0 and #tok <= 32 and tok:match("^[A-Za-z0-9_][A-Za-z0-9_%-]*$") ~= nil
end

-- Cache files are boot-local; unique temporary files permit concurrent readers/fallbacks.
function M.cache_read(key, ttl, signature)
	local data = M.json_parse(M.readfile("/tmp/maofan-cache-" .. key .. ".json") or "")
	local now = os.time()
	if type(data) == "table" and type(data.updated) == "number" and
		now >= data.updated and now - data.updated <= ttl and data.signature == signature then
		return data.value
	end
	return nil
end

function M.cache_write(key, value, signature)
	local path = "/tmp/maofan-cache-" .. key .. ".json"
	local pid = M.nixio and M.nixio.getpid() or tostring({}):gsub("[^%w]", "")
	return M.writefile_atomic(path, path .. "." .. tostring(pid) .. ".new",
		M.json_encode({ updated = os.time(), signature = signature, value = value }))
end

function M.cached(key, ttl, signature, collect)
	local value = M.cache_read(key, ttl, signature)
	if value ~= nil then return value end
	value = collect()
	if value ~= nil then M.cache_write(key, value, signature) end
	return value
end

-- Match both halves of the collector snapshot. A clock adjustment or
-- interface switch must not bring old counters back into the current view.
function M.read_history(wan_info, now, max_age, include_history)
	local raw = M.readfile("/tmp/maofan-history.json") or ""
	-- The collector writes a compact numeric array of triples. Live polls
	-- need only the latest rates. Leave other encodings to the JSON parser.
	if include_history == false then
		raw = raw:gsub('"wan_samples":%b[]', '"wan_samples":[]', 1)
	end
	local data = M.json_parse(raw)
	if type(data) ~= "table" then return nil end
	local updated = tonumber(data.updated)
	local ttl = max_age or math.max(30, math.min(30, tonumber(data.interval) or 3) * 10)
	if not updated or updated > now or now - updated > ttl then return nil end
	if data.wan_sig ~= nil then
		if data.wan_sig ~= wan_info.signature then return nil end
	elseif data.wan ~= (wan_info.primary and wan_info.primary.name or "wan") then
		return nil
	end
	if data.device_updated then
		local devices = M.json_parse(M.readfile("/tmp/maofan-devices.json") or "")
		if type(devices) == "table" and devices.updated == data.device_updated then
			data.devices = devices.devices
		end
	end
	return data
end

-- Both the live dashboard and collector use the same kernel counters.
function M.wan_counters(wans)
	local rows, seen, rx, tx = {}, {}, 0, 0
	for _, wan in ipairs(wans) do
		local dev = wan.device
		if wan.up and type(dev) == "string" and not seen[dev] and #dev <= 32 and dev:match("^[%w_.:%-]+$") then
			seen[dev] = true
			local path = "/sys/class/net/" .. dev .. "/statistics/"
			local a, b = M.read_num(path .. "rx_bytes"), M.read_num(path .. "tx_bytes")
			if a and b then
				rows[#rows + 1] = { dev = dev, rx = a, tx = b }
				rx, tx = rx + a, tx + b
			end
		end
	end
	return rows, #rows > 0 and M.obj({ rx = rx, tx = tx }) or nil
end

function M.cpu_ticks(count_cores)
	local raw = M.readfile("/proc/stat") or ""
	local ticks, cores = M.arr(), 0
	for word in (raw:match("^%s*cpu[ \t]+([^\n]+)") or ""):gmatch("%S+") do
		ticks[#ticks + 1] = tonumber(word) or 0
	end
	if count_cores then
		for _ in raw:gmatch("\ncpu%d+%s") do cores = cores + 1 end
	end
	return ticks, cores > 0 and cores or nil
end

function M.read_daily()
	for _, path in ipairs({ "/tmp/maofan-daily.json", "/etc/maofan/daily-stats.json" }) do
		local data = M.json_parse(M.readfile(path) or "")
		if type(data) == "table" then return data end
	end
	return {}
end

function M.recent_dates(now)
	local dates = M.arr()
	for i = 6, 0, -1 do dates[#dates + 1] = os.date("%Y-%m-%d", now - i * 86400) end
	return dates
end

function M.traffic_pairs(count, values)
	local out = M.arr()
	if type(values) ~= "table" or #values ~= count then values = nil end
	for i = 1, count do
		local pair = values and values[i]
		out[i] = type(pair) == "table" and M.arr({ tonumber(pair[1]) or 0, tonumber(pair[2]) or 0 }) or M.arr({ 0, 0 })
	end
	return out
end

function M.file_stamp(path)
	local st = ok_fs and nfs.stat and nfs.stat(path)
	if st and st.ino and st.mtime and st.size and st.mtime < os.time() then
		return string.format("%.0f-%.0f-%.0f", st.ino, st.mtime, st.size)
	end
end

function M.statvfs(path)
	if ok_fs and nfs and nfs.statvfs then
		local ok, value = pcall(nfs.statvfs, path)
		if ok and type(value) == "table" then return value end
	end
	return nil
end

-- Never remove an unowned/in-progress lock; stale recovery first atomically claims it.
function M.lock_busy(path)
	if not M.fs_access(path) then return false end
	local pid = M.read_str(path .. "/pid")
	if not pid or not pid:match("^%d+$") or M.fs_access("/proc/" .. pid) then return true end
	if not nfs or not nfs.mkdir or not nfs.rmdir or not nfs.mkdir(path .. "/reap") then return true end
	local current = M.read_str(path .. "/pid")
	if current ~= pid or M.fs_access("/proc/" .. pid) then
		if nfs and nfs.rmdir then nfs.rmdir(path .. "/reap") end
		return true
	end
	M.fs_unlink(path .. "/pid")
	if nfs and nfs.rmdir then nfs.rmdir(path .. "/reap"); nfs.rmdir(path) end
	return M.fs_access(path)
end

return M
