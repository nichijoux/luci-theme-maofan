#!/bin/sh
# MaoFan（猫点饭）ImmortalWrt 21.02-SNAPSHOT 安装、升级与卸载脚本
# 适配 Lua LuCI（/usr/lib/lua/luci/view）及纯 Lua 5.1 后端（零 ucode 依赖）

set -eu

MANIFEST_FILE="/etc/maofan/installed-files.list"

ACTION="install"
LOCAL_DIR=""
AUTO_ENABLE=1
THEME_ONLY=0
TMP_DIR=""

log()  { printf '[MaoFan] %s\n' "$*"; }
warn() { printf '[MaoFan] 注意：%s\n' "$*" >&2; }
die()  { printf '[MaoFan] 错误：%s\n' "$*" >&2; exit 1; }

cleanup() {
	if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
		rm -rf "$TMP_DIR" || warn "无法清理临时目录：$TMP_DIR"
	fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

usage() {
	cat <<'EOF'
MaoFan（猫点饭）ImmortalWrt 21.02-SNAPSHOT 主题与仪表盘安装脚本

用法:
  sh install.sh [选项]

选项:
  --local-dir <目录>  从指定本地目录读取 .ipk（默认自动检测脚本同目录或 ./dist 或 /tmp）
  --theme-only        仅安装纯主题 luci-theme-maofan（不安装仪表盘与采集器）
  --no-enable         仅安装/升级，不自动切换当前 LuCI 主题
  --uninstall         卸载 MaoFan 套件并恢复默认主题（不改动网络配置）
  -h, --help          显示帮助信息
EOF
}

# Compare numeric major/minor/patch/release fields using POSIX awk (BusyBox compatible).
select_package() {
	selected_name="$(
		for candidate in "$LOCAL_DIR"/"$1"_*.ipk; do
			[ -f "$candidate" ] || continue
			printf '%s\n' "${candidate##*/}"
		done | awk -v package="$1" '
		function fail(message) { print message > "/dev/stderr"; bad = 1 }
		{
			if (split($0, fields, "_") != 3 || fields[1] != package ||
				fields[2] !~ /^[0-9]+\.[0-9]+\.[0-9]+-r[0-9]+$/ ||
				fields[3] !~ /^[A-Za-z0-9][A-Za-z0-9.-]*\.ipk$/) {
				fail("Invalid package filename: " $0); next
			}
			split(fields[2], version, /[.r-]+/)
			comparison = 0
			for (i = 1; i <= 4; i++) {
				if (version[i] + 0 > best[i] + 0) { comparison = 1; break }
				if (version[i] + 0 < best[i] + 0) { comparison = -1; break }
			}
			if (name == "" || comparison > 0) {
				name = $0; count = 1
				for (i = 1; i <= 4; i++) best[i] = version[i]
			} else if (comparison == 0) count++
		}
		END {
			if (count > 1) fail("Ambiguous highest version for " package)
			if (bad) exit 1
			if (name != "") print name
		}'
	)" || return 1
	[ -z "$selected_name" ] || printf '%s/%s\n' "$LOCAL_DIR" "$selected_name"
}

package_version() {
	version_name="${1##*/}"
	version_name="${version_name#*_}"
	printf '%s\n' "${version_name%%_*}"
}

select_packages() {
	PKG_THEME="$(select_package luci-theme-maofan)" || die "主题包版本无效或存在歧义"
	[ -n "$PKG_THEME" ] || die "在 ${LOCAL_DIR} 中未找到 luci-theme-maofan_*.ipk"
	INSTALLED_VERSION="$(package_version "$PKG_THEME")"
	if [ "$THEME_ONLY" -eq 0 ]; then
		PKG_APP="$(select_package luci-app-maofan)" || die "仪表盘包版本无效或存在歧义"
		PKG_DATA="$(select_package maofan-data)" || die "采集器包版本无效或存在歧义"
		[ -n "$PKG_APP" ] && [ -n "$PKG_DATA" ] || die "缺少仪表盘或采集器包（如仅安装主题请加 --theme-only）"
		[ "$(package_version "$PKG_APP")" = "$INSTALLED_VERSION" ] &&
			[ "$(package_version "$PKG_DATA")" = "$INSTALLED_VERSION" ] ||
			die "三个包版本不一致，拒绝混装：theme=$INSTALLED_VERSION app=$(package_version "$PKG_APP") data=$(package_version "$PKG_DATA")"
	fi
}

