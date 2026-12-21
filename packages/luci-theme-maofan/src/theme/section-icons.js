/* Known LuCI section and setting names use the same outline symbols as the dashboard.
 * Leave unknown plugin labels intact and never replace a control or its text. */
function mountThemeSectionIcons(observe) {
	var page = document.body.dataset.page || '';
	if (/^admin-(dashboard|status-connections_graph)/.test(page))
		return;

	var paths = {
		router: 'M3 13h18v7H3zM7 13V7m10 6V7M7 16.5h.1m3 0h.1M9 5q3-3 6 0',
		cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m14 0h3M2 15h3m14 0h3',
		disk: 'M3 14l3-10h12l3 10v6H3zM3 14h18M7 17h.1m3 0h.1',
		globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
		wifi: 'M2 8q10-9 20 0M5.5 12q6.5-6 13 0M9 16q3-2.5 6 0M12 20h.01',
		clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
		monitor: 'M3 4h18v13H3zM8 21h8m-4-4v4',
		network: 'M9 3h6v6H9zM3 15h6v6H3zM15 15h6v6h-6zM12 9v3M6 15v-3h12v3',
		server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.1M8 17h.1',
		terminal: 'M3 4h18v16H3zM6 9l3 3-3 3m6 0h5',
		log: 'M6 3h12v18H6zM9 8h6M9 12h6m-6 4h3',
		shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM9 12l2 2 4-4',
		chart: 'M4 20v-9m5 9V5m6 15v-7m5 7V3',
		sync: 'M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6',
		sliders: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z',
		pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
		port: 'M4 4h16v14h-5v3H9v-3H4zM8 8v3m4-3v3m4-3v3',
		box: THEME_ICON_PATHS.package
	};
	var headings = [
		[/^(系统|system|路由器|router)$/i, 'router'],
		[/内存|memory|\bram\b/i, 'cpu'],
		[/存储|磁盘|挂载|分区|storage|disk|mount/i, 'disk'],
		[/租约|客户端|已连接|已关联|leases|clients|associated/i, 'monitor'],
		[/无线|wi-?fi|wireless/i, 'wifi'],
		[/流量|带宽|负载|traffic|bandwidth|load/i, 'chart'],
		[/端口|网口|ports?/i, 'port'],
		[/^网络$|^network$|internet|wan/i, 'globe'],
		[/防火墙|规则|区域|密码|登录|firewall|rule|zone|password|access|vpn/i, 'shield'],
		[/时间|计划任务|time|schedule/i, 'clock'],
		[/脚本|启动项|script|startup/i, 'terminal'],
		[/接口|路由|转发|邻居|地址|交换机|重定向|dhcp|vlan|route|interfaces?|forward|neighbors?/i, 'network'],
		[/备份|升级|固件|还原|backup|flash|restore/i, 'box'],
		[/日志|log\b|记录|列表/i, 'log'],
		[/服务|服务器|主机|server|host|dns/i, 'server'],
		[/设置|配置|选项|settings|options|configuration/i, 'sliders']
	];
	/* Use field icons on the built-in forms whose labels have a known meaning. */
	var fields = [
		[/防护|保护|安全|阻止|忽略|限制|重绑定|protection|ignore|filter|rebind/i, 'shield'],
		[/^启用$|启动检查|开关|服务状态|enable|status/i, 'sliders'],
		[/接口|网络|interface|network/i, 'network'],
		[/文件|租约|日志|log\b|file|lease/i, 'log'],
		[/域名|ip 地址|ip 版本|ip version|domain/i, 'globe'],
		[/缓存|cache/i, 'cpu'],
		[/转发|权威|提供商|dns|服务提供|本地服务|authority|provider|local service/i, 'server'],
		[/本地时间|local time|^time$|间隔|interval/i, 'clock'],
		[/主机名|hostname/i, 'router'],
		[/时区|timezone|time zone|语言|language/i, 'globe'],
		[/位置|location/i, 'pin'],
		[/描述|description|日志级别|日志缓冲|log level|buffer/i, 'log'],
		[/端口|port/i, 'port'],
		[/协议|protocol/i, 'network'],
		[/^ntp|服务器|server|\bip\b/i, 'server'],
		[/同步|ntp|sync/i, 'sync'],
		[/主题|theme|界面|design/i, 'monitor']
	];
	var selector = '.cbi-section > h3, .cbi-section > legend, .mf-cron-card-title';
	if (page === 'admin-network-network')
		selector += ', #cbi-network-interface .ifacebox-head';
	if (page === 'admin-status-overview')
		selector += ', .cbi-section > div > h3';
	if (/^admin-(system-system|network-dhcp|services-ddns)$/.test(page))
		selector += ', .cbi-value > .cbi-value-title';

	function decorate(node) {
		if (node.querySelector('svg, img, button') || node.matches('.mf-fw-table-head, :empty'))
			return;
		var field = node.classList.contains('cbi-value-title');
		var text = normalizeText(node.textContent);
		var match = node.classList.contains('ifacebox-head') ? [null, /wan/i.test(text) ? 'globe' : 'network']
			: (field ? fields : headings).find(function(pair) { return pair[0].test(text); });
		if (!match && (!field || !text))
			return;
		var icon = createSvgIcon(paths[match ? match[1] : 'sliders'], {
			viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true',
			'class': 'mf-section-icon', focusable: 'false'
		});
		node.insertBefore(icon, node.firstChild);
	}

	observe(function(root) {
		if (!root || root.nodeType !== 1 || !root.closest('#maincontent, #modal_overlay') ||
			root.closest('.mf-dashboard, .mf-page-skel, .mf-section-icon, .mf-select-menu'))
			return;
		if (root.matches(selector)) decorate(root);
		root.querySelectorAll(selector).forEach(decorate);
	});
}
