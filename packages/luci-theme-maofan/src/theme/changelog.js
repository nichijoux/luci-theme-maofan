function mountThemeChangelog() {
	var trigger = document.getElementById('mf-changelog-trigger');
	var dialog = document.getElementById('mf-changelog');
	if (!trigger || !dialog)
		return;

	var DEFAULT_UPDATE_URL = 'https://github.com/nichijoux/luci-theme-maofan/releases/latest';
	var DEFAULT_RELEASES = 'https://github.com/nichijoux/luci-theme-maofan/releases';
	var LEGACY_UPSTREAM_RE = /^https?:\/\/(?:[^/]*\.)?mao\.fan\/|^https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?huladabang\/luci-theme-maofan(?:\/|$)/i;
	var ACTIVE_STATES = { checking: true, downloading: true, verifying: true, installing: true };
	var updaterRpcPromise = null;

	function resolveUpdateUrl(raw) {
		var u = String(raw || '').trim();
		if (!u || !/^https?:\/\//i.test(u) || LEGACY_UPSTREAM_RE.test(u) ||
			/^https?:\/\/(?:api\.github\.com\/repos|github\.com)\/nichijoux\/luci-theme-maofan\/releases\/latest\/?$/i.test(u))
			return DEFAULT_UPDATE_URL;
		return u;
	}

	function parseVer(v) {
		var m = String(v || '').trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-r?(\d+))?/i);
		return m ? [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0), Number(m[4] || 0)] : null;
	}

	function compareVer(a, b) {
		var pa = parseVer(a), pb = parseVer(b);
		if (!pa || !pb)
			return 0;
		for (var i = 0; i < 4; i++) {
			if (pa[i] !== pb[i])
				return pa[i] > pb[i] ? 1 : -1;
		}
		return 0;
	}

	function releasesPage(url) {
		var m = String(url || '').match(/^https?:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases/i);
		return m ? ('https://github.com/' + m[1] + '/releases') : DEFAULT_RELEASES;
	}

	function getUpdaterRpc() {
		if (updaterRpcPromise)
			return updaterRpcPromise;
		if (typeof window === 'undefined' || !window.L || typeof window.L.require !== 'function')
			return Promise.resolve(null);
		updaterRpcPromise = window.L.require('rpc').then(function(rpc) {
			var canAccess = rpc.declare({
				object: 'session',
				method: 'access',
				params: ['scope', 'object', 'function'],
				expect: { access: false }
			});
			return Promise.all([
				canAccess('ubus', 'maofan', 'update_start'),
				canAccess('ubus', 'maofan', 'update_status')
			]).then(function(access) {
				if (!access || !access[0] || !access[1])
					return null;
				return {
					start: rpc.declare({
						object: 'maofan',
						method: 'update_start',
						params: ['target_version'],
						expect: {},
						reject: true
					}),
					status: rpc.declare({
						object: 'maofan',
						method: 'update_status',
						expect: {},
						reject: true
					})
				};
			}).catch(function() { return null; });
		}).catch(function() { return null; });
		return updaterRpcPromise;
	}

	function reloadAfterUpdate() {
		try {
			localStorage.removeItem('maofan-update-cache');
			localStorage.removeItem('maofan-update-dismissed');
		} catch (e) {}
		try {
			if (window.L && window.L.ui && window.L.ui.menu && typeof window.L.ui.menu.flushCache === 'function')
				window.L.ui.menu.flushCache();
		} catch (e) {}
		if (typeof location !== 'undefined' && typeof location.reload === 'function')
			location.reload();
	}

	function renderStatus(box, tone, text, href, linkLabel, extraAction) {
		if (!box)
			return;
		box.className = 'mf-changelog-update is-' + tone;
		box.textContent = '';
		var span = document.createElement('span');
		span.textContent = text;
		box.appendChild(span);
		var actions = document.createElement('span');
		actions.className = 'mf-changelog-update-actions';
		if (extraAction)
			actions.appendChild(extraAction);
		if (href && /^https?:\/\//i.test(href)) {
			var a = document.createElement('a');
			a.href = href;
			a.target = '_blank';
			a.rel = 'noreferrer';
			a.textContent = linkLabel || '前往发布页 ↗';
			actions.appendChild(a);
		}
		if (actions.childNodes.length)
			box.appendChild(actions);
		box.hidden = false;
	}

	function renderProgressBox(box, text, pct) {
		if (!box)
			return;
		var clamped = Math.max(0, Math.min(100, Math.round(pct || 0)));
		box.className = 'mf-changelog-update is-info is-progress';
		box.textContent = '';
		var row = document.createElement('div');
		row.className = 'mf-changelog-progress-row';
		var lbl = document.createElement('span');
		lbl.textContent = text;
		var pctEl = document.createElement('span');
		pctEl.className = 'mf-changelog-progress-pct';
		pctEl.textContent = clamped + '%';
		row.appendChild(lbl);
		row.appendChild(pctEl);
		var track = document.createElement('div');
		track.className = 'mf-changelog-progress-track';
		var fill = document.createElement('div');
		fill.className = 'mf-changelog-progress-fill';
		fill.style.width = clamped + '%';
		track.appendChild(fill);
		box.appendChild(row);
		box.appendChild(track);
		box.hidden = false;
	}

	// Theme-only installs do not include the dashboard module or its RPC.
	function standaloneCheck(url) {
		var key = 'maofan-theme-release';
		try {
			var last = JSON.parse(localStorage.getItem(key) || 'null');
			if (last && last.url === url && Date.now() >= last.ts && Date.now() - last.ts < 60000) {
				if (last.status) return Promise.reject({ status: last.status });
				return Promise.resolve(last.data);
			}
		} catch (e) {}
		function remember(data, status) {
			try { localStorage.setItem(key, JSON.stringify({ url: url, ts: Date.now(), data: data, status: status })); } catch (e) {}
		}
		if (url === DEFAULT_UPDATE_URL) {
			// Standalone themes can only use commands already allowed by LuCI.
			// Never pass the configured URL or a user value to fs.exec.
			return window.L.require('fs').then(function(fs) {
				return fs.exec('/usr/bin/curl', ['-fsSI', '--max-time', '5', '-o', '/dev/null', '-w', '%{redirect_url}', DEFAULT_UPDATE_URL])
					.then(function(res) {
						if (!res || res.code !== 0) throw new Error('curl');
						return res.stdout.trim();
					}).catch(function() {
						return fs.exec('/bin/uclient-fetch', ['-q', '-T', '5', '-O', '-', DEFAULT_UPDATE_URL]).then(function(res) {
							var m = res && res.code === 0 && res.stdout.match(/<meta\s+property="og:url"\s+content="([^"]+)"/);
							return m ? m[1] : '';
						});
					});
			}).then(function(href) {
				var m = href.match(/^(?:https:\/\/github\.com)?\/nichijoux\/luci-theme-maofan\/releases\/tag\/(v?\d+\.\d+\.\d+(?:-r\d+)?)$/i);
				if (!m) throw new Error('tag');
				var data = { tag_name: m[1], html_url: DEFAULT_RELEASES + '/tag/' + m[1] };
				remember(data, 0);
				return data;
			});
		}
		var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
		var timer = ctrl ? setTimeout(function() { ctrl.abort(); }, 10000) : null;
		return fetch(url, { cache: 'no-cache', headers: { Accept: 'application/vnd.github+json' }, signal: ctrl ? ctrl.signal : undefined })
			.then(function(resp) {
				if (!resp.ok) {
					if (resp.status === 429 || resp.status === 403) remember(null, resp.status);
					throw { status: resp.status };
				}
				return resp.json();
			}).then(function(data) {
				if (data && (data.version || data.tag_name)) remember(data, 0);
				return data;
			}).finally(function() { if (timer) clearTimeout(timer); });
	}

	function bindCheckButton(btn, box) {
		if (!btn || !box)
			return;
		var checking = false;
		var updating = false;
		var pollTimer = null;
		var pollFailures = 0;
		var lastStage = 'checking';

		function clearPoll() {
			if (pollTimer) {
				clearTimeout(pollTimer);
				pollTimer = null;
			}
		}

		function makeActionBtn(label, handler) {
			var b = document.createElement('button');
			b.type = 'button';
			b.className = 'mf-changelog-update-btn';
			b.textContent = label;
			b.addEventListener('click', handler);
			return b;
		}

		function startAutoUpdate(updater, targetVer, releaseHref) {
			if (updating || !updater)
				return;
			updating = true;
			pollFailures = 0;
			lastStage = 'checking';
			btn.disabled = true;
			renderProgressBox(box, '正在向路由器发送更新指令…', 5);

			function finishError(msg) {
				clearPoll();
				updating = false;
				btn.disabled = false;
				renderStatus(box, 'err', '更新失败：' + (msg || '请检查网络或手动上传安装'), releaseHref, '前往发布页 ↗', makeActionBtn('重试更新', function() {
					startAutoUpdate(updater, targetVer, releaseHref);
				}));
			}

			function finishDone(st) {
				clearPoll();
				updating = false;
				btn.disabled = false;
				try {
					localStorage.removeItem('maofan-update-cache');
					localStorage.removeItem('maofan-update-dismissed');
				} catch (e) {}
				var v = (st && st.target_version) || targetVer || '';
				var suffix = st && st.verified ? '（已通过 SHA-256 校验）' : '';
				renderStatus(box, 'ok', '已成功更新至 ' + (v ? ('v' + v) : '最新版本') + suffix, '', '', makeActionBtn('立即刷新页面', reloadAfterUpdate));
			}

			function poll() {
				if (!updating)
					return;
				Promise.resolve(updater.status()).then(function(st) {
					if (!updating)
						return;
					pollFailures = 0;
					if (!st || typeof st !== 'object') {
						pollTimer = setTimeout(poll, 1200);
						return;
					}
					var state = st.state || (st.running ? 'checking' : 'idle');
					if (state === 'done') {
						finishDone(st);
						return;
					}
					if (state === 'error') {
						finishError(st.error);
						return;
					}
					if (ACTIVE_STATES[state] || st.running) {
						lastStage = state;
						renderProgressBox(box, st.step || '正在更新…', st.progress || 10);
						pollTimer = setTimeout(poll, 1000);
						return;
					}
					updating = false;
					btn.disabled = false;
				}).catch(function() {
					if (!updating)
						return;
					pollFailures++;
					if (pollFailures <= 8) {
						renderProgressBox(box, lastStage === 'installing' ? '正在安装并重载服务，等待路由器恢复响应…' : '正在等待路由器响应…', lastStage === 'installing' ? 90 : 30);
						pollTimer = setTimeout(poll, 1200);
						return;
					}
					finishError('路由器长时间未响应更新状态，请刷新页面确认版本');
				});
			}

			Promise.resolve(updater.start(targetVer || '')).then(function(res) {
				if (res && res.started === true) {
					renderProgressBox(box, '已启动更新任务，正在获取发布信息…', 8);
					pollTimer = setTimeout(poll, 600);
					return;
				}
				var reason = (res && res.reason) ? String(res.reason) : '无法启动自动更新';
				if (reason.indexOf('正在进行') >= 0) {
					poll();
					return;
				}
				finishError(reason);
			}).catch(function(err) {
				finishError((err && err.message) || '无自动更新权限或后端接口未就绪');
			});
		}

		btn.addEventListener('click', function() {
			if (checking || updating)
				return;
			var current = (dialog.getAttribute('data-version') || '').trim().replace(/^v/i, '');
			var url = resolveUpdateUrl(dialog.getAttribute('data-update-url'));
			var fallbackUrl = releasesPage(url);
			if ((url !== DEFAULT_UPDATE_URL && typeof fetch !== 'function') || !/^https?:\/\//i.test(url)) {
				renderStatus(box, 'err', '检查失败：当前环境不支持在线检查', fallbackUrl, '手动查看 ↗');
				return;
			}
			checking = true;
			btn.disabled = true;
			btn.textContent = '检查中…';
			renderStatus(box, 'muted', '正在查询最新正式版本…');

			var client = null;
			var hasClient = dialog.getAttribute('data-release-client') === '1' && window.L && window.L.require;
			var load = hasClient ? window.L.require('maofan.release_updates').catch(function() { return null; }) : Promise.resolve(null);
			load.then(function(mod) {
				if (mod && typeof mod.lookup === 'function') {
					client = mod;
					return mod.lookup(url, true);
				}
				return standaloneCheck(url);
			}).then(function(data) {
				var latest = String((data && (data.version || data.tag_name)) || '').trim().replace(/^v/i, '');
				if (!latest)
					throw new Error('empty');
				var date = String((data.date || (data.published_at ? String(data.published_at).slice(0, 10) : '')) || '').trim();
				var href = String(data.release_url || data.html_url || fallbackUrl).trim();
				if (current && compareVer(latest, current) > 0) {
					var msgText = '发现新版本 v' + latest + (date ? ('（' + date + '）') : '');
					renderStatus(box, 'info', msgText, href, '前往发布页 ↗');
					getUpdaterRpc().then(function(updater) {
						if (!updater || updating)
							return;
						renderStatus(box, 'info', msgText, href, '前往发布页 ↗', makeActionBtn('自动更新', function() {
							startAutoUpdate(updater, latest, href);
						}));
					});
				} else {
					renderStatus(box, 'ok', '当前已是最新版本（v' + (current || latest) + '）', href, '发布页 ↗');
				}
			}).catch(function(err) {
				var msg = client ? client.formatFetchError(err) : (err && err.name === 'AbortError')
					? '连接 GitHub 超时，请稍后重试'
					: (err && err.status === 404)
						? '仓库暂未发布正式 Release 版本'
						: (err && (err.status === 403 || err.status === 429))
							? '更新源限制访问，请稍后再试'
							: '无法读取更新源，请检查网络或手动查看发布页';
				renderStatus(box, 'err', '检查失败：' + msg, fallbackUrl, '手动查看 ↗');
			}).finally(function() {
				checking = false;
				if (!updating)
					btn.disabled = false;
				btn.textContent = '检查更新';
			});
		});
	}

	bindCheckButton(document.getElementById('mf-changelog-check'), document.getElementById('mf-changelog-update'));

	trigger.addEventListener('click', function() {
		if (typeof dialog.showModal === 'function') {
			if (!dialog.open)
				dialog.showModal();
			return;
		}

		L.require('ui').then(function(ui) {
			var box = document.createElement('div');
			box.className = 'mf-changelog-update';
			box.hidden = true;
			var checkBtn = E('button', { 'type': 'button', 'class': 'btn' }, '检查更新');
			bindCheckButton(checkBtn, box);
			ui.showModal(document.getElementById('mf-changelog-title').textContent, [
				box,
				dialog.querySelector('.mf-changelog-content').cloneNode(true),
				E('div', { 'class': 'right' }, [
					checkBtn,
					E('button', { 'type': 'button', 'class': 'btn', 'data-mf-modal-dismiss': '', 'click': function() {
						ui.hideModal();
						trigger.focus();
					} }, '关闭')
				])
			]);
		});
	});

	bindBackdropDismiss(dialog, dialog, function() {
		dialog.close();
	});
}