verify_checksums() {
	[ -f "$LOCAL_DIR/SHA256SUMS" ] || return 0
	command -v sha256sum >/dev/null 2>&1 || return 0
	for checksum_path in "$@"; do
		checksum_name="${checksum_path##*/}"
		expected_hash="$(awk -v name="$checksum_name" '
			{ filename = $2; sub(/^\*/, "", filename) }
			filename == name {
				if (NF != 2 || length($1) != 64 || $1 ~ /[^0-9a-fA-F]/) bad = 1
				hash = tolower($1); count++
			}
			END { if (bad || count != 1) exit 1; print hash }
		' "$LOCAL_DIR/SHA256SUMS")" || die "SHA256SUMS 缺少有效唯一条目：$checksum_name"
		actual_hash="$(sha256sum < "$checksum_path")" || die "无法校验：$checksum_name"
		[ "${actual_hash%% *}" = "$expected_hash" ] || die "SHA256 校验失败：$checksum_name"
	done
}

while [ "$#" -gt 0 ]; do
	case "$1" in
		--local-dir)
			[ "$#" -ge 2 ] || die "--local-dir 缺少参数"
			LOCAL_DIR="$2"
			shift 2
			;;
		--theme-only)
			THEME_ONLY=1
			shift
			;;
		--no-enable)
			AUTO_ENABLE=0
			shift
			;;
		--uninstall)
			ACTION="uninstall"
			shift
			;;
		-h|--help)
			usage
			exit 0
			;;
		*)
			die "未知参数：$1（使用 --help 查看用法）"
			;;
	esac
done

[ "$(id -u)" -eq 0 ] || die "请使用 root 权限在 ImmortalWrt 路由器上运行此脚本"
[ -f /etc/openwrt_release ] || [ -d /usr/lib/lua/luci ] || \
	die "未检测到 OpenWrt / ImmortalWrt 环境，请在路由器 SSH 中运行"

do_uninstall() {
	log "开始卸载 MaoFan 主题与仪表盘..."
	if command -v uci >/dev/null 2>&1; then
		cur_theme="$(uci -q get luci.main.mediaurlbase || true)"
		if [ "$cur_theme" = "/luci-static/maofan" ]; then
			if [ -d /www/luci-static/argon ]; then
				uci set luci.main.mediaurlbase='/luci-static/argon'
				log "已将主题切回 Argon"
			else
				uci set luci.main.mediaurlbase='/luci-static/bootstrap'
				log "已将主题切回 Bootstrap"
			fi
		fi
		uci -q delete luci.themes.Maofan || true
		uci commit luci >/dev/null 2>&1 || true
	fi

	[ -x /etc/init.d/maofan-collector ] && /etc/init.d/maofan-collector stop >/dev/null 2>&1 || true
	[ -x /etc/init.d/maofan-collector ] && /etc/init.d/maofan-collector disable >/dev/null 2>&1 || true

	if command -v opkg >/dev/null 2>&1; then
		opkg remove luci-theme-maofan luci-app-maofan maofan-data >/dev/null 2>&1 || true
	fi

	if [ -f "$MANIFEST_FILE" ]; then
		while IFS= read -r fpath; do
			[ -n "$fpath" ] || continue
			case "$fpath" in
				/etc/config/maofan) continue ;;
			esac
			rm -f "$fpath" 2>/dev/null || true
		done < "$MANIFEST_FILE"
		rm -f "$MANIFEST_FILE"
	fi

	rm -rf /tmp/maofan-history.json /tmp/maofan-history.json.new /tmp/maofan-nat.json /tmp/maofan-wallpapers.json /tmp/luci-indexcache* /tmp/luci-modulecache
	[ -x /etc/init.d/rpcd ] && /etc/init.d/rpcd reload >/dev/null 2>&1 || true
	log "卸载完成（已保留 /etc/config/maofan 及全部网络配置）。"
	exit 0
}

[ "$ACTION" = "uninstall" ] && do_uninstall

if [ ! -d /usr/lib/lua/luci/view ]; then
	die "未找到 Lua LuCI 模板目录 /usr/lib/lua/luci/view。本版本专为 ImmortalWrt / OpenWrt 21.02 Lua LuCI 构建。"
