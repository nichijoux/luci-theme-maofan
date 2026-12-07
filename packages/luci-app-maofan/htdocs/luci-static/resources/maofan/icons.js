'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.format as format';

var ICONS = {
	down: 'M12 5v14M6 13l6 6 6-6',
	up: 'M12 19V5M6 11l6-6 6 6',
	link: 'M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.2M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.4-1.4',
	nat: 'M12 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM5 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM19 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM10.5 7.5L6.5 16M13.5 7.5l4 8.5',
	refresh: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5',
	reboot: 'M12 3v7M6.8 6.2a8 8 0 1 0 10.4 0',
	chart: 'M4 19V11M9.5 19V6M15 19v-8M20.5 19V4',
	globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18',
	clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
	wifi: 'M5 12.5a10 10 0 0 1 14 0M8.2 15.8a5.5 5.5 0 0 1 7.6 0M12 19h.01',
	wired: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
	disk: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6zM4 15h16M8 17.5h.01',
	check: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 12.5l2.3 2.3 4.7-4.8',
	alert: 'M12 3L2.5 19.5h19L12 3zM12 9.5v4.5M12 17h.01',
	info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01',
	settings: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
	close: 'M6 6l12 12M18 6L6 18',
	copy: 'M9 9h10v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
	edit: 'M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3zM13.5 6.5l4 4',
	pause: 'M8 5v14M16 5v14',
	play: 'M7 5l12 7-12 7V5z',
	search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.2-4.2'
};

