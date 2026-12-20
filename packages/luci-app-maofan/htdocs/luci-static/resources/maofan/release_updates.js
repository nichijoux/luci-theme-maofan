'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

var DEFAULT_UPDATE_URL = 'https://github.com/nichijoux/luci-theme-maofan/releases/latest';
var DEFAULT_RELEASES_PAGE = 'https://github.com/nichijoux/luci-theme-maofan/releases';
var LEGACY_UPSTREAM_URL_RE = /^https?:\/\/(?:[^/]*\.)?mao\.fan\/|^https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?huladabang\/luci-theme-maofan(?:\/|$)/i;
var ACTIVE_PHASES = { checking: true, downloading: true, verifying: true, installing: true };
var MAX_POLL_RETRIES = 8;

function resolveUpdateUrl(raw) {
	var url = String(raw || '').trim();
	if (!url || !/^https?:\/\//i.test(url) || LEGACY_UPSTREAM_URL_RE.test(url) ||
			/^https?:\/\/(?:api\.github\.com\/repos|github\.com)\/nichijoux\/luci-theme-maofan\/releases\/latest\/?$/i.test(url))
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
	if (err && err.cachedVersion)
		return '暂时无法确认最新版本，上次检查为 v' + err.cachedVersion + '。' + err.detail;
	if (err && err.releasePage)
		return '路由器无法读取 GitHub 正式发布页，请检查网络或手动查看发布页';
	if (err && err.name === 'AbortError')
		return '连接更新源超时，请检查网络或稍后重试';
	var status = err && err.status;
	if (status === 404)
		return '仓库暂未发布正式 Release 版本';
	if (status === 429)
		return '更新源请求频率受限，请稍后再试';
	if (status === 403)
		return '访问被拒绝（HTTP 403），请检查更新源或访问权限';
	if (status)
		return '更新源返回异常状态（HTTP ' + status + '）';
	return '无法连接更新源，请检查当前网络环境';
}

// Both LuCI entry points load this module. Share pending requests even when
// localStorage is unavailable, and never reuse data across update sources.
var pending = new Map();

function readCache(key) {
	try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}

