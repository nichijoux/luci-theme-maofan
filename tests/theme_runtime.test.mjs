import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const shell = readFileSync(new URL('../packages/luci-theme-maofan/src/theme/shell.js', import.meta.url), 'utf8');
const dispatcher = shell.slice(shell.indexOf('\tvar luciContainerListeners'), shell.indexOf('\n\tmountThemeLegacyIcons'));

function element(id, parent = null) {
	return {
		id, nodeType: 1, parentElement: parent, isConnected: true,
		contains(other) {
			for (let node = other; node; node = node.parentElement)
				if (node === this) return true;
			return false;
		},
		closest() {
			for (let node = this; node; node = node.parentElement)
				if (node.table) return node;
			return null;
		}
	};
}

function runtime() {
	const body = element('body');
	const main = element('maincontent', body);
	const nodes = { maincontent: main };
	const observers = [], frames = [], events = [];
	class Observer {
		constructor(callback) { this.callback = callback; observers.push(this); }
		observe(target, options) { this.target = target; this.options = options; }
		disconnect() { this.disconnected = true; }
	}
	const document = { body, getElementById: id => nodes[id] || null, dispatchEvent: event => events.push(event) };
	const observe = new Function('document', 'MutationObserver', 'requestAnimationFrame', 'CustomEvent',
		dispatcher + '\nreturn observeLuciContainers;')(document, Observer, callback => frames.push(callback),
		class { constructor(type, init) { this.type = type; this.detail = init.detail; } });
	return { body, main, nodes, observers, frames, events, observe,
		flush() { const callbacks = frames.splice(0); callbacks.forEach(callback => callback()); } };
}

test('dispatcher shares one observer per container, batches roots and supports unsubscribe', () => {
	const rt = runtime();
	const scans = [], batches = [];
	const unsubscribe = rt.observe(root => scans.push(root), (records, roots) => batches.push({ records, roots }));
	for (let i = 0; i < 12; i++) rt.observe(() => {});
	assert.equal(rt.observers.filter(o => o.target === rt.main).length, 1);
	assert.deepEqual(scans, [rt.main]);
	const table = element('table', rt.main); table.table = true;
	const cell = element('cell', table);
	const added = element('added', cell);
	const observer = rt.observers.find(o => o.target === rt.main);
	observer.callback([{ type: 'childList', target: cell, addedNodes: [added] }]);
	observer.callback([{ type: 'characterData', target: { nodeType: 3, parentElement: cell }, addedNodes: [] }]);
	assert.equal(rt.frames.length, 1);
	rt.flush();
	assert.deepEqual(scans, [rt.main, table]);
	assert.equal(batches[0].records.length, 2);
	assert.deepEqual(batches[0].roots, [table]);
	assert.equal(rt.events[0].type, 'mf:luci-mutations');
	assert.deepEqual(rt.events[0].detail.roots, [table]);
	unsubscribe();
	observer.callback([{ type: 'childList', target: cell, addedNodes: [] }]);
	rt.flush();
	assert.equal(scans.length, 2);
});

test('dispatcher keeps ordered siblings, drops detached and nested roots without pairwise scans', () => {
	const rt = runtime(), main = rt.main;
	const siblings = Array.from({ length: 2048 }, (_, i) => element(String(i), main));
	const child = element('child', siblings[500]), detached = element('detached');
	detached.isConnected = false;
	let comparisons = 0;
	for (const sibling of siblings) {
		const contains = sibling.contains;
		sibling.contains = node => { comparisons++; return contains.call(sibling, node); };
	}
	const observer = rt.observers.find(o => o.target === main);
	observer.callback([{ type: 'childList', target: main, addedNodes: [child, ...siblings, detached] }]);
	rt.flush();
	assert.deepEqual(rt.events[0].detail.roots, siblings);
	assert.ok(comparisons < siblings.length * 10, 'quadratic root comparison on bulk insertion');
});

