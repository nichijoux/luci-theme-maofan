'use strict';
'require baseclass';

const RESERVED_V4 = [
	[0, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16],
	[0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24], [0xc0586300, 24],
	[0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24], [0xe0000000, 3]
];

function public4(ip) {
	if (typeof ip !== 'string' || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false;
	const a = ip.split('.').map(Number);
	if (a.some(n => n > 255)) return false;
	const n = (a[0] * 16777216 + a[1] * 65536 + a[2] * 256 + a[3]) >>> 0;
	return !RESERVED_V4.some(([base, mask]) => (n >>> (32 - mask)) === (base >>> (32 - mask)));
}

function ipStatus(wan, nat, now) {
	const name = wan && wan.role === 'lan' ? 'LAN' : 'WAN';
	if (!wan || !wan.up || !wan.ip) return { kind: 'muted', text: `${name} IPv4 未连接` };
	if (!nat || !nat.public_ip) return { kind: 'muted', text: '尚未检测公网 IPv4' };
	if (nat.wan_ip !== wan.ip || nat.device !== wan.device || now - nat.time > 86400)
		return { kind: 'muted', text: '检测结果已过期，请重新检测' };
	if (wan.ip === nat.public_ip && public4(wan.ip)) return { kind: 'ok', text: '拥有公网 IPv4' };
	if (wan.ip !== nat.public_ip && public4(nat.public_ip)) return { kind: 'warn', text: '上游可能还有一层 NAT' };
	return { kind: 'muted', text: '公网 IPv4 结果无法确认' };
}

function uplink(wan) {
	const w = wan || {}, role = w.role === 'lan' ? 'lan' : 'wan';
	const bypass = role === 'lan' && !!w.bypass, name = role === 'lan' ? 'LAN' : 'WAN', up = !!w.up;
	return {
		role, bypass, up, name,
		status: up ? (bypass ? '旁路由 · 已联网' : (role === 'lan' ? 'LAN 已连接' : '网络正常')) : `${name} 未连接`,
		rxNote: `${name} 实际接收速率`, txNote: `${name} 实际发送速率`, ipLabel: `${name} IPv4`,
		proto: bypass ? '旁路由' : (role === 'lan' ? 'LAN 接入' : null),
		natTitle: bypass ? '上游 NAT' : 'NAT 类型', natNote: bypass ? '上游' : 'WAN 口'
	};
}

function delta(now, before, seconds, maxWindow) {
	const limit = maxWindow == null ? 35 : maxWindow;
	return !Number.isFinite(now) || !Number.isFinite(before) || seconds <= 0 || seconds > limit || now < before
		? null : (now - before) / seconds;
}

function cpu(now, before) {
	if (!now || !before || now.length !== before.length) return null;
	const d = now.map((v, i) => v - before[i]);
	if (d.some(v => v < 0)) return null;
	const total = d.slice(0, 8).reduce((a, b) => a + b, 0);
	return total > 0 ? 100 * (1 - (d[3] + (d[4] || 0)) / total) : null;
}

const numOrNull = v => { const n = v == null ? NaN : Number(v); return Number.isFinite(n) ? n : null; };

function normalizeSample(pt) {
	if (Array.isArray(pt) && pt.length >= 3) {
		const time = Number(pt[0]);
		return Number.isFinite(time) ? { time, rx: numOrNull(pt[1]), tx: numOrNull(pt[2]) } : null;
	}
	if (pt && typeof pt === 'object' && Number.isFinite(Number(pt.time)))
		return { time: Number(pt.time), rx: numOrNull(pt.rx), tx: numOrNull(pt.tx) };
	return null;
}

function mergeHistory(existing, incoming, now, maxAge) {
	const cutoff = now - (maxAge == null ? 900 : maxAge);
	const normalize = list => {
		const out = [];
		let ordered = true, prev = -Infinity;
		for (const item of list || []) {
			const s = normalizeSample(item);
			if (!s || s.time < cutoff || s.time > now + 10) continue;
			if (s.time < prev) ordered = false;
			prev = s.time; out.push(s);
		}
		if (!ordered) out.sort((a, b) => a.time - b.time);
		const deduped = [];
		for (const s of out) {
			if (deduped.length && deduped[deduped.length - 1].time === s.time) deduped[deduped.length - 1] = s;
			else deduped.push(s);
		}
		return deduped;
	};
	const left = normalize(existing), right = normalize(incoming), merged = [];
	let i = 0, j = 0;
	while (i < left.length || j < right.length) {
		if (i >= left.length || (j < right.length && right[j].time < left[i].time)) merged.push(right[j++]);
		else if (j >= right.length || left[i].time < right[j].time) merged.push(left[i++]);
		else { merged.push(right[j++]); i++; }
	}
	return merged;
}

function mergeSample(existing, item, now, maxAge) {
	const sample = normalizeSample(item);
	if (!sample) return existing || [];
	const cutoff = now - (maxAge == null ? 900 : maxAge);
	const out = (existing || []).filter(s => s && s.time >= cutoff && s.time <= now + 10);
	if (sample.time < cutoff || sample.time > now + 10) return out;
	let lo = 0, hi = out.length;
	while (lo < hi) { const mid = (lo + hi) >>> 1; if (out[mid].time < sample.time) lo = mid + 1; else hi = mid; }
	if (out[lo] && out[lo].time === sample.time) out[lo] = sample;
	else out.splice(lo, 0, sample);
	return out;
}

function rateParts(v) {
	if (v == null || !Number.isFinite(v)) return { num: '—', unit: '' };
	const n = v * 8;
	if (n >= 1e9) return { num: (n / 1e9).toFixed(2), unit: 'Gbps' };
	if (n >= 1e6) return { num: (n / 1e6).toFixed(1), unit: 'Mbps' };
	return n >= 1e3 ? { num: (n / 1e3).toFixed(0), unit: 'Kbps' } : { num: n.toFixed(0), unit: 'bps' };
}

const rate = v => { const p = rateParts(v); return p.unit ? `${p.num} ${p.unit}` : p.num; };

function bytes(v) {
	if (v == null || !Number.isFinite(v)) return '—';
	if (v >= 1073741824) return `${(v / 1073741824).toFixed(1)} GB`;
	return v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : `${(v / 1024).toFixed(0)} KB`;
}

const parseVersion = v => {
	const m = typeof v === 'string' && v.trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-r?(\d+))?/i);
	return m ? [1, 2, 3, 4].map(i => Number(m[i] || 0)) : null;
};

