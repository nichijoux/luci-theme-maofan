import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rpcdPath = fileURLToPath(new URL('../packages/maofan-data/root/usr/libexec/rpcd/maofan', import.meta.url));
const overviewPath = fileURLToPath(new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/view/maofan/overview.js', import.meta.url));
const overviewSource = readFileSync(overviewPath, 'utf8');
const connectionParams = ['ip', 'proto', 'state', 'q', 'limit', 'graph', 'scope', 'target'];
const defaultArgs = ['', '', '', '', 200, '', '', ''];

function loadOverview() {
	const declarations = [];
	const calls = [];
	const response = Promise.resolve({ entries: [] });
	let api;
	const view = vm.runInNewContext(`(function() {\n${overviewSource}\n})()`, {
		view: { extend: definition => definition },
		rpc: {
			declare(definition) {
				assert.equal(definition.reject, true, definition.method + ' should reject ubus error codes');
				const declaration = {
					object: definition.object,
					method: definition.method,
					params: Array.from(definition.params || [])
				};
				declarations.push(declaration);
				return (...args) => {
					calls.push({
						object: declaration.object,
						method: declaration.method,
						args,
						payload: Object.fromEntries(declaration.params.map((name, index) => [name, args[index]]))
					});
					return response;
				};
			}
		},
		ui: {},
		dashboard: { mount: (_, value) => { api = value; } },
		E: () => ({})
	}, { filename: overviewPath, timeout: 1000 });
	view.render(null);
	assert.equal(typeof api?.connections, 'function');
	return { api, declarations, calls, response };
}

test('real rpcd list declares optional graph, scope and target after legacy connection parameters', () => {
	const result = spawnSync('sh', [rpcdPath.replaceAll('\\', '/'), 'list'], {
		encoding: 'utf8', timeout: 10000, windowsHide: true
	});
	assert.ifError(result.error);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, '');
	const methods = JSON.parse(result.stdout);
	assert.deepEqual(Object.keys(methods.connections), connectionParams);
	assert.deepEqual(methods.connections, Object.fromEntries(connectionParams.map((name, index) => [name, defaultArgs[index]])));
});

test('overview VM declares the exact connections RPC object, method and parameter order', () => {
	const { declarations } = loadOverview();
	assert.deepEqual(declarations.filter(definition => definition.method === 'connections'), [{
		object: 'maofan', method: 'connections', params: connectionParams
	}]);
});

test('overview VM forwards all filter and graph values in RPC order and returns the RPC result', () => {
	const { api, calls, response } = loadOverview();
	const options = {
		ip: 'aa:bb:cc:00:00:01', proto: 'tcp', state: 'connecting', q: 'HTTPS :443',
		limit: 37, graph: 'port', scope: 'all', target: '[2001:4860::8888]:443'
	};
	assert.strictEqual(api.connections(options), response);
	assert.deepEqual(calls, [{
		object: 'maofan',
		method: 'connections',
		args: ['aa:bb:cc:00:00:01', 'tcp', 'connecting', 'HTTPS :443', 37, 'port', 'all', '[2001:4860::8888]:443'],
		payload: options
	}]);
});

test('overview VM preserves graph grouping, scope and exact drilldown values', () => {
	const { api, calls } = loadOverview();
	for (const options of [
		{ graph: 'ip', scope: 'external', target: '8.8.8.8' },
		{ graph: 'port', scope: 'all', target: '8.8.8.8:53' },
		{ graph: 'subnet', scope: 'external', target: '203.0.113.0/24' }
	]) {
		api.connections(options);
		assert.deepEqual(calls.at(-1).args, ['', '', '', '', 200, options.graph, options.scope, options.target]);
	}
});

test('overview VM keeps legacy filter calls compatible with empty graph options', () => {
	const { api, calls } = loadOverview();
	api.connections({ ip: '192.168.1.10', proto: 'udp', state: 'established', q: 'DNS', limit: 50 });
	assert.deepEqual(calls[0].args, ['192.168.1.10', 'udp', 'established', 'DNS', 50, '', '', '']);
	assert.deepEqual(calls[0].payload, {
		ip: '192.168.1.10', proto: 'udp', state: 'established', q: 'DNS', limit: 50,
		graph: '', scope: '', target: ''
	});
});

test('overview VM defaults omitted, null and empty options to the legacy request', () => {
	const { api, calls } = loadOverview();
	api.connections();
	api.connections(undefined);
	api.connections(null);
	api.connections({});
	api.connections({ ip: '', proto: '', state: '', q: '', limit: 0, graph: '', scope: '', target: '' });
	assert.equal(calls.length, 5);
	for (const call of calls)
		assert.deepEqual(call.args, defaultArgs);
});

test('overview VM defaults each omitted graph option independently without enabling graph mode', () => {
	const { api, calls } = loadOverview();
	api.connections({ scope: 'all', target: '8.8.8.8' });
	api.connections({ graph: 'ip' });
	api.connections({ graph: 'subnet', scope: 'external' });
	assert.deepEqual(calls.map(call => call.args.slice(5)), [
		['', 'all', '8.8.8.8'],
		['ip', '', ''],
		['subnet', 'external', '']
	]);
});
