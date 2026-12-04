include $(TOPDIR)/rules.mk
PKG_NAME:=luci-theme-maofan
PKG_VERSION:=1.2.3
PKG_RELEASE:=1
PKG_LICENSE:=Apache-2.0
PKGARCH:=all
include $(INCLUDE_DIR)/package.mk

define Package/luci-theme-maofan
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=4. Themes
  TITLE:=Maofan theme (ImmortalWrt 21.02)
  DEPENDS:=+luci-base +luci-lib-jsonc
endef

define Build/Compile
endef

define Package/luci-theme-maofan/install
	$(CP) ./root/. $(1)/
	$(INSTALL_DIR) $(1)/www
	$(CP) ./htdocs/. $(1)/www/
	$(INSTALL_DIR) $(1)/usr/lib/lua/luci/view
	$(CP) ./luasrc/view/. $(1)/usr/lib/lua/luci/view/
endef

define Package/luci-theme-maofan/postinst
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
/etc/uci-defaults/30-luci-theme-maofan
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
/etc/init.d/rpcd reload >/dev/null 2>&1 || true
exit 0
endef

define Package/luci-theme-maofan/postrm
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
[ "$$1" = upgrade ] && exit 0
uci -q delete luci.themes.Maofan
[ "$$(uci -q get luci.main.mediaurlbase)" != /luci-static/maofan ] || {
	if [ -d /www/luci-static/bootstrap ]; then
		uci set luci.main.mediaurlbase=/luci-static/bootstrap
	elif [ -d /www/luci-static/argon ]; then
		uci set luci.main.mediaurlbase=/luci-static/argon
	fi
}
uci commit luci
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
exit 0
endef

$(eval $(call BuildPackage,luci-theme-maofan))
