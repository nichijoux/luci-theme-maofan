'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

var DEFAULT_UPDATE_URL = 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest';
var DEFAULT_RELEASES_PAGE = 'https://github.com/nichijoux/luci-theme-maofan/releases';
var LEGACY_UPSTREAM_URL_RE = /^https?:\/\/(?:[^/]*\.)?mao\.fan\/|^https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?huladabang\/luci-theme-maofan(?:\/|$)/i;

function resolveUpdateUrl(raw) {
	var url = String(raw || '').trim();
	if (!url || !/^https?:\/\//i.test(url) || LEGACY_UPSTREAM_URL_RE.test(url))
		return DEFAULT_UPDATE_URL;
	return url;
}

function cleanNoteLine(line) {
	return String(line || '')
		.replace(/^\s*#{1,6}\s*/, '')
		.replace(/^\s*(?:[-•]|\*(?!\*)|\d+[.)、](?=\s))\s*/, '')
		.replace(/\*\*([^*]+)\*\*/g, '$1')
		.replace(/`([^`]+)`/g, '$1')
		.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
		.trim();
}

function normalizeUpdatePayload(raw) {
	if (!raw || typeof raw !== 'object')
		return null;
	var ver = String(raw.version || raw.tag_name || '').trim().replace(/^v/i, '');
	if (!ver)
		return null;
	var notes = [];
	if (Array.isArray(raw.notes)) {
		notes = raw.notes.map(cleanNoteLine).filter(Boolean);
	} else if (typeof raw.body === 'string' && raw.body.trim()) {
		notes = raw.body.split(/\r?\n/).map(cleanNoteLine).filter(Boolean);
	}
	var date = String(raw.date || (raw.published_at ? String(raw.published_at).slice(0, 10) : '') || '').trim();
	var releaseUrl = String(raw.release_url || raw.html_url || '').trim();
	var installCmd = String(raw.install_cmd || '').trim();
	return {
		version: ver,
		date: date,
		notes: notes,
		release_url: /^https?:\/\//i.test(releaseUrl) ? releaseUrl : DEFAULT_RELEASES_PAGE,
		install_cmd: installCmd
	};
}

function resolveReleasesPage(url) {
	var m = String(url || '').match(/^https?:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases/i);
	if (m)
		return 'https://github.com/' + m[1] + '/releases';
	return DEFAULT_RELEASES_PAGE;
}

function formatFetchError(err) {
	if (err && err.name === 'AbortError')
		return '连接 GitHub 超时，请检查网络或稍后重试';
	var status = err && err.status;
	if (status === 404)
		return '仓库暂未发布正式 Release 版本';
	if (status === 403 || status === 429)
		return 'GitHub API 请求频率受限，请稍后再试';
	if (status)
		return 'GitHub 返回异常状态（HTTP ' + status + '）';
	return '无法连接 GitHub，请检查当前网络环境';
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
	var notesList = el('ol', 'mf-upd-notes');
	notesList.tabIndex = 0;
	notesList.setAttribute('aria-label', '更新内容');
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
		var notes = Array.isArray(info.notes) && info.notes.length ? info.notes : ['此版本未提供更新说明，可前往发布页查看。'];
		notesList.replaceChildren();
		notes.forEach(function(item) {
			notesList.appendChild(el('li', '', item));
		});
		notesList.scrollTop = 0;
		body.scrollTop = 0;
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

	function applyUpdateInfo(info, ignoreDismissed) {
		if (!info)
			return false;
		if (core.compareVersion(info.version, version) <= 0) {
			latestUpdateInfo = info;
			trigger.style.display = 'none';
			return false;
		}
		var dismissed = '';
		if (!ignoreDismissed) {
			try { dismissed = localStorage.getItem('maofan-update-dismissed') || ''; } catch (e) {}
		} else {
			try {
				if (localStorage.getItem('maofan-update-dismissed') === info.version)
					localStorage.removeItem('maofan-update-dismissed');
			} catch (e) {}
		}
		latestUpdateInfo = info;
		if (dismissed === info.version) {
			trigger.style.display = 'none';
			return true;
		}
		setText(trigger, '新版本 v' + info.version + ' ↑');
		trigger.style.display = '';
		return true;
	}

	function fetchLatest(url, timeoutMs) {
		if (typeof fetch !== 'function')
			return Promise.reject(new Error('当前浏览器不支持 fetch'));
		var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
		var tId = ctrl ? setTimeout(function() { ctrl.abort(); }, timeoutMs || 8000) : null;
		return fetch(url, {
			method: 'GET',
			cache: 'no-store',
			headers: { Accept: 'application/vnd.github+json' },
			signal: ctrl ? ctrl.signal : undefined
		}).then(function(resp) {
			if (!resp.ok) {
				var err = new Error('HTTP ' + resp.status);
				err.status = resp.status;
				throw err;
			}
			return resp.json();
		}).then(function(data) {
			var info = normalizeUpdatePayload(data);
			if (!info)
				throw new Error('无效的发布信息');
			try {
				localStorage.setItem('maofan-update-cache', JSON.stringify({
					url: url,
					ts: Date.now(),
					info: info
				}));
			} catch (e) {}
			return info;
		}).finally(function() {
			if (tId)
				clearTimeout(tId);
		});
	}

	function check(cfgObj) {
		if (stopped || updateChecked || !cfgObj || cfgObj.enabled === false)
			return;
		var url = resolveUpdateUrl(cfgObj.url);
		updateChecked = true;

		var nowMs = Date.now();
		try {
			var cachedRaw = localStorage.getItem('maofan-update-cache');
			if (cachedRaw) {
				var cached = JSON.parse(cachedRaw);
				if (cached && cached.url === url && cached.info && (nowMs - (cached.ts || 0)) < 86400000) {
					applyUpdateInfo(cached.info, false);
					return;
				}
			}
		} catch (e) {}

		setTimeout(function() {
			if (stopped)
				return;
			fetchLatest(url, 8000).then(function(info) {
				if (info && !stopped)
					applyUpdateInfo(info, false);
			}).catch(function() {
				// Quietly ignore offline / 404 / timeout without disturbing the user
			});
		}, 1500);
	}

	function checkNow(cfgObj) {
		var url = resolveUpdateUrl(cfgObj && cfgObj.url);
		var releasesPage = resolveReleasesPage(url);
		updateChecked = true;
		return fetchLatest(url, 10000).then(function(info) {
			if (stopped)
				return { status: 'latest', current: version, latest: info.version, info: info, releaseUrl: info.release_url };
			var hasUpdate = applyUpdateInfo(info, true);
			return {
				status: hasUpdate ? 'update' : 'latest',
				current: version,
				latest: info.version,
				info: info,
				releaseUrl: info.release_url || releasesPage
			};
		}).catch(function(err) {
			return {
				status: 'error',
				current: version,
				message: formatFetchError(err),
				releaseUrl: releasesPage
			};
		});
	}

	function syncEnabled(enabled, cfgObj) {
		if (enabled === false) {
			trigger.style.display = 'none';
			return;
		}
		updateChecked = false;
		if (cfgObj)
			check(Object.assign({}, cfgObj, { enabled: true }));
	}

	return {
		trigger: trigger,
		check: check,
		checkNow: checkNow,
		syncEnabled: syncEnabled,
		openLatest: function() { open(latestUpdateInfo); },
		getLatest: function() { return latestUpdateInfo; },
		close: close,
		isOpen: function() { return openState; },
		destroy: function() {
			stopped = true;
			close();
		}
	};
}

return baseclass.extend({
	create: create,
	normalizeUpdatePayload: normalizeUpdatePayload,
	resolveUpdateUrl: resolveUpdateUrl
});
