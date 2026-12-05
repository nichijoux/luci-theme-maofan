include $(TOPDIR)/rules.mk
PKG_NAME:=luci-app-maofan
PKG_VERSION:=1.3.4
PKG_RELEASE:=11
PKG_LICENSE:=Apache-2.0
PKGARCH:=all
include $(INCLUDE_DIR)/package.mk

define Package/luci-app-maofan
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Maofan dashboard app (ImmortalWrt 21.02)
  DEPENDS:=+luci-base +maofan-data
endef

define Build/Compile
endef

define Package/luci-app-maofan/install
	$(CP) ./root/. $(1)/
	$(INSTALL_DIR) $(1)/www
	$(CP) ./htdocs/. $(1)/www/
	export LC_ALL=C; cat ./src/dashboard/*.css > $(1)/www/luci-static/resources/maofan/dashboard.css
endef

define Package/luci-app-maofan/postinst
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
exit 0
endef

$(eval $(call BuildPackage,luci-app-maofan))
