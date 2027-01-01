# MaoFan（猫点饭主题与家庭网络仪表盘）

> 本仓库（[nichijoux/luci-theme-maofan](https://github.com/nichijoux/luci-theme-maofan)）基于开源项目 [huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)（Apache-2.0）派生维护，面向传统 **Lua LuCI + Lua 5.1 + `opkg`** 架构的 OpenWrt / ImmortalWrt 固件持续优化。完整变更记录见 [CHANGELOG.md](CHANGELOG.md)，版权与第三方组件声明见 [NOTICE](NOTICE) 与 [LICENSE](LICENSE)。

保留原版极简设计、全屏毛玻璃登录页、深浅色切换、折叠侧栏与家庭网络仪表盘，并针对 Lua LuCI、移动端、旁路由与性能场景进行了全面改造与增强。

---

## 核心特性与优化

- **纯 Lua LuCI 与 Lua 5.1 架构**：将主题模板与 `maofan-data` 采集/`rpcd` 后端完整移植为纯 Lua 5.1，零 `ucode` 依赖，支持单独安装主题或安装完整套件。
- **按页懒加载与前后端性能重构**：将计划任务、防火墙、路由/进程与上传弹窗拆分为按页懒加载模块，收敛页面观察器，后端改为流式解析 `nf_conntrack` 与分层缓存，显著降低内存占用与普通页面加载体积。
- **实时连接监控关系图**：新增「关系图 / 连接列表」双视图，支持按目标 IP、IP:端口或 /24 网段聚合，线宽支持实时速率、连接数与累计流量切换，并支持 3 秒稳态刷新与点击下钻。
- **环形资源仪表与全站交互升级**：状态概览与仪表盘内存/存储升级为 SVG 环形卡片，全站接入顶层 Tooltip、自定义下拉框、离线 Chart.js 实时图表、跨页过渡与浅色/深色/跟随系统实时切换。
- **彩色设备图标与 OUI 品牌 Logo**：内置 16 项浅/深色多色分层设备图标与接入方式语义配色，支持可选复用本地系统 OUI 品牌图标与客户端列表平滑展开/收起动画。
- **旁路由与现代网络场景增强**：支持旁路由自动识别、上游 DNS（PTR / mDNS / NetBIOS）设备名称补全、TPROXY / eBPF 下行流量统计修复、IPv6 多地址归属合并、Wi-Fi 7 MLO 兼容及可关闭的硬件流卸载提示。
- **LuCI 全站与移动端深度适配**：重构移动端卡片布局与左侧抽屉菜单消除横向滚动，新增防火墙/路由表/系统进程可折叠搜索卡片、可视化+源码双模式计划任务工作台，以及多文件拖拽批量上传安装 IPK。
- **使用引导、键盘导航与版本检测**：内置交互式页面使用引导、侧栏/顶栏键盘导航、页脚离线更新日志弹窗，以及仪表盘与页脚全端 GitHub 最新发布版本一键检测。

---

## 适配的 OpenWrt 版本

本分支适配使用 **Lua LuCI（`/usr/lib/lua/luci/view/` + `/usr/share/luci/menu.d/`）+ Lua 5.1 + `opkg`** 的 OpenWrt / ImmortalWrt 及同系衍生固件：

| OpenWrt / 固件版本 | 包管理器 | LuCI / 后端引擎 | 支持状态 |
| --- | :---: | :---: | :---: |
| **ImmortalWrt 21.02** | `opkg` | Lua LuCI + Lua 5.1 | **完全支持（主要实测目标）** |
| **OpenWrt 21.02** | `opkg` | Lua LuCI + Lua 5.1 | **支持** |
| **OpenWrt / ImmortalWrt 22.03** | `opkg` | Lua LuCI + Lua 5.1 | **兼容（已适配 `fw4`/`nftables` 与 DSA，未逐机实测）** |
| **21.02 / 22.03 系 Lua LuCI 衍生固件**（如对应版本 LEDE / iStoreOS） | `opkg` | Lua LuCI + Lua 5.1 | **兼容（需具备 `view/`、`menu.d/`、Lua 5.1 与 `opkg`）** |
| **OpenWrt 19.07** | `opkg` | 早期 JS View + Lua 5.1 | **实验性 / 未验证**（部分 `luci-rpc` / `rpcd-mod-rrdns` 依赖可能缺失） |
| **OpenWrt 18.06 及更早版本** | `opkg` | 旧版 Lua LuCI | **不支持**（缺少客户端 JS View 与 `menu.d`） |
| **OpenWrt / ImmortalWrt 23.05 / 24.10 及新版 `apk` 固件** | `opkg` / `apk` | ucode LuCI（`*.ut`） | **不支持**（请前往上游 [huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)） |

在路由器 SSH 中执行以下命令可快速确认固件是否满足安装条件：

```sh
cat /etc/openwrt_release
command -v opkg
ls -d /usr/lib/lua/luci/dispatcher.lua /usr/lib/lua/luci/view/header.htm /usr/share/luci/menu.d
```

---

## 界面预览

### 极简随机壁纸登录页（优先必应 4K，加载失败时回退 1080P）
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

## 安装与使用

### 方式一：下载 Release `.ipk` 安装（推荐）

1. 前往 [GitHub Releases](https://github.com/nichijoux/luci-theme-maofan/releases) 下载 3 个架构无关安装包（`*_all.ipk`），按需下载对应架构的 `maofan-stun-linux-*` 静态二进制文件。
2. 上传 `.ipk` 到路由器 `/tmp/` 并安装：

```sh
# 安装完整套件（主题 + 仪表盘 + 后台采集器）
opkg install /tmp/maofan-data_*_all.ipk /tmp/luci-app-maofan_*_all.ipk /tmp/luci-theme-maofan_*_all.ipk

# 仅安装纯主题
opkg install /tmp/luci-theme-maofan_*_all.ipk
```

3. 在 LuCI 的「系统 → 系统 → 语言和界面」选择 `Maofan` 并保存（或通过 SSH 切换），然后强制刷新浏览器（`Ctrl+F5`）：

```sh
uci set luci.main.mediaurlbase='/luci-static/maofan'
uci commit luci
```

> 覆盖安装同版本号包时可使用 `opkg install --force-reinstall`。完整安装后可执行 `ubus list maofan` 确认后端已注册。可选的原生 STUN 工具应放在 `/usr/libexec/maofan-stun`，并执行 `chmod +x /usr/libexec/maofan-stun`。未安装或旧版工具缺少 `fw-pinhole` 标记时，仪表盘优先使用内置 Lua `nixio` 探测。

### 方式二：本地打包或集成到 OpenWrt / ImmortalWrt 源码编译

本地直接构建架构无关 `.ipk`（输出至 `dist/`，附加 `--bundle` 可同时生成含 `install.sh` 的一键包）：

```sh
python3 scripts/build-ipk.py
```

集成至 OpenWrt / ImmortalWrt 源码树编译：

```sh
mkdir -p package/maofan
cp -r packages/* package/maofan/
```

在 `make menuconfig` 中勾选：
- `LuCI -> 4. Themes -> luci-theme-maofan`
- `LuCI -> 3. Applications -> luci-app-maofan`（自动选中 `maofan-data`）
- 可选依赖包括 `maofan-stun`、`nlbwmon` 和用于透明代理 TCP 补充统计的 `ss`。

---

## 可选配置（`/etc/config/maofan`）

```uci
config main 'main'
	option brand_title ''                                       # 留空自动读取固件名，可自定义如 'MaoWrt'
	option nav_layout 'side'                                    # 导航栏位置：side（左侧边栏） / top（顶部导航栏）
	option temp_layout 'grid'                                   # 温度显示方式：grid（双列并排） / stack（纵向对齐）
	option stun_host 'stun6.gou.fan'                            # STUN 检测服务器
	option stun_port '3478'
	option wan 'auto'                                           # 上联接口：auto（单/多 WAN 或旁路由自动回退 lan）、单接口名或逗号列表
	option upstream_dns ''                                      # 上游主机名 DNS：留空自动探测 LAN 网关/同网段 DNS，可指定 IPv4
	option wifi_query 'auto'                                    # 无线查询方式：auto（Wi-Fi 7 MLO 自动回退 iwinfo CLI）/ ubus / cli
	option collector '1'                                        # 启用后台内存采集器
	option auto_nat '1'                                         # 启动/断线重连/换 IP/每 12 小时自动测 NAT
	option interval '3'                                         # 采样间隔（秒）
	option ct_poll_interval '6'                                 # Conntrack 字节及透明代理采样基准间隔，1–15 秒
	option ct_count_interval '15'                               # nlbwmon 覆盖在线设备时仅扫描连接数，3–60 秒
	option ct_device_interval '12'                              # Conntrack 设备速率更新基准间隔，8–30 秒
	option ct_adaptive '1'                                      # 根据连接数和上次扫描耗时自动调整间隔，0 关闭
	option history_minutes '15'                                 # 实时曲线缓存时长（分钟）
	option wallpaper_mode 'bing'                                # 登录页壁纸：bing / local / gradient / custom
	option wallpaper_url ''                                     # wallpaper_mode='custom' 时的图片 API 地址
	option oui_icons '0'                                        # 可选系统 OUI 品牌图标，默认关闭
	option update_check '1'                                     # 浏览器端 24h 更新检查（设为 0 关闭）
	option update_url 'https://github.com/nichijoux/luci-theme-maofan/releases/latest'
```

- **本地登录页壁纸**：将 `.jpg` / `.jpeg` / `.png` / `.webp` 放入 `/www/luci-static/maofan/background/` 即可优先随机轮播。
- **本地 OUI 品牌图标**：在仪表盘设置开启后，自动复用 `/www/luci-static/resources/oui/` 中的本地 SVG/PNG，加载失败自动回退内置彩色图标。

### 检查更新

默认通过路由器访问本仓库的 [最新正式发布页](https://github.com/nichijoux/luci-theme-maofan/releases/latest)，读取重定向中的版本号，无需 GitHub API 或令牌。未安装 curl 时，使用 uclient-fetch 或 wget 读取页面中的正式标签。建议安装 CA 证书并保持系统时间准确。

- 仪表盘与主题页脚共用检查结果。自动检查缓存 24 小时，手动检查可刷新日缓存，连续 60 秒内复用结果。只安装主题时，检查依赖当前 LuCI 账号已有的命令执行权限。
- 打开更新说明时才按版本标签读取 `CHANGELOG.md`，获取失败可直接查看发布页。安装前重新确认正式标签并校验 SHA-256，旧版没有校验清单时读取发布附件的摘要。无法验证时停止安装。
- 自定义 `update_url` 仍应提供 JSON 格式的发布信息。旧版默认 API 地址会自动迁移。

### 自动识别与统计说明

- 调整采集间隔后执行 `/etc/init.d/maofan-collector restart`。连接数超过 2,000 或 5,000 时，自适应策略将扫描间隔分别调至至少 9 或 15 秒，并参考上一轮扫描耗时的 20 倍。字节采样的目标间隔上限为 15 秒，仅统计连接数时上限为 60 秒。实际时间受采集循环和系统负载影响，两个采样点之间结束的短连接仍可能漏计。
- 设备记录保留 30 天。历史 IPv6 地址按各自最后观测时间保留 24 小时，每台设备优先保留当前地址，再用最近的历史地址补足 8 个。当前地址超过 8 个时全部保留。旧记录用原设备时间初始化地址时间。
- 在设备列表下方展开统计详情，可查看流量来源、透明代理统计能力和后台任务的最近结果。`ss` 缺失或未返回字节数时，TProxy 或 Mix 模式的部分 TCP 流量可能偏低。对能匹配到同一连接的 Conntrack 和 Socket 计数分别计算增量，再按方向取较大值。
- NAT、Bing 壁纸、在线更新和 nlbw 统计分别在 `/tmp/maofan-任务名.log` 保留最近 8 条记录，任务名依次是 `nat`、`wallpapers`、`update` 和 `accounting`。每行依次为完成时间戳、退出码和结果类别。缺少依赖或启动失败时，自动重试从 30 分钟逐步延长至最多 6 小时，手动重测 NAT 不受限制。

- 自动模式会纳入防火墙 WAN 区之外持有默认路由的 USB 或蜂窝上联。有可用上联时，未插入的备用设备会暂时隐藏。手动选择可使用 `usb-wan` 等带连字符的接口名。
- 仪表盘和连接关系图会合并 LAN、Guest、IoT 区域和其他局域网桥上的邻居。某个 MAC 在 `nlbwmon` 中缺失或流量为零时，采集器用可获取的连接计数补齐。若同时缺少内核字节计数，采集器会尝试在本次启动期间开启 `nf_conntrack_acct`。本期流量旁的 `*` 表示该设备显示的是近 7 天的统计，硬件卸载绕过内核的流量仍可能漏记。
- 网关连续 3 次未响应 ICMP 探测时，延迟显示“不可用”。采集器会继续重试，收到响应后恢复显示延迟。
- STUN 过滤测试会尝试在 fw4 或 fw3 临时放行两个预期回复来源，限定上联接口、本机 IPv4、来源端口和本次绑定的 UDP 端口。测试结束即清理，不写入防火墙配置。如果临时规则创建失败，NAT3 结果会提示本机防火墙可能影响判断。
- 必应壁纸优先加载 4K 图片。重启后可从 `/etc/maofan/wallpapers-cache.json` 恢复网址列表，图片仍由浏览器下载。列表变化时每 24 小时最多写入一次闪存，网络不可用时保留渐变背景。

---

## 本地测试与自动化发布

```sh
sh -n install.sh
python3 scripts/check-js.py
python3 tests/check_source_size.py
python3 tests/validate_lua.py
node --test tests/*.test.mjs
```

- 后端 Lua 回归测试需安装 `lua5.1`（或通过 `LUA51` 指定解释器）；设置 `MAOFAN_TEST_BROWSER` 为 Chrome / Chromium 路径可运行浏览器回归测试。
- 运行 `node tests/benchmark.mjs` 可离线测量 4,096 条混合 IPv4/IPv6 连接的图表请求。设置 `MAOFAN_TEST_BROWSER` 为 Edge、Chrome 或 Chromium 可执行文件路径后，还会测量 LuCI 批量节点处理、200 行连接列表刷新及关系图排序。使用 `node tests/benchmark.mjs ../baseline .` 可在相同环境下对比两个源码目录。
- 只测后端可运行 `node tests/benchmark.mjs --backend ../baseline .`。每个目录输出六组数据，包含关系图、旧版列表、频繁变化的 IPv6 目标、流量采样、终端连接计数和 3,600 点历史更新。两个目录需支持同一组测试接口。安装了 LuCI 的 `luci.jsonc` 后，可设 `MAOFAN_BENCH_JSONC=1` 实测图表缓存解码，默认使用独立的 Lua 表副本模拟读取。
- `median_ms` 是单次操作的 CPU 时间。开启 Lua 调试库时会在计时结束后单独估算虚拟机指令数，统计不含 C 函数内部工作。流量采样和终端计数只测量内存中的连接表扫描，历史更新包含追加、过期和 JSON 编码。
- 基准取预热后 7 轮的中位数。Lua 使用模拟的连接表、时钟、文件与 ubus 服务，浏览器只计同步脚本和 DOM 操作。实际设备的网络延迟、渲染与路由器负载需要另行测量。
- 在支持非特权用户和网络命名空间的 Linux 上，可运行 `python3 tests/stun_netns.py`。该测试使用 `unshare`、`cc`、`ip`、`nft` 和 `iptables`，在独立网络中模拟 STUN 回复。安装 Lua 5.1 和 `nixio` 后，可设置 `MAOFAN_NIXIO=1` 一并验证 Lua 探测与残留规则清理。
- 推送 `v*` 标签或手动触发 [build-release.yml](.github/workflows/build-release.yml) 时，GitHub Actions 会自动执行全量测试、通过 Zig 交叉编译各架构静态 `maofan-stun` 并构建 3 个 `*_all.ipk`，将 `.ipk` 与 `maofan-stun-linux-*` 发布至 GitHub Releases。

---

## 许可证、上游归属与声明

- 本项目遵循 [Apache License 2.0](LICENSE) 开源许可协议。
- **上游致谢**：派生自 [huladabang/luci-theme-maofan](https://github.com/huladabang/luci-theme-maofan)，保留原始 Apache-2.0 许可与全部上游版权归属。
- **第三方组件**：包含 OpenWrt 官方 `luci-theme-bootstrap` 兼容样式与模板（Apache-2.0）、Chart.js v4.4.7（MIT）与 Driver.js v1.14.0（MIT），完整声明见 [NOTICE](NOTICE)。
- **免责声明**：本仓库为 `nichijoux` 维护的非官方社区派生分支，与上游作者、`mao.fan`、OpenWrt 或 ImmortalWrt 官方无隶属或背书关系。
