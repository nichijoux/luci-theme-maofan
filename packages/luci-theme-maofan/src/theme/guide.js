function mountThemeGuide() {
	const trigger = document.getElementById('mf-guide-trigger');
	if (!trigger) return;
	const mobileMenu = document.getElementById('mf-mobile-menu');
	const mobileGuide = document.getElementById('mf-mobile-guide');
	const menuToggle = document.getElementById('mf-menu-toggle');
	const base = trigger.getAttribute('data-media').replace(/\/$/, '') + '/vendor/';
	let assets, tour;

	function loadGuide() {
		if (assets) return assets;
		const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${base}driver-1.14.0.css` });
		const js = Object.assign(document.createElement('script'), { src: `${base}driver-1.14.0.iife.js` });
		assets = Promise.all([css, js].map(node => new Promise((resolve, reject) => {
			node.onload = resolve; node.onerror = reject; document.head.appendChild(node);
		}))).then(() => {
			if (typeof window.driver?.js?.driver !== 'function') throw new Error('Driver.js did not load');
			return window.driver.js.driver;
		}).catch(err => { css.remove(); js.remove(); assets = null; throw err; });
		return assets;
	}

	const isVisible = el => {
		if (!el || !el.getClientRects().length) return false;
		const s = window.getComputedStyle?.(el);
		return !s || (s.display !== 'none' && s.visibility !== 'hidden');
	};
	const visibleEl = selector => {
		if (!selector) return null;
		try { return [...document.querySelectorAll(selector)].find(isVisible) || null; } catch { return null; }
	};
	function navTarget(route, label) {
		const target = [...document.querySelectorAll('#topmenu a[data-mf-nav]')].find(a =>
			(route && String(a.getAttribute('href') || '').toLowerCase().includes(route))
			|| (label && (a.textContent || '').replace(/\s+/g, ' ').trim() === label));
		if (target) {
			const branchLink = target.closest('#topmenu > li')?.querySelector(':scope > a[data-mf-nav]');
			if (isVisible(branchLink)) return branchLink;
			if (isVisible(target)) return target;
		}
		return visibleEl('#topmenu > li > a, #mf-menu-toggle');
	}
	const step = (title, description, selector, fallback) => ({
		element: (visibleEl(selector) || fallback?.() || visibleEl('#mf-menu-toggle, #mf-guide-trigger')) || undefined,
		popover: { title, description }
	});

	function stepsForPage() {
		const hasSettings = !!document.getElementById('mf-settings-trigger');
		const items = [step('找到要管理的页面',
			'点击一级菜单展开对应功能。「状态」用来查看运行数据，「网络」管理接口、无线和防火墙，「系统」提供设备管理，已安装的插件通常出现在「服务」中。',
			window.matchMedia('(max-width: 800px)').matches ? '#mf-menu-toggle' : '#topmenu > li > a')];
		if (hasSettings) {
			items.push(step('从主页检查网络',
				'点击「主页」可查看 WAN 地址、网口状态、实时流量和在线设备。点开设备可查看详情、历史速率或配置静态地址。',
				'.mf-dashboard .mf-top', () => visibleEl('#mf-settings-trigger')));
		}
		return items.concat([
			step('设置接口与 Wi-Fi',
				'在「网络 → 接口」查看连接协议、运行时间、收发流量和 IP 地址，点击「编辑」可配置接口。在「网络 → 无线」可修改 Wi-Fi 名称和密码。修改前先确认当前管理连接使用的接口。',
				'.mf-interface-status, body[data-page="admin-network-wireless"] #maincontent h2', () => navTarget('/admin/network/', '网络')),
			step('查找防火墙规则',
				'在「状态 → 防火墙」用表名、目标动作和搜索框筛选规则，点击表或链的标题展开详情。需要添加或修改规则时，打开「网络 → 防火墙」。',
				'body[data-page^="admin-status-iptables"] input[type="search"], body[data-page^="admin-status-nftables"] input[type="search"]',
				() => navTarget('/admin/status/', '状态')),
			step('保存、应用或撤销',
				'「保存」会记录待应用的更改。「保存并应用」才会将配置应用到路由器。提交前可以通过未应用更改提示检查内容，也可以使用页面的「重置」放弃当前修改。',
				'.cbi-page-actions .cbi-button-apply, .cbi-page-actions',
				() => visibleEl('#topmenu > li.mf-current > a, #topmenu > li.mf-current-branch > a, #topmenu > li > a') || visibleEl('#mf-menu-toggle')),
			step('管理路由器',
				'到「系统 → 管理权」修改登录密码，到「系统 → 备份/升级」导出配置或更新固件。「状态」中的路由表和系统进程可辅助排查连接和资源占用。',
				'body[data-page^="admin-system"] #maincontent h2', () => navTarget('/admin/system/', '系统')),
			step('调整界面外观', hasSettings
				? '用外观切换按钮选择浅色、跟随系统或深色。点击齿轮可以设置导航位置、主页背景和仪表盘选项。随时从「使用引导」重看。'
				: '用外观切换按钮选择浅色、跟随系统或深色。随时从「使用引导」重看。',
				'.mf-mode-switch', () => visibleEl('#mf-guide-trigger'))
		]);
	}

	function startGuide(ev) {
		const control = ev.currentTarget;
		if (control.getAttribute('aria-busy') === 'true' || tour?.isActive()) return;
		control.setAttribute('aria-busy', 'true');
		loadGuide().then(createDriver => {
			if (control === mobileGuide && mobileMenu.open) document.getElementById('mf-mobile-menu-close').click();
			tour = createDriver({
				animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
				disableActiveInteraction: true, showProgress: true, progressText: '{{current}} / {{total}}',
				prevBtnText: '上一步', nextBtnText: '下一步', doneBtnText: '完成', closeBtnLabel: '关闭引导',
				popoverClass: 'mf-guide-popover', steps: stepsForPage(),
				onDestroyed() {
					let back = control === mobileGuide ? menuToggle : trigger;
					if (!back.getClientRects().length) back = control === mobileGuide ? trigger : menuToggle;
					back.focus({ preventScroll: true });
				}
			});
			tour.drive();
		}).catch(() => window.alert('使用引导加载失败，请重新点击「使用引导」。'))
			.finally(() => control.removeAttribute('aria-busy'));
	}

	trigger.disabled = false;
	trigger.addEventListener('click', startGuide);
	if (mobileMenu && mobileGuide && typeof mobileMenu.showModal === 'function') {
		mobileGuide.disabled = false;
		mobileGuide.addEventListener('click', startGuide);
	} else trigger.setAttribute('data-mobile-fallback', '1');
}
