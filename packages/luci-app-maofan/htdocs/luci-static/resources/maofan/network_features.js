'use strict';
'require baseclass';
'require maofan.dom as dom';

const { el, btn, add, setText } = dom;
const DESCRIPTIONS = {
	offload: '让已建立的转发连接走快捷路径，降低路由器 CPU 负载。硬件卸载取决于设备支持，使用 SQM/QoS 时可能影响限速和排队。',
	congestion: '决定路由器作为 TCP 端点时，新连接如何随网络拥塞调整发送速率。转发流量继续使用通信两端各自的 TCP 算法。',
	fullcone: '全锥形 NAT 允许更多外部来源访问已有的 NAT 映射，有利于游戏联机和 P2P。能否从公网连入还取决于上游 NAT（例如运营商 CGNAT）。'
};
const LABELS = {
	offload: {
		off: '关闭', sw: '软件流量卸载', hw: '硬件流量卸载',
		fast_classifier: 'SFE（Fast Classifier）', shortcut_fe_cm: 'SFE（连接管理器）', mediatek_hnat: 'MediaTek HNAT'
	},
	fullcone: { '0': '关闭', '1': '开启', '2': '开启（Broadcom）' }
};
const OFF_LABELS = { hw: '硬件加速', sfe: 'SFE 加速', sw: '软件卸载' };

function create(api, onSaved) {
	const tiles = {};
	let active = null, setting = null, saving = false, requestId = 0;

	const description = el('p', 'mf-set-hint', null, { id: 'mf-network-feature-description' });
	const select = el('select', 'mf-set-input', null, { id: 'mf-network-feature-value', 'aria-describedby': description.id });
	const title = el('label', 'mf-set-label', null, { htmlFor: select.id });
	const status = el('p', 'mf-feature-feedback', null, { role: 'status' });
	const cancel = btn('mf-btn mf-btn-sm', '收起', close);
	const save = el('button', 'mf-btn mf-btn-sm mf-primary', '保存并应用', { type: 'submit' });
	const editor = add(el('form', 'mf-feature-editor', null, { id: 'mf-network-feature-editor', hidden: true }), [
		title, description, add(el('div', 'mf-feature-controls'), [select, add(el('div', 'mf-feature-actions'), [cancel, save])]), status
	]);

	const feedback = (msg, isErr) => { setText(status, msg); status.classList.toggle('is-error', !!isErr); };

	function syncControls() {
		select.disabled = saving || !setting || !!setting.reason;
		save.disabled = select.disabled || select.value === setting.value;
		cancel.disabled = saving;
		setText(save, saving ? '正在应用…' : '保存并应用');
		Object.values(tiles).forEach(t => { t.button.disabled = saving; });
	}

	function close() {
		if (!active || saving) return;
		requestId++;
		const trigger = tiles[active].button;
		trigger.setAttribute('aria-expanded', 'false');
		active = null;
		editor.hidden = true;
		trigger.focus();
	}

	async function open(key) {
		if (active === key) return close();
		if (active) tiles[active].button.setAttribute('aria-expanded', 'false');
		active = key;
		tiles[key].button.setAttribute('aria-expanded', 'true');
		const id = ++requestId;
		setting = null;
		setText(title, tiles[key].title);
		setText(description, DESCRIPTIONS[key]);
		editor.hidden = false;
		select.hidden = save.hidden = true;
		feedback('正在读取设置…');
		syncControls();
		try {
			const res = await api.networkGet(key);
			if (id !== requestId) return;
			if (!res || !res.ok) throw Error((res && res.error) || '设置接口不可用');
			setting = res;
			const choices = res.choices.slice();
			if (res.value && !choices.includes(res.value)) choices.unshift(res.value);
			select.replaceChildren(...choices.map(v => el('option', '', (LABELS[key] && LABELS[key][v]) || v.toUpperCase(), { value: v })));
			select.value = res.value;
			select.hidden = !choices.length;
			save.hidden = !!res.reason;
			feedback(res.reason || '');
			syncControls();
			if (!select.disabled && document.activeElement === tiles[key].button) select.focus();
		} catch (e) {
			if (id === requestId) feedback(`读取设置失败。${e.message || ''}`, true);
		}
	}

	const row = add(el('div', 'mf-features-row'), [
		['offload', '流量加速'], ['congestion', '拥塞控制'], ['fullcone', 'FullCone NAT']
	].map(([key, titleText]) => {
		const value = el('span', 'mf-feat-v', '—');
		const trigger = add(btn('mf-feat-tile', null, () => open(key), { 'aria-expanded': 'false', 'aria-controls': editor.id }), [
			add(el('span', 'mf-feature-label'), [el('span', 'mf-feat-k', titleText), el('span', 'mf-feature-arrow', null, { 'aria-hidden': 'true' })]),
			add(el('span', 'mf-feat-v-row'), [el('span', 'mf-feat-dot', null, { 'aria-hidden': 'true' }), value])
		]);
		tiles[key] = { button: trigger, title: titleText, value };
		return trigger;
	}));

	select.onchange = () => {
		feedback(active !== 'congestion' && select.value !== setting.value ? '应用时会重新加载防火墙，现有连接可能短暂中断。' : '');
		syncControls();
	};
	editor.onsubmit = async ev => {
		ev.preventDefault();
		if (save.disabled) return;
		const value = select.value;
		saving = true;
		feedback('正在保存并应用…');
		syncControls();
		try {
			const res = await api.networkSave(active, value, setting.value);
			if (!res || !res.ok) throw Error((res && res.error) || '设置接口不可用');
			setting.value = value;
			onSaved(res.features);
			feedback('已保存并应用。');
		} catch (e) {
			feedback(`保存失败。${e.message || '请重新打开此项以读取当前设置。'}`, true);
		} finally {
			saving = false;
			syncControls();
			cancel.focus();
		}
	};

	const setTile = (key, val, tone) => { tiles[key].button.className = `mf-feat-tile ${tone}`; setText(tiles[key].value, val); };

	return {
		el: add(el('div', 'mf-network-features'), [row, editor]),
		update(features) {
			const { offload: off, congestion: cca, fullcone: fc } = features || {};
			setTile('offload', off ? (off.enabled ? OFF_LABELS[off.mode] || off.label : '已关闭') : '未检测',
				off && off.enabled ? (off.mode === 'hw' ? 'is-on' : 'is-warn') : 'is-off');
			setTile('congestion', cca && cca.algo ? cca.algo.toUpperCase() : '未检测', cca && cca.enabled ? 'is-on' : 'is-neutral');
			setTile('fullcone', fc ? (fc.enabled ? '已开启' : '已关闭') : '未检测', fc && fc.enabled ? 'is-on' : 'is-off');
		}
	};
}

return baseclass.extend({ create });
