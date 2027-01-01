'use strict';
'require view';
'require rpc';
'require maofan.connections_graph_page as graphPage';

var connections = rpc.declare({
	object: 'maofan',
	method: 'connections',
	params: ['ip', 'proto', 'state', 'q', 'limit', 'graph', 'scope', 'target'],
	expect: {},
	reject: true
});

function readQuery() {
	var out = {};
	if (typeof window === 'undefined' || !window.location || !window.location.search)
		return out;
	try {
		var params = new URLSearchParams(window.location.search);
		['ip', 'proto', 'state', 'q', 'graph', 'scope', 'metric', 'target'].forEach(function(key) {
			var v = params.get(key);
			if (v != null && v !== '')
				out[key] = v;
		});
	} catch (e) {}
	return out;
}

return view.extend({
	render: function() {
		var root = E('div', { 'id': 'maofan-connections-graph-root' });
		var homeUrl = (typeof L !== 'undefined' && L.url) ? L.url('admin/dashboard') : '/cgi-bin/luci/admin/dashboard';
		graphPage.mount(root, {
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
			homeUrl: homeUrl
		}, readQuery());
		return root;
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