fi

avail_kb="$(df -k /overlay 2>/dev/null | awk 'NR==2 {print $4}')"
if [ -z "$avail_kb" ]; then
	avail_kb="$(df -k / 2>/dev/null | awk 'NR==2 {print $4}')"
fi
if [ -n "$avail_kb" ] && [ "$avail_kb" -lt 300 ] 2>/dev/null; then
	die "路由器剩余存储空间不足（当前约 ${avail_kb} KB，至少需要 300 KB）"
fi

# 定位本地 .ipk 目录
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" 2>/dev/null && pwd || pwd)"
if [ -z "$LOCAL_DIR" ]; then
	for cand in "$SCRIPT_DIR/dist" "$SCRIPT_DIR" "/tmp"; do
		if ls "$cand"/luci-theme-maofan_*.ipk >/dev/null 2>&1; then
			LOCAL_DIR="$cand"
			break
		fi
	done
fi
[ -n "$LOCAL_DIR" ] && [ -d "$LOCAL_DIR" ] || die "未找到本地 .ipk 目录，请将 dist/*.ipk 上传至 /tmp 后重试，或使用 --local-dir <目录>"

select_packages
if [ "$THEME_ONLY" -eq 1 ]; then
	verify_checksums "$PKG_THEME"
else
	verify_checksums "$PKG_THEME" "$PKG_APP" "$PKG_DATA"
fi

# 检查 Lua 5.1 运行环境（ImmortalWrt 21.02 LuCI 默认已预装）
check_lua_deps() {
	MISSING=""
	if ! command -v lua >/dev/null 2>&1; then
		MISSING="lua luci-lib-nixio luci-lib-jsonc libuci-lua libubus-lua"
	else
		lua -e "require('nixio'); require('nixio.fs')" >/dev/null 2>&1 || MISSING="$MISSING luci-lib-nixio"
		lua -e "require('luci.jsonc')" >/dev/null 2>&1 || MISSING="$MISSING luci-lib-jsonc"
		if [ "$THEME_ONLY" -eq 0 ]; then
			lua -e "require('uci')" >/dev/null 2>&1 || MISSING="$MISSING libuci-lua"
			lua -e "require('ubus')" >/dev/null 2>&1 || MISSING="$MISSING libubus-lua"
		fi
	fi
	if [ "$THEME_ONLY" -eq 0 ] && ! command -v rpcd >/dev/null 2>&1 && [ ! -x /sbin/rpcd ] && [ ! -x /etc/init.d/rpcd ]; then
		MISSING="$MISSING rpcd"
	fi
	if [ "$THEME_ONLY" -eq 0 ] && [ ! -f /usr/lib/rpcd/rrdns.so ]; then
		MISSING="$MISSING rpcd-mod-rrdns"
	fi
	MISSING="$(printf '%s' "$MISSING" | sed 's/^ *//')"
	if [ -n "$MISSING" ]; then
		if command -v opkg >/dev/null 2>&1; then
			log "正在补齐缺失 Lua 依赖：${MISSING}..."
			opkg update >/dev/null 2>&1 || warn "opkg update 失败，尝试直接安装依赖"
			# shellcheck disable=SC2086
			opkg install $MISSING || die "依赖安装失败：${MISSING}"
		else
			die "缺少运行依赖：${MISSING}"
		fi
	fi
}

