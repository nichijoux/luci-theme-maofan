(function() {
	'use strict';
	var body = document.body;
	function parseList(attr) {
		try {
			var v = JSON.parse(body.getAttribute(attr) || '[]');
			return Array.isArray(v) ? v : [];
		} catch (e) { return []; }
	}
	var wallpapers = parseList('data-wallpapers');
	var httpsPorts = parseList('data-https-ports');
	var pwd = document.getElementById('luci_password');
	var user = document.getElementById('luci_username');
	var pwdToggle = document.getElementById('mf-pwd-toggle');
	var bgBtn = document.getElementById('mf-bg-next');
	var layers = [document.getElementById('mf-photo-a'), document.getElementById('mf-photo-b')];

	if (pwdToggle && pwd) {
		pwdToggle.addEventListener('click', function() {
			var show = pwd.type === 'password';
			pwd.type = show ? 'text' : 'password';
			pwdToggle.classList.toggle('is-shown', show);
			pwdToggle.title = show ? '隐藏密码' : '显示密码';
			pwd.focus();
		});
	}

	var GRADIENT_COUNT = 4;
	var gradIdx = Math.floor(Math.random() * GRADIENT_COUNT);
	var wpIdx = -1, activeLayer = 0, loadingWp = false, photoFailed = false;

	function setGradient(idx) {
		gradIdx = ((idx % GRADIENT_COUNT) + GRADIENT_COUNT) % GRADIENT_COUNT;
		body.setAttribute('data-gradient', String(gradIdx));
	}

	function showWallpaper(idx) {
		if (!wallpapers.length || loadingWp) { setGradient(gradIdx + 1); return; }
		idx = ((idx % wallpapers.length) + wallpapers.length) % wallpapers.length;
		var item = wallpapers[idx], url = item.url;
		if (item.dynamic) url += (url.indexOf('?') === -1 ? '?' : '&') + '_t=' + Date.now();

		loadingWp = true;
		if (bgBtn) bgBtn.classList.add('is-loading');

		var settled = false, img = new Image();
		function finish(failed) {
			if (settled) return false;
			settled = true;
			clearTimeout(timer);
			loadingWp = false;
			photoFailed = failed;
			if (bgBtn) bgBtn.classList.remove('is-loading');
			return true;
		}
		var timer = setTimeout(function() { finish(true); }, 4000);

		img.onload = function() {
			if (!finish(false)) return;
			wpIdx = idx;
			var nextEl = layers[activeLayer], prevEl = layers[1 - activeLayer];
			activeLayer = 1 - activeLayer;
			if (nextEl) {
				nextEl.style.backgroundImage = 'url(' + JSON.stringify(url) + ')';
				nextEl.classList.add('is-visible');
			}
			if (prevEl) prevEl.classList.remove('is-visible');
			body.classList.add('has-photo');
			if (bgBtn) bgBtn.title = item.title ? (item.title + ' · 点击换一张') : '点击换一张壁纸';
			try { sessionStorage.setItem('maofan-wp-idx', String(idx)); } catch (e) {}
		};
		img.onerror = function() { if (finish(true)) setGradient(gradIdx + 1); };
		img.src = url;
	}

	setGradient(gradIdx);
	if (wallpapers.length) {
		var saved = null;
		try {
			var raw = sessionStorage.getItem('maofan-wp-idx');
			if (raw != null && !isNaN(+raw)) saved = +raw;
		} catch (e) {}
		showWallpaper((saved != null && saved >= 0 && saved < wallpapers.length)
			? saved : Math.floor(Math.random() * wallpapers.length));
	}

	if (bgBtn) {
		bgBtn.addEventListener('click', function() {
			if (!photoFailed && (wallpapers.length > 1 || (wallpapers.length === 1 && wallpapers[0].dynamic))) {
				showWallpaper(wallpapers.length > 1 ? (wpIdx + 1) % wallpapers.length : 0);
			} else {
				body.classList.remove('has-photo');
				layers.forEach(function(el) { if (el) el.classList.remove('is-visible'); });
				setGradient(gradIdx + 1);
			}
		});
	}

	if (user && !user.value) user.focus();
	else if (pwd) pwd.focus();

	if (body.getAttribute('data-https-probe') === '1' && document.location.protocol !== 'https:') {
		httpsPorts.forEach(function(port) {
			var base = 'https://' + window.location.hostname + ':' + port;
			var img = new Image();
			img.onload = function() { window.location = base + window.location.pathname; };
			img.src = base + body.getAttribute('data-probe-icon') + '?' + Math.random();
			setTimeout(function() { img.src = ''; }, 5000);
		});
	}
})();