test('dispatcher attaches late modal once and disconnects detached containers', () => {
	const rt = runtime();
	const seen = [];
	rt.observe(root => seen.push(root));
	const bodyObserver = rt.observers.find(o => o.target === rt.body);
	const overlay = element('modal_overlay', rt.body);
	rt.nodes.modal_overlay = overlay;
	bodyObserver.callback([]);
	bodyObserver.callback([]);
	assert.deepEqual(seen, [rt.main, overlay]);
	assert.equal(rt.observers.filter(o => o.target === overlay).length, 1);
	rt.main.isConnected = false;
	delete rt.nodes.maincontent;
	bodyObserver.callback([]);
	assert.equal(rt.observers.find(o => o.target === rt.main).disconnected, true);
});

const pageRuntimeSource = shell.slice(0, shell.indexOf('function mountTheme()'));
const helpers = readFileSync(new URL('../packages/luci-theme-maofan/src/theme/00-helpers.js', import.meta.url), 'utf8');
function pageLoader(page = '', path = '', allowed = true) {
	const scripts = [], listeners = new Map(), mounts = [];
	const window = { location: { pathname: path }, L: { hasViewPermission: () => allowed }, crypto: {} };
	const document = {
		body: { getAttribute: () => page, dataset: { page } },
		head: { appendChild: script => scripts.push(script) },
		getElementsByTagName: () => [{ getAttribute: () => '/custom/media/theme.js?v=old' }],
		createElement: () => ({ remove() { this.removed = true; } }),
		addEventListener: (type, callback) => listeners.set(type, callback)
	};
	const observe = () => {};
	const runtime = new Function('window', 'document', helpers + '\n' + pageRuntimeSource
		+ '\nreturn initThemePageRuntime(arguments[2], "test-version");')(window, document, observe);
	return { runtime, scripts, window, observe, mounts,
		notify() { listeners.get('mf:luci-mutations')(); },
		register(key) { runtime.registerPage(key, (...args) => mounts.push(args)); },
		async settle() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
	};
}

test('ordinary pages never request or evaluate page bundles', async () => {
	for (const page of ['admin-dashboard', 'admin-status-overview', 'admin-network-network', 'admin-network-wireless',
		'admin-status-routes-other', 'admin-system-crontab-extra']) {
		const rt = pageLoader(page);
		rt.notify(); rt.notify();
		await rt.runtime.loadPage();
		assert.equal(rt.scripts.length, 0);
		assert.equal(rt.mounts.length, 0);
	}
});

test('page loader selects exactly one bundle by page or path and shares its Promise', async () => {
	const cases = [
		['admin-system-crontab', 'crontab'], ['admin-status-iptables', 'firewall-status'],
		['admin-status-nftables', 'firewall-status'], ['admin-status-routes', 'routes-processes'],
		['admin-status-processes', 'routes-processes'], ['admin-system-opkg', 'package-upload'],
		['admin-system-packages', 'package-upload'], ['admin-system-package-manager', 'package-upload']
	];
	for (const [page, key] of cases) {
		for (const byPath of [false, true]) {
			const path = '/cgi-bin/luci/' + page.replace(/^admin-(system|status)-/, 'admin/$1/') + '/';
			const rt = pageLoader(byPath ? '' : page, byPath ? path : '');
			const first = rt.runtime.loadPage();
			assert.equal(first, rt.runtime.loadPage());
			rt.notify();
			assert.equal(rt.scripts.length, 1);
			assert.equal(rt.scripts[0].src, `/custom/media/pages/${key}.js?v=test-version`);
			rt.register(key);
			rt.register(key);
			assert.equal(rt.mounts.length, 1);
			assert.equal(rt.mounts[0][0], rt.observe);
			assert.equal(rt.mounts[0][1], rt.runtime.createSvgEl);
			rt.scripts[0].onload();
			await first;
			rt.notify();
			assert.equal(rt.scripts.length, 1);
		}
	}
});

