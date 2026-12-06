'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

const { el, btn, add, setText, show } = dom;

function normalizeUpdatePayload(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const ver = String(raw.version || raw.tag_name || '').trim().replace(/^v/i, '');
	if (!ver) return null;
	const notes = Array.isArray(raw.notes)
		? raw.notes.filter(Boolean).map(String)
		: (typeof raw.body === 'string' && raw.body.trim()
			? raw.body.split(/\r?\n/).map(l => l.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean).slice(0, 8) : []);
	const releaseUrl = String(raw.release_url || raw.html_url || '').trim();
	return {
		version: ver,
		date: String(raw.date || (raw.published_at ? String(raw.published_at).slice(0, 10) : '')).trim(),
		notes,
		release_url: /^https?:\/\//i.test(releaseUrl) ? releaseUrl : '',
		install_cmd: String(raw.install_cmd || '').trim()
	};
}

function selectElementText(node) {
	try {
		const range = document.createRange(), sel = window.getSelection();
		range.selectNodeContents(node);
		if (sel) { sel.removeAllRanges(); sel.addRange(range); }
	} catch (e) {}
}

function create(root, version, helpers) {
	let updateChecked = false, latestInfo = null, stopped = false;
	const modal = dom.overlay(root, 'mf-modal-backdrop', 'div', 'mf-modal mf-update-modal', '发现新版本', helpers);
	const trigger = btn('mf-update-pill', '', () => open(latestInfo), { title: '查看新版本更新说明', style: { display: 'none' } });
	const verBadge = el('span', 'mf-badge-sm ok', ''), dateEl = el('span', 'mf-note', '');
	const notesList = el('ul', 'mf-upd-notes'), cmdCode = el('code', 'mf-upd-cmd-code', '');
	const copyCmdBtn = btn('mf-btn mf-btn-xs', '复制', () => {
		const txt = cmdCode.textContent || '';
		if (!txt) return;
		helpers.copyText(txt).then(ok => {
			if (ok) setText(copyCmdBtn, '已复制 ✓');
			else { selectElementText(cmdCode); setText(copyCmdBtn, '请手动复制'); }
			setTimeout(() => setText(copyCmdBtn, '复制'), 1800);
		});
	});
	const cmdBox = add(el('div', 'mf-upd-cmd-box', null, { style: { display: 'none' } }), [cmdCode, copyCmdBtn]);
	const ignoreBtn = btn('mf-btn mf-btn-sm', '忽略此版本', () => {
		if (latestInfo && latestInfo.version) {
			try { localStorage.setItem('maofan-update-dismissed', latestInfo.version); } catch (e) {}
		}
		show(trigger, false);
		modal.close();
	});
	const goLink = el('a', 'mf-btn mf-btn-sm mf-primary mf-upd-go', '前往发布页 ↗', { target: '_blank', rel: 'noreferrer' });

	add(modal.panel, [
		add(el('div', 'mf-modal-head'), [add(el('div', 'mf-modal-title-wrap'), [el('h3', '', '发现新版本')]), modal.closeBtn]),
		add(el('div', 'mf-upd-body'), [add(el('div', 'mf-upd-meta'), [verBadge, dateEl]), notesList, cmdBox]),
		add(el('div', 'mf-upd-foot'), [ignoreBtn, goLink])
	]);

	function open(info) {
		if (!info) return;
		setText(verBadge, `v${version} → v${info.version}`);
		setText(dateEl, info.date ? `发布于 ${info.date}` : '');
		const items = info.notes && info.notes.length ? info.notes : ['包含界面优化与问题修复，建议升级到最新版本。'];
		notesList.replaceChildren(...items.map(item => el('li', '', item)));
		show(cmdBox, !!info.install_cmd);
		if (info.install_cmd) setText(cmdCode, info.install_cmd);
		show(goLink, !!info.release_url);
		if (info.release_url) goLink.href = info.release_url;
		modal.open();
	}

	function applyUpdateInfo(info) {
		if (!info) return;
		let dismissed = '';
		try { dismissed = localStorage.getItem('maofan-update-dismissed') || ''; } catch (e) {}
		if (core.compareVersion(info.version, version) <= 0 || dismissed === info.version) return show(trigger, false);
		latestInfo = info;
		setText(trigger, `新版本 v${info.version} ↑`);
		show(trigger, true);
	}

	function check(cfg) {
		if (stopped || updateChecked || !cfg || cfg.enabled === false || !cfg.url) return;
		updateChecked = true;
		const url = String(cfg.url).trim();
		if (!/^https?:\/\//i.test(url)) return;
		try {
			const cached = JSON.parse(localStorage.getItem('maofan-update-cache') || 'null');
			if (cached && cached.url === url && Date.now() - (cached.ts || 0) < 86400000) {
				if (cached.info) applyUpdateInfo(cached.info);
				return;
			}
		} catch (e) {}
		if (typeof fetch !== 'function') return;
		setTimeout(() => {
			if (stopped) return;
			const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
			const tId = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
			fetch(url, { method: 'GET', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
				.then(resp => { if (!resp.ok) throw Error(`HTTP ${resp.status}`); return resp.json(); })
				.then(data => {
					const info = normalizeUpdatePayload(data);
					try { localStorage.setItem('maofan-update-cache', JSON.stringify({ url, ts: Date.now(), info })); } catch (e) {}
					if (info && !stopped) applyUpdateInfo(info);
				})
				.catch(() => {})
				.finally(() => { if (tId) clearTimeout(tId); });
		}, 1500);
	}

	return { trigger, check, close: modal.close, isOpen: modal.isOpen, destroy() { stopped = true; modal.close(); } };
}

return baseclass.extend({ create });
