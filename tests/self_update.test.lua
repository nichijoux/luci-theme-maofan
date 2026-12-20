assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path

local common = require "common"
local updater = require "self_update"

-- 1. URL resolution & legacy redirection
local DEFAULT_URL = "https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest"
assert(updater.resolve_update_url("") == DEFAULT_URL)
assert(updater.resolve_update_url("https://mao.fan/openwrt/theme/latest.json") == DEFAULT_URL)
assert(updater.resolve_update_url("https://api.github.com/repos/huladabang/luci-theme-maofan/releases/latest") == DEFAULT_URL)
assert(updater.resolve_update_url("https://mirror.example.com/maofan/latest.json") == "https://mirror.example.com/maofan/latest.json")

-- 2. Version comparison & tag matching
assert(updater.compare_version("1.4.7-r1", "1.4.6-r2") == 1)
assert(updater.compare_version("1.4.6-r2", "1.4.6-r2") == 0)
assert(updater.compare_version("1.4.6-r1", "1.4.6-r2") == -1)
assert(updater.compare_version("1.4.10-r1", "1.4.9-r99") == 1)
assert(updater.compare_version("1.4.6-r11", "1.4.6-r9") == 1)
assert(updater.compare_version("invalid", "1.4.6-r2") == nil)

assert(updater.release_matches_tag("1.4.7-r1", "v1.4.7-r1") == true)
assert(updater.release_matches_tag("1.4.7-r1", "v1.4.7") == true)
assert(updater.release_matches_tag("1.4.7-r2", "v1.4.6") == false)

-- 3. Asset URL allowlisting (security)
assert(updater.is_allowed_asset_url("https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/maofan-data_1.4.7-r1_all.ipk", DEFAULT_URL) == true)
assert(updater.is_allowed_asset_url("https://objects.githubusercontent.com/bucket/file.ipk", DEFAULT_URL) == true)
assert(updater.is_allowed_asset_url("http://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/maofan-data_1.4.7-r1_all.ipk", DEFAULT_URL) == false)
assert(updater.is_allowed_asset_url("https://evil.example.com/maofan-data_1.4.7-r1_all.ipk", DEFAULT_URL) == false)
assert(updater.is_allowed_asset_url("https://user@github.com/file.ipk", DEFAULT_URL) == false)
assert(updater.is_allowed_asset_url("https://github.com/file.ipk;rm -rf /", DEFAULT_URL) == false)
assert(updater.is_allowed_asset_url("https://mirror.example.com/files/a.ipk", "https://mirror.example.com/latest.json") == true)
assert(updater.is_allowed_asset_url("http://mirror.example.com/files/a.ipk", "https://mirror.example.com/latest.json") == false)
assert(updater.is_allowed_asset_url("http://mirror.local/files/a.ipk", "http://mirror.local/latest.json") == true)

-- 4. opkg status & installed package detection
local opkg_sample = table.concat({
	"Package: maofan-data",
	"Version: 1.4.6-r2",
	"Status: install user installed",
	"",
	"Package: luci-app-maofan",
	"Version: 1.4.6-r2",
	"Status: install user installed",
	"",
	"Package: luci-theme-maofan",
	"Version: 1.4.6-r2",
	"Status: install user installed",
	""
}, "\n")
local parsed_opkg = updater.parse_opkg_status(opkg_sample)
assert(parsed_opkg["maofan-data"] == "1.4.6-r2")
assert(parsed_opkg["luci-app-maofan"] == "1.4.6-r2")
assert(parsed_opkg["luci-theme-maofan"] == "1.4.6-r2")

local pkgs, cur = updater.detect_installed({
	readfile = function(p)
		if p == "/usr/lib/opkg/status" then return opkg_sample end
		return nil
	end,
	fs_access = function() return false end
})
assert(#pkgs == 3 and pkgs[1] == "maofan-data" and pkgs[2] == "luci-app-maofan" and pkgs[3] == "luci-theme-maofan")
assert(cur == "1.4.6-r2")

-- 5. Release asset selection (happy path + security/integrity rejections)
local good_hash = string.rep("a", 64)
local release = {
	tag_name = "v1.4.7",
	html_url = "https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.7",
	assets = {
		{ name = "maofan-stun-linux-arm64", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/maofan-stun-linux-arm64" },
		{ name = "luci-theme-maofan_1.4.7-r1_all.ipk", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/luci-theme-maofan_1.4.7-r1_all.ipk", digest = "sha256:" .. good_hash },
		{ name = "luci-app-maofan_1.4.7-r1_all.ipk", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/luci-app-maofan_1.4.7-r1_all.ipk" },
		{ name = "maofan-data_1.4.7-r1_all.ipk", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/maofan-data_1.4.7-r1_all.ipk" },
		{ name = "SHA256SUMS", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/SHA256SUMS" }
	}
}
local plan, err = updater.select_release_assets(release, { "maofan-data", "luci-app-maofan", "luci-theme-maofan" }, DEFAULT_URL)
assert(plan ~= nil, tostring(err))
assert(plan.version == "1.4.7-r1")
assert(#plan.packages == 3)
assert(plan.packages[1].package == "maofan-data")
assert(plan.packages[2].package == "luci-app-maofan")
assert(plan.packages[3].package == "luci-theme-maofan")
assert(plan.packages[3].sha256 == good_hash)
assert(plan.checksums_asset and plan.checksums_asset.name == "SHA256SUMS")

-- Reject mismatched asset version
local bad_ver = {
	tag_name = "v1.4.7",
	assets = {
		{ name = "maofan-data_1.4.7-r1_all.ipk", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/maofan-data_1.4.7-r1_all.ipk" },
		{ name = "luci-app-maofan_1.4.7-r2_all.ipk", browser_download_url = "https://github.com/nichijoux/luci-theme-maofan/releases/download/v1.4.7/luci-app-maofan_1.4.7-r2_all.ipk" }
	}
}
local p_bad, e_bad = updater.select_release_assets(bad_ver, { "maofan-data", "luci-app-maofan" }, DEFAULT_URL)
assert(p_bad == nil and e_bad:find("版本不一致", 1, true))

-- Reject untrusted download host
local bad_host = {
	tag_name = "v1.4.7",
	assets = {
		{ name = "maofan-data_1.4.7-r1_all.ipk", browser_download_url = "https://evil.example.com/maofan-data_1.4.7-r1_all.ipk" }
	}
}
local p_host, e_host = updater.select_release_assets(bad_host, { "maofan-data" }, DEFAULT_URL)
assert(p_host == nil and e_host:find("不受信任", 1, true))

-- 6. SHA256SUMS & control parsing
local sums, serr = updater.parse_sha256sums(good_hash .. "  maofan-data_1.4.7-r1_all.ipk\n")
assert(sums and sums["maofan-data_1.4.7-r1_all.ipk"] == good_hash, tostring(serr))
local dup_sums = updater.parse_sha256sums(good_hash .. "  a.ipk\n" .. good_hash .. "  a.ipk\n")
assert(dup_sums == nil)

local cp, cv = updater.parse_ipk_control("Package: maofan-data\nVersion: 1.4.7-r1\nArchitecture: all\n")
assert(cp == "maofan-data" and cv == "1.4.7-r1")

print("self_update Lua 5.1 tests passed")