install_via_unpack() {
	log "正在以解包兼容模式安装..."
	TMP_DIR="$(mktemp -d /tmp/maofan-install.XXXXXX)"
	staged_root="$TMP_DIR/root"
	mkdir -p "$staged_root" "$TMP_DIR/unpack"

	for pkgpath in "$@"; do
		bname="$(basename "$pkgpath" .ipk)"
		pdir="$TMP_DIR/unpack/$bname"
		mkdir -p "$pdir"
		tar -xzf "$pkgpath" -C "$pdir" || die "解包 $pkgpath 失败"
		[ -f "$pdir/data.tar.gz" ] || die "$pkgpath 缺少 data.tar.gz"
		tar -xzf "$pdir/data.tar.gz" -C "$staged_root" || die "释放 $pkgpath 文件失败"
	done

	( cd "$staged_root" && find . \( -type f -o -type l \) -print ) > "$TMP_DIR/manifest.raw"
	sort -u "$TMP_DIR/manifest.raw" > "$TMP_DIR/manifest.new"
	while IFS= read -r relpath; do
		fpath="/${relpath#./}"
		if [ "$fpath" = /etc/config/maofan ] && { [ -e "$fpath" ] || [ -L "$fpath" ]; }; then
			continue
		fi
		mkdir -p "$(dirname "$fpath")"
		cp -pP "$staged_root/$relpath" "$fpath" || die "安装 $fpath 失败"
	done < "$TMP_DIR/manifest.new"
	mkdir -p /etc/maofan
	sed 's:^\./:/:' "$TMP_DIR/manifest.new" > "$MANIFEST_FILE"

	[ -x /etc/uci-defaults/30-luci-theme-maofan ] && /etc/uci-defaults/30-luci-theme-maofan || true
	if [ "$THEME_ONLY" -eq 0 ] && [ -x /etc/init.d/maofan-collector ]; then
		/etc/init.d/maofan-collector enable >/dev/null 2>&1 || true
		/etc/init.d/maofan-collector restart >/dev/null 2>&1 || true
	fi
	[ -f /usr/lib/opkg/status ] && touch /usr/lib/opkg/status 2>/dev/null || true
}

install_packages() {
	if command -v opkg >/dev/null 2>&1; then
		log "正在通过 opkg 安装..."
		if opkg install "$@"; then
			return 0
		fi
		warn "opkg 标准安装失败，尝试 --nodeps 安装..."
		if opkg install --nodeps "$@"; then
			return 0
		fi
		warn "opkg --nodeps 失败，回退为解包模式..."
	fi
	install_via_unpack "$@"
}

check_lua_deps

if [ "$THEME_ONLY" -eq 1 ]; then
	log "仅安装纯主题包：$(basename "$PKG_THEME")"
	install_packages "$PKG_THEME"
else
	log "安装 MaoFan 三件套（ImmortalWrt 21.02 Lua 版）..."
	install_packages "$PKG_DATA" "$PKG_APP" "$PKG_THEME"
fi

# 清理 Lua LuCI 模板与索引缓存，补注册缺失的 ubus 接口
if [ "$THEME_ONLY" -eq 1 ]; then
	rm -rf /tmp/luci-modulecache
else
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
	if [ -x /etc/init.d/rpcd ] && command -v ubus >/dev/null 2>&1; then
		if ! ubus -v list maofan 2>/dev/null | grep -q '"network_save"' ||
			! ubus -v list maofan 2>/dev/null | grep -q '"update_start"' ||
			! ubus -v list maofan 2>/dev/null | grep -q '"release_latest"' ||
			! ubus list network.rrdns 2>/dev/null | grep -Fxq 'network.rrdns'; then
			/etc/init.d/rpcd reload >/dev/null 2>&1 || true
			sleep 1
			if ! ubus -v list maofan 2>/dev/null | grep -q '"network_save"' ||
				! ubus -v list maofan 2>/dev/null | grep -q '"update_start"' ||
				! ubus -v list maofan 2>/dev/null | grep -q '"release_latest"' ||
				! ubus list network.rrdns 2>/dev/null | grep -Fxq 'network.rrdns'; then
				/etc/init.d/rpcd restart >/dev/null 2>&1 || true
			fi
		fi
	fi
fi

if [ "$AUTO_ENABLE" -eq 1 ] && command -v uci >/dev/null 2>&1; then
	uci set luci.themes.Maofan='/luci-static/maofan'
	uci set luci.main.mediaurlbase='/luci-static/maofan'
	uci commit luci
	log "已自动启用 MaoFan 主题"
fi

rm -f /tmp/maofan-nat.json

lan_ip="$(uci -q get network.lan.ipaddr 2>/dev/null | awk '{print $1}' | cut -d/ -f1 || true)"
log "=============================================="
log "MaoFan (${INSTALLED_VERSION}, ImmortalWrt 21.02) 安装完成！"
if [ -n "$lan_ip" ]; then
	log "请强制刷新或重新登录 LuCI：http://${lan_ip}/"
else
	log "请强制刷新或重新登录您的路由器 LuCI 管理后台"
fi
log "提示：若页面未立即更新样式，请按 Ctrl+F5 清除浏览器缓存或重新登录。"
log "=============================================="