function compareVersion(a, b) {
	const pa = parseVersion(a), pb = parseVersion(b);
	if (!pa || !pb) return 0;
	for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
	return 0;
}

const wanList = (wans, fb) => Array.isArray(wans) && wans.length ? wans : (fb ? [fb] : []);

function summarizeWans(wans, fallbackWan) {
	const list = wanList(wans, fallbackWan), offlineNames = [];
	let online = 0, primary = null;
	for (const w of list) {
		if (!w) continue;
		if (w.up) { online++; if (!primary) primary = w; }
		else offlineNames.push(w.label || w.name || 'WAN');
	}
	if (!primary && list.length) primary = list[0];
	const total = list.length;
	return { list, total, online, offlineNames, state: online > 0 ? (total > 1 && online < total ? 'partial' : 'ok') : 'down', primary };
}

function pickActiveWan(wans, selectedName, fallbackWan) {
	const list = wanList(wans, fallbackWan);
	return !list.length ? (fallbackWan || null)
		: ((selectedName && list.find(w => w && w.name === selectedName)) || list.find(w => w && w.up) || list[0]);
}

return baseclass.extend({
	public4, ipStatus, uplink, delta, cpu, mergeHistory, mergeSample,
	rateParts, rate, bytes, compareVersion, summarizeWans, pickActiveWan
});
