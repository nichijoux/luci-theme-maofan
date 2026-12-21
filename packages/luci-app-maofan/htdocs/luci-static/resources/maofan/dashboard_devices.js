'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.core as core';
'require maofan.charts as charts';
'require maofan.icons as icons';
'require maofan.format as format';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var svgNode = dom.svgNode;
var icon = icons.icon;
var DEFAULT_VISIBLE_DEVICES = 6;
// Sort the whole result before folding. A missing reading always follows real values.
function sortedClients(list, sort, period, available) {
	if (!sort) return list;
	function value(item) {
		if (sort.key === 'seen') return item.client.last_seen;
		if (sort.key !== 'total') return item[sort.key];
		var pair = period === 'today' ? item.todayT : item.t;
		var sum = pair && pair.rx + pair.tx;
		return available || sum > 0 ? sum : null;
	}
	return list.slice().sort(function(a, b) {
		var left = value(a), right = value(b);
		if (left == null || right == null)
			return Number(left == null) - Number(right == null);
		return (left - right) * sort.direction;
	});
}

function create(ui, rowMap, onOpen) {
	var animGen = 0;
	var activeAnims = [];
	var collapsingMacs = new Set();
	var pendingPrune = null;

	function prefersReducedMotion() {
		return typeof window !== 'undefined' && window.matchMedia
			&& window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	function onAnimDone(anim, cb) {
		if (anim && anim.finished && typeof anim.finished.then === 'function') {
			anim.finished.then(cb, cb);
		} else if (anim) {
			anim.onfinish = cb;
			anim.oncancel = cb;
		}
	}

	function clearAnimations(runPrune) {
		animGen++;
		if (activeAnims.length) {
			var list = activeAnims;
			activeAnims = [];
			list.forEach(function(a) {
				if (a && typeof a.cancel === 'function')
					a.cancel();
			});
		}
		collapsingMacs.clear();
		if (ui.tableWrap)
			ui.tableWrap.classList.remove('is-animating');
		if (ui.devicesCard)
			ui.devicesCard.classList.remove('is-animating');
		if (pendingPrune) {
			var fn = pendingPrune;
			pendingPrune = null;
			if (runPrune)
				fn();
		}
	}

	function createDeviceRow(mac) {
		var tr = el('tr');
		tr.tabIndex = 0;
		tr.setAttribute('role', 'button');

		var devIcoBox = el('span', 'mf-dev-ico-box');
		var nameStrong = el('strong', 'mf-dev-name', '');
		var ipSmall = el('small', 'mf-note', '');
		var nameTd = el('td');
		nameTd.appendChild(add(el('div', 'mf-dev-cell'), [
			devIcoBox,
			add(el('div', 'mf-dev-meta'), [nameStrong, ipSmall])
		]));

		var accessIcoWrap = el('span', 'mf-access-ico');
		var accessText = el('span', '', '');
		var accessTd = el('td');
		accessTd.appendChild(add(el('div', 'mf-access-cell'), [accessIcoWrap, accessText]));

		var downSpark = el('span', 'mf-spark-wrap');
		var downText = el('span', 'mf-rate-num mf-down', '—');
		var downTd = el('td');
		downTd.appendChild(add(el('div', 'mf-rate-cell'), [downSpark, downText]));

		var upSpark = el('span', 'mf-spark-wrap');
		var upText = el('span', 'mf-rate-num mf-up', '—');
		var upTd = el('td');
		upTd.appendChild(add(el('div', 'mf-rate-cell'), [upSpark, upText]));

		var lastSeenTd = el('td', 'mf-lastseen-cell', '—');
		lastSeenTd.style.display = 'none';

		var totalTd = el('td', 'is-right mf-total-cell', '—');

		add(tr, [nameTd, accessTd, downTd, upTd, lastSeenTd, totalTd]);

		tr.onclick = function() {
			onOpen(mac, tr);
		};
		tr.onkeydown = function(ev) {
			if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				onOpen(mac, tr);
			} else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
				var rows = Array.from(ui.tableBody.children || []).filter(function(n) {
					return n.style.display !== 'none';
				});
				var idx = rows.indexOf(tr);
				if (idx !== -1 && rows.length > 1) {
					ev.preventDefault();
					var next = rows[(idx + (ev.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
					if (next && typeof next.focus === 'function')
						next.focus();
				}
			}
		};

		return {
			tr: tr,
			devIcoBox: devIcoBox,
			nameStrong: nameStrong,
			ipSmall: ipSmall,
			accessType: null,
			accessIcoWrap: accessIcoWrap,
			accessText: accessText,
			downTd: downTd,
			downSpark: downSpark,
			downText: downText,
			upTd: upTd,
			upSpark: upSpark,
			upText: upText,
			lastSeenTd: lastSeenTd,
			totalTd: totalTd
		};
	}

	function update(list, isOfflineTab, nowSec, accountingAvailable, options) {
		var showAllDevices = options.showAllDevices;
		var selectedMac = options.selectedMac;
		var trafficPeriodMode = options.trafficPeriodMode;
		var animateToggle = !!options.animateToggle;
		var tbody = ui.tableBody;
		var wrap = ui.tableWrap;
		var card = ui.devicesCard;
		var canAnimate = animateToggle && wrap
			&& typeof wrap.animate === 'function'
			&& typeof wrap.getBoundingClientRect === 'function'
			&& !prefersReducedMotion();
		var fromWrapH = canAnimate ? wrap.getBoundingClientRect().height : 0;
		var fromCardH = (canAnimate && card
			&& typeof card.animate === 'function'
			&& typeof card.getBoundingClientRect === 'function')
			? card.getBoundingClientRect().height : 0;
		var prevCollapsing = new Set(collapsingMacs);
		clearAnimations(false);

		var sort = options.sort;
		Object.keys(ui.sortButtons || {}).forEach(function(key) {
			var button = ui.sortButtons[key];
			var active = sort && sort.key === key;
			var direction = active && sort.direction === 1 ? 'ascending' : 'descending';
			if (active)
				button.parentNode.setAttribute('aria-sort', direction);
			else
				button.parentNode.removeAttribute('aria-sort');
			var action = !active ? '降序排列' : sort.direction === -1 ? '升序排列' : '恢复默认排序';
			dom.setTooltip(button, action, 'top');
			button.setAttribute('aria-label', button.textContent + '，' + action);
		});
		list = sortedClients(list, sort, trafficPeriodMode, accountingAvailable);
		var limit = showAllDevices ? list.length : DEFAULT_VISIBLE_DEVICES;
		var visible = list.slice(0, limit);
		var activeMacs = new Set();
		var desiredNodes = [];
		var newlyRevealed = [];

		setText(ui.colAccessTh, isOfflineTab ? '上次接入' : '接入方式');
		ui.colDownTh.style.display = isOfflineTab ? 'none' : '';
		ui.colUpTh.style.display = isOfflineTab ? 'none' : '';
		ui.colLastSeenTh.style.display = isOfflineTab ? '' : 'none';

		visible.forEach(function(d) {
			var mac = d.client.mac;
			activeMacs.add(mac);
			var entry = rowMap.get(mac);
			var isNew = !entry || prevCollapsing.has(mac);
			if (!entry) {
				entry = createDeviceRow(mac);
				rowMap.set(mac, entry);
			}
			if (isNew)
				newlyRevealed.push(entry.tr);
			icons.renderDeviceIcon(entry.devIcoBox, d.client, d.ouiIcons, 'mf-dev-ico');

			entry.tr.classList.toggle('is-selected', mac === selectedMac);
			entry.tr.classList.toggle('mf-row-offline', isOfflineTab);
			setText(entry.nameStrong, d.client.name);
			setText(entry.ipSmall, d.client.ip || d.client.mac);
			entry.tr.setAttribute('aria-label', (d.client.name || d.client.mac) + '，' + (d.client.ip || d.client.mac) + '，查看设备详情');

			var rawAccess = d.client.access || d.client.device || '';
			var isWifi = rawAccess.indexOf('Wi-Fi') !== -1;
			var isHist = rawAccess === '历史记录';
			var accessKind = isWifi ? 'wifi' : (isHist ? 'clock' : 'wired');
			var accessTone = isWifi
				? (/6\s*GHz/i.test(rawAccess) ? 'wifi-6g' : (/5\s*GHz/i.test(rawAccess) ? 'wifi-5g' : (/2\.?4\s*GHz/i.test(rawAccess) ? 'wifi-2g' : 'wifi')))
				: (isHist ? 'history' : 'wired');
			if (entry.accessType !== accessKind) {
				entry.accessType = accessKind;
				entry.accessIcoWrap.replaceChildren(icon(accessKind, 'mf-acc-svg'));
			}
			if (entry.accessTone !== accessTone) {
				entry.accessTone = accessTone;
				entry.accessIcoWrap.setAttribute('data-mf-access', accessTone);
			}
			var accessLabel = isWifi ? rawAccess.replace(/^Wi-Fi\s*·?\s*/i, '') : (isHist ? '历史记录' : '有线');
			setText(entry.accessText, accessLabel);
			dom.setTooltip(entry.accessText.parentNode, d.client.signal != null
				? (rawAccess + ' · 信号 ' + d.client.signal + ' dBm')
				: rawAccess, 'top');

			entry.downTd.style.display = isOfflineTab ? 'none' : '';
			entry.upTd.style.display = isOfflineTab ? 'none' : '';
			entry.lastSeenTd.style.display = isOfflineTab ? '' : 'none';

			if (isOfflineTab) {
				setText(entry.lastSeenTd, format.formatLastSeen(d.client.last_seen, nowSec));
			} else {
				var hist = d.history || [];
				var rxHist = hist.map(function(pt) { return pt[0]; });
				var txHist = hist.map(function(pt) { return pt[1]; });
				var rxSig = JSON.stringify(rxHist);
				var txSig = JSON.stringify(txHist);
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

			var showT = trafficPeriodMode === 'today' ? d.todayT : d.t;
			var hasTraffic = showT && (accountingAvailable || (showT.rx + showT.tx) > 0);
			var fallback = hasTraffic && trafficPeriodMode === 'period' && d.periodFallback;
			setText(entry.totalTd, hasTraffic ? core.bytes(showT.rx + showT.tx) + (fallback ? ' *' : '') : '—');
			dom.setTooltip(entry.totalTd, fallback ? '此设备缺少本期统计，显示' + d.periodLabel + '的累计流量' : '', fallback ? 'top' : null);

			desiredNodes.push(entry.tr);
		});

		var removedEntries = [];
		Array.from(rowMap.keys()).forEach(function(mac) {
			if (!activeMacs.has(mac))
				removedEntries.push({ mac: mac, entry: rowMap.get(mac) });
		});

		function pruneRemoved() {
			removedEntries.forEach(function(item) {
				if (item.entry.tr.parentNode)
					item.entry.tr.remove();
				rowMap.delete(item.mac);
			});
		}

		var keepDuringCollapse = canAnimate && !showAllDevices && removedEntries.length > 0 && fromWrapH > 0;
		var orderedNodes = keepDuringCollapse
			? desiredNodes.concat(removedEntries.map(function(item) { return item.entry.tr; }))
			: desiredNodes;

		if (!keepDuringCollapse)
			pruneRemoved();

		var focus = document.activeElement;
		var cursor = tbody.firstChild;
		orderedNodes.forEach(function(node) {
			if (cursor === node) {
				cursor = cursor.nextSibling;
			} else {
				tbody.insertBefore(node, cursor);
			}
		});
		while (cursor) {
			var next = cursor.nextSibling;
			tbody.removeChild(cursor);
			cursor = next;
		}

		if (focus && document.activeElement !== focus && desiredNodes.indexOf(focus) !== -1)
			focus.focus({ preventScroll: true });

		if (!options.filtered && list.length > DEFAULT_VISIBLE_DEVICES) {
			ui.toggleMoreBtn.style.display = '';
			ui.toggleMoreBtn.setAttribute('aria-expanded', showAllDevices ? 'true' : 'false');
			setText(
				ui.toggleMoreBtn,
				showAllDevices ? '收起列表' : ('查看全部 ' + list.length + ' 台')
			);
		} else {
			ui.toggleMoreBtn.style.display = 'none';
			ui.toggleMoreBtn.setAttribute('aria-expanded', 'false');
		}

		if (ui.rowBottom)
			ui.rowBottom.classList.toggle('is-aligned', !showAllDevices && !options.filtered && visible.length >= 5);

		if (keepDuringCollapse) {
			removedEntries.forEach(function(item) { item.entry.tr.style.display = 'none'; });
			var toWrapH = wrap.getBoundingClientRect().height;
			var toCardH = fromCardH > 0 ? card.getBoundingClientRect().height : 0;
			removedEntries.forEach(function(item) { item.entry.tr.style.display = ''; });

			if (Math.abs(fromWrapH - toWrapH) > 1 || (fromCardH > 0 && Math.abs(fromCardH - toCardH) > 1)) {
				var myGen = ++animGen;
				removedEntries.forEach(function(item) { collapsingMacs.add(item.mac); });
				pendingPrune = pruneRemoved;
				wrap.classList.add('is-animating');
				var easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
				var wrapAnim = wrap.animate([
					{ height: fromWrapH + 'px', overflow: 'hidden' },
					{ height: toWrapH + 'px', overflow: 'hidden' }
				], { duration: 200, easing: easing });
				activeAnims.push(wrapAnim);
				if (fromCardH > 0 && Math.abs(fromCardH - toCardH) > 1) {
					card.classList.add('is-animating');
					activeAnims.push(card.animate([
						{ height: fromCardH + 'px', overflow: 'hidden' },
						{ height: toCardH + 'px', overflow: 'hidden' }
					], { duration: 200, easing: easing }));
				}
				removedEntries.slice(0, 24).forEach(function(item) {
					if (typeof item.entry.tr.animate === 'function') {
						activeAnims.push(item.entry.tr.animate([
							{ opacity: 1 },
							{ opacity: 0 }
						], { duration: 160, easing: 'ease-out', fill: 'forwards' }));
					}
				});
				onAnimDone(wrapAnim, function() {
					if (animGen !== myGen)
						return;
					clearAnimations(true);
				});
			} else {
				pruneRemoved();
			}
		} else if (canAnimate && showAllDevices && fromWrapH > 0) {
			var expWrapH = wrap.getBoundingClientRect().height;
			var expCardH = fromCardH > 0 ? card.getBoundingClientRect().height : 0;
			if (Math.abs(expWrapH - fromWrapH) > 1 || (fromCardH > 0 && Math.abs(expCardH - fromCardH) > 1)) {
				var expGen = ++animGen;
				wrap.classList.add('is-animating');
				var expEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
				var expAnim = wrap.animate([
					{ height: fromWrapH + 'px', overflow: 'hidden' },
					{ height: expWrapH + 'px', overflow: 'hidden' }
				], { duration: 220, easing: expEasing });
				activeAnims.push(expAnim);
				if (fromCardH > 0 && Math.abs(expCardH - fromCardH) > 1) {
					card.classList.add('is-animating');
					activeAnims.push(card.animate([
						{ height: fromCardH + 'px', overflow: 'hidden' },
						{ height: expCardH + 'px', overflow: 'hidden' }
					], { duration: 220, easing: expEasing }));
				}
				newlyRevealed.slice(0, 24).forEach(function(tr) {
					if (typeof tr.animate === 'function') {
						activeAnims.push(tr.animate([
							{ opacity: 0, transform: 'translateY(-4px)' },
							{ opacity: 1, transform: 'translateY(0)' }
						], { duration: 200, easing: 'ease-out' }));
					}
				});
				onAnimDone(expAnim, function() {
					if (animGen !== expGen)
						return;
					clearAnimations(false);
				});
			}
		}
	}

	return { update: update };
}

return baseclass.extend({ create: create });
