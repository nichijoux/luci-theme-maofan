'use strict';
'require baseclass';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

function create(api, helpers, callbacks, getData, onBeforeOpen, onToggle) {
	var staticOpen = false;
	var staticLoading = false;
	var loadRequest = 0;
	var staticSaving = false;
	var staticInfo = null;
	// Inline Static IP (& optional device-gateway) Assignment Panel
	var staticStatusBadge = el('span', 'mf-badge-sm muted', '动态分配');
	var staticExtLink = el('a', 'mf-dr-static-link', 'DHCP 设置 ›');
	staticExtLink.href = api.dhcpUrl || '/cgi-bin/luci/admin/network/dhcp';

	var staticHead = add(el('div', 'mf-dr-static-head'), [
		add(el('div', 'mf-dr-static-title'), [
			el('span', 'mf-dr-sec-title', '静态 IP 分配'),
			staticStatusBadge
		]),
		staticExtLink
	]);

	var staticLoadingEl = el('div', 'mf-note mf-dr-static-loading', '正在读取静态 IP 配置…');
	staticLoadingEl.style.display = 'none';

	var staticIpInput = el('input', 'mf-dr-input');
	staticIpInput.type = 'text';
	staticIpInput.inputMode = 'decimal';
	staticIpInput.placeholder = '例如 192.168.1.100';

	var staticNameInput = el('input', 'mf-dr-input');
	staticNameInput.type = 'text';
	staticNameInput.maxLength = 48;
	staticNameInput.placeholder = '可选，留空不修改';

	var staticGwSelect = helpers.createSelect({
		className: 'mf-dr-select',
		ariaLabel: '指定网关',
		options: [['inherit', '跟随主路由（不指定）']]
	});
	var staticGwRow = add(el('div', 'mf-dr-field'), [
		el('label', 'mf-dr-edit-label', '指定网关'),
		staticGwSelect.el
	]);
	staticGwRow.style.display = 'none';

	var staticDnsSelect = helpers.createSelect({
		className: 'mf-dr-select',
		ariaLabel: '自定义 DNS',
		options: [
			['inherit', '跟随默认'],
			['ali', '阿里 DNS (223.5.5.5 / 223.6.6.6)'],
			['tencent', '腾讯 DNS (119.29.29.29)'],
			['114', '114 DNS (114.114.114.114)'],
			['custom', '自定义 DNS']
		]
	});
	var staticDnsRow = add(el('div', 'mf-dr-field'), [
		el('label', 'mf-dr-edit-label', '自定义 DNS'),
		staticDnsSelect.el
	]);
	staticDnsRow.style.display = 'none';

	var staticDnsInput = el('input', 'mf-dr-input');
	staticDnsInput.type = 'text';
	staticDnsInput.placeholder = '多个地址用空格或逗号分隔，如 223.5.5.5, 119.29.29.29';
	var staticDnsCustomRow = add(el('div', 'mf-dr-field'), [
		el('label', 'mf-dr-edit-label', 'DNS 服务器地址'),
		staticDnsInput
	]);
	staticDnsCustomRow.style.display = 'none';

	staticDnsSelect.onchange = function() {
		staticDnsCustomRow.style.display = (staticDnsSelect.value === 'custom') ? '' : 'none';
	};

	var staticFormBody = add(el('div', 'mf-dr-static-form'), [
		add(el('div', 'mf-dr-field'), [
			el('label', 'mf-dr-edit-label', '静态 IPv4 地址'),
			staticIpInput
		]),
		add(el('div', 'mf-dr-field'), [
			el('label', 'mf-dr-edit-label', '主机名（可选）'),
			staticNameInput
		]),
		staticGwRow,
		staticDnsRow,
		staticDnsCustomRow
	]);

	var staticMsgEl = el('div', 'mf-dr-static-msg', '');
	staticMsgEl.style.display = 'none';

	var unbindStaticBtn = el('button', 'mf-btn mf-btn-sm mf-btn-danger-soft', '取消静态绑定');
	unbindStaticBtn.type = 'button';
	unbindStaticBtn.style.display = 'none';
	unbindStaticBtn.onclick = function() {
		saveStaticIp('delete');
	};

	var closeStaticBtn = el('button', 'mf-btn mf-btn-sm', '收起');
	closeStaticBtn.type = 'button';
	closeStaticBtn.onclick = function() {
		toggleStaticPanel(false);
	};

	var saveStaticBtn = el('button', 'mf-btn mf-btn-sm mf-primary', '保存并生效');
	saveStaticBtn.type = 'button';
	saveStaticBtn.onclick = function() {
		saveStaticIp('save');
	};

	var staticActions = add(el('div', 'mf-dr-static-actions'), [
		unbindStaticBtn,
		add(el('div', 'mf-dr-static-actions-right'), [closeStaticBtn, saveStaticBtn])
	]);

	var staticIpPanel = add(el('div', 'mf-dr-edit-panel mf-dr-static-panel'), [
		staticHead,
		staticLoadingEl,
		staticFormBody,
		staticMsgEl,
		staticActions
	]);
	staticIpPanel.style.display = 'none';

	function showStaticMsg(text, kind) {
		if (!text) {
			staticMsgEl.style.display = 'none';
			return;
		}
		staticMsgEl.className = 'mf-dr-static-msg ' + (kind || 'err');
		setText(staticMsgEl, text);
		staticMsgEl.style.display = '';
	}

	function looksLikeIpv4(s) {
		return typeof s === 'string' && /^(\d{1,3}\.){3}\d{1,3}$/.test(s.trim());
	}

	function looksLikeMac(s) {
		return typeof s === 'string' && /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(s.trim());
	}

	function applyStaticInfo(info) {
		var currentData = getData();
		staticInfo = info;
		var isDg = info && info.mode === 'device-gateway';
		var b = (info && info.binding) || {};
		var c = (currentData && currentData.client) || {};

		staticStatusBadge.className = 'mf-badge-sm ' + (b.bound ? 'ok' : 'muted');
		setText(staticStatusBadge, b.bound ? '已绑定' : '动态分配');

		if (isDg) {
			staticExtLink.href = api.deviceGatewayUrl || '/cgi-bin/luci/admin/network/device-gateway';
			setText(staticExtLink, '指定网关 ›');
		} else {
			staticExtLink.href = api.dhcpUrl || '/cgi-bin/luci/admin/network/dhcp';
			setText(staticExtLink, 'DHCP 设置 ›');
		}

		var defaultIp = b.ip || (looksLikeIpv4(c.ip) ? c.ip : '');
		staticIpInput.value = defaultIp;
		if (info && info.lan_ip) {
			var prefix = info.lan_ip.split('.').slice(0, 3).join('.');
			staticIpInput.placeholder = '例如 ' + prefix + '.100';
		}

		var defaultName = b.name || (c.name && !looksLikeMac(c.name) ? c.name : '') || (c.hostname && !looksLikeMac(c.hostname) ? c.hostname : '');
		staticNameInput.value = defaultName;

		if (isDg) {
			staticGwRow.style.display = '';
			staticDnsRow.style.display = '';
			var gwOpts = [['inherit', '跟随主路由（不指定）']];
			(info.presets || []).forEach(function(p) {
				gwOpts.push([p.id, p.label + ' (' + p.address + ')']);
			});
			staticGwSelect.setOptions(gwOpts);
			var targetGw = b.gateway_mode || 'inherit';
			staticGwSelect.value = targetGw;
			if (staticGwSelect.value !== targetGw)
				staticGwSelect.value = 'inherit';

			var targetDns = b.dns_mode || 'inherit';
			staticDnsSelect.value = targetDns;
			if (staticDnsSelect.value !== targetDns)
				staticDnsSelect.value = 'inherit';
			staticDnsInput.value = b.dns || '';
			staticDnsCustomRow.style.display = (staticDnsSelect.value === 'custom') ? '' : 'none';
		} else {
			staticGwRow.style.display = 'none';
			staticDnsRow.style.display = 'none';
			staticDnsCustomRow.style.display = 'none';
		}

		unbindStaticBtn.style.display = b.bound ? '' : 'none';
		if (isDg && info.dg_enabled === false) {
			showStaticMsg('「指定网关」插件当前处于全局停用状态，保存前请先前往指定网关页面启用。', 'warn');
		}
	}

	async function loadStaticIpInfo() {
		var currentData = getData();
		if (!currentData || staticLoading)
			return;
		var targetMac = currentData.client.mac;
		var request = ++loadRequest;
		staticLoading = true;
		staticLoadingEl.style.display = '';
		staticFormBody.style.display = 'none';
		staticActions.style.display = 'none';
		showStaticMsg('');
		try {
			var info = await api.staticIpGet(targetMac);
			if (request !== loadRequest || !staticOpen || !getData() || getData().client.mac !== targetMac)
				return;
			if (!info || !info.ok)
				throw Error((info && info.error) || '读取静态 IP 配置失败');
			applyStaticInfo(info);
			staticLoadingEl.style.display = 'none';
			staticFormBody.style.display = '';
			staticActions.style.display = '';
			setTimeout(function() {
				if (staticOpen && request === loadRequest)
					staticIpPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
			}, 40);
		} catch (e) {
			if (request !== loadRequest) return;
			staticLoadingEl.style.display = 'none';
			staticFormBody.style.display = 'none';
			staticActions.style.display = 'none';
			showStaticMsg('读取失败：' + (e.message || e), 'err');
		} finally {
			if (request === loadRequest) staticLoading = false;
		}
	}

	function toggleStaticPanel(show) {
		staticOpen = !!show;
		if (!staticOpen) {
			loadRequest++;
			staticLoading = false;
		}
		if (!staticOpen && helpers && helpers.closeSelects)
			helpers.closeSelects();
		if (staticOpen) onBeforeOpen();
		staticIpPanel.style.display = staticOpen ? '' : 'none';
		onToggle(staticOpen);
		showStaticMsg('');
		if (staticOpen)
			loadStaticIpInfo();
	}

	async function saveStaticIp(action) {
		var currentData = getData();
		if (!currentData || staticSaving)
			return;
		var isDelete = action === 'delete';
		var ipVal = staticIpInput.value.trim();
		if (!isDelete && !looksLikeIpv4(ipVal)) {
			showStaticMsg('请输入有效的 IPv4 地址，例如 192.168.1.100', 'err');
			staticIpInput.focus();
			return;
		}
		var isDg = staticInfo && staticInfo.mode === 'device-gateway';
		var dnsMode = isDg ? staticDnsSelect.value : 'inherit';
		var dnsVal = (isDg && dnsMode === 'custom') ? staticDnsInput.value.trim() : '';
		if (!isDelete && isDg && dnsMode === 'custom' && !dnsVal) {
			showStaticMsg('自定义 DNS 不能为空，请填写至少一个 IPv4 地址', 'err');
			staticDnsInput.focus();
			return;
		}

		staticSaving = true;
		saveStaticBtn.disabled = true;
		unbindStaticBtn.disabled = true;
		closeStaticBtn.disabled = true;
		saveStaticBtn.textContent = isDelete ? '保存并生效' : '应用中…';
		unbindStaticBtn.textContent = isDelete ? '解绑中…' : '取消静态绑定';
		showStaticMsg('');
		try {
			var res = await api.staticIpSave({
				mac: currentData.client.mac,
				action: isDelete ? 'delete' : 'save',
				ip: ipVal,
				name: staticNameInput.value.trim(),
				gateway_mode: isDg ? staticGwSelect.value : 'inherit',
				dns_mode: dnsMode,
				dns: dnsVal
			});
			if (!res || !res.ok)
				throw Error((res && res.error) || '保存失败');
			var fresh = await api.staticIpGet(currentData.client.mac);
			if (fresh && fresh.ok)
				applyStaticInfo(fresh);
			showStaticMsg(res.message || (isDelete ? '已取消静态绑定' : '静态 IP 配置已生效'), 'ok');
			if (callbacks && callbacks.onSaved)
				callbacks.onSaved();
		} catch (e) {
			showStaticMsg((isDelete ? '解绑失败：' : '保存失败：') + (e.message || e), 'err');
		} finally {
			staticSaving = false;
			saveStaticBtn.disabled = false;
			unbindStaticBtn.disabled = false;
			closeStaticBtn.disabled = false;
			saveStaticBtn.textContent = '保存并生效';
			unbindStaticBtn.textContent = '取消静态绑定';
		}
	}

	[staticIpInput, staticNameInput, staticDnsInput].forEach(function(inp) {
		inp.addEventListener('keydown', function(ev) {
			if (ev.key === 'Enter') {
				ev.preventDefault();
				saveStaticIp('save');
			}
		});
	});

	return {
		el: staticIpPanel,
		toggle: toggleStaticPanel,
		isOpen: function() { return staticOpen; },
		reset: function() { staticInfo = null; toggleStaticPanel(false); }
	};
}

return baseclass.extend({ create: create });
