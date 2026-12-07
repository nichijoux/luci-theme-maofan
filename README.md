# MaoFan（猫点饭 ImmortalWrt 21.02-SNAPSHOT 主题与家庭网络仪表盘）

> **社区派生分支说明**：本仓库（[nichijoux/luci-theme-maofan](https://github.com/nichijoux/luci-theme-maofan)）是基于上游开源项目 [huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)（Apache-2.0 许可证）创建的非官方社区 Fork，专为 **ImmortalWrt 21.02-SNAPSHOT / OpenWrt 21.02（Lua LuCI + 纯 Lua 5.1）** 改造并持续维护。完整修改说明、上游版权与第三方组件声明见 [NOTICE](NOTICE) 与 [LICENSE](LICENSE)。

专为 **ImmortalWrt 21.02-SNAPSHOT / OpenWrt 21.02（Lua LuCI）** 改造的现代极简主题与家庭网络仪表盘，保留原版极简设计语言、全屏毛玻璃登录页、深浅色自动切换、桌面折叠侧栏与家庭网络仪表盘体验，并针对 21.02 与旁路由场景进行了深度增强。

---

## 改造要点与当前特性（ImmortalWrt 21.02-SNAPSHOT 适配）

- **纯 Lua LuCI 模板引擎（`luci-theme-maofan`）**
  - 将原 `ucode` 模板（`*.ut`）完整改造为 ImmortalWrt 21.02 原生 Lua 模板，安装至 `/usr/lib/lua/luci/view/themes/maofan/`（`header.htm`、`footer.htm`、`sysauth.htm`、`theme_mode.htm`）。
  - 同时兼容主题级 `sysauth.htm` 与旧版 `luci-base/view/sysauth.htm` 两种登录渲染链路，保证登录页完整呈现全屏壁纸 + 居中毛玻璃卡片样式。
  - 安装包由主题源码生成 `cascade.css`、`theme.js` 及按页懒加载模块（`crontab.js`、`firewall-status.js`、`routes-processes.js`、`package-upload.js`），并继续提供 `bootstrap.css`、`login.css` 与 `menu-maofan.js`。
  - 支持单独安装 `luci-theme-maofan` 作为纯主题使用（未安装仪表盘时自动隐藏仪表盘设置入口并将 Logo 链接至状态总览页）。
  - 登录页和管理界面的外观开关支持浅色、深色和跟随系统；页脚可离线查看已安装版本与更新日志；侧栏与顶栏支持完整键盘导航与交互式页面使用引导。
- **零 `ucode` 依赖的纯 Lua 5.1 后端（`maofan-data`）**
  - 将全部后台采集器与 `rpcd` 接口（`snapshot`、`collector`、`connections`、`clients`、`hostnames`、`oui`、`conntrack_accounting`、`device_save`、`settings_save`、`static_ip`、`stun`、`wallpapers`、`wan`）实现为原生 Lua 5.1。
  - 运行依赖为 `lua`、`luci-lib-nixio`、`luci-lib-jsonc`、`libuci-lua`、`libubus-lua`、`rpcd` 和 `rpcd-mod-rrdns`。
  - 针对 21.02 固件补充了 `df` 磁盘容量回退、21.02 版 TurboACC 参数识别、传统 `ifname` 网口识别、`/proc/net/arp` 邻居回退以及纯 Lua `nixio` UDP STUN 探测回退。
  - 针对旁路由场景补充了上游 DNS 反向解析（PTR）设备名称补全、conntrack 四元组双向归因，以及在 TPROXY / eBPF 数据面下通过本机 `ss` `tcp_info` 透明代理 socket 补齐客户端下行速率与今日流量统计。
- **家庭网络仪表盘（`luci-app-maofan`）**
  - 原生兼容 OpenWrt / ImmortalWrt 21.02 的 LuCI Client-Side JS View（`menu.d`、`acl.d`、`view/maofan/overview.js`），软件管理快捷跳转优先适配 `admin/system/opkg`。
  - 路由器状态卡片采用紧凑 SVG 环形图展示内存与存储使用率（支持浅/深色、阈值告警、缺失/异常值保护与 `prefers-reduced-motion`）。
  - 客户端列表与详情抽屉支持 16 项浅/深色彩色品类图标及可选的本地系统 OUI 品牌 Logo；在线/离线客户端展开与收起提供平滑高度与行过渡动画。
  - 实时连接监控支持「关系图 / 连接列表」切换，共享终端、协议、连接状态和搜索条件；关系图按目标 IP、IP:端口或 IPv4 /24 网段汇总全部匹配连接，线宽可切换实时速率、连接数或当前连接累计流量。
  - 关系图默认仅展示外网，最多显示 8 台终端与 12 个目标；其余节点折叠并计数。每 3 秒刷新保留已有节点位置，点击「重新排序」重新选择并排列 Top 节点；悬停/键盘聚焦查看关联路径，点击目标或连线下钻到精确连接列表。
  - 连接速率使用 conntrack 原始/回复方向逐连接字节差分，除以实际采样秒数得到 B/s；首次采样、新流或计数重置为 0，缺少计数的方向保持未知，仍可按连接数观察。开机周期内的 `/tmp` 基线缓存最多保留 16,384 条当前存活流，180 秒过期；关闭的连接在下次完整扫描时淘汰。
  - 关系图与列表共用连接归属、范围和下钻筛选，支持「连接中」及 `SYN_SENT` / `SYN_RECV` 状态筛选；摘要按筛选结果显示，连接池容量仍使用全局数据。后端最多聚合 256 台终端、512 个目标和 2,048 条关系，超限时报告省略的连接数。IPv6 在 /24 聚合中保留单个地址；列表默认保留前 200 条明细，关系图扫描全部连接，不受明细上限影响。关系图需要同步更新 `luci-app-maofan` 和 `maofan-data`；未请求关系图时保留旧 API 行为，旧后端仍可使用连接列表。
  - 默认更新检查指向本仓库的 GitHub Releases API，避免误提示与 21.02 Lua LuCI 不兼容的上游 ucode 版本。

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

## 系统兼容性（支持的 OpenWrt 系统版本）

本分支面向使用 **Lua LuCI（`/usr/lib/lua/luci/view/` + `/usr/share/luci/menu.d/`）+ Lua 5.1 + `opkg`** 的 OpenWrt / ImmortalWrt 固件，以 **21.02** 为主要实测目标，并在代码层面已兼顾 **22.03** 的 `fw4`/`nftables` 与 DSA；**不适用于** 18.06 及更早版本，以及 23.05 / 24.10 及以上的 ucode LuCI 或 `apk` 固件：

| 固件 / OpenWrt 系统版本 | 包管理器 | LuCI 模板与后端引擎 | 支持状态 |
| --- | :---: | :---: | :---: |
| **ImmortalWrt 21.02-SNAPSHOT / 21.02.x** | `opkg` | Lua LuCI + Lua 5.1 | **完全支持（主要适配与实测目标）** |
| **OpenWrt 21.02.x** | `opkg` | Lua LuCI + Lua 5.1 | **支持（接口一致，未逐机实测）** |
| **OpenWrt / ImmortalWrt 22.03.x** | `opkg` | Lua LuCI + Lua 5.1 | **高度兼容（已适配 `fw4`/`nftables` 与 DSA，未逐机实测）** |
| **21.02 / 22.03 系 Lua LuCI 衍生固件**（如对应版本 LEDE / iStoreOS） | `opkg` | Lua LuCI + Lua 5.1 | **兼容（需存在 `view/`、`menu.d/`、Lua 5.1 与 `opkg`）** |
| **OpenWrt 19.07.x** | `opkg` | 早期 JS View + Lua 5.1 | **实验性 / 未验证**（部分 `luci-rpc` / `rpcd-mod-rrdns` 依赖可能缺失） |
| **OpenWrt 18.06 及更早 / 旧版 LEDE 18.06** | `opkg` | 纯旧版 Lua LuCI | **不支持**（缺少客户端 JS View、`menu.d` 与 `disp.menu_json`） |
| **OpenWrt / ImmortalWrt 23.05 / 24.10** | `opkg` | ucode LuCI（`*.ut`） | **不支持**（请使用上游 [huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)） |
| **OpenWrt / ImmortalWrt SNAPSHOT（`apk` 版）** | `apk` | ucode LuCI（`*.ut`） | **不支持**（请使用上游对应版本） |

在路由器 SSH 中执行以下命令，可快速确认当前固件是否满足安装条件：

```sh
cat /etc/openwrt_release
command -v opkg
ls -d /usr/lib/lua/luci/dispatcher.lua /usr/lib/lua/luci/view/header.htm /usr/share/luci/menu.d
df -h /overlay /tmp
```

满足条件（存在 `opkg`、`/usr/lib/lua/luci/view/header.htm` 与 `/usr/share/luci/menu.d`）的固件可直接安装 `.ipk`，无需刷机或重新编译；完整套件依赖 Lua 5.1 运行库与 `rpcd`（安装脚本会自动尝试补齐）。

---

## 使用方法

### 方式一：下载 Release 或本地打包 `.ipk` 安装到路由器（最快，推荐）

#### 1. 获取一键安装包 / `.ipk` 安装包

- **从 GitHub Releases 下载（推荐）**：前往 [Releases](https://github.com/nichijoux/luci-theme-maofan/releases) 直接下载一键合集包 `maofan_<版本>_all-bundle.tar.gz`（内含 3 个 `*_all.ipk`、`SHA256SUMS`、`install.sh`、`LICENSE` 与 `NOTICE`）；也可按需单独下载散包或对应架构的 `maofan-stun` 静态二进制（全部资产校验和见 `SHA256SUMS.txt`）。
- **或在本地电脑生成架构无关 `.ipk` 安装包**：

```sh
python3 scripts/build-ipk.py --bundle
```

开发时，在主题包的 `src/cascade/` 和仪表盘包的 `src/dashboard/` 中按职责维护样式，打包时按文件名前缀合并以保持 CSS 覆盖顺序；主题脚本位于 `src/theme/` 与 `src/theme-pages/`。`scripts/build-ipk.py` 默认会在打包阶段对非第三方 CSS/JS 进行零依赖安全压缩（保留 LuCI `'require ...'` 头部与 `calc()` 语义；调试时可加 `--no-minify` 关闭），并将 `LICENSE` 与 `NOTICE` 同步打入每个 `.ipk` 的 `/usr/share/doc/<pkg>/`。`python3 tests/check_source_size.py` 检查源码行数上限（新文件上限 1,200 行）。

执行后会在 `dist/` 目录生成 3 个架构无关（`all`）安装包、`SHA256SUMS` 与一键压缩包：
- `dist/maofan-data_1.4.2-r4_all.ipk`（Lua 5.1 后台采集与 RPC 服务）
- `dist/luci-app-maofan_1.4.2-r4_all.ipk`（家庭网络仪表盘页面）
- `dist/luci-theme-maofan_1.4.2-r4_all.ipk`（MaoFan 主题外壳与登录页）
- `dist/maofan_1.4.2-r4_all-bundle.tar.gz`（包含上述 3 个 `.ipk`、`SHA256SUMS`、`install.sh`、`LICENSE`、`NOTICE` 的一键包）

#### 2. 上传到路由器 `/tmp/`

上传一键包 `maofan_1.4.2-r4_all-bundle.tar.gz` 到路由器 `/tmp/`（下例中的 `-O` 适用于未提供 SFTP 服务的 SSH 设备，请将地址替换为路由器的实际管理地址）：

```sh
scp -O dist/maofan_1.4.2-r4_all-bundle.tar.gz root@192.168.1.1:/tmp/
```

#### 3. 在路由器 SSH 中解压、安装并启用

**安装完整套件（主题 + 仪表盘 + 采集器，推荐）：**

```sh
tar -xzf /tmp/maofan_1.4.2-r4_all-bundle.tar.gz -C /tmp
sh /tmp/maofan-1.4.2-r4/install.sh --no-enable
```

如果使用散包上传，也可以直接通过 `opkg` 安装完整套件：

```sh
opkg install /tmp/maofan-data_1.4.2-r4_all.ipk /tmp/luci-app-maofan_1.4.2-r4_all.ipk /tmp/luci-theme-maofan_1.4.2-r4_all.ipk
```

**仅安装纯主题（不需要仪表盘和后台采集器）：**

```sh
sh /tmp/maofan-1.4.2-r4/install.sh --theme-only --no-enable
```

安装后，在 LuCI 的「系统 → 系统 → 语言和界面」选择 `Maofan` 并保存，再强制刷新浏览器（`Ctrl+F5`）。SSH 中也可以切换：

```sh
uci set luci.main.mediaurlbase='/luci-static/maofan'
uci commit luci
```

完整安装后可用 `ubus list maofan` 检查仪表盘后端是否已注册。

#### 卸载与切回默认主题

```sh
sh /tmp/install.sh --uninstall
```

已安装同一 21.02 系列旧版本时，按同样步骤安装新版本即可直接升级；若覆盖安装同版本号包，请使用 `opkg install --force-reinstall`。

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
- 可选：`Network -> nlbwmon`（不安装时自动使用内核 `nf_conntrack_acct` 与透明代理 socket 统计）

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
sh -n install.sh
python3 tests/check_source_size.py
python3 tests/validate_lua.py
python3 scripts/build-ipk.py --out /tmp/maofan-build --bundle
python3 tests/check_packages.py --dist /tmp/maofan-build --require-bundle
python3 scripts/check-js.py --check
node --test tests/*.test.mjs
```

后端 Lua 回归测试需要真实 Lua 5.1（安装 `lua5.1`、通过 `LUA51` 指定解释器，或通过 `PYTHON` 指定安装了 `lupa.lua51` 的 Python）；设置 `MAOFAN_TEST_BROWSER` 为 Chrome / Chromium 路径可执行浏览器布局与交互回归测试。`connections_graph_backend.test.mjs` 会运行真实 `connections.lua` 入口，覆盖完整扫描、按秒速率、缓存与聚合上限、IPv4/IPv6 归属和筛选；`tests/fixtures/connections_legacy.lua` 是关系图引入前的冻结入口，仅用于旧 API 完整响应对照，不参与打包。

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
	option upstream_dns ''                                     # 上游主机名 DNS：留空自动使用 LAN 网关/同网段 DNS，可指定 IPv4 地址
	option collector '1'                                        # 启用后台内存采集器
	option auto_nat '1'                                         # 启动/断线重连/换 IP/每 12 小时自动测 NAT
	option interval '3'                                         # 采样间隔（秒）
	option history_minutes '15'                                 # 实时曲线缓存时长（分钟）
	option wallpaper_mode 'bing'                                # 登录页壁纸：bing / local / gradient / custom
	option wallpaper_url ''                                     # wallpaper_mode='custom' 时的图片 API 地址
	option oui_icons '0'                                        # 可选系统 OUI 品牌图标，默认关闭
	option update_check '1'                                     # 浏览器端 24h 更新检查（设为 0 关闭）
	option update_url 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest'
```

- **本地自定义登录页壁纸**：直接将 `.jpg` / `.jpeg` / `.png` / `.webp` 图片放入路由器 `/www/luci-static/maofan/background/`，登录页会自动优先随机轮播。

### 旁路由设备名称与流量统计

- **上游 DNS 反向解析（PTR）**：后台采集器会为缺少本机 DHCP 名称的 IPv4 邻居向上游 DNS 查询 PTR 记录，补全在线终端、离线记录和连接列表的设备名称。名称优先级为：手动命名 > 本机静态绑定 / DHCP 租约 > 上游反向解析 > 系统主机提示 > 有效历史名称 > MAC 地址。默认优先查询 LAN 默认网关再回退同网段 DNS（不向公网 DNS 查询内网名称）；可通过 `uci set maofan.main.upstream_dns='192.168.1.1'; uci commit maofan` 显式指定服务器后重启 `/etc/init.d/maofan-collector`。该功能依赖 `rpcd-mod-rrdns`，查询失败或服务缺失时保守回退。
- **旁路由 TPROXY / eBPF 流量统计**：采集器会同时解析 `/proc/net/nf_conntrack` 的 original 与 reply 四元组方向，并在路由器提供 `ss`（`iproute2`）时结合本机透明代理 TCP socket 的 `tcp_info`（`bytes_sent` / `bytes_acked` / `bytes_received`）按四元组或客户端 MAC 取最大值补齐下行速率与今日流量，避免在 TPROXY / eBPF 绕过 conntrack reply 计数时出现客户端下载恒为 `0 bps`，同时防止与 `conntrack` / `nlbwmon` 重复计数。

### 彩色设备图标与可选系统 OUI 品牌图标

- 终端详情提供含「自动」在内的 16 项选择，内置图标自带浅/深色语义彩色样式；列表与抽屉使用同一优先级：手动品类 > 已开启且命中的本地 OUI Logo > 名称推断品类 > 通用设备。
- 在仪表盘设置中开启「使用系统 OUI 品牌图标」，即可复用固件已有的 `/www/luci-static/resources/oui/` SVG/PNG，支持按 6 位 OUI 命名文件、`/etc/config/oui` 及目录内索引文件（`oui.json` / `index.json` / `oui.txt` / `oui.csv` 等）。仅接受扫描验证通过的目录内本地资源，拒绝外部 URL、软链接与路径穿越，加载失败自动回退内置彩色图标。

---

## 自动化构建与发布（GitHub Actions）

本仓库提供两个 GitHub Actions 工作流：

- [source-size.yml](.github/workflows/source-size.yml)：在 `push`（`main`）与 `pull_request` 时安装 `lua5.1`，执行 `install.sh` 语法检查、源码体积限制校验、Lua 5.1 校验、JS 同步/语法检查、全量 `node --test` 以及 `.ipk` 与一键包打包校验。
- [build-release.yml](.github/workflows/build-release.yml)：在推送 `v*` 标签（需与各 `Makefile` 中的 `PKG_VERSION`/`PKG_RELEASE` 一致）或手动触发 `workflow_dispatch` 时运行全量测试、通过 Zig 交叉编译各架构静态 `maofan-stun`、压缩并打包 3 个 `_all.ipk` 及一键包 `maofan_<版本>_all-bundle.tar.gz`，随同 `install.sh`、`SHA256SUMS`、`SHA256SUMS.txt`、`LICENSE` 与 `NOTICE` 一并发布至本仓库的 GitHub Releases。

---

## 许可证、上游归属与声明

- 本项目遵循 [Apache License 2.0](LICENSE) 开源许可协议。
- **上游致谢**：本项目派生自 [huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)，保留原始 Apache-2.0 许可及全部上游版权归属。
- **第三方组件声明**：包含 OpenWrt 官方 `luci-theme-bootstrap` 底层兼容样式与模板（Apache-2.0）、Chart.js v4.4.7（MIT）与 Driver.js v1.14.0（MIT），完整版权与修改说明见 [NOTICE](NOTICE)。
- **免责与商标声明**：本仓库为 `nichijoux` 维护的非官方社区修改分支，与上游作者、`mao.fan`、OpenWrt 或 ImmortalWrt 官方无隶属或背书关系；相关商标与名称归各自权利人所有。