test('page loader retries failed downloads and bundles that fail to register', async () => {
	const rt = pageLoader('admin-system-crontab');
	const failed = rt.runtime.loadPage();
	rt.scripts[0].onerror();
	await assert.rejects(failed, /Unable to load/);
	assert.equal(rt.scripts[0].removed, true);
	rt.notify();
	const unregistered = rt.runtime.loadPage();
	rt.scripts[1].onload();
	await assert.rejects(unregistered, /did not register/);
	assert.equal(rt.scripts[1].removed, true);
	rt.notify();
	const loaded = rt.runtime.loadPage();
	rt.register('crontab');
	rt.scripts[2].onload();
	await loaded;
	assert.equal(rt.mounts.length, 1);
});

test('package loader preserves permission and crypto guards', async () => {
	const denied = pageLoader('admin-system-opkg', '', false);
	denied.notify();
	assert.equal(denied.scripts.length, 0);
	const rt = pageLoader('admin-dashboard');
	rt.window.location.pathname = '/cgi-bin/luci/admin/system/packages';
	delete rt.window.crypto;
	await rt.runtime.loadPage();
	assert.equal(rt.scripts.length, 0);
	delete rt.window.L;
	await rt.runtime.loadPage();
	assert.equal(rt.scripts.length, 0);
});

const loader = shell.slice(shell.indexOf('\tfunction initRealtimeChartsLoader()'), shell.indexOf('\n\tinitRealtimeChartsLoader();'));
function chartLoader(page, chart = true) {
	const scripts = [], listeners = new Map();
	let initialQueries = 0;
	const document = {
		body: { getAttribute: () => page },
		head: { appendChild: script => scripts.push(script) },
		getElementsByTagName: () => [],
		createElement: () => ({ remove() { this.removed = true; } }),
		getElementById: () => ({ querySelector() { initialQueries++; return null; } }),
		addEventListener: (type, callback) => listeners.set(type, callback),
		removeEventListener: type => listeners.delete(type)
	};
	new Function('document', 'window', 'THEME_VER', loader + '\ninitRealtimeChartsLoader();')(document, { Chart: chart }, 'test');
	return { scripts, listeners, get initialQueries() { return initialQueries; },
		async settle() { for (let i = 0; i < 8; i++) await Promise.resolve(); },
		notify(nodes) { listeners.get('mf:luci-mutations')?.({ detail: { mutations: [{ addedNodes: nodes }] } }); }
	};
}

test('chart loader stays idle on other pages and retries failed shared loads', async () => {
	const rt = chartLoader('admin-status-overview', false);
	assert.equal(rt.scripts.length, 0);
	assert.equal(rt.initialQueries, 1);
	rt.notify([{ nodeType: 1, matches: () => false, querySelector: () => null }]);
	// Ordinary theme SVG icons must never request chart assets.
	rt.notify([{ nodeType: 1, matches: selector => selector === 'svg, svg *', querySelector: () => null }]);
	assert.equal(rt.scripts.length, 0);
	const svg = { nodeType: 1, matches: () => true };
	rt.notify([svg]);
	rt.notify([svg]);
	assert.equal(rt.scripts.length, 1);
	assert.match(rt.scripts[0].src, /vendor\/chart/);
	rt.scripts[0].onerror();
	await rt.settle();
	assert.equal(rt.scripts[0].removed, true);
	rt.notify([svg]);
	assert.equal(rt.scripts.length, 2);
	rt.scripts[1].onload();
	await rt.settle();
	assert.equal(rt.scripts.length, 3);
	assert.match(rt.scripts[2].src, /realtime-charts/);
	rt.scripts[2].onload();
	await rt.settle();
	assert.equal(rt.listeners.has('mf:luci-mutations'), false);
	assert.equal(rt.initialQueries, 1);
});

test('chart loader uses exact realtime pages and retries enhancer failures', async () => {
	const rt = chartLoader('admin-status-realtime-traffic');
	await rt.settle();
	assert.equal(rt.scripts.length, 1);
	assert.match(rt.scripts[0].src, /realtime-charts/);
	rt.scripts[0].onerror();
	await rt.settle();
	rt.notify([{ nodeType: 1, matches: () => true }]);
	await rt.settle();
	assert.equal(rt.scripts.length, 2);
	const other = chartLoader('admin-status-realtime-unrelated');
	await other.settle();
	assert.equal(other.scripts.length, 0);
});
