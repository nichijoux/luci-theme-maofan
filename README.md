# MaoFan（猫点饭 ImmortalWrt 21.02-SNAPSHOT 主题与家庭网络仪表盘）

专为 **ImmortalWrt 21.02-SNAPSHOT / OpenWrt 21.02（Lua LuCI）** 改造的现代极简主题与家庭网络仪表盘，完整保留原版页面显示风格、全屏毛玻璃登录页、深浅色自动切换、桌面折叠侧栏与家庭网络仪表盘体验。

---

## 改造要点（ImmortalWrt 21.02-SNAPSHOT 适配）

- **纯 Lua LuCI 模板引擎（`luci-theme-maofan`）**
  - 将原 `ucode` 模板（`*.ut`）完整改造为 ImmortalWrt 21.02 原生 Lua 模板，安装至 `/usr/lib/lua/luci/view/themes/maofan/`（`header.htm`、`footer.htm`、`sysauth.htm`）。
  - 同时兼容支持主题级 `sysauth.htm` 与旧版 `luci-base/view/sysauth.htm` 两种登录渲染链路，保证登录页 100% 呈现全屏壁纸 + 居中毛玻璃卡片样式。
  - 安装包由主题源码生成 `cascade.css` 和 `theme.js`，并继续提供 `bootstrap.css`、`login.css`、`mobile.css` 与 `menu-maofan.js`。
  - 支持单独安装 `luci-theme-maofan` 作为纯主题使用（未安装仪表盘时自动隐藏仪表盘设置入口并将 Logo 链接至状态总览页）。
- **零 `ucode` 依赖的纯 Lua 5.1 后端（`maofan-data`）**
  - 将全部后台采集器与 `rpcd` 接口（`snapshot`、`collector`、`connections`、`device_save`、`settings_save`、`static_ip`、`stun`、`wallpapers`、`wan`）重写为原生 Lua 5.1。
  - 运行依赖为 `lua`、`luci-lib-nixio`、`luci-lib-jsonc`、`libuci-lua`、`libubus-lua` 和 `rpcd`。
  - 针对 21.02 固件补充了 `df` 磁盘容量回退、21.02 版 TurboACC 参数识别、传统 `ifname` 网口识别、`/proc/net/arp` 邻居回退以及纯 Lua `nixio` UDP STUN 探测回退。
- **仪表盘应用（`luci-app-maofan`）**
  - 原生兼容 OpenWrt / ImmortalWrt 21.02 的 LuCI Client-Side JS View（`menu.d`、`acl.d`、`view/maofan/overview.js`），软件管理快捷跳转优先适配 `admin/system/opkg`。
  - 终端图标选择器提供 16 项（含自动），新增台式机、白电家电、摄像头、打印机与容器/虚拟机，并支持手动选择路由/AP。
  - 可选使用固件自带的 `/www/luci-static/resources/oui/` 品牌 SVG/PNG，兼容 `/etc/config/oui` 的 UCI 映射与 JSON/文本索引；手动图标优先，未命中或加载失败时自动回退到内置品类图标。资源检测与映射缓存 5 分钟。
- 登录页和管理界面的外观开关支持浅色、深色和跟随系统。管理界面页脚可查看已安装的主题版本和随安装包提供的更新日志。

---

## 界面预览

### 极简随机壁纸登录页（全屏必应 1080P 风景 + 居中毛玻璃卡片）
![MaoFan 登录页](docs/images/login.jpg)

### 家庭网络仪表盘（浅色模式）
![MaoFan 仪表盘浅色模式](docs/images/dashboard-light.jpg)

### 家庭网络仪表盘（深色模式 + 桌面 68px 折叠图标栏）
![MaoFan 仪表盘深色模式与折叠侧边栏](docs/images/dashboard-dark.jpg)

### 实时连接数明细弹窗（按终端聚合、协议与状态筛选）
![MaoFan 实时连接监控](docs/images/connections-modal.jpg)

