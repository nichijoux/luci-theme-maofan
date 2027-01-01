'use strict';
'require view';
'require rpc';
'require ui';
'require maofan.dashboard as dashboard';

// LuCI uses the declaration's reject flag to turn ubus errors into
// rejected promises. Otherwise a numeric error can look like success.
function declare(method, params) {
	return rpc.declare({ object: 'maofan', method: method, params: params, expect: {}, reject: true });
}

var snapshot = declare('snapshot', ['history']);
var connections = declare('connections', ['ip', 'proto', 'state', 'q', 'limit', 'graph', 'scope', 'target']);
var deviceSave = declare('device_save', ['mac', 'name', 'icon']);
var staticIpGet = declare('static_ip_get', ['mac']);
var staticIpSave = declare('static_ip_save', ['mac', 'action', 'ip', 'name', 'gateway_mode', 'dns_mode', 'dns']);
var settingsSave = declare('settings_save',
	['wan', 'nav_layout', 'temp_layout', 'brand_title', 'wallpaper_mode', 'update_check', 'oui_icons']);
var networkGet = declare('network_get', ['key']);
var networkSave = declare('network_save', ['key', 'value', 'previous']);
var nat = declare('nat_start');
var updateStart = declare('update_start', ['target_version']);
var updateStatus = declare('update_status');

var reboot = rpc.declare({
	object: 'system',
	method: 'reboot',
	expect: {},
	reject: true
});

function hasMenuPath(tree, path) {
	if (!tree || typeof tree !== 'object' || !path)
		return false;
	var parts = String(path).split('/');
	var node = tree;
	for (var i = 0; i < parts.length; i++) {
		if (!node || !node.children || !node.children[parts[i]])
			return false;
		node = node.children[parts[i]];
	}
	return true;
}

function resolveMenuUrl(tree, candidates, fallback) {
	var picked = fallback;
	if (tree && Array.isArray(candidates)) {
		for (var i = 0; i < candidates.length; i++) {
			if (hasMenuPath(tree, candidates[i])) {
				picked = candidates[i];
				break;
			}
		}
	}
	return (typeof L !== 'undefined' && L.url) ? L.url(picked) : ('/cgi-bin/luci/' + picked);
}

return view.extend({
	load: function() {
		if (ui && ui.menu && typeof ui.menu.load === 'function') {
			return ui.menu.load().catch(function() { return null; });
		}
		return Promise.resolve(null);
	},
	render: function(menuTree) {
		var root = E('div', { 'id': 'maofan-root' });
		dashboard.mount(root, {
			snapshot: function(includeHistory) {
				return snapshot(!!includeHistory);
			},
			connections: function(opts) {
				opts = opts || {};
				return connections(
					opts.ip || '',
					opts.proto || '',
					opts.state || '',
					opts.q || '',
					opts.limit || 200,
					opts.graph || '',
					opts.scope || '',
					opts.target || ''
				);
			},
			deviceSave: function(mac, name, icon) {
				return deviceSave(mac || '', name || '', icon || 'auto');
			},
			staticIpGet: function(mac) {
				return staticIpGet(mac || '');
			},
			staticIpSave: function(opts) {
				opts = opts || {};
				return staticIpSave(
					opts.mac || '',
					opts.action || 'save',
					opts.ip || '',
					opts.name || '',
					opts.gateway_mode || 'inherit',
					opts.dns_mode || 'inherit',
					opts.dns || ''
				);
			},
			settingsSave: function(opts) {
				opts = opts || {};
				return settingsSave(
					opts.wan != null ? String(opts.wan) : 'auto',
					opts.nav_layout === 'top' ? 'top' : 'side',
					opts.temp_layout === 'stack' ? 'stack' : 'grid',
					opts.brand_title != null ? String(opts.brand_title) : '',
					opts.wallpaper_mode != null ? String(opts.wallpaper_mode) : 'bing',
					opts.update_check !== false,
					opts.oui_icons === true
				);
			},
			networkGet: networkGet,
			networkSave: networkSave,
			dhcpUrl: resolveMenuUrl(menuTree, ['admin/network/dhcp'], 'admin/network/dhcp'),
			deviceGatewayUrl: resolveMenuUrl(menuTree, ['admin/network/device-gateway'], 'admin/network/device-gateway'),
			urls: {
				wireless: resolveMenuUrl(menuTree, ['admin/network/wireless'], 'admin/network/wireless'),
				network: resolveMenuUrl(menuTree, ['admin/network/network'], 'admin/network/network'),
				firewall: resolveMenuUrl(menuTree, ['admin/network/firewall'], 'admin/network/firewall'),
				syslog: resolveMenuUrl(menuTree, ['admin/status/logs/syslog', 'admin/status/logs', 'admin/status/syslog'], 'admin/status/syslog'),
				software: resolveMenuUrl(menuTree, ['admin/system/opkg', 'admin/system/package-manager'], 'admin/system/opkg'),
				connectionsGraph: resolveMenuUrl(menuTree, ['admin/status/connections_graph'], 'admin/status/connections_graph')
			},
			nat: nat,
			updateStart: function(targetVersion) {
				return updateStart(targetVersion || '');
			},
			updateStatus: updateStatus,
			rebootNow: function() {
				return reboot().then(function() {
					ui.awaitReconnect();
					return true;
				});
			},
			reboot: function() {
				return new Promise(function(resolve, reject) {
					ui.showModal('重启路由器', [
						E('p', {}, '重启期间网络会暂时断开，确定继续吗？'),
						E('div', { 'class': 'right' }, [
							E('button', {
								'class': 'btn',
								'data-mf-modal-dismiss': '',
								'click': function() {
									ui.hideModal();
									resolve(false);
								}
							}, '取消'),
							E('button', {
								'class': 'btn cbi-button-negative',
								'click': function() {
									ui.hideModal();
									reboot().then(function() {
										ui.awaitReconnect();
										resolve(true);
									}, reject);
								}
							}, '确定重启')
						])
					]);
				});
			}
		});
		return root;
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
