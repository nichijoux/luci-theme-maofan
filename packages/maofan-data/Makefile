include $(TOPDIR)/rules.mk
PKG_NAME:=maofan-data
PKG_VERSION:=1.4.7
PKG_RELEASE:=1
PKG_LICENSE:=Apache-2.0
PKGARCH:=all
include $(INCLUDE_DIR)/package.mk

define Package/maofan-data
  SECTION:=luci
  CATEGORY:=LuCI
  TITLE:=MaoFan ImmortalWrt 21.02 telemetry collector & backend (Lua)
  DEPENDS:=+lua +luci-lib-nixio +luci-lib-jsonc +libuci-lua +libubus-lua +rpcd +rpcd-mod-rrdns
endef

define Build/Compile
endef

define Package/maofan-data/install
	$(CP) ./root/. $(1)/
	$(INSTALL_BIN) ./root/etc/init.d/maofan-collector $(1)/etc/init.d/maofan-collector
endef

define Package/maofan-data/conffiles
/etc/config/maofan
endef

define Package/maofan-data/postinst
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
if command -v uci >/dev/null 2>&1; then
	cur_upd="$$(uci -q get maofan.main.update_url || true)"
	case "$$cur_upd" in
		""|*mao.fan/*|*huladabang/luci-theme-maofan*|https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest|https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest/)
			uci set maofan.main.update_url='https://github.com/nichijoux/luci-theme-maofan/releases/latest' >/dev/null 2>&1 || true
			uci commit maofan >/dev/null 2>&1 || true
			;;
	esac
fi
if command -v ubus >/dev/null 2>&1; then
	rpc_schema="$$(ubus -v list maofan 2>/dev/null)"
	if ! printf '%s\n' "$$rpc_schema" | grep -q '"network_save"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"oui_icons"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"wifi_query"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"graph"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"scope"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"target"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"update_start"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"update_status"' || \
		! printf '%s\n' "$$rpc_schema" | grep -q '"release_latest"' || \
		! ubus list network.rrdns 2>/dev/null | grep -Fxq 'network.rrdns'; then
		/etc/init.d/rpcd reload >/dev/null 2>&1 || true
	fi
else
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true
fi
/etc/init.d/maofan-collector enable >/dev/null 2>&1 || true
/etc/init.d/maofan-collector restart >/dev/null 2>&1 || true
exit 0
endef

define Package/maofan-data/prerm
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
/etc/init.d/maofan-collector stop >/dev/null 2>&1 || true
[ "$$1" = upgrade ] || /etc/init.d/maofan-collector disable >/dev/null 2>&1 || true
[ "$$1" = upgrade ] || rm -f /tmp/maofan-history.json /tmp/maofan-history.json.new
exit 0
endef

$(eval $(call BuildPackage,maofan-data))
