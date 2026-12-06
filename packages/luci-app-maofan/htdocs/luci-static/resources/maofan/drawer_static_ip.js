'use strict';
'require baseclass';
'require maofan.dom as dom';

const { el, btn, add, setText, show } = dom;
const DNS_OPTIONS = [
	['inherit', '跟随默认'], ['ali', '阿里 DNS (223.5.5.5 / 223.6.6.6)'],
	['tencent', '腾讯 DNS (119.29.29.29)'], ['114', '114 DNS (114.114.114.114)'], ['custom', '自定义 DNS']
];
const looksLikeIpv4 = s => typeof s === 'string' && /^(\d{1,3}\.){3}\d{1,3}$/.test(s.trim());
const looksLikeMac = s => typeof s === 'string' && /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(s.trim());

function create(api, helpers, callbacks, getData, onBeforeOpen, onToggle) {
	let isOpen = false, loading = false, loadReq = 0, saving = false, info = null;
	const hide = { style: { display: 'none' } };
	const field = (lbl, node, hidden) => add(el('div', 'mf-dr-field', null, hidden ? hide : null), [el('label', 'mf-dr-edit-label', lbl), node]);

	const statusBadge = el('span', 'mf-badge-sm muted', '动态分配');
	const extLink = el('a', 'mf-dr-static-link', 'DHCP 设置 ›', { href: api.dhcpUrl || '/cgi-bin/luci/admin/network/dhcp' });
	const loadingEl = el('div', 'mf-note mf-dr-static-loading', '正在读取静态 IP 配置…', hide);
	const ipInput = el('input', 'mf-dr-input', null, { type: 'text', inputMode: 'decimal', placeholder: '例如 192.168.1.100' });
	const nameInput = el('input', 'mf-dr-input', null, { type: 'text', maxLength: 48, placeholder: '可选，留空不修改' });
	const gwSelect = helpers.createSelect({ className: 'mf-dr-select', ariaLabel: '指定网关', options: [['inherit', '跟随主路由（不指定）']] });
	const dnsSelect = helpers.createSelect({ className: 'mf-dr-select', ariaLabel: '自定义 DNS', options: DNS_OPTIONS });
	const dnsInput = el('input', 'mf-dr-input', null, { type: 'text', placeholder: '多个地址用空格或逗号分隔，如 223.5.5.5, 119.29.29.29' });

	const gwRow = field('指定网关', gwSelect.el, true), dnsRow = field('自定义 DNS', dnsSelect.el, true);
	const dnsCustomRow = field('DNS 服务器地址', dnsInput, true);
	dnsSelect.onchange = () => show(dnsCustomRow, dnsSelect.value === 'custom');

	const formBody = add(el('div', 'mf-dr-static-form'), [field('静态 IPv4 地址', ipInput), field('主机名（可选）', nameInput), gwRow, dnsRow, dnsCustomRow]);
	const msgEl = el('div', 'mf-dr-static-msg', '', hide);
	const unbindBtn = btn('mf-btn mf-btn-sm mf-btn-danger-soft', '取消静态绑定', () => save('delete'), hide);
	const closeBtn = btn('mf-btn mf-btn-sm', '收起', () => toggle(false));
	const saveBtn = btn('mf-btn mf-btn-sm mf-primary', '保存并生效', () => save('save'));
	const actions = add(el('div', 'mf-dr-static-actions'), [unbindBtn, add(el('div', 'mf-dr-static-actions-right'), [closeBtn, saveBtn])]);
	const panel = add(el('div', 'mf-dr-edit-panel mf-dr-static-panel', null, hide), [
		add(el('div', 'mf-dr-static-head'), [add(el('div', 'mf-dr-static-title'), [el('span', 'mf-dr-sec-title', '静态 IP 分配'), statusBadge]), extLink]),
		loadingEl, formBody, msgEl, actions
	]);

	function setMsg(text, kind) {
		show(msgEl, !!text);
		if (!text) return;
		msgEl.className = `mf-dr-static-msg ${kind || 'err'}`;
		setText(msgEl, text);
	}

	function applyInfo(next) {
		info = next;
		const isDg = next && next.mode === 'device-gateway', b = (next && next.binding) || {}, c = (getData() && getData().client) || {};
		statusBadge.className = `mf-badge-sm ${b.bound ? 'ok' : 'muted'}`;
		setText(statusBadge, b.bound ? '已绑定' : '动态分配');
		extLink.href = isDg ? (api.deviceGatewayUrl || '/cgi-bin/luci/admin/network/device-gateway') : (api.dhcpUrl || '/cgi-bin/luci/admin/network/dhcp');
		setText(extLink, isDg ? '指定网关 ›' : 'DHCP 设置 ›');
		ipInput.value = b.ip || (looksLikeIpv4(c.ip) ? c.ip : '');
		if (next && next.lan_ip) ipInput.placeholder = `例如 ${next.lan_ip.split('.').slice(0, 3).join('.')}.100`;
		nameInput.value = b.name || (c.name && !looksLikeMac(c.name) ? c.name : '') || (c.hostname && !looksLikeMac(c.hostname) ? c.hostname : '');

		show(gwRow, isDg); show(dnsRow, isDg);
		if (isDg) {
			gwSelect.setOptions([['inherit', '跟随主路由（不指定）'], ...(next.presets || []).map(p => [p.id, `${p.label} (${p.address})`])]);
			const setSafe = (sel, v) => { sel.value = v; if (sel.value !== v) sel.value = 'inherit'; };
			setSafe(gwSelect, b.gateway_mode || 'inherit');
			setSafe(dnsSelect, b.dns_mode || 'inherit');
			dnsInput.value = b.dns || '';
			show(dnsCustomRow, dnsSelect.value === 'custom');
		} else show(dnsCustomRow, false);
		show(unbindBtn, !!b.bound);
		if (isDg && next.dg_enabled === false)
			setMsg('「指定网关」插件当前处于全局停用状态，保存前请先前往指定网关页面启用。', 'warn');
	}

	async function loadInfo() {
		const cur = getData();
		if (!cur || loading) return;
		const mac = cur.client.mac, req = ++loadReq;
		loading = true;
		show(loadingEl, true); show(formBody, false); show(actions, false); setMsg('');
		try {
			const res = await api.staticIpGet(mac);
			if (req !== loadReq || !isOpen || !getData() || getData().client.mac !== mac) return;
			if (!res || !res.ok) throw Error((res && res.error) || '读取静态 IP 配置失败');
			applyInfo(res);
			show(loadingEl, false); show(formBody, true); show(actions, true);
			setTimeout(() => { if (isOpen && req === loadReq) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 40);
		} catch (e) {
			if (req !== loadReq) return;
			show(loadingEl, false); show(formBody, false); show(actions, false);
			setMsg(`读取失败：${e.message || e}`, 'err');
		} finally {
			if (req === loadReq) loading = false;
		}
	}

	function toggle(visible) {
		isOpen = !!visible;
		if (!isOpen) { loadReq++; loading = false; if (helpers && helpers.closeSelects) helpers.closeSelects(); }
		else onBeforeOpen();
		show(panel, isOpen);
		onToggle(isOpen);
		setMsg('');
		if (isOpen) loadInfo();
	}

	async function save(action) {
		const cur = getData();
		if (!cur || saving) return;
		const isDel = action === 'delete', ipVal = ipInput.value.trim();
		if (!isDel && !looksLikeIpv4(ipVal)) { setMsg('请输入有效的 IPv4 地址，例如 192.168.1.100', 'err'); return ipInput.focus(); }
		const isDg = info && info.mode === 'device-gateway', dnsMode = isDg ? dnsSelect.value : 'inherit';
		const dnsVal = isDg && dnsMode === 'custom' ? dnsInput.value.trim() : '';
		if (!isDel && isDg && dnsMode === 'custom' && !dnsVal) { setMsg('自定义 DNS 不能为空，请填写至少一个 IPv4 地址', 'err'); return dnsInput.focus(); }

		saving = true; saveBtn.disabled = unbindBtn.disabled = closeBtn.disabled = true;
		saveBtn.textContent = isDel ? '保存并生效' : '应用中…';
		unbindBtn.textContent = isDel ? '解绑中…' : '取消静态绑定';
		setMsg('');
		try {
			const res = await api.staticIpSave({
				mac: cur.client.mac, action: isDel ? 'delete' : 'save', ip: ipVal,
				name: nameInput.value.trim(), gateway_mode: isDg ? gwSelect.value : 'inherit', dns_mode: dnsMode, dns: dnsVal
			});
			if (!res || !res.ok) throw Error((res && res.error) || '保存失败');
			const fresh = await api.staticIpGet(cur.client.mac);
			if (fresh && fresh.ok) applyInfo(fresh);
			setMsg(res.message || (isDel ? '已取消静态绑定' : '静态 IP 配置已生效'), 'ok');
			if (callbacks && callbacks.onSaved) callbacks.onSaved();
		} catch (e) {
			setMsg(`${isDel ? '解绑失败：' : '保存失败：'}${e.message || e}`, 'err');
		} finally {
			saving = false; saveBtn.disabled = unbindBtn.disabled = closeBtn.disabled = false;
			saveBtn.textContent = '保存并生效'; unbindBtn.textContent = '取消静态绑定';
		}
	}

	[ipInput, nameInput, dnsInput].forEach(inp => inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); save('save'); } }));

	return { el: panel, toggle, isOpen: () => isOpen, reset() { info = null; toggle(false); } };
}

return baseclass.extend({ create });
