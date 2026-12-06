-- Exercise production oui.lua and common.cached using actual Lua 5.1.
assert(_VERSION == "Lua 5.1")
local backend, cache_dir, mode = assert(arg[1]), assert(arg[2]), arg[3] or "suite"
package.path = backend .. "/?.lua;" .. package.path
local ROOT, URL = "/www/luci-static/resources/oui", "/luci-static/resources/oui/"
local native_open, native_rename, native_remove = io.open, os.rename, os.remove
local now, state, common, oui = 1000
local tests = 0

-- Strict test JSON decoder substitutes only for the unavailable luci.jsonc C API.
-- The production module receives real JSON bytes; its parser and cache are used.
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
	if path == ROOT then return state.present and (state.root_kind or "dir") or nil end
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
		access = 0, reads = 0, read_bytes = 0, foreach = 0 }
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
		assert(package_name == "oui" and section_type == nil)
		state.foreach = state.foreach + 1
		for _, row in ipairs(rows) do if callback(row) == false then break end end
	end }
	return state.cfg
end
local function equal(actual, expected, message)
	assert(actual == expected, (message or "values differ") .. ": expected " .. tostring(expected) .. ", got " .. tostring(actual))
end
local function found(index, mac, icon, vendor)
	local value = oui.lookup(index, mac)
	assert(value, "no result for " .. tostring(mac))
	equal(value.icon, URL .. icon, "icon for " .. tostring(mac))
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
	equal(state.dirs, 0); equal(state.stat, 0); equal(state.access, 0); equal(state.foreach, 0)
	print("disk cache reused across processes"); return
elseif mode == "absent-write" then
	reset(); state.present = false
	local index = oui.load(); assert(not index.available and not index.configured)
	print("negative cache created"); return
elseif mode == "absent-read" then
	reset(true); file("acme.svg"); config({ { oui = "AABBCC", vendor = "Acme" } })
	local index = oui.load(state.cfg); assert(not index.available and not index.configured)
	equal(state.dirs, 0); equal(state.stat, 0); equal(state.access, 0); equal(state.foreach, 0)
	print("negative cache reused across processes"); return
end

test("missing directory and unsupported UCI records produce no hit", function()
	state.present = false
	local index = oui.load(config({ { oui = "AABBCC", vendor = "Acme" }, { random = "AABBCC" } }))
	assert(not index.available); equal(state.dirs, 0); equal(oui.lookup(index, "AABBCC"), nil)
end)

test("direct OUI filenames normalize MAC representations and prefer SVG", function()
	file("aabbcc.svg"); file("DDEEFF.png"); file("112233.png"); file("112233.svg")
	local index = oui.load(); assert(index.available)
	for _, mac in ipairs({ "AA:BB:CC:01:02:03", "aa-bb-cc-01-02-03", "AABB.CC01.0203", "aabbcc010203", "aabbcc", "AA:BB:CC/24" }) do
		found(index, mac, "aabbcc.svg", nil)
	end
	found(index, "DDEEFF", "DDEEFF.png", nil); found(index, "112233", "112233.svg", nil)
	for _, mac in ipairs({ "garbage-aabbcc", "AABBCCZZZZZZ", "AA:BB:CC:junk", "AA:BB:CC/16", "aabbcc/24/24", "aa:bb:cc:00" }) do
		equal(oui.lookup(index, mac), nil)
	end
end)

test("UCI scalar and list fields work across section types", function()
	file("acme.svg"); file("other.png")
	local index = oui.load(config({
		{ [".type"] = "manufacturer", [".name"] = "acme", oui = { "AABBCC", "DD:EE:FF" }, vendor = "Acme" },
		{ [".type"] = "unusual", mac = "11:22:33:44:55:66 445566", prefix = { "778899", "A1-B2-C3" }, logo = "other.png", name = "Other" }
	}))
	for _, mac in ipairs({ "AABBCC", "DDEEFF" }) do found(index, mac, "acme.svg", "Acme") end
	for _, mac in ipairs({ "112233", "445566", "778899", "A1B2C3" }) do found(index, mac, "other.png", "Other") end
	equal(state.foreach, 1)
end)

