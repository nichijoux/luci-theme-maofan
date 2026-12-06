-- Executed by oui_parser.test.mjs using real Lua 5.1 and the real common cache.
assert(_VERSION == "Lua 5.1", "these tests require Lua 5.1")
local backend, cache_dir, mode = assert(arg[1]), assert(arg[2]), arg[3] or "suite"
package.path = backend .. "/?.lua;" .. package.path
local ROOT, URL = "/www/luci-static/resources/oui", "/luci-static/resources/oui/"
local native_open, native_rename, native_remove = io.open, os.rename, os.remove
local now, state, common, oui = 1000
local tests = 0

-- Small strict test JSON decoder stands in for OpenWrt's luci.jsonc. Inputs are
-- actual JSON bytes; common.json_encode and common.cached remain production code.
local function decode(raw)
	local pos = 1
	local function skip() local _, last = raw:find("^%s*", pos); pos = (last or pos - 1) + 1 end
	local parse
	local function quoted()
		assert(raw:sub(pos, pos) == '"'); pos = pos + 1
		local out = {}
		while pos <= #raw do
			local c = raw:sub(pos, pos); pos = pos + 1
			if c == '"' then return table.concat(out) end
			if c == "\\" then
				c = raw:sub(pos, pos); pos = pos + 1
				local escapes = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/",
					b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }
				if c == "u" then
					local hex = raw:sub(pos, pos + 3); assert(hex:match("^%x%x%x%x$"))
					local code = tonumber(hex, 16); assert(code < 128); c = string.char(code); pos = pos + 4
				else c = assert(escapes[c]) end
			else assert(c:byte() >= 32) end
			out[#out + 1] = c
		end
		error("unclosed JSON string")
	end
	parse = function()
		skip()
		local c = raw:sub(pos, pos)
		if c == '"' then return quoted() end
		if c == "{" or c == "[" then
			pos = pos + 1; skip()
			local out, ending = {}, c == "{" and "}" or "]"
			if raw:sub(pos, pos) == ending then pos = pos + 1; return out end
			while true do
				if c == "{" then
					skip(); local key = quoted(); skip(); assert(raw:sub(pos, pos) == ":")
					pos = pos + 1; out[key] = parse()
				else out[#out + 1] = parse() end
				skip(); local sep = raw:sub(pos, pos); pos = pos + 1
				if sep == ending then return out end
				assert(sep == ",")
			end
		end
		for _, literal in ipairs({ "true", "false", "null" }) do
			if raw:sub(pos, pos + #literal - 1) == literal then
				pos = pos + #literal
				if literal == "true" then return true elseif literal == "false" then return false else return nil end
			end
		end
		local number = raw:match("^-?%d+%.?%d*[eE]?[+-]?%d*", pos)
		assert(number and tonumber(number)); pos = pos + #number; return tonumber(number)
	end
	local ok, result = pcall(function() local value = parse(); skip(); assert(pos > #raw); return value end)
	return ok and result or nil
end

local function cache_path(path)
	if type(path) == "string" and path:match("^/tmp/maofan%-cache%-oui%-index%.json") then
		return cache_dir .. "/" .. path:match("([^/]+)$")
	end
	return path
end

local fs = {}
function fs.lstat(path)
	state.stat = state.stat + 1
	if path == ROOT then return state.present and "dir" or nil end
	if state.unending then return "reg" end
	local item = state.files[path:sub(#ROOT + 2)]
	return item and item.kind or nil
end
function fs.access(path)
	assert(path == "/etc/config/oui", "unexpected access: " .. path)
	state.access = state.access + 1
	return state.configured
end
function fs.dir(path)
	state.dirs = state.dirs + 1
	if state.unending then
		local n = 0
		return function() n = n + 1; return "entry" .. n .. ".svg" end
	end
	if state.dir_error then error("unreadable directory") end
	local base = path == ROOT and "" or path:sub(#ROOT + 2) .. "/"
	local names = {}
	for name in pairs(state.files) do
		if name:sub(1, #base) == base then
			local rest = name:sub(#base + 1)
			if not rest:find("/", 1, true) then names[#names + 1] = rest end
		end
	end
	table.sort(names)
	local pos = 0
	return function() pos = pos + 1; return names[pos] end
end
package.preload["nixio.fs"] = function() return fs end
package.preload["nixio"] = function() return { getpid = function() return 42 end } end
package.preload["luci.jsonc"] = function() return { parse = decode } end
package.preload["uci"] = function()
	return { cursor = function() state.cursors = state.cursors + 1; return state.cfg end }
end
io.open = function(path, access)
	if path:sub(1, #ROOT + 1) == ROOT .. "/" then
		state.reads = state.reads + 1
		local item = state.files[path:sub(#ROOT + 2)]
		if not item or item.kind ~= "reg" then return nil end
		return { read = function(_, count)
			assert(type(count) == "number", "index reads must have byte limits")
			state.read_bytes = state.read_bytes + math.min(count, #item.data)
			return item.data:sub(1, count)
		end, close = function() return true end }
	end
	return native_open(cache_path(path), access)
end
os.rename = function(from, to) return native_rename(cache_path(from), cache_path(to)) end
os.time = function() return now end
common = require "common"
oui = require "oui"

local function reset(keep_cache)
	if not keep_cache then native_remove(cache_path("/tmp/maofan-cache-oui-index.json")) end
	now = 1000
	state = { present = true, configured = false, files = {}, dirs = 0, stat = 0,
		access = 0, reads = 0, read_bytes = 0, foreach = 0, cursors = 0 }
end
local function file(name, data, kind)
	state.files[name] = { kind = kind or "reg", data = data or "<svg/>" }
	local parent = name:match("^(.*)/[^/]+$")
	while parent do
		state.files[parent] = { kind = "dir" }
		parent = parent:match("^(.*)/[^/]+$")
	end
end
local function config(rows)
	state.configured = true
	state.cfg = { foreach = function(_, package_name, section_type, callback)
		assert(package_name == "oui"); assert(section_type == nil, "must enumerate every section type")
		state.foreach = state.foreach + 1
		for _, row in ipairs(rows) do if callback(row) == false then break end end
	end }
	return state.cfg
end
local function equal(actual, expected, message)
	assert(actual == expected, (message or "values differ") .. ": expected " .. tostring(expected) .. ", got " .. tostring(actual))
end
local function found(index, mac, icon, vendor, hint)
	local value = oui.lookup(index, mac, hint)
	assert(value, "no result for " .. tostring(mac))
	equal(value.icon, icon and URL .. icon or nil, "icon for " .. tostring(mac))
	if vendor ~= false then equal(value.vendor, vendor, "vendor for " .. tostring(mac)) end
	return value
end
local function test(name, run)
	reset(); run(); tests = tests + 1; print("ok " .. tests .. " - " .. name)
end

if mode == "cache-write" then
	reset(); file("acme.svg"); config({ { oui = "AABBCC", vendor = "Acme" } })
	local index = oui.load(state.cfg)
	assert(index.available and index.configured); found(index, "AABBCC", "acme.svg", "Acme")
	print("disk cache created"); return
elseif mode == "cache-read" then
	reset(true); state.present = false
	local index = oui.load()
	assert(index.available and index.configured); found(index, "AABBCC", "acme.svg", "Acme")
	equal(state.dirs, 0); equal(state.stat, 0); equal(state.access, 0); equal(state.foreach, 0); equal(state.cursors, 0)
	print("disk cache reused in a fresh Lua process"); return
elseif mode == "absent-write" then
	reset(); state.present = false
	local index = oui.load(); assert(not index.available and not index.configured)
	print("absent cache created"); return
elseif mode == "absent-read" then
	reset(true); file("acme.svg"); config({ { oui = "AABBCC", vendor = "Acme" } })
	local index = oui.load(state.cfg); assert(not index.available and not index.configured)
	equal(state.dirs, 0); equal(state.stat, 0); equal(state.access, 0); equal(state.foreach, 0)
	print("absent cache reused in a fresh Lua process"); return
end

test("empty directory and missing UCI config", function()
	local cfg = config({ { oui = "AABBCC", brand = "Acme" } }); state.configured = false
	local index = oui.load(cfg)
	equal(index.available, false); equal(index.configured, false); equal(state.access, 1); equal(state.foreach, 0)
	equal(oui.lookup(index, "AABBCC"), nil)
end)

test("missing asset directory can still provide vendor-only UCI information", function()
	state.present = false
	local index = oui.load(config({ { oui = "AABBCC", vendor = "Acme" } }))
	equal(index.available, false); equal(index.configured, true); equal(state.dirs, 0)
	found(index, "AA:BB:CC:12:34:56", nil, "Acme")
end)

test("direct OUI6 SVG and PNG filenames normalize MAC formats", function()
	file("aabbcc.svg"); file("DDEEFF.png"); file("112233.png"); file("112233.svg")
	local index = oui.load(); assert(index.available)
	for _, mac in ipairs({ "AA:BB:CC:01:02:03", "aa-bb-cc-01-02-03", "AABB.CC01.0203", "aabbcc010203", "aabbcc", "AA:BB:CC/24" }) do
		found(index, mac, "aabbcc.svg", nil)
	end
	found(index, "DD:EE:FF:11:22:33", "DDEEFF.png", nil)
	found(index, "112233", "112233.svg", nil)
	for _, mac in ipairs({ "garbage-aabbcc", "AABBCCZZZZZZ", "AA:BB:CC:junk", "AA:BB:CC/16", "aabbcc/24/24", "aa:bb:cc:00" }) do
		equal(oui.lookup(index, mac), nil)
	end
end)

test("grouped UCI scalar and list oui/mac/prefix fields across arbitrary section types", function()
	file("acme.svg"); file("other.png")
	local index = oui.load(config({
		{ [".type"] = "manufacturer", [".name"] = "acme", oui = { "AABBCC", "DD:EE:FF" }, vendor = "Acme" },
		{ [".type"] = "unusual", mac = "11:22:33:44:55:66 445566", prefix = { "778899", "A1-B2-C3" }, logo = "other.png", name = "Other" }
	}))
	for _, mac in ipairs({ "AABBCC", "DDEEFF" }) do found(index, mac, "acme.svg", "Acme") end
	for _, mac in ipairs({ "112233", "445566", "778899", "A1B2C3" }) do found(index, mac, "other.png", "Other") end
	equal(state.foreach, 1); equal(index.configured, true)
end)

test("individual UCI sections use prefix names or types and all target fields", function()
	file("acme.svg")
	local fields = { "icon", "logo", "svg", "brand", "vendor", "name" }
	local rows = {}
	for i, field in ipairs(fields) do rows[i] = { [".name"] = string.format("ABC%03X", i), [field] = "acme" } end
	rows[#rows + 1] = { [".type"] = "DDEEFF", svg = URL .. "acme.svg" }
	local index = oui.load(config(rows))
	for i = 1, #fields do found(index, string.format("ABC%03X", i), "acme.svg", false) end
	found(index, "DDEEFF", "acme.svg", nil)
end)

test("brand section type and mac lists work without explicit target fields", function()
	file("acme.svg")
	local index = oui.load(config({ { [".type"] = "acme", [".anonymous"] = true,
		mac = { "AABBCC", "DDEEFF" }, prefix = "112233", oui = "445566" } }))
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233", "445566" }) do found(index, mac, "acme.svg", "acme") end
end)

test("explicit UCI mappings beat indices, direct prefixes and vendor hints", function()
	file("aabbcc.svg"); file("acme.svg"); file("other.svg")
	file("oui.json", '{"AABBCC":"other"}')
	local index = oui.load(config({ { oui = "AABBCC", icon = "acme.svg", vendor = "Acme" } }))
	found(index, "AABBCC", "acme.svg", "Acme", "Other")
end)

test("safe nested URLs and extensionless brand paths must exist in scanned assets", function()
	file("brands/Acme.svg"); file("Other.PNG")
	local index = oui.load(config({
		{ oui = "AABBCC", icon = URL .. "brands/Acme.svg", vendor = "Acme" },
		{ oui = "DDEEFF", logo = "brands/Acme", vendor = "Nested" },
		{ oui = "112233", svg = "other.png", vendor = "Other" }
	}))
	found(index, "AABBCC", "brands/Acme.svg", "Acme")
	found(index, "DDEEFF", "brands/Acme.svg", "Nested")
	found(index, "112233", "Other.PNG", "Other")
end)

test("vendor hints use exact normalized brand filenames after direct prefix matching", function()
	file("Acme-Inc.svg"); file("aabbcc.png")
	local index = oui.load()
	found(index, "AABBCC", "aabbcc.png", "Acme, Inc.", "Acme, Inc.")
	found(index, "112233", "Acme-Inc.svg", "Acme, Inc.", "Acme, Inc.")
	found(index, "unknown", nil, "Unknown Vendor", "Unknown Vendor")
	equal(oui.lookup(index, "unknown"), nil)
end)

test("JSON prefix maps, object records, record arrays and grouped brand lists", function()
	file("acme.svg"); file("other.png")
	file("oui.json", [[{
		"AABBCC":"acme", "DD:EE:FF":{"logo":"other.png","vendor":"Other"},
		"records":[{"oui":["112233","445566"],"svg":"acme.svg","vendor":"Acme"},
		{"mac":"77:88:99:00:11:22","brand":"other"}],
		"acme":["A1B2C3","B1C2D3"], "other":{"prefix":"C1D2E3","icon":"other.png"}
	}]])
	local index = oui.load()
	found(index, "AABBCC", "acme.svg", "acme")
	found(index, "DDEEFF", "other.png", "Other")
	for _, mac in ipairs({ "112233", "445566" }) do found(index, mac, "acme.svg", "Acme") end
	found(index, "778899", "other.png", "other")
	for _, mac in ipairs({ "A1B2C3", "B1C2D3" }) do found(index, mac, "acme.svg", "acme") end
	found(index, "C1D2E3", "other.png", "other")
end)

test("JSON wrappers and grouped brand strings are accepted", function()
	file("acme.svg")
	file("oui.json", '{"vendors":{"acme":"AABBCC DDEEFF"},"entries":[{"prefix":"112233","name":"Acme"}]}')
	local index = oui.load()
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233" }) do found(index, mac, "acme.svg", false) end
end)

test("text indices accept equals, CSV, whitespace, IEEE labels and brand groups", function()
	file("acme.svg"); file("other.png")
	file("oui.txt", '# ignored\nAABBCC=acme\nDD:EE:FF,other.png\n112233\tAcme\n44-55-66 (hex) Acme\n778899 (base 16) Acme\nacme=A1B2C3,B1C2D3\n"C1D2E3","acme"\n')
	local index = oui.load()
	for _, mac in ipairs({ "AABBCC", "112233", "445566", "778899", "A1B2C3", "B1C2D3", "C1D2E3" }) do
		found(index, mac, "acme.svg", false)
	end
	found(index, "DDEEFF", "other.png", nil)
end)

test("indices provide explicit mappings before direct prefix filenames", function()
	file("aabbcc.svg"); file("acme.svg"); file("index.csv", "AABBCC,acme\n")
	found(oui.load(), "AABBCC", "acme.svg", "acme")
end)

test("traversal, absolute paths, schemes and unsafe characters are never resource targets", function()
	file("acme.svg"); file("brands/acme.svg")
	local attacks = { "../acme.svg", "brands/../acme.svg", "brands//acme.svg", "/acme.svg",
		"/www/luci-static/resources/oui/acme.svg", "//evil/acme.svg", "https://evil/acme.svg",
		"http:acme.svg", "data:image/svg+xml,acme", "javascript:acme", "file:acme.svg",
		"%2e%2e/acme.svg", "acme.svg?x=1", "acme.svg#x", "acme\\.svg", "acme\0.svg",
		"acme\n.svg", "<acme>.svg", "$(acme).svg", "`acme`.svg", URL .. "../acme.svg",
		URL .. "brands/%2e%2e/acme.svg", "acme..svg", "./acme.svg", "acme.svg " }
	local rows = {}
	for i, attack in ipairs(attacks) do rows[#rows + 1] = { oui = string.format("ABC%03X", i), icon = attack } end
	local index = oui.load(config(rows))
	for i = 1, #attacks do equal(oui.lookup(index, string.format("ABC%03X", i)), nil, attacks[i]) end
end)

test("malicious JSON and text targets are rejected without executing content", function()
	file("acme.svg")
	file("oui.json", '{"AABBCC":"../acme.svg","DDEEFF":{"icon":"https://evil/acme.svg"}}')
	file("oui.txt", '112233=javascript:acme.svg\n445566=acme.svg?x=1\n778899=$(touch marker).svg\n')
	local index = oui.load()
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233", "445566", "778899" }) do equal(oui.lookup(index, mac), nil) end
end)

test("nonexistent targets and symlinks never produce icons", function()
	file("acme.svg"); file("symlink.svg", "", "lnk"); file("nested", "", "lnk"); file("missingsvg.svg")
	local index = oui.load(config({ { oui = "AABBCC", icon = "missing.svg", vendor = "Missing" },
		{ oui = "DDEEFF", icon = "symlink.svg" }, { oui = "112233", icon = "nested/acme.svg" } }))
	found(index, "AABBCC", nil, "Missing")
	equal(oui.lookup(index, "DDEEFF"), nil); equal(oui.lookup(index, "112233"), nil)
	equal(index.resources["symlink.svg"], nil)
end)

test("vendor-only explicit mappings retain the label and can use direct assets", function()
	file("aabbcc.svg")
	local index = oui.load(config({ { oui = "AABBCC", vendor = "Unknown Vendor" } }))
	found(index, "AABBCC", "aabbcc.svg", "Unknown Vendor")
end)

test("malformed, scalar and deeply nested JSON do not break valid assets", function()
	file("aabbcc.svg"); file("oui.json", '{broken: function() os.execute("bad") end}')
	file("index.json", string.rep("[", 20) .. '"acme"' .. string.rep("]", 20))
	file("oui.txt", "this is not a prefix\n")
	found(oui.load(), "AABBCC", "aabbcc.svg", nil)
	for _, raw in ipairs({ "null", "true", "123", '"acme"', "[]", "{}", '{"oops":' }) do
		reset(); file("aabbcc.svg"); file("oui.json", raw)
		found(oui.load(), "AABBCC", "aabbcc.svg", nil)
	end
end)

test("unreadable UCI and asset directory fail gracefully", function()
	file("aabbcc.svg")
	state.configured = true
	local index = oui.load({ foreach = function() error("malformed UCI") end })
	assert(index.configured); found(index, "AABBCC", "aabbcc.svg", nil)
	reset(); state.dir_error = true
	index = oui.load(); equal(index.available, false)
end)

test("lookups validate cached URLs against scanned membership", function()
	file("acme.svg"); local index = oui.load()
	index.prefixes.AABBCC = { icon = "https://evil/acme.svg" }
	index.prefixes.DDEEFF = { icon = URL .. "../acme.svg" }
	index.prefixes["112233"] = { icon = URL .. "missing.svg" }
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233" }) do equal(oui.lookup(index, mac), nil) end
	equal(oui.lookup(nil, "AABBCC"), nil); equal(oui.lookup({}, {}), nil)
end)

test("real disk cache avoids scans and UCI reads after module reload", function()
	file("acme.svg"); config({ { oui = "AABBCC", vendor = "Acme" } })
	local first = oui.load(state.cfg)
	local dirs, stat, access, reads, foreach = state.dirs, state.stat, state.access, state.reads, state.foreach
	package.loaded.oui = nil; oui = require "oui"
	local second = oui.load({ foreach = function() error("must not reread UCI") end })
	found(second, "AABBCC", "acme.svg", "Acme")
	assert(second ~= first, "cache must deserialize the disk file")
	equal(state.dirs, dirs); equal(state.stat, stat); equal(state.access, access); equal(state.reads, reads); equal(state.foreach, foreach)
end)

test("absent directory/config detection is cached until 300 second TTL expires", function()
	state.present = false; local first = oui.load(); assert(not first.available and not first.configured)
	file("acme.svg"); config({ { oui = "AABBCC", brand = "Acme" } }); state.present = true
	local stat, access = state.stat, state.access
	now = 1300; local still_absent = oui.load(state.cfg)
	assert(not still_absent.available and not still_absent.configured)
	equal(state.stat, stat); equal(state.access, access); equal(state.foreach, 0)
	now = 1301; local fresh = oui.load(state.cfg)
	assert(fresh.available and fresh.configured); found(fresh, "AABBCC", "acme.svg", "Acme")
end)

test("oversized and overlong index inputs are bounded", function()
	file("acme.svg")
	file("oui.json", string.rep(" ", 524289))
	file("oui.txt", "AABBCC=" .. string.rep("a", 5000) .. "\nDDEEFF=acme\n")
	local index = oui.load()
	equal(oui.lookup(index, "AABBCC"), nil); found(index, "DDEEFF", "acme.svg", "acme")
	assert(state.read_bytes <= 1048578)
end)

test("aggregate index byte and file counts have hard limits", function()
	file("acme.svg")
	for i = 1, 20 do file("d" .. i .. "/oui.json", string.rep(" ", 524289)) end
	oui.load()
	assert(state.reads <= 4, "oversized files must consume the aggregate byte budget")
	assert(state.read_bytes <= 2097156)
	reset(); file("acme.svg")
	for i = 1, 20 do file("d" .. i .. "/oui.json", "{}") end
	oui.load(); equal(state.reads, 16, "index count limit")
end)

test("UCI record parsing stops when its work budget is exhausted", function()
	file("acme.svg")
	local rows = {}
	for i = 1, 20000 do rows[i] = { oui = string.format("%06X", i), brand = "Acme" } end
	local cfg = config(rows)
	local visited = 0
	local original = cfg.foreach
	cfg.foreach = function(self, package_name, kind, callback)
		return original(self, package_name, kind, function(row) visited = visited + 1; return callback(row) end)
	end
	local index = oui.load(cfg)
	local count = 0
	for _ in pairs(index.prefixes) do count = count + 1 end
	assert(count > 0 and count <= 16000)
	assert(visited < #rows, "foreach must stop early at the parser work budget")
end)

test("directory enumeration and asset counts have hard budgets", function()
	state.unending = true
	local index = oui.load()
	local assets = 0
	for _ in pairs(index.resources) do assets = assets + 1 end
	equal(assets, 16000)
	assert(state.stat <= 32769, "directory enumeration must stop even for an unending iterator")
	equal(state.dirs, 1)
end)

print("OUI parser: " .. tests .. " tests passed")
