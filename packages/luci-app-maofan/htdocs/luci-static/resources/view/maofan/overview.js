'use strict';
'require view';
'require rpc';
'require ui';
'require maofan.dashboard as dashboard';

const call = (method, params, extra) => rpc.declare(
	Object.assign({ object: 'maofan', method, expect: {} }, params ? { params } : null, extra)
);

const snapshot = call('snapshot', ['history']);
const connections = call('connections', ['ip', 'proto', 'state', 'q', 'limit']);
const deviceSave = call('device_save', ['mac', 'name', 'icon']);
const staticIpGet = call('static_ip_get', ['mac']);
const staticIpSave = call('static_ip_save', ['mac', 'action', 'ip', 'name', 'gateway_mode', 'dns_mode', 'dns']);
const settingsSave = call('settings_save', ['wan', 'nav_layout', 'temp_layout', 'brand_title', 'wallpaper_mode', 'update_check', 'oui_icons', 'upstream_names', 'upstream_dns'], { reject: true });
const networkGet = call('network_get', ['key'], { raise: true });
const networkSave = call('network_save', ['key', 'value', 'previous'], { raise: true });
const nat = call('nat_start');
const reboot = rpc.declare({ object: 'system', method: 'reboot', expect: {} });

function hasMenuPath(tree, path) {
	if (!tree || typeof tree !== 'object' || !path) return false;
	let node = tree;
	for (const part of String(path).split('/')) {
		if (!node || !node.children || !node.children[part]) return false;
		node = node.children[part];
	}
	return true;
}

function resolveMenuUrl(tree, candidates, fallback) {
	const picked = (tree && Array.isArray(candidates) && candidates.find(c => hasMenuPath(tree, c))) || fallback;
	return typeof L !== 'undefined' && L.url ? L.url(picked) : `/cgi-bin/luci/${picked}`;
}

return view.extend({
	load() {
		return ui && ui.menu && typeof ui.menu.load === 'function'
			? ui.menu.load().catch(() => null)
			: Promise.resolve(null);
	},
	render(menuTree) {
		const root = E('div', { id: 'maofan-root' });
		const url = (list, fb) => resolveMenuUrl(menuTree, list, fb || list[0]);
		dashboard.mount(root, {
			snapshot: includeHistory => snapshot(!!includeHistory),
			connections: (o = {}) => connections(o.ip || '', o.proto || '', o.state || '', o.q || '', o.limit || 200),
			deviceSave: (mac, name, icon) => deviceSave(mac || '', name || '', icon || 'auto'),
			staticIpGet: mac => staticIpGet(mac || ''),
			staticIpSave: (o = {}) => staticIpSave(
				o.mac || '', o.action || 'save', o.ip || '', o.name || '',
				o.gateway_mode || 'inherit', o.dns_mode || 'inherit', o.dns || ''
			),
			settingsSave: (o = {}) => settingsSave(
				o.wan != null ? String(o.wan) : 'auto',
				o.nav_layout === 'top' ? 'top' : 'side',
				o.temp_layout === 'stack' ? 'stack' : 'grid',
				o.brand_title != null ? String(o.brand_title) : '',
				o.wallpaper_mode != null ? String(o.wallpaper_mode) : 'bing',
				o.update_check !== false,
				o.oui_icons !== false,
				o.upstream_names !== false,
				o.upstream_dns != null ? String(o.upstream_dns) : ''
			),
			networkGet, networkSave, nat,
			dhcpUrl: url(['admin/network/dhcp']),
			deviceGatewayUrl: url(['admin/network/device-gateway']),
			urls: {
				wireless: url(['admin/network/wireless']),
				network: url(['admin/network/network']),
				firewall: url(['admin/network/firewall']),
				syslog: url(['admin/status/logs/syslog', 'admin/status/logs', 'admin/status/syslog'], 'admin/status/syslog'),
				software: url(['admin/system/opkg', 'admin/system/package-manager'], 'admin/system/opkg')
			},
			reboot: () => new Promise((resolve, reject) => {
				ui.showModal('重启路由器', [
					E('p', {}, '重启期间网络会暂时断开，确定继续吗？'),
					E('div', { class: 'right' }, [
						E('button', { class: 'btn', 'data-mf-modal-dismiss': '', click: () => { ui.hideModal(); resolve(false); } }, '取消'),
						E('button', {
							class: 'btn cbi-button-negative',
							click: () => { ui.hideModal(); reboot().then(() => { ui.awaitReconnect(); resolve(true); }, reject); }
						}, '确定重启')
					])
				]);
			})
		});
		return root;
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
