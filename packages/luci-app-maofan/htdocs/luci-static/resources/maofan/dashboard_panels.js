'use strict';
'require baseclass';
'require maofan.dom as dom';

const { el, add, setText, show, svgNode } = dom;
const WIFI_GENS = { EHT: 'Wi-Fi 7', HE: 'Wi-Fi 6', VHT: 'Wi-Fi 5', HT: 'Wi-Fi 4' };
const PORT_SHAPES = {
	usb: [
		['line', { x1: 14, y1: 19.5, x2: 14, y2: 5.5, stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }],
		['path', { d: 'M11.5 7.5L14 4.5l2.5 3', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
		['path', { d: 'M14 15.5l-5-3.2V9.8', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
		['circle', { cx: 9, cy: 9, r: 1.6, fill: 'currentColor' }],
		['path', { d: 'M14 13.5l5-2.6V9.2', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
		['rect', { x: 17.5, y: 7.4, width: 3, height: 3, rx: 0.6, fill: 'currentColor' }],
		['circle', { cx: 14, cy: 19.5, r: 2, fill: 'currentColor' }]
	],
	sfp: [
		['rect', { x: 2, y: 4, width: 24, height: 16, rx: 2.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }],
		['rect', { x: 6, y: 8, width: 6, height: 8, rx: 1, fill: 'currentColor', opacity: '0.85' }],
		['rect', { x: 16, y: 8, width: 6, height: 8, rx: 1, fill: 'currentColor', opacity: '0.85' }],
		['line', { x1: 14, y1: 5, x2: 14, y2: 19, stroke: 'currentColor', 'stroke-width': 1.3, opacity: '0.5' }]
	],
	eth: [
		['path', { d: 'M4 5.5C4 4.4 4.9 3.5 6 3.5h16c1.1 0 2 .9 2 2v10c0 1.1-.9 2-2 2h-3.5l-1.5 2.5h-6L9.5 17.5H6c-1.1 0-2-.9-2-2v-10z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }],
		...[8.5, 11.5, 14.5, 17.5, 19.5].map(px => ['line', { x1: px, y1: 6.5, x2: px, y2: 11, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }])
	]
};

function formatHtmode(mode) {
	const s = String(mode || '').trim().toUpperCase();
	if (!s) return '';
	if (s === 'NOHT') return '基础模式 · 20 MHz';
	const m = s.match(/^(EHT|HE|VHT|HT)(\d+)/);
	return m ? `${WIFI_GENS[m[1]]} · ${m[2]} MHz` : mode;
}

function formatPortSpeed(speed, up) {
	if (!up) return '未连接';
	if (speed == null || speed <= 0) return '已连接';
	if (speed >= 10000) return `${(speed / 1000).toFixed(0)}G`;
	if (speed >= 1000) return `${(speed / 1000).toFixed(speed % 1000 === 0 ? 0 : 1)}G`;
	return `${speed}M`;
}

function createPortSvg(media) {
	const svg = svgNode('svg', { viewBox: '0 0 28 24', 'aria-hidden': 'true', class: 'mf-port-svg' });
	(PORT_SHAPES[media] || PORT_SHAPES.eth).forEach(([tag, attrs]) => svg.appendChild(svgNode(tag, attrs)));
	return svg;
}

function create(ui) {
	let lastPortsSig = null, lastRadiosSig = null;

	function makePortNode(p, isWide) {
		const up = !!p.up, isUsb = p.media === 'usb', slow = !isUsb && up && p.speed > 0 && p.speed <= 100;
		const label = p.label || p.name;
		const duplexText = p.duplex === 'full' ? '全双工' : (p.duplex === 'half' ? '半双工' : '');
		const speedText = isUsb
			? (up ? (p.usb_gen || '已连接') : '未连接')
			: formatPortSpeed(p.speed, up) + (isWide && up && p.speed > 0 && duplexText ? ` · ${duplexText}` : '');
		const title = isUsb
			? `${label} · ${up ? `已连接 · ${p.product || 'USB 设备'}` : '未插入设备'}`
			: `${label} (${p.name}) · ${up ? '已连接' : '未连接'}${p.speed > 0 ? ` · ${p.speed} Mbps` : ''}${duplexText ? ` · ${duplexText}` : ''}`;
		const iconBox = add(el('div', 'mf-port-icon'), [
			createPortSvg(p.media),
			p.role === 'wan' ? el('span', 'mf-port-wan-badge', 'W') : null
		]);
		const nameEl = el('span', 'mf-port-name', label), speedEl = el('span', 'mf-port-speed', speedText);
		const cls = `mf-port-item ${up ? 'is-up' : 'is-down'}${slow ? ' is-slow' : ''}${isWide ? ' is-wide' : ''}`;
		return add(el('div', cls, null, { title }), isWide
			? [iconBox, add(el('div', 'mf-port-meta'), [nameEl, speedEl])]
			: [iconBox, nameEl, speedEl]);
	}

	function updatePorts(ports, usbPorts) {
		const ethList = ports || [], usbList = usbPorts || [];
		const sig = JSON.stringify([ethList, usbList].map(list =>
			list.map(p => [p.name, p.label, p.media, p.role, !!p.up, p.speed, p.duplex, p.usb_gen, p.product])
		));
		if (sig === lastPortsSig) return;
		lastPortsSig = sig;
		const total = ethList.length + usbList.length;
		show(ui.portsCard, total > 0);
		if (!total) return;

		const upCnt = ethList.filter(p => p.up).length + usbList.filter(p => p.up).length;
		setText(ui.portsActivePill, `已连接 ${upCnt} / ${total}`);
		const isWide = total <= 6;
		ui.hwPortsRow.classList.toggle('is-wide', isWide);

		if (isWide) {
			show(ui.portsDivider, false);
			show(ui.usbStripEl, false);
			ui.ethStripEl.replaceChildren(...ethList.concat(usbList).map(p => makePortNode(p, true)));
		} else {
			ui.ethStripEl.replaceChildren(...ethList.map(p => makePortNode(p, false)));
			show(ui.portsDivider, usbList.length > 0);
			show(ui.usbStripEl, usbList.length > 0);
			if (usbList.length) ui.usbStripEl.replaceChildren(...usbList.map(p => makePortNode(p, false)));
		}
	}

	function updateRadios(radios) {
		const list = radios || [];
		const sig = JSON.stringify(list.map(r => [r.ssid, r.band, r.channel, r.htmode, r.encryption, r.clients || 0]));
		if (sig === lastRadiosSig) return;
		lastRadiosSig = sig;
		show(ui.wifiCard, list.length > 0);
		show(ui.quickCard, !list.length);
		if (!list.length) return;

		ui.wifiListEl.replaceChildren(...list.map(r => {
			const is5g = r.band === '5 GHz';
			const sub = [r.channel != null && `信道 ${r.channel}`, r.htmode && formatHtmode(r.htmode)].filter(Boolean).join(' · ');
			return add(el('div', 'mf-wifi-row'), [
				el('span', `mf-badge-sm ${is5g ? 'info' : 'ok'}`, is5g ? '5G' : '2.4G'),
				add(el('div', 'mf-wifi-mid'), [
					add(el('div', 'mf-wifi-ssid-row'), [
						el('strong', 'mf-wifi-ssid', r.ssid),
						r.encryption ? el('span', 'mf-wifi-enc' + (r.encryption === '无加密' ? ' is-open' : ''), r.encryption) : null
					]),
					el('span', 'mf-note', sub || r.band)
				]),
				el('span', 'mf-wifi-cnt', `${r.clients || 0} 台`)
			]);
		}));
	}

	return { updatePorts, updateRadios };
}

return baseclass.extend({ create });
