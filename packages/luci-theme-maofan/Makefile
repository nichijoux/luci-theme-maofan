include $(TOPDIR)/rules.mk
PKG_NAME:=luci-theme-maofan
PKG_VERSION:=1.4.6
PKG_RELEASE:=2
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
	export LC_ALL=C; cat ./src/cascade/*.css > $(1)/www/luci-static/maofan/cascade.css
	{ set -e; export LC_ALL=C; printf '%s\n' '(function() {' '"use strict";'; \
		cat ./src/theme/*.js | tr -d '\r'; \
		printf '%s\n' 'mountTheme();' '})();'; \
	} > $(1)/www/luci-static/maofan/theme.js
	$(INSTALL_DIR) $(1)/www/luci-static/maofan/pages
	{ set -e; export LC_ALL=C; printf '%s\n' '(function() {' '"use strict";'; \
		cat ./src/theme-pages/crontab-parser.js ./src/theme-pages/crontab-ui.js | tr -d '\r'; \
		printf '%s\n' '})();'; \
	} > $(1)/www/luci-static/maofan/pages/crontab.js
	{ set -e; export LC_ALL=C; printf '%s\n' '(function() {' '"use strict";'; \
		cat ./src/theme-pages/firewall-status.js | tr -d '\r'; printf '%s\n' '})();'; \
	} > $(1)/www/luci-static/maofan/pages/firewall-status.js
	{ set -e; export LC_ALL=C; printf '%s\n' '(function() {' '"use strict";'; \
		cat ./src/theme-pages/routes-processes.js | tr -d '\r'; printf '%s\n' '})();'; \
	} > $(1)/www/luci-static/maofan/pages/routes-processes.js
	{ set -e; export LC_ALL=C; printf '%s\n' '(function() {' '"use strict";'; \
		cat ./src/theme-pages/package-upload.js | tr -d '\r'; printf '%s\n' '})();'; \
	} > $(1)/www/luci-static/maofan/pages/package-upload.js
	$(INSTALL_DIR) $(1)/usr/lib/lua/luci/view
	$(CP) ./luasrc/view/. $(1)/usr/lib/lua/luci/view/
	$(INSTALL_DIR) $(1)/usr/share/maofan
	printf '%s\n' '$(PKG_VERSION)-r$(PKG_RELEASE)' > $(1)/usr/share/maofan/theme-version
endef

define Package/luci-theme-maofan/postinst
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] && exit 0
/etc/uci-defaults/30-luci-theme-maofan
rm -rf /tmp/luci-modulecache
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