function saveCache(key, value) {
	try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

function requestRelease(url, manual) {
	var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
	var timer = ctrl ? setTimeout(function() { ctrl.abort(); }, manual ? 10000 : 8000) : null;
	return Promise.resolve().then(function() {
		return fetch(url, {
			cache: 'no-cache',
			headers: { Accept: 'application/json' },
			signal: ctrl ? ctrl.signal : undefined
		});
	}).then(function(resp) {
		if (resp.ok)
			return resp.json();
		var err = new Error('HTTP ' + resp.status);
		err.status = resp.status;
		throw err;
	}).then(function(raw) {
		var info = normalizeUpdatePayload(raw);
		if (!info || !/^\d+\.\d+(?:\.\d+)?(?:-r?\d+)?$/i.test(info.version))
			throw new Error('无效的发布信息');
		return info;
	}).finally(function() { if (timer) clearTimeout(timer); });
}

function releasePage() {
	return Promise.resolve().then(function() { return L.require('rpc'); }).then(function(rpc) {
		return rpc.declare({ object: 'maofan', method: 'release_latest', expect: {}, reject: true })();
	}).then(function(data) {
		if (!data || typeof data.tag_name !== 'string' || !/^v?\d+\.\d+\.\d+(?:-r\d+)?$/i.test(data.tag_name))
			throw new Error('无效的发布标签');
		var info = normalizeUpdatePayload({ tag_name: data.tag_name, html_url: DEFAULT_RELEASES_PAGE + '/tag/' + data.tag_name });
		info.tag = data.tag_name;
		return info;
	});
}

function lookup(rawUrl, manual) {
	var url = resolveUpdateUrl(rawUrl);
	if (pending.has(url))
		return pending.get(url);
	var cached = readCache('maofan-update-cache');
	var now = Date.now();
	var age = cached && cached.url === url ? now - cached.ts : -1;
	var previous = age >= 0 && cached.info && typeof cached.info.version === 'string' ? cached.info : null;
	// A manual check bypasses the daily cache, but repeated clicks do not
	// start another probe within a minute.
	if (previous && age < (manual ? 60000 : 86400000) && (!manual || cached.checked))
		return Promise.resolve(previous);
	var request = url === DEFAULT_UPDATE_URL ? releasePage().catch(function() {
		throw { releasePage: true };
	}) : requestRelease(url, manual);
	var result = request.then(function(info) {
		if (url === DEFAULT_UPDATE_URL && previous && previous.version === info.version) {
			info.notes = previous.notes || [];
			info.date = previous.date || '';
		}
		saveCache('maofan-update-cache', { url: url, ts: Date.now(), info: info, checked: true });
		return info;
	}, function(err) {
		if (previous && age < 7 * 86400000 && err.status !== 404)
			throw { cachedVersion: previous.version, detail: formatFetchError(err) };
		throw err;
	}).finally(function() { pending.delete(url); });
	pending.set(url, result);
	return result;
}

function formatRpcError(err) {
	var msg = String((err && err.message) || err || '').trim();
	if (/access denied|permission|403/i.test(msg))
		return '当前账号无自动更新权限，或系统服务尚未重载，请改用手动下载上传安装';
	if (/method not found|object not found|not found|not supported/i.test(msg))
		return '当前后端暂未注册自动更新接口，请重启 rpcd 或改用手动下载上传安装';
	return msg || '无法启动自动更新，请稍后重试或手动下载安装';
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
	helpers = helpers || {};
	var canAutoUpdate = (typeof helpers.updateStart === 'function' && typeof helpers.updateStatus === 'function');
	var updateChecked = false;
	var checkEpoch = 0;
	var latestUpdateInfo = null;
	var stopped = false;
	var updating = false;
	var updatePhase = 'idle';
	var lastStatus = null;
	var pollTimer = null;
	var pollFailures = 0;
	var logExpanded = false;

	var trigger = el('button', 'mf-update-pill', '');
	trigger.type = 'button';
	trigger.style.display = 'none';
	dom.setTooltip(trigger, '查看新版本更新说明', 'bottom');
	trigger.onclick = function() { open(latestUpdateInfo, false); };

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

	var progressBox = el('div', 'mf-upd-progress');
	progressBox.style.display = 'none';
	var progressText = el('span', 'mf-upd-progress-text', '');
	var progressPct = el('span', 'mf-upd-progress-pct', '0%');
	var barFill = el('div', 'mf-upd-bar-fill');
	barFill.style.width = '0%';
	var barTrack = add(el('div', 'mf-upd-bar-track'), [barFill]);
	var resultText = el('div', 'mf-upd-result', '');
	resultText.style.display = 'none';
	var logToggleBtn = el('button', 'mf-upd-log-toggle', '查看详细日志');
	logToggleBtn.type = 'button';
	logToggleBtn.style.display = 'none';
	var logPre = el('pre', 'mf-upd-log', '');
	logPre.tabIndex = 0;
	logPre.setAttribute('aria-label', '安装日志');
	logPre.style.display = 'none';
	add(progressBox, [
		add(el('div', 'mf-upd-progress-head'), [progressText, progressPct]),
		barTrack,
		resultText,
		logToggleBtn,
		logPre
	]);

	var body = add(el('div', 'mf-upd-body'), [
		add(el('div', 'mf-upd-meta'), [verBadge, dateEl]),
		progressBox,
		notesList,
		cmdBox
	]);

	var ignoreBtn = el('button', 'mf-btn mf-btn-sm', '忽略此版本');
	ignoreBtn.type = 'button';
	var goLink = el('a', canAutoUpdate ? 'mf-btn mf-btn-sm mf-upd-go' : 'mf-btn mf-btn-sm mf-primary mf-upd-go', '前往发布页 ↗');
	goLink.target = '_blank';
	goLink.rel = 'noreferrer';
	var installBtn = el('button', 'mf-btn mf-btn-sm mf-primary', '立即下载并更新');
	installBtn.type = 'button';
	installBtn.style.display = canAutoUpdate ? '' : 'none';
	var reloadBtn = el('button', 'mf-btn mf-btn-sm mf-primary', '立即刷新页面');
	reloadBtn.type = 'button';
	reloadBtn.style.display = 'none';

	var foot = add(el('div', 'mf-upd-foot'), [ignoreBtn, goLink, installBtn, reloadBtn]);

	add(modal, [head, body, foot]);
	backdrop.appendChild(modal);
	root.appendChild(backdrop);

	function clearUpdateCache() {
		try {
			localStorage.removeItem('maofan-update-cache');
			localStorage.removeItem('maofan-update-dismissed');
		} catch (e) {}
	}

	function reloadPage() {
		clearUpdateCache();
		if (typeof helpers.reload === 'function') {
			helpers.reload();
			return;
		}
		try {
			if (typeof L !== 'undefined' && L.ui && L.ui.menu && typeof L.ui.menu.flushCache === 'function')
				L.ui.menu.flushCache();
		} catch (e) {}
		if (typeof location !== 'undefined' && typeof location.reload === 'function')
			location.reload();
	}

	function syncTriggerForUpdate() {
		if (updating) {
			var pct = lastStatus && typeof lastStatus.progress === 'number' ? Math.max(0, Math.min(100, Math.round(lastStatus.progress))) : 0;
			setText(trigger, '正在更新 ' + pct + '%…');
			trigger.classList.add('is-updating');
			trigger.style.display = '';
			dom.setTooltip(trigger, '点击查看实时更新进度', 'bottom');
			return;
		}
		trigger.classList.remove('is-updating');
		if (updatePhase === 'done') {
			var ver = (lastStatus && lastStatus.target_version) || (latestUpdateInfo && latestUpdateInfo.version) || '';
			setText(trigger, ver ? ('已更新至 v' + ver + ' · 刷新') : '更新完成 · 刷新');
			trigger.style.display = '';
			dom.setTooltip(trigger, '更新已完成，点击查看结果并刷新页面', 'bottom');
			return;
		}
		dom.setTooltip(trigger, '查看新版本更新说明', 'bottom');
		if (latestUpdateInfo && core.compareVersion(latestUpdateInfo.version, version) > 0) {
			var dismissed = '';
			try { dismissed = localStorage.getItem('maofan-update-dismissed') || ''; } catch (e) {}
			if (dismissed === latestUpdateInfo.version) {
				trigger.style.display = 'none';
			} else {
				setText(trigger, '新版本 v' + latestUpdateInfo.version + ' ↑');
				trigger.style.display = '';
			}
		} else {
			trigger.style.display = 'none';
		}
	}

	function renderProgress(st) {
		lastStatus = st || null;
		if (!st || st.state === 'idle') {
			progressBox.style.display = 'none';
			installBtn.style.display = canAutoUpdate ? '' : 'none';
			installBtn.disabled = false;
			setText(installBtn, '立即下载并更新');
			reloadBtn.style.display = 'none';
			ignoreBtn.style.display = '';
			ignoreBtn.disabled = false;
			syncTriggerForUpdate();
			return;
		}
		var state = st.state || 'checking';
		var pct = typeof st.progress === 'number' ? Math.max(0, Math.min(100, Math.round(st.progress))) : 0;
		progressBox.style.display = '';
		progressBox.className = 'mf-upd-progress'
			+ (state === 'done' ? ' is-ok' : (state === 'error' ? ' is-err' : ' is-running'));
		setText(progressText, st.step || (state === 'done' ? '更新完成' : (state === 'error' ? '更新失败' : '正在更新…')));
		setText(progressPct, pct + '%');
		barFill.style.width = pct + '%';

		if (state === 'done') {
			var verStr = st.target_version ? ('v' + st.target_version) : '最新版本';
			var verifyTag = st.verified ? '（已通过 SHA-256 校验）' : '（安装包完整性校验通过）';
			setText(resultText, '已成功更新至 ' + verStr + verifyTag + '，请刷新页面加载新版本。');
			resultText.style.display = '';
			installBtn.style.display = 'none';
			ignoreBtn.style.display = 'none';
			reloadBtn.style.display = '';
		} else if (state === 'error') {
			setText(resultText, st.error || '自动更新失败，请查看日志或手动下载上传安装');
			resultText.style.display = '';
			installBtn.style.display = canAutoUpdate ? '' : 'none';
			installBtn.disabled = false;
			setText(installBtn, '重试更新');
			ignoreBtn.style.display = '';
			ignoreBtn.disabled = false;
			reloadBtn.style.display = 'none';
		} else {
			resultText.style.display = 'none';
			installBtn.style.display = canAutoUpdate ? '' : 'none';
			installBtn.disabled = true;
			setText(installBtn, '更新中…');
			ignoreBtn.style.display = '';
			ignoreBtn.disabled = true;
			reloadBtn.style.display = 'none';
		}

		var hasLog = !!(st.log && String(st.log).trim());
		logToggleBtn.setAttribute('aria-expanded', String(hasLog && logExpanded));
		if (hasLog) {
			setText(logPre, String(st.log));
			logToggleBtn.style.display = '';
			setText(logToggleBtn, logExpanded ? '收起详细日志' : '查看详细日志');
			logPre.style.display = logExpanded ? '' : 'none';
		} else {
			logToggleBtn.style.display = 'none';
			logPre.style.display = 'none';
		}

		if (st.target_version)
			setText(verBadge, 'v' + version + ' → v' + st.target_version);

		syncTriggerForUpdate();
	}

	logToggleBtn.onclick = function() {
		logExpanded = !logExpanded;
		logToggleBtn.setAttribute('aria-expanded', String(logExpanded));
		setText(logToggleBtn, logExpanded ? '收起详细日志' : '查看详细日志');
		logPre.style.display = logExpanded ? '' : 'none';
	};

	function stopPolling() {
		if (pollTimer) {
			clearTimeout(pollTimer);
			pollTimer = null;
		}
	}

	function schedulePoll(delayMs) {
		stopPolling();
		if (stopped || !updating)
			return;
		pollTimer = setTimeout(pollOnce, delayMs);
	}

	function finishWithStatus(st) {
		stopPolling();
		updating = false;
		updatePhase = st.state;
		if (st.state === 'done') {
			clearUpdateCache();
			renderProgress(st);
			if (!openState && typeof dom.toast === 'function') {
				dom.toast({
					message: 'MaoFan 已更新至 v' + (st.target_version || '') + '，请刷新页面生效',
					tone: 'ok',
					duration: 8000,
					actionLabel: '立即刷新',
					onAction: reloadPage
				});
			}
		} else {
			renderProgress(st);
			if (!openState && typeof dom.toast === 'function') {
				dom.toast({
					message: '自动更新失败：' + (st.error || '请查看详情'),
					tone: 'danger',
					duration: 7000,
					actionLabel: '查看详情',
					onAction: function() { open(latestUpdateInfo, false); }
				});
			}
		}
	}

	function pollOnce() {
		if (stopped || !canAutoUpdate)
			return;
		Promise.resolve(helpers.updateStatus()).then(function(st) {
			if (stopped)
				return;
			pollFailures = 0;
			if (!st || typeof st !== 'object') {
				schedulePoll(1200);
				return;
			}
			var state = st.state || (st.running ? 'checking' : 'idle');
			if (state === 'done' || state === 'error') {
				finishWithStatus(st);
				return;
			}
			if (ACTIVE_PHASES[state] || st.running) {
				updating = true;
				updatePhase = state;
				renderProgress(st);
				schedulePoll(1000);
				return;
			}
			updating = false;
			updatePhase = 'idle';
			renderProgress(null);
		}).catch(function() {
			if (stopped || !updating)
				return;
			pollFailures++;
			if (pollFailures <= MAX_POLL_RETRIES) {
				var waitStep = updatePhase === 'installing'
					? '正在安装并重载服务，等待路由器恢复响应…'
					: '正在等待路由器响应…';
				renderProgress(Object.assign({}, lastStatus || {}, {
					state: updatePhase === 'idle' ? 'checking' : updatePhase,
					progress: (lastStatus && typeof lastStatus.progress === 'number') ? lastStatus.progress : 85,
					step: waitStep
				}));
				schedulePoll(1200);
				return;
			}
			finishWithStatus(Object.assign({}, lastStatus || {}, {
				state: 'error',
				progress: (lastStatus && typeof lastStatus.progress === 'number') ? lastStatus.progress : 0,
				step: '状态查询超时',
				error: '路由器长时间未响应更新状态，请刷新页面确认当前版本或查看系统日志'
			}));
		});
	}

	function attachRunning() {
		if (!canAutoUpdate || updating || stopped)
			return;
		updating = true;
		updatePhase = 'checking';
		pollFailures = 0;
		renderProgress({
			state: 'checking',
			progress: 5,
			step: '正在同步后台更新进度…'
		});
		pollOnce();
	}

	function startUpdate() {
		if (!canAutoUpdate || updating || stopped)
			return Promise.resolve(false);
		updating = true;
		updatePhase = 'checking';
		pollFailures = 0;
		logExpanded = false;
		body.scrollTop = 0;
		var targetVer = (latestUpdateInfo && latestUpdateInfo.version) ? latestUpdateInfo.version : '';
		renderProgress({
			state: 'checking',
			progress: 5,
			step: '正在向路由器发送更新指令…',
			target_version: targetVer
		});
		return Promise.resolve(helpers.updateStart(targetVer)).then(function(res) {
			if (stopped)
				return false;
			if (res && res.started === true) {
				renderProgress({
					state: 'checking',
					progress: 8,
					step: '已启动更新任务，正在获取发布信息…',
					target_version: targetVer
				});
				schedulePoll(600);
				return true;
			}
			var reason = (res && res.reason) ? String(res.reason) : '无法启动自动更新';
			if (reason.indexOf('正在进行') >= 0) {
				pollOnce();
				return true;
			}
			finishWithStatus({
				state: 'error',
				progress: 0,
				step: '无法启动更新',
				error: reason,
				target_version: targetVer
			});
			return false;
		}).catch(function(err) {
			if (stopped)
				return false;
			finishWithStatus({
				state: 'error',
				progress: 0,
				step: '无法启动更新',
				error: formatRpcError(err),
				target_version: targetVer
			});
			return false;
		});
	}

	installBtn.onclick = function() { startUpdate(); };
	reloadBtn.onclick = reloadPage;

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
		if (updating)
			return;
		if (latestUpdateInfo && latestUpdateInfo.version) {
			try { localStorage.setItem('maofan-update-dismissed', latestUpdateInfo.version); } catch (e) {}
		}
		trigger.style.display = 'none';
		close();
	};

	function showNotes(info) {
		var notes = Array.isArray(info.notes) && info.notes.length ? info.notes : ['此版本未提供更新说明，可前往发布页查看。'];
		notesList.replaceChildren();
		notes.forEach(function(item) { notesList.appendChild(el('li', '', item)); });
		notesList.scrollTop = 0;
	}

	// Only fetch the tagged changelog when someone opens the details. This
	// never supplies the version, package URLs or an installation command.
	function loadReleaseNotes(info) {
		if (!info.tag || (info.notes && info.notes.length) || info.loadingNotes || typeof fetch !== 'function')
			return;
		var tag = info.tag;
		if (!/^v?\d+\.\d+\.\d+(?:-r\d+)?$/i.test(tag))
			return;
		var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
		var timer = ctrl ? setTimeout(function() { ctrl.abort(); }, 8000) : null;
		info.loadingNotes = true;
		fetch('https://raw.githubusercontent.com/nichijoux/luci-theme-maofan/' + tag + '/CHANGELOG.md',
			{ signal: ctrl ? ctrl.signal : undefined }).then(function(resp) {
			if (!resp.ok) throw new Error('changelog');
			return resp.text();
		}).then(function(text) {
			var section = text.split(/^##\s+/m).find(function(part) {
				var m = part.match(/^v?(\d+\.\d+\.\d+(?:-r\d+)?)(?![\w.-])/i);
				return m && m[1] === info.version;
			});
			if (!section || !openState || stopped || latestUpdateInfo !== info) return;
			var lines = section.split(/\r?\n/);
			var date = lines.shift().match(/\d{4}-\d{2}-\d{2}/);
			info.notes = lines.filter(function(line) { return !/^---\s*$/.test(line); }).map(cleanNoteLine).filter(Boolean);
			if (date) info.date = date[0];
			showNotes(info);
			if (date) setText(dateEl, '发布于 ' + info.date);
			var cached = readCache('maofan-update-cache');
			if (cached && cached.url === DEFAULT_UPDATE_URL && cached.info && cached.info.tag === tag) {
				cached.info.notes = info.notes;
				cached.info.date = info.date;
				saveCache('maofan-update-cache', cached);
			}
		}).catch(function() {
			// The release link stays available when raw content cannot be reached.
		}).finally(function() {
			delete info.loadingNotes;
			if (timer) clearTimeout(timer);
		});
	}

	function open(info, autoStart) {
		var displayInfo = info;
		if (!displayInfo && lastStatus) {
			displayInfo = {
				version: lastStatus.target_version || version,
				date: '',
				notes: ['正在路由器后台执行在线更新任务，请保持供电与网络连接。'],
				release_url: DEFAULT_RELEASES_PAGE,
				install_cmd: ''
			};
		}
		if (!displayInfo)
			return;
		setText(verBadge, 'v' + version + ' → v' + displayInfo.version);
		setText(dateEl, displayInfo.date ? ('发布于 ' + displayInfo.date) : '');
		showNotes(displayInfo);
		if (!autoStart) loadReleaseNotes(displayInfo);
		body.scrollTop = 0;
		if (displayInfo.install_cmd) {
			setText(cmdCode, displayInfo.install_cmd);
			cmdBox.style.display = '';
		} else {
			cmdBox.style.display = 'none';
		}
		if (displayInfo.release_url) {
			goLink.href = displayInfo.release_url;
			goLink.style.display = '';
		} else {
			goLink.style.display = 'none';
		}
		if (!updating && updatePhase === 'idle')
			renderProgress(null);
		else if (lastStatus)
			renderProgress(lastStatus);

		if (!openState) {
			openState = true;
			helpers.lockScroll();
		}
		backdrop.style.display = 'flex';
		requestAnimationFrame(function() {
			backdrop.classList.add('is-open');
		});
		if (autoStart === true && canAutoUpdate && !updating && updatePhase !== 'done')
			startUpdate();
	}

	function applyUpdateInfo(info, ignoreDismissed) {
		if (!info)
			return false;
		if (core.compareVersion(info.version, version) <= 0) {
			latestUpdateInfo = info;
			if (!updating && updatePhase !== 'done')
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
		if (updating || updatePhase === 'done') {
			syncTriggerForUpdate();
			return true;
		}
		if (dismissed === info.version) {
			trigger.style.display = 'none';
			return true;
		}
		setText(trigger, '新版本 v' + info.version + ' ↑');
		trigger.style.display = '';
		return true;
	}

	function check(cfgObj) {
		if (stopped || updateChecked || !cfgObj || cfgObj.enabled === false)
			return;
		var url = resolveUpdateUrl(cfgObj.url);
		updateChecked = true;
		var epoch = ++checkEpoch;
		setTimeout(function() {
			if (stopped || epoch !== checkEpoch)
				return;
			lookup(url, false).then(function(info) {
				if (!stopped && epoch === checkEpoch)
					applyUpdateInfo(info, false);
			}).catch(function() {
				// Background checks must not interrupt dashboard use.
			});
		}, 1500);
	}

	function checkNow(cfgObj) {
		var url = resolveUpdateUrl(cfgObj && cfgObj.url);
		var releasesPage = resolveReleasesPage(url);
		updateChecked = true;
		var epoch = ++checkEpoch;
		return lookup(url, true).then(function(info) {
			var hasUpdate = stopped || epoch !== checkEpoch
				? core.compareVersion(info.version, version) > 0
				: applyUpdateInfo(info, true);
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
		checkEpoch++;
		if (enabled === false) {
			if (!updating && updatePhase !== 'done')
				trigger.style.display = 'none';
			return;
		}
		updateChecked = false;
		if (cfgObj)
			check(Object.assign({}, cfgObj, { enabled: true }));
	}

	function syncRunning(isRunning) {
		if (isRunning && canAutoUpdate && !updating && updatePhase !== 'done')
			attachRunning();
	}

	return {
		trigger: trigger,
		check: check,
		checkNow: checkNow,
		syncEnabled: syncEnabled,
		syncRunning: syncRunning,
		startUpdate: startUpdate,
		openLatest: function(autoStart) { open(latestUpdateInfo, autoStart === true); },
		getLatest: function() { return latestUpdateInfo; },
		isUpdating: function() { return updating; },
		close: close,
		isOpen: function() { return openState; },
		destroy: function() {
			stopped = true;
			stopPolling();
			close();
		}
	};
}

return baseclass.extend({
	create: create,
	normalizeUpdatePayload: normalizeUpdatePayload,
	resolveUpdateUrl: resolveUpdateUrl,
	lookup: lookup,
	formatFetchError: formatFetchError
});