### 终端详情抽屉 & 原地静态 IP 分配 / 手机端适配
| 终端详情 & 静态 IP 原地分配（自动联动指定网关） | 手机端自适应布局 |
| :---: | :---: |
| <img src="docs/images/drawer-static-ip.jpg" alt="终端详情与静态IP分配" width="580"> | <img src="docs/images/mobile.jpg" alt="手机端适配" width="240"> |

---

## 系统兼容性

| 固件 / 版本 | 包管理器 | 模板与后端引擎 | 兼容状态 |
| --- | :---: | :---: | :---: |
| **ImmortalWrt 21.02-SNAPSHOT** | `opkg` | Lua LuCI + Lua 5.1 | 本项目的适配目标 |
| **OpenWrt 21.02** | `opkg` | Lua LuCI + Lua 5.1 | 使用相同的 LuCI 接口，未逐机验证 |

在设备上用 SSH 确认固件版本、包管理器和 LuCI 模板目录：

```sh
cat /etc/openwrt_release
command -v opkg
ls /usr/lib/lua/luci/dispatcher.lua /usr/lib/lua/luci/view/header.htm
df -h /overlay /tmp
```

已装 Lua LuCI 的 ImmortalWrt 21.02-SNAPSHOT 可以直接安装 `.ipk`，无需刷机或编译。完整套件需要 Lua 运行依赖和 `rpcd`，安装脚本会尝试通过设备配置的软件源补齐。使用 ucode LuCI 或 `apk` 的设备请使用与其固件匹配的包。

---

## 使用方法

### 方式一：本地打包 `.ipk` 并安装到路由器（最快，推荐）

#### 1. 在本地电脑生成架构无关 `.ipk` 安装包

```sh
python3 scripts/build-ipk.py
```

开发时，在主题包的 `src/cascade/` 和仪表盘包的 `src/dashboard/` 中按职责维护样式。打包时按文件名前缀合并样式，以保持 CSS 覆盖顺序。主题的下拉选择、文件上传、旧图标和状态页脚本位于 `src/theme/`。`python3 tests/check_source_size.py` 检查源码大小，新文件上限为 1,200 行，已有超限文件以当前行数为上限。

执行后会在 `dist/` 目录生成 3 个架构无关（`all`）安装包：
- `dist/maofan-data_1.4.1-r3_all.ipk`（Lua 5.1 后台采集与 RPC 服务）
- `dist/luci-app-maofan_1.4.1-r3_all.ipk`（家庭网络仪表盘页面）
- `dist/luci-theme-maofan_1.4.1-r3_all.ipk`（MaoFan 主题外壳与登录页）

#### 2. 上传到路由器 `/tmp/`

将这三个 `.ipk` 与 `install.sh` 上传到路由器的 `/tmp/` 目录。下例中的 `-O` 适用于未提供 SFTP 服务的 SSH 设备。把地址换成路由器的实际管理地址。

```sh
scp -O dist/maofan-data_1.4.1-r3_all.ipk dist/luci-app-maofan_1.4.1-r3_all.ipk dist/luci-theme-maofan_1.4.1-r3_all.ipk install.sh root@192.168.1.1:/tmp/
```

#### 3. 在路由器 SSH 中安装并启用

**安装完整套件（主题 + 仪表盘 + 采集器，推荐）：**

```sh
sh /tmp/install.sh --local-dir /tmp --no-enable
```

也可以通过 `opkg` 安装完整套件：

```sh
opkg install /tmp/maofan-data_1.4.1-r3_all.ipk /tmp/luci-app-maofan_1.4.1-r3_all.ipk /tmp/luci-theme-maofan_1.4.1-r3_all.ipk
```

**仅安装纯主题（不需要仪表盘和后台采集器）：**

```sh
sh /tmp/install.sh --local-dir /tmp --theme-only --no-enable
```

安装后，在 LuCI 的「系统 → 系统 → 语言和界面」选择 `Maofan` 并保存，再刷新浏览器。SSH 中也可以切换：

```sh
uci set luci.main.mediaurlbase='/luci-static/maofan'
uci commit luci
```

完整安装可用 `ubus list maofan` 检查仪表盘后端是否已注册。

