function mountThemeGuide() {
	var trigger = document.getElementById('mf-guide-trigger');
	if (!trigger)
		return;
	var mobileMenu = document.getElementById('mf-mobile-menu');
	var mobileGuide = document.getElementById('mf-mobile-guide');
	var menuToggle = document.getElementById('mf-menu-toggle');
	var base = trigger.getAttribute('data-media').replace(/\/$/, '') + '/vendor/';
	var assets;
	var tour;

	function loadGuide() {
		if (assets)
			return assets;
		var stylesheet = document.createElement('link');
		stylesheet.rel = 'stylesheet';
		stylesheet.href = base + 'driver-1.14.0.css';
		var script = document.createElement('script');
		script.src = base + 'driver-1.14.0.iife.js';
		assets = Promise.all([stylesheet, script].map(function(asset) {
			return new Promise(function(resolve, reject) {
				asset.onload = resolve;
				asset.onerror = reject;
				document.head.appendChild(asset);
			});
		})).then(function() {
			if (!window.driver || !window.driver.js || typeof window.driver.js.driver !== 'function')
				throw new Error('Driver.js did not load');
			return window.driver.js.driver;
		}).catch(function(error) {
			stylesheet.remove();
			script.remove();
			assets = null;
			throw error;
		});
		return assets;
	}

	function isVisible(element) {
		if (!element || !element.getClientRects().length)
			return false;
		var style = window.getComputedStyle ? window.getComputedStyle(element) : null;
		return !style || (style.display !== 'none' && style.visibility !== 'hidden');
	}

	function visibleElement(selector) {
		if (!selector)
			return null;
		var candidates;
		try {
			candidates = document.querySelectorAll(selector);
		} catch (error) {
			return null;
		}
		for (var i = 0; i < candidates.length; i++) {
			if (isVisible(candidates[i]))
				return candidates[i];
		}
		return null;
	}

	function navigationTarget(route, label) {
		var links = document.querySelectorAll('#topmenu a[data-mf-nav]');
		var target = null;
		for (var i = 0; i < links.length; i++) {
			var href = String(links[i].getAttribute('href') || '').toLowerCase();
			var text = (links[i].textContent || '').replace(/\s+/g, ' ').trim();
			if ((route && href.indexOf(route) !== -1) || (label && text === label)) {
				target = links[i];
				break;
			}
		}
		if (target) {
			var branch = target.closest('#topmenu > li');
			var branchLink = branch && branch.querySelector(':scope > a[data-mf-nav]');
			if (isVisible(branchLink))
				return branchLink;
			if (isVisible(target))
				return target;
		}
		return visibleElement('#topmenu > li > a, #mf-menu-toggle');
	}

	function currentNavigationTarget() {
		return visibleElement('#topmenu > li.mf-current > a, #topmenu > li.mf-current-branch > a, #topmenu > li > a')
			|| visibleElement('#mf-menu-toggle');
	}

	function step(title, description, selector, fallback) {
		var target = visibleElement(selector);
		if (!target && typeof fallback === 'function')
			target = fallback();
		if (!target)
			target = visibleElement('#mf-menu-toggle, #mf-guide-trigger');
		return {
			element: target || undefined,
			popover: { title: title, description: description }
		};
	}

	function stepsForPage() {
		var mobile = window.matchMedia('(max-width: 800px)').matches;
		var items = [step('找到要管理的页面',
			'点击一级菜单展开对应功能。「状态」用来查看运行数据，「网络」管理接口、无线和防火墙，「系统」提供设备管理，已安装的插件通常出现在「服务」中。',
			mobile ? '#mf-menu-toggle' : '#topmenu > li > a')];
		if (document.getElementById('mf-settings-trigger')) {
			items.push(step('从主页检查网络',
				'点击「主页」可查看 WAN 地址、网口状态、实时流量和在线设备。点开设备可查看详情、历史速率或配置静态地址。',
				'.mf-dashboard .mf-top', function() { return visibleElement('#mf-settings-trigger'); }));
		}
		items.push(step('设置接口与 Wi-Fi',
			'在「网络 → 接口」查看连接协议、运行时间、收发流量和 IP 地址，点击「编辑」可配置接口。在「网络 → 无线」可修改 Wi-Fi 名称和密码。修改前先确认当前管理连接使用的接口。',
			'.mf-interface-status, body[data-page="admin-network-wireless"] #maincontent h2',
			function() { return navigationTarget('/admin/network/', '网络'); }));
		items.push(step('查找防火墙规则',
			'在「状态 → 防火墙」用表名、目标动作和搜索框筛选规则，点击表或链的标题展开详情。需要添加或修改规则时，打开「网络 → 防火墙」。',
			'body[data-page^="admin-status-iptables"] input[type="search"], body[data-page^="admin-status-nftables"] input[type="search"]',
			function() { return navigationTarget('/admin/status/', '状态'); }));
		items.push(step('保存、应用或撤销',
			'「保存」会记录待应用的更改。「保存并应用」才会将配置应用到路由器。提交前可以通过未应用更改提示检查内容，也可以使用页面的「重置」放弃当前修改。',
			'.cbi-page-actions .cbi-button-apply, .cbi-page-actions', currentNavigationTarget));
		items.push(step('管理路由器',
			'到「系统 → 管理权」修改登录密码，到「系统 → 备份/升级」导出配置或更新固件。「状态」中的路由表和系统进程可辅助排查连接和资源占用。',
			'body[data-page^="admin-system"] #maincontent h2',
			function() { return navigationTarget('/admin/system/', '系统'); }));
		items.push(step('调整界面外观', document.getElementById('mf-settings-trigger')
			? '用外观切换按钮选择浅色、跟随系统或深色。点击齿轮可以设置导航位置、主页背景和仪表盘选项。随时从「使用引导」重看。'
			: '用外观切换按钮选择浅色、跟随系统或深色。随时从「使用引导」重看。', '.mf-mode-switch',
			function() { return visibleElement('#mf-guide-trigger'); }));
		return items;
	}

	function startGuide(event) {
		var control = event.currentTarget;
		if (control.getAttribute('aria-busy') === 'true' || (tour && tour.isActive()))
			return;
		control.setAttribute('aria-busy', 'true');
		loadGuide().then(function(createDriver) {
			if (control === mobileGuide && mobileMenu.open)
				document.getElementById('mf-mobile-menu-close').click();
			tour = createDriver({
				animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
				disableActiveInteraction: true,
				showProgress: true,
				progressText: '{{current}} / {{total}}',
				prevBtnText: '上一步',
				nextBtnText: '下一步',
				doneBtnText: '完成',
				closeBtnLabel: '关闭引导',
				popoverClass: 'mf-guide-popover',
				steps: stepsForPage(),
				onDestroyed: function() {
					var returnFocus = control === mobileGuide ? menuToggle : trigger;
					if (!returnFocus.getClientRects().length)
						returnFocus = control === mobileGuide ? trigger : menuToggle;
					returnFocus.focus({ preventScroll: true });
				}
			});
			tour.drive();
		}).catch(function() {
			window.alert('使用引导加载失败，请重新点击「使用引导」。');
		}).finally(function() {
			control.removeAttribute('aria-busy');
		});
	}

	trigger.disabled = false;
	trigger.addEventListener('click', startGuide);
	if (mobileMenu && mobileGuide && typeof mobileMenu.showModal === 'function') {
		mobileGuide.disabled = false;
		mobileGuide.addEventListener('click', startGuide);
	} else {
		trigger.setAttribute('data-mobile-fallback', '1');
	}
}
