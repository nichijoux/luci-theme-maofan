'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.network_features as networkFeatures';

const { el, add, setText } = dom;

function formatUsedTotal(used, total) {
	if (used == null || total == null) return '—';
	const uStr = core.bytes(used), tStr = core.bytes(total);
	const um = /^([0-9.]+)\s*(\S+)$/.exec(uStr), tm = /^([0-9.]+)\s*(\S+)$/.exec(tStr);
	return um && tm && um[2] === tm[2] ? `${um[1]} / ${tm[1]} ${tm[2]}` : `${uStr} / ${tStr}`;
}

function create(heading, api, onFeaturesSaved) {
	function metricRow(label, mid, rightDefault) {
		const pctEl = el('strong', 'mf-hw-pct', '—');
		const rightEl = el('span', 'mf-note mf-hw-right', rightDefault || '');
		const row = add(el('div', 'mf-hw-row mf-hw-metric-grid'), [el('span', 'mf-hw-label', label), pctEl, mid, rightEl]);
		return { row, pctEl, rightEl };
	}

	const cpuSegs = Array.from({ length: 6 }, () => el('span', 'mf-cpu-seg'));
	const cpu = metricRow('CPU', add(el('div', 'mf-cpu-segs'), cpuSegs));
	const memFill = el('div', 'mf-bar-fill mf-bar-down');
	const mem = metricRow('内存', add(el('div', 'mf-bar-track mf-hw-bar'), [memFill]));
	const storageFill = el('div', 'mf-bar-fill mf-bar-down');
	const stor = metricRow('存储', add(el('div', 'mf-bar-track mf-hw-bar'), [storageFill]), '—');
	const tempGrid = el('div', 'mf-temp-grid');
	const hwTempBlock = add(el('div', 'mf-hw-row mf-hw-temp-grid'), [el('span', 'mf-hw-label', '温度'), tempGrid]);

	const featureControls = networkFeatures.create(api, features => {
		if (!features) return;
		featureControls.update(features);
		onFeaturesSaved(features);
	});
	const hwCard = add(el('section', 'mf-card mf-hw-card'), [
		heading, cpu.row, mem.row, stor.row, hwTempBlock, featureControls.el
	]);

	function update(s) {
		const prev = s._previous || null;
		const cpuVal = core.cpu(s.cpu, prev && prev.cpu);
		const cpuPct = cpuVal != null ? cpuVal : s.cpu_percent;
		setText(cpu.pctEl, cpuPct == null ? '—' : `${cpuPct.toFixed(0)}%`);
		const activeSegs = cpuPct == null ? 0 : Math.max(cpuPct > 0 ? 1 : 0, Math.round((cpuPct / 100) * cpuSegs.length));
		const cpuTone = cpuPct >= 80 ? 'danger' : (cpuPct >= 60 ? 'warn' : 'down');
		cpuSegs.forEach((seg, idx) => { seg.className = `mf-cpu-seg${idx < activeSegs ? ` is-on tone-${cpuTone}` : ''}`; });
		const cpuSpec = [
			s.cpu_cores && `${s.cpu_cores} 核`,
			s.cpu_freq_mhz && (s.cpu_freq_mhz >= 1000 ? `${(s.cpu_freq_mhz / 1000).toFixed(1)} GHz` : `${s.cpu_freq_mhz} MHz`)
		].filter(Boolean).join(' · ');
		setText(cpu.rightEl, cpuSpec || '—');

		const memory = s.memory || {};
		const memAvail = memory.available == null ? memory.free : memory.available;
		const memUsed = memory.total && memAvail != null ? Math.max(0, memory.total - memAvail) : null;
		const memPct = memory.total && memUsed != null ? (memUsed / memory.total) * 100 : null;
		setText(mem.pctEl, memPct == null ? '—' : `${memPct.toFixed(0)}%`);
		memFill.style.width = memPct == null ? '0%' : `${Math.min(100, memPct).toFixed(1)}%`;
		memFill.className = `mf-bar-fill ${memPct >= 85 ? 'mf-bar-danger' : (memPct >= 70 ? 'mf-bar-warn' : 'mf-bar-down')}`;
		setText(mem.rightEl, formatUsedTotal(memUsed, memory.total));
		if (memUsed != null && memory.total)
			mem.rightEl.title = `已用 ${core.bytes(memUsed)} · 可用 ${core.bytes(memAvail)} · 总计 ${core.bytes(memory.total)}`;

		const storage = s.storage;
		const availBytes = storage ? storage.bavail * storage.frsize : null;
		const totalBytes = storage && storage.btotal ? storage.btotal * storage.frsize : null;
		const usedStor = totalBytes != null && availBytes != null ? Math.max(0, totalBytes - availBytes) : null;
		const storageLow = availBytes != null && availBytes < 2 * 1048576;
		const storPct = totalBytes && usedStor != null ? Math.min(100, Math.max(2, (usedStor / totalBytes) * 100)) : null;
		setText(stor.pctEl, storPct != null ? `${storPct.toFixed(0)}%` : '—');
		storageFill.style.width = storPct != null ? `${storPct.toFixed(1)}%` : '0%';
		storageFill.className = `mf-bar-fill ${storageLow ? 'mf-bar-danger' : (storPct >= 80 ? 'mf-bar-warn' : 'mf-bar-down')}`;
		setText(stor.rightEl, usedStor != null && totalBytes
			? formatUsedTotal(usedStor, totalBytes) + (storageLow ? ' (空间不足)' : '')
			: (availBytes != null ? `剩余 ${core.bytes(availBytes)}` : '—'));
		stor.rightEl.className = `mf-note mf-hw-right${storageLow ? ' is-warn' : ''}`;
		if (usedStor != null && totalBytes)
			stor.rightEl.title = `已用 ${core.bytes(usedStor)} · 剩余 ${core.bytes(availBytes)} · 总计 ${core.bytes(totalBytes)}`;

		const tempLayout = s.settings && s.settings.temp_layout === 'stack' ? 'stack' : 'grid';
		const temps = s.temperatures || { cpu: s.temperature, wifi: null, wifi_details: [] };
		const makeTempGauge = (gridLabel, stackLabel, val, tip) => {
			const lvl = val >= 75 ? 'danger' : (val >= 62 ? 'warn' : 'ok');
			const pct = Math.max(8, Math.min(100, ((val - 20) / 70) * 100));
			const fill = el('div', 'mf-temp-fill', null, { style: { clipPath: `inset(0 ${(100 - pct).toFixed(1)}% 0 0 round 999px)` } });
			const track = add(el('div', 'mf-temp-track'), [fill]);
			const children = tempLayout === 'stack'
				? [el('strong', 'mf-temp-v', `${val.toFixed(1)}℃`), track, el('span', 'mf-temp-k', stackLabel)]
				: [add(el('div', 'mf-temp-g-head'), [el('span', 'mf-temp-k', gridLabel), el('strong', 'mf-temp-v', `${val.toFixed(1)}℃`)]), track];
			return add(el('div', `mf-temp-gauge tone-${lvl}`, null, { title: tip || undefined }), children);
		};
		const tempNodes = [];
		if (temps.cpu != null) tempNodes.push(makeTempGauge('CPU', 'CPU 核心', temps.cpu, 'CPU 传感器温度（健康区间 < 62℃）'));
		if (temps.wifi != null) {
			const wTip = (temps.wifi_details || []).map(d => `${d.band}: ${d.temp}℃`).join(' · ');
			tempNodes.push(makeTempGauge('Wi-Fi', 'Wi-Fi 射频', temps.wifi, `${wTip ? `${wTip} · ` : ''}无线射频芯片温度`));
		}
		if (!tempNodes.length) tempNodes.push(el('span', 'mf-note', '此设备未提供温度'));
		hwCard.classList.toggle('is-temp-stack', tempLayout === 'stack');
		tempGrid.className = `mf-temp-grid${tempLayout === 'stack' ? ' is-stack' : (tempNodes.length <= 1 ? ' is-single' : '')}`;
		tempGrid.replaceChildren(...tempNodes);
		featureControls.update(s.features);
	}

	return { el: hwCard, update };
}

return baseclass.extend({ create });
