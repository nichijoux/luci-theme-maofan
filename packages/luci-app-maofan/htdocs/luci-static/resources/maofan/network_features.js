'use strict';
'require baseclass';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var descriptions = {
	offload: '让已建立的转发连接走快捷路径，降低路由器 CPU 负载。硬件卸载取决于设备支持，使用 SQM/QoS 时可能影响限速和排队。',
	congestion: '决定路由器作为 TCP 端点时，新连接如何随网络拥塞调整发送速率。转发流量继续使用通信两端各自的 TCP 算法。',
	fullcone: '全锥形 NAT 允许更多外部来源访问已有的 NAT 映射，有利于游戏联机和 P2P。能否从公网连入还取决于上游 NAT（例如运营商 CGNAT）。'
};
var labels = {
	offload: {
		off: '关闭', sw: '软件流量卸载', hw: '硬件流量卸载',
		fast_classifier: 'SFE（Fast Classifier）', shortcut_fe_cm: 'SFE（连接管理器）', mediatek_hnat: 'MediaTek HNAT'
	},
	fullcone: { '0': '关闭', '1': '开启', '2': '开启（Broadcom）' }
};

function create(api, onSaved) {
	var tiles = {};
	var providerHints = {};
	var active = null;
	var setting = null;
	var saving = false;
	var requestId = 0;
	var row = el('div', 'mf-features-row');
	var editor = el('form', 'mf-feature-editor');
	editor.id = 'mf-network-feature-editor';
	editor.hidden = true;
	var title = el('label', 'mf-set-label');
	var description = el('p', 'mf-set-hint');
	description.id = 'mf-network-feature-description';
	var select = el('select', 'mf-set-input');
	select.id = 'mf-network-feature-value';
	select.setAttribute('aria-describedby', description.id);
	title.htmlFor = select.id;
	var status = el('p', 'mf-feature-feedback');
	status.setAttribute('role', 'status');
	var cancel = el('button', 'mf-btn mf-btn-sm', '收起');
	cancel.type = 'button';
	var save = el('button', 'mf-btn mf-btn-sm mf-primary', '保存并应用');
	save.type = 'submit';
	var loadingSkel = add(el('div', 'mf-skel-form mf-feat-skel'), [
		el('span', 'mf-skel-bar mf-skel-input')
	]);
	loadingSkel.setAttribute('aria-busy', 'true');
	loadingSkel.setAttribute('aria-label', '正在读取设置');
	loadingSkel.hidden = true;
	var actions = add(el('div', 'mf-feature-actions'), [cancel, save]);
	add(editor, [title, description, loadingSkel, add(el('div', 'mf-feature-controls'), [select, actions]), status]);

	function feedback(message, isError) {
		setText(status, message);
		status.classList.toggle('is-error', !!isError);
	}

	function syncControls() {
		select.disabled = saving || !setting || !!setting.reason;
		save.disabled = select.disabled || select.value === setting.value;
		cancel.disabled = saving;
		setText(save, saving ? '正在应用…' : '保存并应用');
		Object.keys(tiles).forEach(function(key) { tiles[key].button.disabled = saving; });
	}

	function close() {
		if (active && !saving) {
			requestId++;
			var trigger = tiles[active].button;
			trigger.setAttribute('aria-expanded', 'false');
			active = null;
			loadingSkel.hidden = true;
			editor.hidden = true;
			trigger.focus();
		}
	}

	async function open(key) {
		if (active === key) {
			close();
			return;
		}
		if (active)
			tiles[active].button.setAttribute('aria-expanded', 'false');
		active = key;
		tiles[key].button.setAttribute('aria-expanded', 'true');
		var id = ++requestId;
		setting = null;
		setText(title, tiles[key].title);
		setText(description, descriptions[key] + (providerHints[key] || ''));
		editor.hidden = false;
		select.hidden = save.hidden = true;
		loadingSkel.hidden = false;
		feedback('');
		syncControls();
		try {
			var result = await api.networkGet(key);
			if (id !== requestId)
				return;
			loadingSkel.hidden = true;
			if (!result || !result.ok)
				throw Error(result && result.error || '设置接口不可用');
			setting = result;
			var choices = result.choices.slice();
			if (result.value && choices.indexOf(result.value) < 0)
				choices.unshift(result.value);
			select.replaceChildren.apply(select, choices.map(function(value) {
				var option = el('option', '', (labels[key] && labels[key][value]) || value.toUpperCase());
				option.value = value;
				return option;
			}));
			select.value = result.value;
			select.hidden = !choices.length;
			save.hidden = !!result.reason;
			feedback(result.reason || '');
			syncControls();
			if (!select.disabled && document.activeElement === tiles[key].button)
				select.focus();
		} catch (e) {
			if (id === requestId) {
				loadingSkel.hidden = true;
				feedback('读取设置失败。' + (e.message || ''), true);
			}
		}
	}

	function tile(key, titleText) {
		var trigger = el('button', 'mf-feat-tile');
		trigger.type = 'button';
		trigger.setAttribute('aria-expanded', 'false');
		trigger.setAttribute('aria-controls', editor.id);
		trigger.onclick = function() { open(key); };
		var value = el('span', 'mf-feat-v', '—');
		var dot = el('span', 'mf-feat-dot');
		dot.setAttribute('aria-hidden', 'true');
		var arrow = el('span', 'mf-feature-arrow');
		arrow.setAttribute('aria-hidden', 'true');
		tiles[key] = { button: trigger, title: titleText, value: value };
		return add(trigger, [
			add(el('span', 'mf-feature-label'), [el('span', 'mf-feat-k', titleText), arrow]),
			add(el('span', 'mf-feat-v-row'), [dot, value])
		]);
	}

	add(row, [tile('offload', '流量加速'), tile('congestion', '拥塞控制'), tile('fullcone', 'FullCone NAT')]);
	cancel.onclick = close;
	if (typeof editor.addEventListener === 'function') {
		editor.addEventListener('keydown', function(ev) {
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopPropagation();
				close();
			}
		});
	}
	select.onchange = function() {
		feedback(active !== 'congestion' && select.value !== setting.value ? '应用时会重新加载防火墙，现有连接可能短暂中断。' : '');
		syncControls();
	};
	function labelFor(key, val) {
		return (labels[key] && labels[key][val]) || String(val || '').toUpperCase();
	}
	editor.onsubmit = async function(ev) {
		ev.preventDefault();
		if (save.disabled)
			return;
		var featKey = active;
		var featTitle = tiles[featKey].title;
		var prevValue = setting.value;
		var value = select.value;
		var prevTileText = tiles[featKey].value.textContent;
		var prevTileCls = tiles[featKey].button.className;
		saving = true;
		tiles[featKey].button.className = prevTileCls + ' is-pending';
		setText(tiles[featKey].value, labelFor(featKey, value) + '…');
		feedback('正在保存并应用…');
		syncControls();
		try {
			var result = await api.networkSave(featKey, value, prevValue);
			if (!result || !result.ok)
				throw Error(result && result.error || '设置接口不可用');
			setting.value = value;
			onSaved(result.features);
			feedback('已保存并应用。');
			dom.toast({
				message: '已将「' + featTitle + '」更改为 ' + labelFor(featKey, value),
				tone: 'ok',
				actionLabel: '撤销',
				onAction: function() {
					api.networkSave(featKey, prevValue, value).then(function(reverted) {
						if (!reverted || !reverted.ok)
							throw Error((reverted && reverted.error) || '撤销失败');
						if (active === featKey && setting) {
							setting.value = prevValue;
							select.value = prevValue;
							syncControls();
						}
						onSaved(reverted.features);
						dom.toast({ message: '已恢复「' + featTitle + '」为 ' + labelFor(featKey, prevValue), tone: 'info', duration: 2800 });
					}).catch(function(err) {
						dom.toast({ message: '撤销失败：' + (err.message || err), tone: 'danger' });
					});
				}
			});
		} catch (e) {
			tiles[featKey].button.className = prevTileCls;
			setText(tiles[featKey].value, prevTileText);
			feedback('保存失败。' + (e.message || '请重新打开此项以读取当前设置。'), true);
		} finally {
			saving = false;
			tiles[featKey].button.classList.remove('is-pending');
			syncControls();
			cancel.focus();
		}
	};

	function updateTile(key, value, tone) {
		var item = tiles[key];
		item.button.className = 'mf-feat-tile ' + tone;
		setText(item.value, value);
	}

	return {
		el: add(el('div', 'mf-network-features'), [row, editor]),
		update: function(features) {
			features = features || {};
			var off = features.offload;
			var cca = features.congestion;
			var fc = features.fullcone;
			var offLabels = { hw: '硬件加速', sfe: 'SFE 加速', sw: '软件卸载' };
			var acceleration = off && (off.mode === 'sw' ? offLabels.sw : off.label || offLabels[off.mode]);
			providerHints.offload = off && (off.provider === 'nss' || off.provider === 'ecm')
				? '当前由 ' + off.provider.toUpperCase() + ' 提供加速，下方设置仅控制防火墙或 TurboACC。' : '';
			providerHints.fullcone = fc && fc.provider === 'flowcone'
				? '当前由 FlowCone 提供全锥形 NAT，下方开关不控制 FlowCone 服务。' : '';
			if (active) setText(description, descriptions[active] + (providerHints[active] || ''));
			updateTile('offload', off ? (off.enabled ? acceleration : '已关闭') : '未检测',
				off && off.enabled ? (off.mode === 'hw' ? 'is-on' : 'is-warn') : 'is-off');
			updateTile('congestion', cca && cca.algo ? cca.algo.toUpperCase() : '未检测', cca && cca.enabled ? 'is-on' : 'is-neutral');
			var fcLabel = fc && fc.provider === 'flowcone' ? 'FlowCone' : '已开启';
			updateTile('fullcone', fc ? (fc.enabled ? fcLabel : '已关闭') : '未检测', fc && fc.enabled ? 'is-on' : 'is-off');
		}
	};
}

return baseclass.extend({ create: create });