#### 卸载与切回默认主题

```sh
sh /tmp/install.sh --uninstall
```

已安装同一 21.02 版时，按同样步骤安装 `1.4.1-r3` 即可直接升级。

---

### 方式二：集成到 ImmortalWrt 21.02-SNAPSHOT 源码编译

将本仓库 `packages/` 下的目录复制到 ImmortalWrt 21.02 源码树的 `package/maofan/`：

```sh
mkdir -p package/maofan
cp -r packages/* package/maofan/
```

在 `make menuconfig` 中勾选：

- `LuCI -> 4. Themes -> luci-theme-maofan`
- `LuCI -> 3. Applications -> luci-app-maofan`（会自动选中 `maofan-data`）
- 可选：`Network -> maofan-stun`（纯 C 静态 STUN 探测工具；不安装时自动使用内置纯 Lua `nixio` UDP 探测）
- 可选：`Network -> nlbwmon`（不安装时自动使用内核 `nf_conntrack_acct` 统计）

对应 `.config` 配置项：

```text
CONFIG_PACKAGE_luci-theme-maofan=y
CONFIG_PACKAGE_luci-app-maofan=y
CONFIG_PACKAGE_maofan-data=y
# 可选：
CONFIG_PACKAGE_maofan-stun=y
CONFIG_PACKAGE_nlbwmon=y
```

然后正常编译固件或单独编译软件包：

```sh
make package/maofan/luci-theme-maofan/compile V=s
make package/maofan/maofan-data/compile V=s
make package/maofan/luci-app-maofan/compile V=s
```

---

### 本地测试与校验

```sh
python3 scripts/check-js.py
python3 tests/validate_lua.py
python3 tests/check_source_size.py
node --test tests/*.test.mjs
python3 scripts/build-ipk.py
python3 tests/check_packages.py
```

后端单元测试会执行真实 Lua 5.1。请将 `lua5.1` / LuaJIT 加入 PATH，或通过 `LUA51` 指定解释器；也可安装包含 `lupa.lua51` 的 Python 包（`python3 -m pip install lupa`）。

---

## 可选配置（`/etc/config/maofan`）

```uci
config main 'main'
	option brand_title ''                                       # 留空自动读取固件名，可自定义如 'MaoWrt'
	option nav_layout 'side'                                    # 导航栏位置：side（左侧边栏） / top（顶部导航栏）
	option temp_layout 'grid'                                   # 温度显示方式：grid（双列并排） / stack（纵向对齐）
	option stun_host 'stun6.gou.fan'                            # STUN 检测服务器
	option stun_port '3478'
	option wan 'auto'                                           # 上联接口：auto（自动识别单/多 WAN，旁路由无 WAN 时自动回退到 lan）、单接口名或逗号列表如 'wan1,wan2'
	option collector '1'                                        # 启用后台内存采集器
	option auto_nat '1'                                         # 启动/断线重连/换 IP/每 12 小时自动测 NAT
	option interval '3'                                         # 采样间隔（秒）
	option history_minutes '15'                                 # 实时曲线缓存时长（分钟）
	option wallpaper_mode 'bing'                                # 登录页壁纸：bing / local / gradient / custom
	option wallpaper_url ''                                     # wallpaper_mode='custom' 时的图片 API 地址
	option oui_icons '1'                                        # 自动模式优先显示系统 OUI 品牌图标（无资源时自动回退）
	option update_check '1'                                     # 浏览器端 24h 更新检查（设为 0 关闭）
	option update_url 'https://mao.fan/openwrt/theme/latest.json'
```

- **本地自定义登录页壁纸**：直接将 `.jpg` / `.jpeg` / `.png` / `.webp` 图片放入路由器 `/www/luci-static/maofan/background/`，登录页会自动优先随机轮播。

---

## 许可证与致谢

- 本项目代码采用 [Apache-2.0](LICENSE) 许可证开源。
- 保留了 OpenWrt 官方 `luci-theme-bootstrap` 底层兼容样式与署名，详情见 [NOTICE](NOTICE)。
