'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

function normalizeUpdatePayload(raw) {
	if (!raw || typeof raw !== 'object')
		return null;
	var ver = String(raw.version || raw.tag_name || '').trim().replace(/^v/i, '');
	if (!ver)
		return null;
	var notes = [];
	if (Array.isArray(raw.notes)) {
		notes = raw.notes.filter(Boolean).map(String);
	} else if (typeof raw.body === 'string' && raw.body.trim()) {
		notes = raw.body.split(/\r?\n/).map(function(line) {
			return line.replace(/^\s*[-*•]\s*/, '').trim();
		}).filter(Boolean).slice(0, 8);
	}
	var date = String(raw.date || (raw.published_at ? String(raw.published_at).slice(0, 10) : '') || '').trim();
	var releaseUrl = String(raw.release_url || raw.html_url || '').trim();
	var installCmd = String(raw.install_cmd || '').trim();
	return {
		version: ver,
		date: date,
		notes: notes,
		release_url: /^https?:\/\//i.test(releaseUrl) ? releaseUrl : '',
		install_cmd: installCmd
	};
}

function selectElementText(node) {
	try {
		var range = document.createRange();
		range.selectNodeContents(node);
		var sel = window.getSelection();
		if (sel) {
			sel.removeAllRanges();
			sel.addRange(range);
		}
	} catch (e) {}
}

