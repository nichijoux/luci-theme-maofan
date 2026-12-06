'use strict';
'require baseclass';
'require maofan.dom as dom';

const { el, add, setText } = dom;
const WALLPAPER_OPTIONS = [
	['bing', '必应每日 1080P 风景（默认）'],
	['local', '本地目录轮播（/www/luci-static/maofan/background/）'],
	['gradient', '内置纯流体渐变（零网络请求）']
];

function create(root, saveSettings, helpers, onSaved) {
	let openState = false, saving = false;
	const setShow = (n, on) => { n.style.display = on ? '' : 'none'; };
	const makeBtn = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; if (fn) b.onclick = fn; return b; };
	const makeInput = (cls, ph, max) => { const i = el('input', cls); i.type = 'text'; if (ph) i.placeholder = ph; if (max) i.maxLength = max; return i; };
	const makeCheck = lbl => { const cb = el('input', 'mf-set-checkbox'); cb.type = 'checkbox'; return { cb, row: add(el('label', 'mf-set-check-row'), [cb, el('span', '', lbl)]) }; };
	const makeField = (title, nodes) => add(el('div', 'mf-set-field'), [el('label', 'mf-set-label', title), ...nodes]);

	const backdrop = el('div', 'mf-overlay-backdrop mf-modal-backdrop');
	setShow(backdrop, false);
	const modal = el('div', 'mf-modal mf-update-modal mf-set-modal');
	modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', 'MaoFan 主题与仪表盘设置');

	const closeBtn = makeBtn('mf-icon-btn', null, close);
	closeBtn.setAttribute('aria-label', '关闭');
	closeBtn.appendChild(helpers.icon('close', 'mf-ico'));

	const wanSelect = helpers.createSelect({ className: 'mf-set-select', ariaLabel: '监控上联接口' });
	const wanCustom = makeInput('mf-set-input mf-set-sub-input', '例如：wan1,wan2 或 eth0 对应接口名');
	setShow(wanCustom, false);
	wanSelect.onchange = () => setShow(wanCustom, wanSelect.value === '__custom__');

	const navSelect = helpers.createSelect({ className: 'mf-set-select', ariaLabel: '导航栏位置', options: [['side', '左侧边栏（默认，支持 68px 折叠图标栏）'], ['top', '顶部导航栏（桌面端横排菜单，正文全宽展示）']] });
	const tempSelect = helpers.createSelect({ className: 'mf-set-select', ariaLabel: '温度显示方式', options: [['grid', '双列并排（默认，紧凑单行）'], ['stack', '纵向对齐（与 CPU / 内存 / 存储等宽对齐）']] });
	const brandInput = makeInput('mf-set-input', '留空自动读取系统固件名（如 OpenWrt / ImmortalWrt）', 48);
	const wpSelect = helpers.createSelect({ className: 'mf-set-select', ariaLabel: '登录页壁纸模式' });

	const oui = makeCheck('优先显示系统 OUI 品牌图标'), ouiHint = el('p', 'mf-set-hint');
	const upNames = makeCheck('旁路由模式下自动继承上游设备名称'), upNamesHint = el('p', 'mf-set-hint');
	const upDnsInput = makeInput('mf-set-input mf-set-sub-input', '上游 DHCP / DNS 地址（留空自动探测网关，如 192.168.1.1）', 32);
	upNames.cb.onchange = () => setShow(upDnsInput, upNames.cb.checked);
	const upd = makeCheck('开启静默版本更新提醒（每 24 小时检查一次）');

	const msgEl = el('div', 'mf-set-msg', ''); setShow(msgEl, false);
	const saveBtn = makeBtn('mf-btn mf-btn-sm mf-primary', '保存并应用');
	add(modal, [
		add(el('div', 'mf-modal-head'), [add(el('div', 'mf-modal-title-wrap'), [helpers.icon('settings', 'mf-ico'), el('h3', '', 'MaoFan 主题与仪表盘设置')]), closeBtn]),
		add(el('div', 'mf-upd-body mf-set-body'), [
			makeField('监控上联接口', [wanSelect.el, wanCustom, el('p', 'mf-set-hint', '自动识别单/多 WAN，旁路由自动回退到 LAN，也可手动指定接口。')]),
			makeField('导航栏位置', [navSelect.el]),
			makeField('温度显示方式', [tempSelect.el]),
			makeField('自定义品牌标题', [brandInput]),
			makeField('登录页壁纸模式', [wpSelect.el]),
			makeField('客户端图标', [oui.row, ouiHint]),
			makeField('上游设备名继承', [upNames.row, upDnsInput, upNamesHint]),
			upd.row, msgEl
		]),
		add(el('div', 'mf-upd-foot'), [makeBtn('mf-btn mf-btn-sm', '取消', close), saveBtn])
	]);
	root.appendChild(add(backdrop, [modal]));
	dom.dismissOnBackdrop(backdrop, modal, close);

	function close() {
		if (!openState) return;
		openState = false;
		helpers.closeSelects(); helpers.unlockScroll();
		backdrop.classList.remove('is-open');
		setTimeout(() => { if (!openState) backdrop.style.display = 'none'; }, 180);
	}

	function populateWanOptions(curWan, ifaces) {
		const optsList = [], known = {};
		const addOpt = (v, lbl) => { if (!known[v]) { known[v] = true; optsList.push([v, lbl]); } };
		addOpt('auto', '自动识别（推荐：支持单/多 WAN 与旁路由）');
		for (const it of ifaces || []) {
			if (!it || !it.name) continue;
			const meta = [it.proto && helpers.formatWanProto(it.proto), it.up ? '在线' : '未连接'].filter(Boolean).join(' / ');
			addOpt(it.name, `${it.name} ${it.name === 'lan' ? `（旁路由模式 · ${meta}）` : `（${meta}）`}`);
		}
		addOpt('lan', 'lan（强制旁路由模式）');
		addOpt('__custom__', '自定义多接口列表（如 wan1,wan2）…');
		const val = String(curWan || 'auto').trim() || 'auto', isKnown = !!(known[val] && val !== '__custom__');
		wanSelect.setOptions(optsList, isKnown ? val : '__custom__');
		wanCustom.value = isKnown ? '' : val;
		setShow(wanCustom, !isKnown);
	}

	function setMsg(text, isErr) {
		setShow(msgEl, !!text);
		if (!text) return;
		msgEl.className = `mf-set-msg ${isErr ? 'is-err' : 'is-ok'}`;
		setText(msgEl, text);
	}

	saveBtn.onclick = async () => {
		if (saving || !saveSettings) return;
		const wanVal = (wanSelect.value === '__custom__' ? String(wanCustom.value || '').trim() : wanSelect.value) || 'auto';
		saving = true; saveBtn.disabled = true; setText(saveBtn, '保存中…'); setMsg('', false);
		try {
			const res = await saveSettings({
				wan: wanVal, nav_layout: navSelect.value === 'top' ? 'top' : 'side',
				temp_layout: tempSelect.value === 'stack' ? 'stack' : 'grid',
				brand_title: String(brandInput.value || '').trim(), wallpaper_mode: wpSelect.value || 'bing',
				oui_icons: !!oui.cb.checked, upstream_names: !!upNames.cb.checked,
				upstream_dns: String(upDnsInput.value || '').trim(), update_check: !!upd.cb.checked
			});
			if (!res || res.ok !== true) throw Error((res && res.error) || '未收到有效的保存结果');
			onSaved(res.settings);
			setMsg(`已保存并生效${res.restarted ? '，正在重新采集上联数据…' : ''}`, false);
			setTimeout(close, 700);
		} catch (e) {
			setMsg(`保存失败：${e.message || e}`, true);
		} finally {
			saving = false; saveBtn.disabled = false; setText(saveBtn, '保存并应用');
		}
	};

	return {
		open(st) {
			st = st || {};
			populateWanOptions(st.wan || 'auto', st.interfaces || []);
			navSelect.value = st.nav_layout === 'top' ? 'top' : 'side';
			tempSelect.value = st.temp_layout === 'stack' ? 'stack' : 'grid';
			brandInput.value = st.brand_title || '';
			let wm = st.wallpaper_mode;
			const options = wm === 'custom' ? WALLPAPER_OPTIONS.concat([['custom', '自定义地址（沿用当前配置）']]) : WALLPAPER_OPTIONS;
			if (!options.some(o => o[0] === wm)) wm = 'bing';
			wpSelect.setOptions(options, wm);
			oui.cb.checked = st.oui_icons !== false;
			setText(ouiHint, st.oui_available
				? '已检测到系统 OUI 资源，自动模式优先显示品牌图标；手动选择的品类图标优先。'
				: '未检测到 /www/luci-static/resources/oui/，将自动使用内置品类图标');
			upNames.cb.checked = st.upstream_names !== false;
			upDnsInput.value = st.upstream_dns || '';
			setShow(upDnsInput, upNames.cb.checked);
			setText(upNamesHint, st.upstream_active
				? (st.upstream_server_auto
					? `当前已启用，将通过 ${st.upstream_server_auto} 反查主机名（PTR），并辅以局域网 mDNS / NetBIOS。`
					: '当前已启用，将通过局域网 mDNS / NetBIOS 获取设备名；也可填写上游 DHCP / DNS 地址以反查主机名。')
				: '旁路由或关闭本机 DHCP 时自动生效；也可填写上游 DHCP / DNS 地址强制启用。');
			upd.cb.checked = st.update_check !== false;
			setMsg('', false);
			if (!openState) { openState = true; helpers.lockScroll(); }
			backdrop.style.display = 'flex';
			requestAnimationFrame(() => backdrop.classList.add('is-open'));
		},
		close, isOpen: () => openState
	};
}

return baseclass.extend({ create });
