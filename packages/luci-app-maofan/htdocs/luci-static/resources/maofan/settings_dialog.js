'use strict';
'require baseclass';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

function create(root, saveSettings, helpers, onSaved) {
	var openState = false;
	var saving = false;
	var previousFocus = null;
	var initialSnapshot = null;
	var backdrop = el('div', 'mf-overlay-backdrop mf-modal-backdrop');
	backdrop.style.display = 'none';
	var modal = el('div', 'mf-modal mf-update-modal mf-set-modal');
	modal.setAttribute('role', 'dialog');
	modal.setAttribute('aria-modal', 'true');
	modal.setAttribute('aria-label', 'MaoFan 主题与仪表盘设置');

	var closeBtn = el('button', 'mf-icon-btn');
	closeBtn.type = 'button';
	closeBtn.setAttribute('aria-label', '关闭');
	closeBtn.appendChild(helpers.icon('close', 'mf-ico'));
	var head = add(el('div', 'mf-modal-head'), [
		add(el('div', 'mf-modal-title-wrap'), [
			helpers.icon('settings', 'mf-ico'),
			el('h3', '', 'MaoFan 主题与仪表盘设置')
		]),
		closeBtn
	]);

	var wanSelect = helpers.createSelect({
		className: 'mf-set-select',
		ariaLabel: '监控上联接口'
	});
	var wanCustomInput = el('input', 'mf-set-input mf-set-sub-input');
	wanCustomInput.type = 'text';
	wanCustomInput.placeholder = '例如：wan1,wan2 或 eth0 对应接口名';
	wanCustomInput.style.display = 'none';
	var wanHint = el('p', 'mf-set-hint', '自动识别单/多 WAN，旁路由自动回退到 LAN，也可手动指定接口。');

	wanSelect.onchange = function() {
		wanCustomInput.style.display = wanSelect.value === '__custom__' ? '' : 'none';
	};

	var navSelect = helpers.createSelect({
		className: 'mf-set-select',
		ariaLabel: '导航栏位置',
		options: [
			['side', '左侧边栏（默认，支持 68px 折叠图标栏）'],
			['top', '顶部导航栏（桌面端横排菜单，正文全宽展示）']
		]
	});

	var tempSelect = helpers.createSelect({
		className: 'mf-set-select',
		ariaLabel: '温度显示方式',
		options: [
			['grid', '双列并排（默认，紧凑单行）'],
			['stack', '纵向对齐（与 CPU / 内存 / 存储等宽对齐）']
		]
	});

	var brandInput = el('input', 'mf-set-input');
	brandInput.type = 'text';
	brandInput.maxLength = 48;
	brandInput.placeholder = '留空自动读取系统固件名（如 OpenWrt / ImmortalWrt）';

	var wallpaperOptions = [
		['bing', '必应每日 4K 风景（默认，自动回退 1080P）'],
		['local', '本地目录轮播（/www/luci-static/maofan/background/）'],
		['gradient', '内置纯流体渐变（零网络请求）']
	];
	var wpSelect = helpers.createSelect({
		className: 'mf-set-select',
		ariaLabel: '登录页壁纸模式'
	});

	var updCheck = document.createElement('input');
	updCheck.type = 'checkbox';
	updCheck.className = 'mf-set-checkbox';
	var updLabel = add(el('label', 'mf-set-check-row'), [
		updCheck,
		el('span', '', '开启静默版本更新提醒（每 24 小时检查一次）')
	]);

	var checkingUpdate = false;
	var verLabel = el('span', 'mf-set-ver-text', helpers.version ? ('当前版本 v' + helpers.version) : 'GitHub 最新发布版本');
	var checkUpdBtn = el('button', 'mf-btn mf-btn-xs', '检查更新');
	checkUpdBtn.type = 'button';
	var updBar = add(el('div', 'mf-set-update-bar'), [verLabel, checkUpdBtn]);
	var updStatusEl = el('div', 'mf-set-update-status');
	updStatusEl.style.display = 'none';
	if (typeof helpers.checkUpdate !== 'function')
		updBar.style.display = 'none';

	function renderUpdateStatus(result) {
		if (!result) {
			updStatusEl.style.display = 'none';
			return;
		}
		var cls = 'mf-set-update-status ';
		var textNode;
		var actions = [];
		if (result.status === 'update') {
			cls += 'is-info';
			var dateNote = (result.info && result.info.date) ? ('（' + result.info.date + '）') : '';
			textNode = el('span', '', '发现新版本 v' + result.latest + dateNote);
			if (typeof helpers.startUpdate === 'function') {
				var autoBtn = el('button', 'mf-set-update-link', '自动更新');
				autoBtn.type = 'button';
				autoBtn.onclick = function() {
					close();
					helpers.startUpdate();
				};
				actions.push(autoBtn);
			}
			if (typeof helpers.openUpdate === 'function') {
				var detailBtn = el('button', 'mf-set-update-link', '查看说明');
				detailBtn.type = 'button';
				detailBtn.onclick = function() {
					close();
					helpers.openUpdate();
				};
				actions.push(detailBtn);
			}
			if (result.releaseUrl) {
				var relLink = el('a', 'mf-set-update-link', '前往发布页 ↗');
				relLink.href = result.releaseUrl;
				relLink.target = '_blank';
				relLink.rel = 'noreferrer';
				actions.push(relLink);
			}
		} else if (result.status === 'latest') {
			cls += 'is-ok';
			var verStr = result.latest || result.current || helpers.version || '';
			textNode = el('span', '', '当前已是最新版本' + (verStr ? ('（v' + verStr + '）') : ''));
			if (result.releaseUrl) {
				var latestLink = el('a', 'mf-set-update-link', '发布页 ↗');
				latestLink.href = result.releaseUrl;
				latestLink.target = '_blank';
				latestLink.rel = 'noreferrer';
				actions.push(latestLink);
			}
		} else {
			cls += 'is-err';
			textNode = el('span', '', '检查失败：' + (result.message || '网络异常'));
			if (result.releaseUrl) {
				var errLink = el('a', 'mf-set-update-link', '手动查看 ↗');
				errLink.href = result.releaseUrl;
				errLink.target = '_blank';
				errLink.rel = 'noreferrer';
				actions.push(errLink);
			}
		}
		updStatusEl.className = cls;
		var nodes = [textNode];
		if (actions.length)
			nodes.push(add(el('span', 'mf-set-update-actions'), actions));
		if (typeof updStatusEl.replaceChildren === 'function')
			updStatusEl.replaceChildren.apply(updStatusEl, nodes);
		else {
			updStatusEl.children = [];
			add(updStatusEl, nodes);
		}
		updStatusEl.style.display = '';
	}

	checkUpdBtn.onclick = async function() {
		if (checkingUpdate || typeof helpers.checkUpdate !== 'function')
			return;
		checkingUpdate = true;
		checkUpdBtn.disabled = true;
		setText(checkUpdBtn, '检查中…');
		updStatusEl.className = 'mf-set-update-status is-muted';
		setText(updStatusEl, '正在向 GitHub 查询最新版本…');
		updStatusEl.style.display = '';
		try {
			var res = await helpers.checkUpdate();
			renderUpdateStatus(res);
		} catch (e) {
			renderUpdateStatus({ status: 'error', message: (e && e.message) || '网络异常' });
		} finally {
			checkingUpdate = false;
			checkUpdBtn.disabled = false;
			setText(checkUpdBtn, '检查更新');
		}
	};

	var ouiCheck = document.createElement('input');
	ouiCheck.type = 'checkbox';
	ouiCheck.className = 'mf-set-checkbox';
	var ouiLabel = add(el('label', 'mf-set-check-row'), [
		ouiCheck,
		el('span', '', '使用系统 OUI 品牌图标（手动选择的图标优先）')
	]);
	var ouiHint = el('p', 'mf-set-hint', '仅使用固件已有的本地资源。品牌仅供参考，未命中时使用内置图标。');

	var msgEl = el('div', 'mf-set-msg', '');
	msgEl.style.display = 'none';

	function makeField(title, nodes) {
		var f = el('div', 'mf-set-field');
		f.appendChild(el('label', 'mf-set-label', title));
		nodes.forEach(function(n) { f.appendChild(n); });
		return f;
	}

	function makeSection(title, fields) {
		var sec = el('div', 'mf-set-section');
		sec.appendChild(el('div', 'mf-set-section-title', title));
		fields.forEach(function(f) { sec.appendChild(f); });
		return sec;
	}

	var body = add(el('div', 'mf-upd-body mf-set-body'), [
		makeSection('外观与布局', [
			makeField('导航栏位置', [navSelect.el]),
			makeField('温度显示方式', [tempSelect.el]),
			makeField('自定义品牌标题', [brandInput]),
			makeField('登录页壁纸模式', [wpSelect.el])
		]),
		makeSection('网络与识别', [
			makeField('监控上联接口', [wanSelect.el, wanCustomInput, wanHint]),
			makeField('设备图标', [ouiLabel, ouiHint])
		]),
		makeSection('版本与更新', [
			add(el('div', 'mf-set-field'), [updBar, updStatusEl, updLabel])
		]),
		msgEl
	]);

	var dirtyPill = el('span', 'mf-set-dirty-pill', '');
	dirtyPill.style.display = 'none';
	var cancelBtn = el('button', 'mf-btn mf-btn-sm', '取消');
	cancelBtn.type = 'button';
	var saveBtn = el('button', 'mf-btn mf-btn-sm mf-primary', '保存并应用');
	saveBtn.type = 'button';
	var foot = add(el('div', 'mf-upd-foot mf-set-foot'), [
		dirtyPill,
		add(el('div', 'mf-set-foot-actions'), [cancelBtn, saveBtn])
	]);

	add(modal, [head, body, foot]);
	backdrop.appendChild(modal);
	root.appendChild(backdrop);

	function currentFormState() {
		var wanVal = wanSelect.value === '__custom__'
			? String(wanCustomInput.value || '').trim()
			: wanSelect.value;
		if (!wanVal)
			wanVal = 'auto';
		return {
			wan: wanVal,
			nav_layout: navSelect.value === 'top' ? 'top' : 'side',
			temp_layout: tempSelect.value === 'stack' ? 'stack' : 'grid',
			brand_title: String(brandInput.value || '').trim(),
			wallpaper_mode: wpSelect.value || 'bing',
			update_check: !!updCheck.checked,
			oui_icons: !!ouiCheck.checked
		};
	}

	function updateDirtyState() {
		if (!initialSnapshot) {
			dirtyPill.style.display = 'none';
			return;
		}
		var cur = currentFormState();
		var changed = 0;
		Object.keys(initialSnapshot).forEach(function(k) {
			if (cur[k] !== initialSnapshot[k])
				changed++;
		});
		if (changed > 0) {
			setText(dirtyPill, changed + ' 项待应用更改');
			dirtyPill.style.display = '';
		} else {
			dirtyPill.style.display = 'none';
		}
	}

	var prevWanChange = wanSelect.onchange;
	wanSelect.onchange = function() {
		if (prevWanChange) prevWanChange();
		updateDirtyState();
	};
	navSelect.onchange = updateDirtyState;
	tempSelect.onchange = updateDirtyState;
	wpSelect.onchange = updateDirtyState;
	[wanCustomInput, brandInput, updCheck, ouiCheck].forEach(function(ctrl) {
		if (ctrl && typeof ctrl.addEventListener === 'function') {
			ctrl.addEventListener('input', updateDirtyState);
			ctrl.addEventListener('change', updateDirtyState);
		}
	});

	if (typeof modal.addEventListener === 'function') {
		modal.addEventListener('keydown', function(ev) {
			if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
				ev.preventDefault();
				saveBtn.onclick();
				return;
			}
			if (ev.key === 'Tab' && typeof modal.querySelectorAll === 'function') {
				var focusable = Array.from(modal.querySelectorAll('button,a[href],input,select,[tabindex="0"]')).filter(function(n) {
					return !n.disabled && n.style.display !== 'none' && (!n.getClientRects || n.getClientRects().length);
				});
				if (focusable.length) {
					var firstEl = focusable[0];
					var lastEl = focusable[focusable.length - 1];
					if (ev.shiftKey && document.activeElement === firstEl) {
						ev.preventDefault();
						lastEl.focus();
					} else if (!ev.shiftKey && document.activeElement === lastEl) {
						ev.preventDefault();
						firstEl.focus();
					}
				}
			}
		});
	}

	function close() {
		if (!openState)
			return;
		openState = false;
		helpers.closeSelects();
		helpers.unlockScroll();
		backdrop.classList.remove('is-open');
		setTimeout(function() {
			if (!openState)
				backdrop.style.display = 'none';
		}, 180);
		if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
			try { previousFocus.focus({ preventScroll: true }); } catch (e) {}
		}
		previousFocus = null;
	}

	function populateWanOptions(curWan, ifaces) {
		var optsList = [];
		var known = {};
		function addOpt(val, label) {
			if (known[val])
				return;
			known[val] = true;
			optsList.push([val, label]);
		}
		addOpt('auto', '自动识别（推荐：支持单/多 WAN 与旁路由）');
		(ifaces || []).forEach(function(it) {
			if (!it || !it.name)
				return;
			var meta = [];
			if (it.proto) meta.push(helpers.formatWanProto(it.proto));
			meta.push(it.up ? '在线' : '未连接');
			var suffix = it.name === 'lan' ? '（旁路由模式 · ' + meta.join(' / ') + '）' : ('（' + meta.join(' / ') + '）');
			addOpt(it.name, it.name + ' ' + suffix);
		});
		addOpt('lan', 'lan（强制旁路由模式）');
		addOpt('__custom__', '自定义多接口列表（如 wan1,wan2）…');

		var val = String(curWan || 'auto').trim() || 'auto';
		if (known[val] && val !== '__custom__') {
			wanSelect.setOptions(optsList, val);
			wanCustomInput.value = '';
			wanCustomInput.style.display = 'none';
		} else {
			wanSelect.setOptions(optsList, '__custom__');
			wanCustomInput.value = val;
			wanCustomInput.style.display = '';
		}
	}

	function setMsg(text, isErr) {
		if (!text) {
			msgEl.style.display = 'none';
			return;
		}
		msgEl.className = 'mf-set-msg ' + (isErr ? 'is-err' : 'is-ok');
		setText(msgEl, text);
		msgEl.style.display = '';
	}

	closeBtn.onclick = close;
	cancelBtn.onclick = close;
	dom.dismissOnBackdrop(backdrop, modal, close);

	saveBtn.onclick = async function() {
		if (saving || !saveSettings)
			return;
		var wanVal = wanSelect.value === '__custom__'
			? String(wanCustomInput.value || '').trim()
			: wanSelect.value;
		if (!wanVal)
			wanVal = 'auto';
		saving = true;
		saveBtn.disabled = true;
		setText(saveBtn, '保存中…');
		setMsg('', false);
		try {
			var res = await saveSettings({
				wan: wanVal,
				nav_layout: navSelect.value === 'top' ? 'top' : 'side',
				temp_layout: tempSelect.value === 'stack' ? 'stack' : 'grid',
				brand_title: String(brandInput.value || '').trim(),
				wallpaper_mode: wpSelect.value || 'bing',
				update_check: !!updCheck.checked,
				oui_icons: !!ouiCheck.checked
			});
			if (!res || res.ok !== true)
				throw Error((res && res.error) || '未收到有效的保存结果');
			onSaved(res.settings);
			initialSnapshot = currentFormState();
			updateDirtyState();
			setMsg('已保存并生效' + (res.restarted ? '，正在重新采集上联数据…' : ''), false);
			setTimeout(close, 700);
		} catch (e) {
			setMsg('保存失败：' + (e.message || e), true);
		} finally {
			saving = false;
			saveBtn.disabled = false;
			setText(saveBtn, '保存并应用');
		}
	};

	return {
		open: function(st) {
			st = st || {};
			populateWanOptions(st.wan || 'auto', st.interfaces || []);
			navSelect.value = st.nav_layout === 'top' ? 'top' : 'side';
			tempSelect.value = st.temp_layout === 'stack' ? 'stack' : 'grid';
			brandInput.value = st.brand_title || '';
			var wm = st.wallpaper_mode;
			var options = wallpaperOptions;
			if (wm === 'custom')
				options = options.concat([['custom', '自定义地址（沿用当前配置）']]);
			if (!options.some(function(option) { return option[0] === wm; }))
				wm = 'bing';
			wpSelect.setOptions(options, wm);
			updCheck.checked = st.update_check !== false;
			ouiCheck.checked = st.oui_icons === true;
			initialSnapshot = currentFormState();
			updateDirtyState();
			renderUpdateStatus(null);
			setMsg('', false);
			if (!openState) {
				previousFocus = typeof document !== 'undefined' ? document.activeElement : null;
				openState = true;
				helpers.lockScroll();
			}
			backdrop.style.display = 'flex';
			requestAnimationFrame(function() {
				if (!openState) return;
				backdrop.classList.add('is-open');
				if (typeof closeBtn.focus === 'function')
					closeBtn.focus({ preventScroll: true });
			});
		},
		close: close,
		isOpen: function() { return openState; }
	};
}

return baseclass.extend({ create: create });