var COLOR_ICONS = {
	phone: [
		['M7 3.5A2 2 0 0 1 9 1.5h6a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-17z', 'mf-ic-body'],
		['M8.6 4.4h6.8v14.2H8.6z', 'mf-ic-panel'],
		['M8.9 14.4l2.4-3.4 1.8 1.9 2.3-3.1v5.8H8.9z', 'mf-ic-accent'],
		['M10.5 2.6h3a.45.45 0 0 1 0 .9h-3a.45.45 0 0 1 0-.9z', 'mf-ic-soft'],
		['M10.4 19.9h3.2a.55.55 0 0 1 0 1.1h-3.2a.55.55 0 0 1 0-1.1z', 'mf-ic-led']
	],
	laptop: [
		['M4 5.8A1.8 1.8 0 0 1 5.8 4h12.4A1.8 1.8 0 0 1 20 5.8v10.2H4V5.8z', 'mf-ic-body'],
		['M5.6 5.6h12.8v8.8H5.6z', 'mf-ic-panel'],
		['M6.8 13l2.9-3.2 2.2 2 2.3-2.5 3 3.2v1.2H6.8z', 'mf-ic-accent'],
		['M2.4 16.5h19.2a.9.9 0 0 1 .7 1.4l-.4.6a1.5 1.5 0 0 1-1.3.7H3.4a1.5 1.5 0 0 1-1.3-.7l-.4-.6a.9.9 0 0 1 .7-1.4z', 'mf-ic-panel-stroke'],
		['M9.8 17.8h4.4', 'mf-ic-soft-line']
	],
	desktop: [
		['M2.4 5.2A1.7 1.7 0 0 1 4.1 3.5h10.8a1.7 1.7 0 0 1 1.7 1.7v8.6a1.7 1.7 0 0 1-1.7 1.7H4.1a1.7 1.7 0 0 1-1.7-1.7V5.2z', 'mf-ic-body'],
		['M4 5.1h11v8.8H4z', 'mf-ic-panel'],
		['M9.5 15.5v3.5M6.3 19.2h6.4', 'mf-ic-detail'],
		['M18 4.2a1.2 1.2 0 0 1 1.2-1.2h1.9a1.2 1.2 0 0 1 1.2 1.2v14.8a1.2 1.2 0 0 1-1.2 1.2h-1.9a1.2 1.2 0 0 1-1.2-1.2V4.2z', 'mf-ic-accent'],
		['M19.3 6.2h1.7M19.3 8.5h1.7', 'mf-ic-soft-line'],
		['M20.15 15.6a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1z', 'mf-ic-led']
	],
	tablet: [
		['M4.5 4.2A2 2 0 0 1 6.5 2.2h11a2 2 0 0 1 2 2v15.6a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V4.2z', 'mf-ic-body'],
		['M6.2 4.3h11.6v13.8H6.2z', 'mf-ic-panel'],
		['M7.6 6h4.4v4.2H7.6zM13.2 6h3.2v4.2h-3.2z', 'mf-ic-accent'],
		['M7.6 11.6h8.8v4.8H7.6z', 'mf-ic-soft'],
		['M12 19.2a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z', 'mf-ic-led']
	],
	tv: [
		['M2.5 5.8A1.8 1.8 0 0 1 4.3 4h15.4a1.8 1.8 0 0 1 1.8 1.8v10.2a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8V5.8z', 'mf-ic-body'],
		['M4.2 5.7h15.6v10.4H4.2z', 'mf-ic-panel'],
		['M10.1 8.2l5.4 2.7-5.4 2.7V8.2z', 'mf-ic-accent'],
		['M8 20.4h8M12 17.8v2.6', 'mf-ic-detail'],
		['M18.3 16.5a.7.7 0 1 0 0 1.4.7.7 0 0 0 0-1.4z', 'mf-ic-led']
	],
	nas: [
		['M3.5 4.8A1.8 1.8 0 0 1 5.3 3h13.4a1.8 1.8 0 0 1 1.8 1.8v5.2a1.2 1.2 0 0 1-1.2 1.2H4.7a1.2 1.2 0 0 1-1.2-1.2V4.8zM3.5 14a1.2 1.2 0 0 1 1.2-1.2h14.6a1.2 1.2 0 0 1 1.2 1.2v5.2a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8V14z', 'mf-ic-body'],
		['M11.6 6.1h6.2v2.2h-6.2zM11.6 15.7h6.2v2.2h-6.2z', 'mf-ic-panel'],
		['M6.7 6.1a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zM6.7 15.7a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2z', 'mf-ic-led'],
		['M9.6 6.4a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6zM9.6 16a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z', 'mf-ic-accent']
	],
	speaker: [
		['M6 4.2A2.2 2.2 0 0 1 8.2 2h7.6A2.2 2.2 0 0 1 18 4.2v15.6a2.2 2.2 0 0 1-2.2 2.2H8.2A2.2 2.2 0 0 1 6 19.8V4.2z', 'mf-ic-body'],
		['M12 10.6a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4z', 'mf-ic-panel'],
		['M12 13.1a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 'mf-ic-accent'],
		['M12 4.9a1.55 1.55 0 1 0 0 3.1 1.55 1.55 0 0 0 0-3.1z', 'mf-ic-led']
	],
	game: [
		['M6.2 8h11.6a4.2 4.2 0 0 1 4.1 5.1l-.8 3.8a2.6 2.6 0 0 1-2.5 2.1c-1 0-1.9-.5-2.4-1.3l-1.4-1.8H9.2l-1.4 1.8a2.7 2.7 0 0 1-2.4 1.3 2.6 2.6 0 0 1-2.5-2.1l-.8-3.8A4.2 4.2 0 0 1 6.2 8z', 'mf-ic-body'],
		['M7.8 10.8v4M5.8 12.8h4', 'mf-ic-soft-line'],
		['M15.4 10.9a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1z', 'mf-ic-led'],
		['M17.8 12.9a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1z', 'mf-ic-accent'],
		['M11 11.4h2v1.2h-2z', 'mf-ic-panel']
	],
	iot: [
		['M4.5 10.6L12 4.3l7.5 6.3v8.2a1.7 1.7 0 0 1-1.7 1.7H6.2a1.7 1.7 0 0 1-1.7-1.7v-8.2z', 'mf-ic-body'],
		['M2.6 11.1L12 3.1l9.4 8-1.3 1.5L12 5.8l-8.1 6.8-1.3-1.5z', 'mf-ic-accent'],
		['M8.6 14.3a4.8 4.8 0 0 1 6.8 0M10.2 16.3a2.6 2.6 0 0 1 3.6 0', 'mf-ic-accent-line'],
		['M12 17.6a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3z', 'mf-ic-led']
	],
	router: [
		['M3.5 13.4h17a2 2 0 0 1 2 2v3.1a2 2 0 0 1-2 2h-17a2 2 0 0 1-2-2v-3.1a2 2 0 0 1 2-2z', 'mf-ic-body'],
		['M7.2 13.4V8.5M12 13.4V6.8M16.8 13.4V8.5', 'mf-ic-detail'],
		['M9.3 4.8a4.2 4.2 0 0 1 5.4 0', 'mf-ic-accent-line'],
		['M6.7 15.9a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1zM10.2 15.9a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1z', 'mf-ic-led'],
		['M15.8 16.2h3.6a.75.75 0 0 1 0 1.5h-3.6a.75.75 0 0 1 0-1.5z', 'mf-ic-accent']
	],
	appliance: [
		['M3 5.2A1.7 1.7 0 0 1 4.7 3.5h14.6A1.7 1.7 0 0 1 21 5.2v6.6a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 11.8V5.2z', 'mf-ic-body'],
		['M5.5 9.2h13v2.3h-13z', 'mf-ic-panel'],
		['M17.8 5.6a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9z', 'mf-ic-led'],
		['M7.5 15.5c-.6 1.2.6 2.1 0 3.3M12 15.2c-.6 1.5.6 2.6 0 4.1M16.5 15.5c-.6 1.2.6 2.1 0 3.3', 'mf-ic-accent-line']
	],
	camera: [
		['M4.2 6.8A1.8 1.8 0 0 1 6 5h12a1.8 1.8 0 0 1 1.8 1.8v8.4A1.8 1.8 0 0 1 18 17H6a1.8 1.8 0 0 1-1.8-1.8V6.8z', 'mf-ic-body'],
		['M12 7.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2z', 'mf-ic-accent'],
		['M12 9.1a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8z', 'mf-ic-panel'],
		['M17.2 7a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9z', 'mf-ic-led'],
		['M9 3.4h6M12 17v3M8.5 21.1l3.5-1.6 3.5 1.6', 'mf-ic-detail']
	],
	printer: [
		['M4.2 8.5h15.6a1.7 1.7 0 0 1 1.7 1.7v5.6a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5v-5.6a1.7 1.7 0 0 1 1.7-1.7z', 'mf-ic-body'],
		['M7.2 3.4h9.6v5.1H7.2zM7.2 14h9.6v6.6H7.2z', 'mf-ic-panel-stroke'],
		['M9.3 16.4h5.4M9.3 18.4h3.6', 'mf-ic-accent-line'],
		['M17.6 10.6a1.05 1.05 0 1 0 0 2.1 1.05 1.05 0 0 0 0-2.1z', 'mf-ic-led']
	],
	docker: [
		['M12 2.8l8.2 4.3v9.8L12 21.2 3.8 16.9V7.1L12 2.8z', 'mf-ic-body'],
		['M12 2.8l8.2 4.3L12 11.4 3.8 7.1 12 2.8z', 'mf-ic-panel'],
		['M12 11.4l8.2-4.3v9.8L12 21.2v-9.8z', 'mf-ic-accent'],
		['M12 11.4v9.8M3.8 7.1L12 11.4l8.2-4.3', 'mf-ic-detail'],
		['M7.9 5l8.2 4.3', 'mf-ic-soft-line']
	],
	devices: [
		['M3 5.4A1.8 1.8 0 0 1 4.8 3.6h14.4A1.8 1.8 0 0 1 21 5.4v9.8a1.8 1.8 0 0 1-1.8 1.8H4.8A1.8 1.8 0 0 1 3 15.2V5.4z', 'mf-ic-body'],
		['M4.8 5.4h14.4v9.8H4.8z', 'mf-ic-panel'],
		['M9.3 8.1a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z', 'mf-ic-accent'],
		['M13.2 9.1h3.8v1.2h-3.8zM13.2 11.3h2.6v1.1h-2.6z', 'mf-ic-led'],
		['M8.5 20.3h7M12 17v3.3', 'mf-ic-detail']
	],
	sparkles: [
		['M10.8 3l1.7 5.1 5.1 1.7-5.1 1.7-1.7 5.1-1.7-5.1L4 9.8l5.1-1.7L10.8 3z', 'mf-ic-body'],
		['M18.4 13.8l.85 2.35 2.35.85-2.35.85-.85 2.35-.85-2.35-2.35-.85 2.35-.85.85-2.35z', 'mf-ic-accent'],
		['M18.1 3.1l.6 1.65 1.65.6-1.65.6-.6 1.65-.6-1.65-1.65-.6 1.65-.6.6-1.65z', 'mf-ic-led']
	]
};

function icon(name, cls) {
	var layers = COLOR_ICONS[name];
	var svg = dom.svgNode('svg', {
		viewBox: '0 0 24 24',
		'aria-hidden': 'true',
		class: 'mf-ico' + (layers ? ' mf-ico-layered' : '') + (cls ? ' ' + cls : '')
	});
	if (layers) {
		layers.forEach(function(layer) {
			svg.appendChild(dom.svgNode('path', { d: layer[0], class: layer[1] }));
		});
		return svg;
	}
	var d = ICONS[name] || ICONS.info;
	svg.appendChild(dom.svgNode('path', { d: d }));
	return svg;
}

var DEVICE_ICONS = ['phone', 'laptop', 'desktop', 'tablet', 'tv', 'nas', 'speaker',
	'game', 'iot', 'router', 'appliance', 'camera', 'printer', 'docker', 'devices'];
var OUI_URL = /^\/luci-static\/resources\/oui\/(?:[a-z0-9_-][a-z0-9_.-]*\/)*[a-z0-9_-][a-z0-9_.-]*\.(svg|png)$/i;
var failedLogos = new Map();

function safeOuiUrl(url) {
	return typeof url === 'string' && url.length <= 240
		&& url.indexOf('/luci-static/resources/oui/') === 0
		&& url.indexOf('..') === -1 && !/[^A-Za-z0-9_./-]/.test(url) && OUI_URL.test(url);
}

// Both the client table and drawer use this priority and the same image fallback.
function renderDeviceIcon(box, client, enabled, cls) {
	client = client || {};
	var manual = DEVICE_ICONS.indexOf(client.icon) !== -1;
	var key = manual ? client.icon : format.guessDeviceIcon(client.name);
	var url = !manual && enabled === true && safeOuiUrl(client.oui_icon) ? client.oui_icon : '';
	var vendor = typeof client.oui_vendor === 'string' ? client.oui_vendor : '';
	var failedAt = failedLogos.get(url);
	var failed = failedAt != null && Date.now() - failedAt < 60000;
	var sig = JSON.stringify([key, url, vendor, cls, failed]);
	if (box._mfIconSig === sig)
		return;
	box._mfIconSig = sig;

	function fallback() {
		box.classList.remove('has-oui-logo');
		box.setAttribute('data-mf-icon', key);
		dom.setTooltip(box, '');
		box.replaceChildren(icon(key, cls));
	}

	if (!url || failed) {
		fallback();
		return;
	}
	var img = dom.el('img', 'mf-oui-logo');
	img.alt = '';
	img.setAttribute('aria-hidden', 'true');
	img.decoding = 'async';
	img.onerror = function() {
		if (failedLogos.size >= 128)
			failedLogos.delete(failedLogos.keys().next().value);
		failedLogos.set(url, Date.now());
		if (box.firstChild === img) {
			box._mfIconSig = null;
			fallback();
		}
	};
	dom.setTooltip(box, vendor ? ('OUI 品牌参考：' + vendor) : '', 'top');
	box.classList.add('has-oui-logo');
	box.removeAttribute('data-mf-icon');
	box.replaceChildren(img);
	img.src = url;
}

return baseclass.extend({
	icon: icon,
	renderDeviceIcon: renderDeviceIcon
});