test("UCI prefix section names and exact brand section types", function()
	file("acme.svg")
	local rows = { { [".type"] = "acme", [".anonymous"] = true, mac = { "AABBCC", "DDEEFF" } } }
	local fields = { "icon", "logo", "svg", "brand", "vendor", "name" }
	for i, field in ipairs(fields) do rows[#rows + 1] = { [".name"] = string.format("ABC%03X", i), [field] = "acme" } end
	local index = oui.load(config(rows))
	found(index, "AABBCC", "acme.svg", "acme"); found(index, "DDEEFF", "acme.svg", "acme")
	for i = 1, #fields do found(index, string.format("ABC%03X", i), "acme.svg", false) end
end)

test("explicit UCI mapping wins over JSON and direct OUI filename", function()
	file("aabbcc.svg"); file("acme.svg"); file("other.svg"); file("oui.json", '{"AABBCC":"other"}')
	found(oui.load(config({ { oui = "AABBCC", icon = "acme.svg", vendor = "Acme" } })), "AABBCC", "acme.svg", "Acme")
end)

test("nested local URLs and extensionless paths must resolve to scanned assets", function()
	file("brands/Acme.svg"); file("Other.PNG")
	local index = oui.load(config({
		{ oui = "AABBCC", icon = URL .. "brands/Acme.svg", vendor = "Acme" },
		{ oui = "DDEEFF", logo = "brands/Acme", vendor = "Nested" },
		{ oui = "112233", svg = "other.png", vendor = "Other" }
	}))
	found(index, "AABBCC", "brands/Acme.svg", "Acme")
	found(index, "DDEEFF", "brands/Acme.svg", "Nested"); found(index, "112233", "Other.PNG", "Other")
end)

test("JSON maps, record arrays, nested wrappers and grouped brand prefixes", function()
	file("acme.svg"); file("other.png")
	file("oui.json", [[{"AABBCC":"acme", "DD:EE:FF":{"logo":"other.png","vendor":"Other"},
		"records":[{"oui":["112233","445566"],"svg":"acme.svg","vendor":"Acme"},
		{"mac":"77:88:99:00:11:22","brand":"other"}],
		"acme":["A1B2C3","B1C2D3"], "other":{"prefix":"C1D2E3","icon":"other.png"},
		"vendors":{"acme":"D1D2D3 E1E2E3"}}]])
	local index = oui.load()
	for _, mac in ipairs({ "AABBCC", "112233", "445566", "A1B2C3", "B1C2D3", "D1D2D3", "E1E2E3" }) do found(index, mac, "acme.svg", false) end
	for _, mac in ipairs({ "DDEEFF", "778899", "C1D2E3" }) do found(index, mac, "other.png", false) end
end)

test("text indices support CSV, equals, whitespace, IEEE labels and brand groups", function()
	file("acme.svg"); file("other.png")
	file("oui.txt", '# ignored\nAABBCC=acme\nDD:EE:FF,other.png\n112233\tAcme\n44-55-66 (hex) Acme\n778899 (base 16) Acme\nacme=A1B2C3,B1C2D3\n"C1D2E3","acme"\n')
	local index = oui.load()
	for _, mac in ipairs({ "AABBCC", "112233", "445566", "778899", "A1B2C3", "B1C2D3", "C1D2E3" }) do found(index, mac, "acme.svg", false) end
	found(index, "DDEEFF", "other.png", nil)
end)

test("an index mapping wins over a direct filename", function()
	file("aabbcc.svg"); file("acme.svg"); file("index.csv", "AABBCC,acme\n")
	found(oui.load(), "AABBCC", "acme.svg", "acme")
end)

test("path traversal, external URLs, control characters and parameters are rejected", function()
	file("acme.svg"); file("brands/acme.svg")
	local attacks = { "../acme.svg", "brands/../acme.svg", "brands//acme.svg", "/acme.svg",
		"/www/luci-static/resources/oui/acme.svg", "//evil/acme.svg", "https://evil/acme.svg",
		"http:acme.svg", "data:image/svg+xml,acme", "javascript:acme", "file:acme.svg",
		"%2e%2e/acme.svg", "acme.svg?x=1", "acme.svg#x", "acme\\.svg", "acme\0.svg",
		"acme\n.svg", "<acme>.svg", "$(acme).svg", "`acme`.svg", URL .. "../acme.svg",
		URL .. "brands/%2e%2e/acme.svg", "acme..svg", "./acme.svg", "acme.svg " }
	local rows = {}
	for i, attack in ipairs(attacks) do
		rows[#rows + 1] = { oui = string.format("ABC%03X", i), icon = attack, vendor = "Acme" }
	end
	local index = oui.load(config(rows))
	for i = 1, #attacks do equal(oui.lookup(index, string.format("ABC%03X", i)), nil, attacks[i]) end
end)

test("malicious JSON and text mapping content is never evaluated", function()
	file("acme.svg")
	file("oui.json", '{"AABBCC":"../acme.svg","DDEEFF":{"icon":"https://evil/acme.svg"}}')
	file("oui.txt", '112233=javascript:acme.svg\n445566=acme.svg?x=1\n778899=$(touch marker).svg\n')
	local index = oui.load()
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233", "445566", "778899" }) do equal(oui.lookup(index, mac), nil) end
end)

test("missing targets, symlink files and symlink directories are not assets", function()
	file("acme.svg"); file("symlink.svg", "", "lnk"); file("nested", "", "lnk")
	local index = oui.load(config({ { oui = "AABBCC", icon = "missing.svg", vendor = "Missing" },
		{ oui = "DDEEFF", icon = "symlink.svg" }, { oui = "112233", icon = "nested/acme.svg" } }))
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233" }) do equal(oui.lookup(index, mac), nil) end
	equal(index.resources["symlink.svg"], nil)
	reset(); state.root_kind = "lnk"; file("aabbcc.svg")
	equal(oui.load().available, false); equal(state.dirs, 0)
end)

test("unmapped brands do not imply a Logo hit", function()
	file("acme.svg")
	local index = oui.load(config({ { oui = "AABBCC", vendor = "Unknown" }, { mystery = "DDEEFF", icon = "acme" } }))
	equal(oui.lookup(index, "AABBCC"), nil); equal(oui.lookup(index, "DDEEFF"), nil)
	equal(oui.lookup(index, "unknown"), nil)
end)

test("malformed, scalar and excessively nested JSON conservatively falls back", function()
	for _, raw in ipairs({ '{broken: os.execute("bad")}', "null", "true", "123", '"acme"', "[]", "{}", '{"oops":',
		string.rep("[", 20) .. '"acme"' .. string.rep("]", 20) }) do
		reset(); file("aabbcc.svg"); file("oui.json", raw)
		found(oui.load(), "AABBCC", "aabbcc.svg", nil)
	end
end)

test("UCI and directory read failures do not break usable direct assets", function()
	file("aabbcc.svg"); state.configured = true
	found(oui.load({ foreach = function() error("malformed UCI") end }), "AABBCC", "aabbcc.svg", nil)
	reset(); state.dir_error = true; equal(oui.load().available, false)
end)

test("lookup revalidates cached URLs against the scanned allowlist", function()
	file("acme.svg"); local index = oui.load()
	index.prefixes.AABBCC = { icon = "https://evil/acme.svg" }
	index.prefixes.DDEEFF = { icon = URL .. "../acme.svg" }
	index.prefixes["112233"] = { icon = URL .. "missing.svg" }
	for _, mac in ipairs({ "AABBCC", "DDEEFF", "112233" }) do equal(oui.lookup(index, mac), nil) end
	equal(oui.lookup(nil, "AABBCC"), nil); equal(oui.lookup({}, {}), nil)
end)

test("real disk cache avoids repeated scans, index reads and UCI enumeration", function()
	file("acme.svg"); config({ { oui = "AABBCC", vendor = "Acme" } })
	local first = oui.load(state.cfg)
	local dirs, stat, access, reads, foreach = state.dirs, state.stat, state.access, state.reads, state.foreach
	package.loaded.oui = nil; oui = require "oui"
	local second = oui.load({ foreach = function() error("must not reread UCI") end })
	found(second, "AABBCC", "acme.svg", "Acme"); assert(second ~= first)
	equal(state.dirs, dirs); equal(state.stat, stat); equal(state.access, access); equal(state.reads, reads); equal(state.foreach, foreach)
end)

test("missing directory negative cache expires after 300 seconds", function()
	state.present = false; local first = oui.load(); assert(not first.available)
	file("acme.svg"); config({ { oui = "AABBCC", brand = "Acme" } }); state.present = true
	local stat, access = state.stat, state.access
	now = 1300; assert(not oui.load(state.cfg).available)
	equal(state.stat, stat); equal(state.access, access); equal(state.foreach, 0)
	now = 1301; local fresh = oui.load(state.cfg)
	assert(fresh.available); found(fresh, "AABBCC", "acme.svg", "Acme")
end)

test("removed assets and labels disappear when the OUI cache expires", function()
	file("acme.svg"); config({ { oui = "AABBCC", brand = "Acme" } })
	found(oui.load(state.cfg), "AABBCC", "acme.svg", "Acme")
	state.files = {}; now = 1301
	local index = oui.load(state.cfg)
	assert(not index.available); equal(oui.lookup(index, "AABBCC"), nil)
end)

test("cache write failures still allow lookup for the current snapshot", function()
	local write = common.writefile_atomic
	common.writefile_atomic = function() return false end
	file("acme.svg"); config({ { oui = "AABBCC", brand = "Acme" } })
	found(oui.load(state.cfg), "AABBCC", "acme.svg", "Acme")
	common.writefile_atomic = write
end)

test("oversized files and lines have bounded read sizes", function()
	file("acme.svg"); file("oui.json", string.rep(" ", 524289))
	file("oui.txt", "AABBCC=" .. string.rep("a", 5000) .. "\nDDEEFF=acme\n")
	local index = oui.load()
	equal(oui.lookup(index, "AABBCC"), nil); found(index, "DDEEFF", "acme.svg", "acme")
	assert(state.read_bytes <= 1048578)
end)

test("aggregate index byte and file counts have hard limits", function()
	file("acme.svg")
	for i = 1, 20 do file("d" .. i .. "/oui.json", string.rep(" ", 524289)) end
	oui.load(); assert(state.reads <= 4); assert(state.read_bytes <= 2097156)
	reset(); file("acme.svg")
	for i = 1, 20 do file("d" .. i .. "/oui.json", "{}") end
	oui.load(); equal(state.reads, 16)
end)

test("record work budget stops large UCI enumerations early", function()
	file("acme.svg")
	local rows = {}
	for i = 1, 20000 do rows[i] = { oui = string.format("%06X", i), brand = "Acme" } end
	local cfg, visited = config(rows), 0
	local original = cfg.foreach
	cfg.foreach = function(self, package_name, kind, callback)
		return original(self, package_name, kind, function(row) visited = visited + 1; return callback(row) end)
	end
	local count = 0
	for _ in pairs(oui.load(cfg).prefixes) do count = count + 1 end
	assert(count > 0 and count <= 16000 and visited < #rows)
end)

test("directory enumeration and assets have hard count budgets", function()
	state.unending = true
	local index, assets = oui.load(), 0
	for _ in pairs(index.resources) do assets = assets + 1 end
	equal(assets, 4096); assert(state.stat <= 16385); equal(state.dirs, 1)
end)

print("OUI parser: " .. tests .. " tests passed")
