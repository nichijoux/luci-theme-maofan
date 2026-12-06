'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.core as core';
'require maofan.charts as charts';
'require maofan.icons as icons';
'require maofan.format as format';

const { el, add, setText, show } = dom;
const DEFAULT_VISIBLE_DEVICES = 6;

function create(ui, rowMap, onOpen) {
	function createDeviceRow(mac) {
		const devIcoBox = el('span', 'mf-dev-ico-box');
		const nameStrong = el('strong', 'mf-dev-name', '');
		const ipSmall = el('small', 'mf-note', '');
		const accessIcoWrap = el('span', 'mf-access-ico');
		const accessText = el('span', '', '');
		const downSpark = el('span', 'mf-spark-wrap');
		const downText = el('span', 'mf-rate-num mf-down', '—');
		const upSpark = el('span', 'mf-spark-wrap');
		const upText = el('span', 'mf-rate-num mf-up', '—');

		const nameTd = add(el('td'), [add(el('div', 'mf-dev-cell'), [devIcoBox, add(el('div', 'mf-dev-meta'), [nameStrong, ipSmall])])]);
		const accessTd = add(el('td'), [add(el('div', 'mf-access-cell'), [accessIcoWrap, accessText])]);
		const downTd = add(el('td'), [add(el('div', 'mf-rate-cell'), [downSpark, downText])]);
		const upTd = add(el('td'), [add(el('div', 'mf-rate-cell'), [upSpark, upText])]);
		const lastSeenTd = el('td', 'mf-lastseen-cell', '—', { style: { display: 'none' } });
		const totalTd = el('td', 'is-right mf-total-cell', '—');
		const tr = add(el('tr', '', null, { onclick: () => onOpen(mac) }), [nameTd, accessTd, downTd, upTd, lastSeenTd, totalTd]);

		return {
			tr, devIcoBox, nameStrong, ipSmall, accessType: null, accessIcoWrap, accessText,
			downTd, downSpark, downText, upTd, upSpark, upText, lastSeenTd, totalTd
		};
	}

	function update(list, isOfflineTab, nowSec, accountingAvailable, options) {
		const { showAllDevices, selectedMac, trafficPeriodMode } = options;
		const tbody = ui.tableBody;
		const totalCount = options.totalCount == null ? list.length : options.totalCount;
		const visible = list.slice(0, showAllDevices ? list.length : DEFAULT_VISIBLE_DEVICES);
		const activeMacs = new Set();
		const desiredNodes = [];

		setText(ui.colAccessTh, isOfflineTab ? '上次接入' : '接入方式');
		show(ui.colDownTh, !isOfflineTab);
		show(ui.colUpTh, !isOfflineTab);
		show(ui.colLastSeenTh, isOfflineTab);

		for (const d of visible) {
			const c = d.client, mac = c.mac;
			activeMacs.add(mac);
			let entry = rowMap.get(mac);
			if (!entry) {
				entry = createDeviceRow(mac);
				rowMap.set(mac, entry);
			}
			const iconKey = c.icon || format.guessDeviceIcon(c.name);
			if (entry.iconKey !== iconKey) {
				entry.iconKey = iconKey;
				entry.devIcoBox.replaceChildren(icons.icon(iconKey, 'mf-dev-ico'));
			}
			entry.tr.classList.toggle('is-selected', mac === selectedMac);
			entry.tr.classList.toggle('mf-row-offline', isOfflineTab);
			setText(entry.nameStrong, c.name);
			setText(entry.ipSmall, c.ip || mac);

			const rawAccess = c.access || c.device || '';
			const isWifi = rawAccess.includes('Wi-Fi'), isHist = rawAccess === '历史记录';
			const accessKind = isWifi ? 'wifi' : (isHist ? 'clock' : 'wired');
			if (entry.accessType !== accessKind) {
				entry.accessType = accessKind;
				entry.accessIcoWrap.replaceChildren(icons.icon(accessKind, 'mf-acc-svg'));
			}
			setText(entry.accessText, isWifi ? rawAccess.replace(/^Wi-Fi\s*·?\s*/i, '') : (isHist ? '历史记录' : '有线'));
			entry.accessText.parentNode.title = c.signal != null ? `${rawAccess} · 信号 ${c.signal} dBm` : rawAccess;

			show(entry.downTd, !isOfflineTab);
			show(entry.upTd, !isOfflineTab);
			show(entry.lastSeenTd, isOfflineTab);

			if (isOfflineTab) {
				setText(entry.lastSeenTd, format.formatLastSeen(c.last_seen, nowSec));
			} else {
				const hist = d.history || [];
				const rxHist = hist.map(pt => pt[0]), txHist = hist.map(pt => pt[1]);
				const rxSig = JSON.stringify(rxHist), txSig = JSON.stringify(txHist);
				if (entry.rxSig !== rxSig) {
					entry.downSpark.replaceChildren(charts.createSparkline(rxHist, 'var(--mf-down)'));
					entry.rxSig = rxSig;
				}
				if (entry.txSig !== txSig) {
					entry.upSpark.replaceChildren(charts.createSparkline(txHist, 'var(--mf-up)'));
					entry.txSig = txSig;
				}
				setText(entry.downText, core.rate(d.rx));
				setText(entry.upText, core.rate(d.tx));
			}

			const showT = trafficPeriodMode === 'today' ? d.todayT : d.t;
			const hasTraffic = showT && (accountingAvailable || (showT.rx + showT.tx) > 0);
			setText(entry.totalTd, hasTraffic ? core.bytes(showT.rx + showT.tx) : '—');
			desiredNodes.push(entry.tr);
		}

		for (const [mac, old] of rowMap) {
			if (!activeMacs.has(mac)) {
				if (old.tr.parentNode) old.tr.remove();
				rowMap.delete(mac);
			}
		}

		let cursor = tbody.firstChild;
		for (const node of desiredNodes) {
			if (cursor === node) cursor = cursor.nextSibling;
			else tbody.insertBefore(node, cursor);
		}
		while (cursor) {
			const next = cursor.nextSibling;
			tbody.removeChild(cursor);
			cursor = next;
		}

		show(ui.toggleMoreBtn, totalCount > DEFAULT_VISIBLE_DEVICES);
		if (totalCount > DEFAULT_VISIBLE_DEVICES) {
			setText(ui.toggleMoreBtn, showAllDevices ? '收起列表'
				: `展开全部${isOfflineTab ? '离线' : '在线'}客户端（共 ${totalCount} 台）`);
		}
		if (ui.rowBottom) ui.rowBottom.classList.toggle('is-aligned', !showAllDevices);
	}

	return { update };
}

return baseclass.extend({ create });
