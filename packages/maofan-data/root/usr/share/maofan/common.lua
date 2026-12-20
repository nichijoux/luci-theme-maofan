-- MaoFan shared Lua 5.1 utilities for ImmortalWrt 21.02-SNAPSHOT
local M = {}

local ok_nixio, nixio = pcall(require, "nixio")
local ok_fs, nfs = pcall(require, "nixio.fs")
local ok_jsonc, jsonc = pcall(require, "luci.jsonc")
local ok_ubus, ubus = pcall(require, "ubus")
local ok_uci, uci = pcall(require, "uci")

M.nixio = ok_nixio and nixio or nil

local ARR_MT = { __maofan_json = "array" }
local OBJ_MT = { __maofan_json = "object" }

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
	local out = {}
	if type(s) ~= "string" or #s == 0 then
		return out
	end
	local pos = 1
	local len = #s
	while pos <= len do
		local nl = s:find("\n", pos, true)
		if not nl then
			local line = s:sub(pos)
			if line:sub(-1) == "\r" then line = line:sub(1, -2) end
			out[#out + 1] = line
			break
		end
		local line = s:sub(pos, nl - 1)
		if line:sub(-1) == "\r" then line = line:sub(1, -2) end
		out[#out + 1] = line
		pos = nl + 1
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

function M.run_cmd(cmd, max_bytes)
	max_bytes = max_bytes or 2097152
	local p = io.popen(cmd, "r")
	if not p then
		return ""
	end
	local chunks = {}
	local total = 0
	while total < max_bytes do
		local chunk = p:read(math.min(65536, max_bytes - total))
		if not chunk or #chunk == 0 then
			break
		end
		chunks[#chunks + 1] = chunk
		total = total + #chunk
	end
	p:close()
	return table.concat(chunks)
end

function M.run_cmd_status(cmd, max_bytes)
	local p = io.popen(cmd .. " 2>&1; printf '\\n__MF_RC__%d' $?", "r")
	if not p then
		return -1, "无法启动系统命令"
	end
	local chunks, total = {}, 0
	max_bytes = max_bytes or 262144
	while total <= max_bytes do
		local chunk = p:read(math.min(65536, max_bytes + 1 - total))
		if not chunk or #chunk == 0 then break end
		chunks[#chunks + 1], total = chunk, total + #chunk
	end
	p:close()
	local raw = table.concat(chunks)
	if total > max_bytes then return -1, "系统命令输出超过限制" end
	local body, rc_str = raw:match("^(.*)\n__MF_RC__(%d+)%s*$")
	if not rc_str then
		return 0, M.trim(raw)
	end
	return tonumber(rc_str) or 0, M.trim(body or "")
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

local function encode_string(s)
	return '"' .. s:gsub('[%z\1-\31\\"]', function(c)
		return escape_map[c] or string.format("\\u%04x", string.byte(c))
	end) .. '"'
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

local function encode_value(v, buf)
	local tv = type(v)
	if v == nil then
		buf[#buf + 1] = "null"
	elseif tv == "boolean" then
		buf[#buf + 1] = v and "true" or "false"
	elseif tv == "number" then
		if v ~= v or v == math.huge or v == -math.huge then
			buf[#buf + 1] = "null"
		elseif math.floor(v) == v and v >= -9007199254740992 and v <= 9007199254740992 then
			buf[#buf + 1] = string.format("%.0f", v)
		else
			buf[#buf + 1] = tostring(v)
		end
	elseif tv == "string" then
		buf[#buf + 1] = encode_string(v)
	elseif tv == "table" then
		if is_array(v) then
			buf[#buf + 1] = "["
			local n = #v
			for i = 1, n do
				if i > 1 then buf[#buf + 1] = "," end
				encode_value(v[i], buf)
			end
			buf[#buf + 1] = "]"
		else
			buf[#buf + 1] = "{"
			local first = true
			for k, val in pairs(v) do
				if type(k) == "string" or type(k) == "number" then
					if not first then buf[#buf + 1] = "," end
					first = false
					buf[#buf + 1] = encode_string(tostring(k))
					buf[#buf + 1] = ":"
					encode_value(val, buf)
				end
			end
			buf[#buf + 1] = "}"
		end
	else
		buf[#buf + 1] = "null"
	end
end

function M.json_encode(v)
	local buf = {}
	encode_value(v, buf)
	return table.concat(buf)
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
