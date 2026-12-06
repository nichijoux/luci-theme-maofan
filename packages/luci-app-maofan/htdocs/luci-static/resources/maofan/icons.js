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
	devices: 'M3 5.5A1.5 1.5 0 0 1 4.5 4h15A1.5 1.5 0 0 1 21 5.5v9A1.5 1.5 0 0 1 19.5 16h-15A1.5 1.5 0 0 1 3 14.5v-9zM8 20h8M12 16v4',
	router: 'M4 14h16a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2zM7 17h.01M11 17h.01M16 14V6M12 14V9M8 14v-3',
	clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
	wifi: 'M5 12.5a10 10 0 0 1 14 0M8.2 15.8a5.5 5.5 0 0 1 7.6 0M12 19h.01',
	wired: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
	tv: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5v9A1.5 1.5 0 0 1 19.5 17h-15A1.5 1.5 0 0 1 3 15.5v-9zM8 20h8',
	desktop: 'M3 4h13v11H3zM6 19h7M9.5 15v4M19 4h3v16h-3zM20.5 8h.01M20.5 17h.01',
	appliance: 'M4 4h16a1 1 0 0 1 1 1v7H3V5a1 1 0 0 1 1-1zM6 9h12M7 15v3M12 15v5M17 15v3',
	camera: 'M5 5h14v9H5zM12 7.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 14v4M8 21l4-3 4 3M8 3h8',
	printer: 'M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7zM17 11h.01',
	docker: 'M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10M7.5 5l9 4',
	laptop: 'M4 6a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 6v9H4V6zM2 18h20',
	phone: 'M7.5 3h9A1.5 1.5 0 0 1 18 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5v-15A1.5 1.5 0 0 1 7.5 3zM12 17.5h.01',
	tablet: 'M5.5 3.5h13A1.5 1.5 0 0 1 20 5v14a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19V5a1.5 1.5 0 0 1 1.5-1.5zM12 17.5h.01',
	nas: 'M4 4h16v6H4zM4 14h16v6H4zM7.5 7h.01M7.5 17h.01',
	speaker: 'M7 3h10a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 17 21H7a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 7 3zM12 7.5h.01M12 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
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
	search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.2-4.2',
	sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z',
	game: 'M6 9h12a4 4 0 0 1 3.9 4.8l-.8 3.6A2.5 2.5 0 0 1 18.7 19c-.9 0-1.7-.4-2.2-1.1L15 16H9l-1.5 1.9A2.7 2.7 0 0 1 5.3 19a2.5 2.5 0 0 1-2.4-1.6l-.8-3.6A4 4 0 0 1 6 9zM8 12v3M6.5 13.5h3M15.5 12.5h.01M17.5 14.5h.01',
	iot: 'M4 10.5L12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.5zM9.5 15a3.5 3.5 0 0 1 5 0M12 17.5h.01'
};

function icon(name, cls) {
	var svg = dom.svgNode('svg', {
		viewBox: '0 0 24 24',
		'aria-hidden': 'true',
		class: 'mf-ico' + (cls ? ' ' + cls : '')
	});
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
		box.title = '';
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
	box.title = vendor ? ('OUI 品牌参考：' + vendor) : '';
	box.classList.add('has-oui-logo');
	box.removeAttribute('data-mf-icon');
	box.replaceChildren(img);
	img.src = url;
}

return baseclass.extend({
	icon: icon,
	renderDeviceIcon: renderDeviceIcon
});
