'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.network_features as networkFeatures';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

function create(heading, api, onFeaturesSaved) {
	var hwCard = el('section', 'mf-card mf-hw-card');

	var cpuPctEl = el('strong', 'mf-hw-pct', '—');
	var cpuSegs = [];
	var cpuSegBox = el('div', 'mf-cpu-segs');
	for (var ci = 0; ci < 6; ci++) {
		var seg = el('span', 'mf-cpu-seg');
		cpuSegs.push(seg);
		cpuSegBox.appendChild(seg);
	}
	var cpuSpecEl = el('span', 'mf-note mf-hw-right', '');
	var hwCpuRow = add(el('div', 'mf-hw-row mf-hw-metric-grid'), [
		el('span', 'mf-hw-label', 'CPU'),
		cpuPctEl,
		cpuSegBox,
		cpuSpecEl
	]);

	var memPctEl = el('strong', 'mf-hw-pct', '—');
	var memBarFill = el('div', 'mf-bar-fill mf-bar-down');
	var memDetailEl = el('span', 'mf-note mf-hw-right', '');
	var hwMemRow = add(el('div', 'mf-hw-row mf-hw-metric-grid'), [
		el('span', 'mf-hw-label', '内存'),
		memPctEl,
		add(el('div', 'mf-bar-track mf-hw-bar'), [memBarFill]),
		memDetailEl
	]);

	var storagePctEl = el('strong', 'mf-hw-pct', '—');
	var storageFill = el('div', 'mf-bar-fill mf-bar-down');
	var storageValEl = el('span', 'mf-note mf-hw-right', '—');
	var hwStorageRow = add(el('div', 'mf-hw-row mf-hw-metric-grid'), [
		el('span', 'mf-hw-label', '存储'),
		storagePctEl,
		add(el('div', 'mf-bar-track mf-hw-bar'), [storageFill]),
		storageValEl
	]);

	var tempGrid = el('div', 'mf-temp-grid');
	var hwTempBlock = add(el('div', 'mf-hw-row mf-hw-temp-grid'), [
		el('span', 'mf-hw-label', '温度'),
		tempGrid
	]);

	var featureControls = networkFeatures.create(api, function(features) {
		if (features) {
			featureControls.update(features);
			onFeaturesSaved(features);
		}
	});

	add(hwCard, [
		heading,
		hwCpuRow,
		hwMemRow,
		hwStorageRow,
		hwTempBlock,
		featureControls.el
	]);

	function update(s) {
		var prev = s._previous || null;
		var cpuVal = core.cpu(s.cpu, prev && prev.cpu);
		if (cpuVal == null && s.cpu_percent != null)
			cpuVal = s.cpu_percent;
		setText(cpuPctEl, cpuVal == null ? '—' : cpuVal.toFixed(0) + '%');
		var activeSegs = cpuVal == null ? 0 : Math.max(cpuVal > 0 ? 1 : 0, Math.round((cpuVal / 100) * cpuSegs.length));
		var cpuTone = cpuVal >= 80 ? 'danger' : (cpuVal >= 60 ? 'warn' : 'down');
		cpuSegs.forEach(function(seg, idx) {
			seg.className = 'mf-cpu-seg' + (idx < activeSegs ? (' is-on tone-' + cpuTone) : '');
		});
		var cpuSpecParts = [];
		if (s.cpu_cores) cpuSpecParts.push(s.cpu_cores + ' 核');
		if (s.cpu_freq_mhz) {
			cpuSpecParts.push(s.cpu_freq_mhz >= 1000
				? (s.cpu_freq_mhz / 1000).toFixed(1) + ' GHz'
				: s.cpu_freq_mhz + ' MHz');
		}
		setText(cpuSpecEl, cpuSpecParts.join(' · ') || '—');

		function formatUsedTotal(used, total) {
			if (used == null || total == null)
				return '—';
			var uStr = core.bytes(used);
			var tStr = core.bytes(total);
			var um = /^([0-9.]+)\s*(\S+)$/.exec(uStr);
			var tm = /^([0-9.]+)\s*(\S+)$/.exec(tStr);
			if (um && tm && um[2] === tm[2])
				return um[1] + ' / ' + tm[1] + ' ' + tm[2];
			return uStr + ' / ' + tStr;
		}

		var memory = s.memory || {};
		var memAvail = memory.available == null ? memory.free : memory.available;
		var memUsedBytes = memory.total && memAvail != null ? Math.max(0, memory.total - memAvail) : null;
		var memPct = (memory.total && memUsedBytes != null) ? (memUsedBytes / memory.total) * 100 : null;
		setText(memPctEl, memPct == null ? '—' : memPct.toFixed(0) + '%');
		memBarFill.style.width = memPct == null ? '0%' : Math.min(100, memPct).toFixed(1) + '%';
		memBarFill.className = 'mf-bar-fill ' + (memPct >= 85 ? 'mf-bar-danger' : (memPct >= 70 ? 'mf-bar-warn' : 'mf-bar-down'));
		setText(memDetailEl, formatUsedTotal(memUsedBytes, memory.total));
		if (memUsedBytes != null && memory.total)
			memDetailEl.title = '已用 ' + core.bytes(memUsedBytes) + ' · 可用 ' + core.bytes(memAvail) + ' · 总计 ' + core.bytes(memory.total);

		var storage = s.storage;
		var availBytes = storage ? storage.bavail * storage.frsize : null;
		var totalBytes = (storage && storage.btotal) ? storage.btotal * storage.frsize : null;
		var usedStorageBytes = (totalBytes != null && availBytes != null) ? Math.max(0, totalBytes - availBytes) : null;
		var storageLow = availBytes != null && availBytes < 2 * 1048576;
		var usedStoragePct = (totalBytes && usedStorageBytes != null)
			? Math.min(100, Math.max(2, (usedStorageBytes / totalBytes) * 100))
			: null;
		setText(storagePctEl, usedStoragePct != null ? usedStoragePct.toFixed(0) + '%' : '—');
		storageFill.style.width = usedStoragePct != null ? usedStoragePct.toFixed(1) + '%' : '0%';
		storageFill.className = 'mf-bar-fill ' + (storageLow ? 'mf-bar-danger' : (usedStoragePct >= 80 ? 'mf-bar-warn' : 'mf-bar-down'));
		var storageText = (usedStorageBytes != null && totalBytes)
			? (formatUsedTotal(usedStorageBytes, totalBytes) + (storageLow ? ' (空间不足)' : ''))
			: (availBytes != null ? ('剩余 ' + core.bytes(availBytes)) : '—');
		setText(storageValEl, storageText);
		storageValEl.className = 'mf-note mf-hw-right' + (storageLow ? ' is-warn' : '');
		if (usedStorageBytes != null && totalBytes)
			storageValEl.title = '已用 ' + core.bytes(usedStorageBytes) + ' · 剩余 ' + core.bytes(availBytes) + ' · 总计 ' + core.bytes(totalBytes);

		// Temperature display: 'grid' (default classic 2-col) or 'stack' (B-mode aligned with CPU/Mem/Storage)
		var tempLayout = (s.settings && s.settings.temp_layout === 'stack') ? 'stack' : 'grid';
		var temps = s.temperatures || { cpu: s.temperature, wifi: null, wifi_details: [] };
		var tempNodes = [];
		function makeTempGauge(gridLabel, stackLabel, val, tip) {
			var lvl = val >= 75 ? 'danger' : (val >= 62 ? 'warn' : 'ok');
			var pct = Math.max(8, Math.min(100, ((val - 20) / 70) * 100));
			var fill = el('div', 'mf-temp-fill');
			fill.style.clipPath = 'inset(0 ' + (100 - pct).toFixed(1) + '% 0 0 round 999px)';
			var gauge;
			if (tempLayout === 'stack') {
				gauge = add(el('div', 'mf-temp-gauge tone-' + lvl), [
					el('strong', 'mf-temp-v', val.toFixed(1) + '℃'),
					add(el('div', 'mf-temp-track'), [fill]),
					el('span', 'mf-temp-k', stackLabel)
				]);
			} else {
				gauge = add(el('div', 'mf-temp-gauge tone-' + lvl), [
					add(el('div', 'mf-temp-g-head'), [
						el('span', 'mf-temp-k', gridLabel),
						el('strong', 'mf-temp-v', val.toFixed(1) + '℃')
					]),
					add(el('div', 'mf-temp-track'), [fill])
				]);
			}
			if (tip) gauge.title = tip;
			return gauge;
		}
		if (temps.cpu != null)
			tempNodes.push(makeTempGauge('CPU', 'CPU 核心', temps.cpu, 'CPU 传感器温度（健康区间 < 62℃）'));
		if (temps.wifi != null) {
			var wTip = (temps.wifi_details || []).map(function(d) {
				return d.band + ': ' + d.temp + '℃';
			}).join(' · ');
			tempNodes.push(makeTempGauge('Wi-Fi', 'Wi-Fi 射频', temps.wifi, (wTip ? (wTip + ' · ') : '') + '无线射频芯片温度'));
		}
		if (!tempNodes.length)
			tempNodes.push(el('span', 'mf-note', '此设备未提供温度'));
		hwCard.classList.toggle('is-temp-stack', tempLayout === 'stack');
		tempGrid.className = 'mf-temp-grid' + (tempLayout === 'stack' ? ' is-stack' : (tempNodes.length <= 1 ? ' is-single' : ''));
		tempGrid.replaceChildren.apply(tempGrid, tempNodes);

		featureControls.update(s.features);
	}

	return { el: hwCard, update: update };
}

return baseclass.extend({ create: create });
