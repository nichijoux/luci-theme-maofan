import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = new URL('./connections_graph_backend.test.lua', import.meta.url);
// Frozen pre-graph entry point: compare full decoded responses, including field
// absence, original tuple semantics, ranking, filters and legacy device chips.
const legacy = fileURLToPath(new URL('./fixtures/connections_legacy.lua', import.meta.url));
const cases = {
	modes: 'IP/port/subnet aggregation exposes the complete graph schema and node states',
	full_scan: '650 flows aggregate fully while entries retain the best 200',
	rates: 'per-flow deltas divide by actual three- and five-second sampling intervals',
	new_and_reset: 'new/reset flows contribute zero and closed-flow baselines are evicted',
	zero_interval: 'same-second requests and clock rollback cannot invent or discard rates',
	accounting: 'missing/partial byte counters remain unknown throughout aggregates',
	baseline_cap: '17000 live flows respect the 16384 baseline cap and prune expired/overflow data',
	cache_expiry: 'boot-local cache TTL, signature and empty snapshots invalidate stale rates',
	scope_and_ignored: 'external/all scope handles both tuple ends, IPv4/IPv6 and separate exclusions',
	directions: 'inbound and NAT reply ownership flips rates, services and exact drilldown consistently',
	filters: 'graph/list/summary share IP, protocol, raw/group state, query and target filters',
	device_cap: 'device budget omits flows exactly without pretending rates were sampled',
	target_cap: 'target budget cannot leave partially initialized devices in sorting',
	edge_cap: 'edge budget cannot leave orphan nodes and still accepts existing relations',
	legacy: 'requests without graph exactly match the frozen legacy API across 19 filter/limit cases'
};

for (const [name, description] of Object.entries(cases)) {
	test(`Lua 5.1 backend: ${description}`, { timeout: 60000 }, () => {
		const result = runLua(fixture, [name, legacy], { cwd: root, timeout: 55000, maxBuffer: 1024 * 1024 });
		assert.ifError(result.error);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(result.stdout.trim()), { case: name, runtime: 'Lua 5.1', passed: true });
	});
}
