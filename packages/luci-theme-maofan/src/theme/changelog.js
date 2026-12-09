function mountThemeChangelog() {
	var trigger = document.getElementById('mf-changelog-trigger');
	var dialog = document.getElementById('mf-changelog');
	if (!trigger || !dialog)
		return;

	var DEFAULT_API = 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest';
	var DEFAULT_RELEASES = 'https://github.com/nichijoux/luci-theme-maofan/releases';
	var LEGACY_UPSTREAM_RE = /^https?:\/\/(?:[^/]*\.)?mao\.fan\/|^https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?huladabang\/luci-theme-maofan(?:\/|$)/i;

	function resolveUpdateUrl(raw) {
		var u = String(raw || '').trim();
		if (!u || !/^https?:\/\//i.test(u) || LEGACY_UPSTREAM_RE.test(u))
			return DEFAULT_API;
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

	function renderStatus(box, tone, text, href, linkLabel) {
		if (!box)
			return;
		box.className = 'mf-changelog-update is-' + tone;
		box.textContent = '';
		var span = document.createElement('span');
		span.textContent = text;
		box.appendChild(span);
		if (href && /^https?:\/\//i.test(href)) {
			var a = document.createElement('a');
			a.href = href;
			a.target = '_blank';
			a.rel = 'noreferrer';
			a.textContent = linkLabel || '前往发布页 ↗';
			box.appendChild(a);
		}
		box.hidden = false;
	}

	function bindCheckButton(btn, box) {
		if (!btn || !box)
			return;
		var checking = false;
		btn.addEventListener('click', function() {
			if (checking)
				return;
			var current = (dialog.getAttribute('data-version') || '').trim().replace(/^v/i, '');
			var url = resolveUpdateUrl(dialog.getAttribute('data-update-url'));
			var fallbackUrl = releasesPage(url);
			if (typeof fetch !== 'function' || !/^https?:\/\//i.test(url)) {
				renderStatus(box, 'err', '检查失败：当前环境不支持在线检查', fallbackUrl, '手动查看 ↗');
				return;
			}
			checking = true;
			btn.disabled = true;
			btn.textContent = '检查中…';
			renderStatus(box, 'muted', '正在向 GitHub 查询最新版本…');

			var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
			var timer = ctrl ? setTimeout(function() { ctrl.abort(); }, 10000) : null;
			fetch(url, {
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
				var latest = String((data && (data.version || data.tag_name)) || '').trim().replace(/^v/i, '');
				if (!latest)
					throw new Error('empty');
				var date = String((data.date || (data.published_at ? String(data.published_at).slice(0, 10) : '')) || '').trim();
				var href = String(data.release_url || data.html_url || fallbackUrl).trim();
				try {
					localStorage.setItem('maofan-update-cache', JSON.stringify({
						url: url,
						ts: Date.now(),
						info: { version: latest, date: date, notes: [], release_url: href, install_cmd: '' }
					}));
				} catch (e) {}
				if (current && compareVer(latest, current) > 0) {
					renderStatus(box, 'info', '发现新版本 v' + latest + (date ? ('（' + date + '）') : ''), href, '前往发布页 ↗');
				} else {
					renderStatus(box, 'ok', '当前已是最新版本（v' + (current || latest) + '）', href, '发布页 ↗');
				}
			}).catch(function(err) {
				var msg = (err && err.name === 'AbortError')
					? '连接 GitHub 超时，请稍后重试'
					: (err && err.status === 404)
						? '仓库暂未发布正式 Release 版本'
						: (err && (err.status === 403 || err.status === 429))
							? 'GitHub API 请求频率受限，请稍后再试'
							: '无法连接 GitHub，请检查当前网络环境';
				renderStatus(box, 'err', '检查失败：' + msg, fallbackUrl, '手动查看 ↗');
			}).finally(function() {
				if (timer)
					clearTimeout(timer);
				checking = false;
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