function create(root, version, helpers) {
	var updateChecked = false;
	var latestUpdateInfo = null;
	var stopped = false;
	var trigger = el('button', 'mf-update-pill', '');
	trigger.type = 'button';
	trigger.style.display = 'none';
	dom.setTooltip(trigger, '查看新版本更新说明', 'bottom');
	trigger.onclick = function() { open(latestUpdateInfo); };

	var openState = false;
	var backdrop = el('div', 'mf-overlay-backdrop mf-modal-backdrop');
	backdrop.style.display = 'none';

	var modal = el('div', 'mf-modal mf-update-modal');
	modal.setAttribute('role', 'dialog');
	modal.setAttribute('aria-modal', 'true');
	modal.setAttribute('aria-label', '发现新版本');

	var titleEl = el('h3', '', '发现新版本');
	var closeBtn = el('button', 'mf-icon-btn');
	closeBtn.type = 'button';
	closeBtn.setAttribute('aria-label', '关闭');
	closeBtn.appendChild(helpers.icon('close', 'mf-ico'));
	var head = add(el('div', 'mf-modal-head'), [
		add(el('div', 'mf-modal-title-wrap'), [titleEl]),
		closeBtn
	]);

	var verBadge = el('span', 'mf-badge-sm ok', '');
	var dateEl = el('span', 'mf-note', '');
	var notesList = el('ul', 'mf-upd-notes');
	var cmdBox = el('div', 'mf-upd-cmd-box');
	var cmdCode = el('code', 'mf-upd-cmd-code', '');
	var copyCmdBtn = el('button', 'mf-btn mf-btn-xs', '复制');
	copyCmdBtn.type = 'button';
	add(cmdBox, [cmdCode, copyCmdBtn]);
	cmdBox.style.display = 'none';

	var body = add(el('div', 'mf-upd-body'), [
		add(el('div', 'mf-upd-meta'), [verBadge, dateEl]),
		notesList,
		cmdBox
	]);

	var ignoreBtn = el('button', 'mf-btn mf-btn-sm', '忽略此版本');
	ignoreBtn.type = 'button';
	var goLink = el('a', 'mf-btn mf-btn-sm mf-primary mf-upd-go', '前往发布页 ↗');
	goLink.target = '_blank';
	goLink.rel = 'noreferrer';
	var foot = add(el('div', 'mf-upd-foot'), [ignoreBtn, goLink]);

	add(modal, [head, body, foot]);
	backdrop.appendChild(modal);
	root.appendChild(backdrop);

	function close() {
		if (!openState)
			return;
		openState = false;
		helpers.unlockScroll();
		backdrop.classList.remove('is-open');
		setTimeout(function() {
			if (!openState)
				backdrop.style.display = 'none';
		}, 180);
	}

	closeBtn.onclick = close;
	dom.dismissOnBackdrop(backdrop, modal, close);

	copyCmdBtn.onclick = function() {
		var txt = cmdCode.textContent || '';
		if (!txt)
			return;
		helpers.copyText(txt).then(function(ok) {
			if (ok) {
				setText(copyCmdBtn, '已复制 ✓');
			} else {
				selectElementText(cmdCode);
				setText(copyCmdBtn, '请手动复制');
			}
			setTimeout(function() { setText(copyCmdBtn, '复制'); }, 1800);
		});
	};

	ignoreBtn.onclick = function() {
		if (latestUpdateInfo && latestUpdateInfo.version) {
			try { localStorage.setItem('maofan-update-dismissed', latestUpdateInfo.version); } catch (e) {}
		}
		trigger.style.display = 'none';
		close();
	};

	function open(info) {
		if (!info)
			return;
		setText(verBadge, 'v' + version + ' → v' + info.version);
		setText(dateEl, info.date ? ('发布于 ' + info.date) : '');
		var lis = (info.notes && info.notes.length ? info.notes : ['包含界面优化与问题修复，建议升级到最新版本。']).map(function(item) {
			return el('li', '', item);
		});
		notesList.replaceChildren.apply(notesList, lis);
		if (info.install_cmd) {
			setText(cmdCode, info.install_cmd);
			cmdBox.style.display = '';
		} else {
			cmdBox.style.display = 'none';
		}
		if (info.release_url) {
			goLink.href = info.release_url;
			goLink.style.display = '';
		} else {
			goLink.style.display = 'none';
		}
		if (!openState) {
			openState = true;
			helpers.lockScroll();
		}
		backdrop.style.display = 'flex';
		requestAnimationFrame(function() {
			backdrop.classList.add('is-open');
		});
	}

	function applyUpdateInfo(info) {
		if (!info)
			return;
		if (core.compareVersion(info.version, version) <= 0) {
			trigger.style.display = 'none';
			return;
		}
		var dismissed = '';
		try { dismissed = localStorage.getItem('maofan-update-dismissed') || ''; } catch (e) {}
		if (dismissed === info.version) {
			trigger.style.display = 'none';
			return;
		}
		latestUpdateInfo = info;
		setText(trigger, '新版本 v' + info.version + ' ↑');
		trigger.style.display = '';
	}

	function check(cfgObj) {
		if (stopped || updateChecked || !cfgObj || cfgObj.enabled === false || !cfgObj.url)
			return;
		updateChecked = true;
		var url = String(cfgObj.url).trim();
		if (!/^https?:\/\//i.test(url))
			return;

		var nowMs = Date.now();
		try {
			var cachedRaw = localStorage.getItem('maofan-update-cache');
			if (cachedRaw) {
				var cached = JSON.parse(cachedRaw);
				if (cached && cached.url === url && (nowMs - (cached.ts || 0)) < 86400000) {
					if (cached.info)
						applyUpdateInfo(cached.info);
					return;
				}
			}
		} catch (e) {}

		if (typeof fetch !== 'function')
			return;

		setTimeout(function() {
			if (stopped)
				return;
			var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
			var tId = ctrl ? setTimeout(function() { ctrl.abort(); }, 3500) : null;
			fetch(url, {
				method: 'GET',
				cache: 'no-store',
				signal: ctrl ? ctrl.signal : undefined
			}).then(function(resp) {
				if (!resp.ok)
					throw Error('HTTP ' + resp.status);
				return resp.json();
			}).then(function(data) {
				var info = normalizeUpdatePayload(data);
				try {
					localStorage.setItem('maofan-update-cache', JSON.stringify({
						url: url,
						ts: Date.now(),
						info: info
					}));
				} catch (e) {}
				if (info && !stopped)
					applyUpdateInfo(info);
			}).catch(function() {
				// Quietly ignore offline / 404 / timeout without disturbing the user
			}).finally(function() {
				if (tId)
					clearTimeout(tId);
			});
		}, 1500);
	}

	return {
		trigger: trigger,
		check: check,
		close: close,
		isOpen: function() { return openState; },
		destroy: function() {
			stopped = true;
			close();
		}
	};
}

return baseclass.extend({ create: create });
