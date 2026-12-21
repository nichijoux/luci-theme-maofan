# MaoFan 页面与交互

家中网络出现异常时，使用者想知道哪些设备受影响、带宽被谁占用。管理者还需要确认哪一项配置导致了问题，以及更改是否已经生效。主页负责判断，详情页负责定位，配置页保留 LuCI 原有的提交和校验流程。

| 使用场景 | 页面与操作 | 小屏处理 |
| --- | --- | --- |
| 进入路由器 | 登录页提示大写锁定，提交后显示进度。全局搜索支持 Ctrl / ⌘ + K。 | 顶栏保留搜索，打开时收起菜单。 |
| 判断网络状态 | 主页把上下行数值放在同色曲线上方，切换今日和近七天时同步换成流量总量。 | 先展示速率、连接和客户端，再展示上网信息和硬件。 |
| 找到设备 | 客户端按速率或总量排序，再点设备查看详情。第三次点列名可恢复默认顺序。 | 每台设备分两行，保留名称、地址、接入方式和主要数值。 |
| 排查连接 | 选择设备筛选，点目标或连线进入明细。图表与列表共用查询条件。 | 默认同时显示两端，详细视图可左右滚动。 |
| 检查系统 | 概览并排展示系统参数与资源占用。日志的关键词可与告警级别叠加，只复制当前结果。 | 列表操作按内容收窄，删除保留文字和颜色提示。 |
| 配置网络 | 每个接口单独成卡，接收与发送沿用主页配色。防火墙区域颜色继续来自 LuCI。 | 逐卡纵排，地址允许换行。 |
| 诊断网络 | 地址和对应命令放在一起，保留 IPv4 与 IPv6 选择。 | 紧凑排列三组操作，首屏可见诊断结果。 |
| 修改配置 | 简短字段可并排，列表与日志占整行。长选项支持搜索，校验失败可定位错误。 | 编辑后保存栏吸底，浏览时留在页尾。 |
| 维护系统 | 计划任务使用同一个原生文本框，删除后可在下一次列表修改前撤销。安装前可逐个核对或移除软件包。 | 文件名保留版本和扩展名。 |

## 加载与长列表

点击菜单立即发起跳转，侧栏和顶栏保持原位。请求超过 180 毫秒时显示进度线。脚本页面沿用 LuCI 的加载区，服务端表单等待超过 320 毫秒时才预览目标页的骨架。骨架按导航、提示、页签和页脚之间的可用高度排布。空间不足时减少行数，保留主要内容和操作的位置。局部刷新只替换对应区块，减少动态效果时停用扫光。

实时连接的筛选与分页在浏览器内完成。桌面每页 20 条，手机每页 8 条。LuCI 刷新数据后保留查询条件和页码，记录减少时自动退回到有效的最后一页。

## 设计参考

下表记录每个案例对本主题的一项具体启发。奖项链接指向对应年度的获奖及入围作品，eero 链接指向产品设计。

| 参考 | 在 MaoFan 中的取舍 |
| --- | --- |
| [Flighty](https://developer.apple.com/design/awards/2023/) | 把最关心的当前状态放在设备名称旁，详情按需展开。 |
| [Slopes](https://developer.apple.com/design/awards/2022/) | 保留趋势的时间坐标，支持按时间查看单个采样。 |
| [CARROT Weather](https://developer.apple.com/design/awards/2021/) | 数值、单位、短标签各有层级，省去重复说明。 |
| [Crouton](https://developer.apple.com/design/awards/2024/) | 让任务编辑按照频率、时间预览、命令的顺序展开。 |
| [Gentler Streak](https://developer.apple.com/design/awards/2024/) | 同屏区分实时速率与周期累计，避免把两者放在同一量纲里比较。 |
| [oko](https://developer.apple.com/design/awards/2024/) | 状态同时提供文字、符号和颜色，键盘用户能定位具体出错项。 |
| [CapWords](https://developer.apple.com/design/awards/2025/) | 用轻微回弹和短过渡确认选择，系统启用减少动态效果时关闭非必要动画。 |
| [UniFi Network](https://help.ui.com/hc/en-us/articles/32201256219799-Traffic-Flows-and-Traffic-Logging-in-UniFi-Network) | 从流量关系直接进入有筛选条件的连接列表。 |
| [Firewalla](https://help.firewalla.com/hc/en-us/articles/115004304054-Device-Management/) | 设备详情集中呈现流量、连接和静态地址入口。 |
| [eero](https://www.red-dot.org/project/eero-25077/) | 用有限的强调色突出网络状态，收敛重复的控件外框。 |
| [Linear](https://linear.app/docs/filters) | 筛选条件可组合、可重置，收起时保留生效数量。 |
| [Grafana](https://grafana.com/docs/grafana/latest/visualizations/dashboards/use-dashboards/) | 图例可控制曲线，时间范围与相应数据放在一起。 |

## 实现边界

主题和仪表盘通过 CSS 自定义属性共享颜色、卡片间距、圆角、按钮尺寸和动效。仪表盘保留独立使用时的默认值。主题利用已有的 DOM 变更通知增强原生控件，不接管路由器的配置写入。连接弹窗和独立页面共用 `connections_ui.js`，各自管理请求、刷新和返回位置。

适配时对照了 LuCI 21.02 的 [表单](https://github.com/openwrt/luci/blob/openwrt-21.02/modules/luci-base/htdocs/luci-static/resources/form.js)、[网络接口](https://github.com/openwrt/luci/blob/openwrt-21.02/modules/luci-mod-network/htdocs/luci-static/resources/view/network/interfaces.js)、[无线](https://github.com/openwrt/luci/blob/openwrt-21.02/modules/luci-mod-network/htdocs/luci-static/resources/view/network/wireless.js)、[网络诊断](https://github.com/openwrt/luci/blob/openwrt-21.02/modules/luci-mod-network/htdocs/luci-static/resources/view/network/diagnostics.js)和[软件包](https://github.com/openwrt/luci/blob/openwrt-21.02/applications/luci-app-opkg/htdocs/luci-static/resources/view/opkg.js)视图。第三方插件使用自己的表格、控件或内嵌网页时，实际布局取决于插件标记。
