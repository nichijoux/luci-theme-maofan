(function() {
	'use strict';
	var body = document.body;
	var wallpapers = [];
	var httpsPorts = [];
	try {
		wallpapers = JSON.parse(body.getAttribute('data-wallpapers') || '[]');
		httpsPorts = JSON.parse(body.getAttribute('data-https-ports') || '[]');
	} catch (e) {}
	if (!Array.isArray(wallpapers)) wallpapers = [];
	if (!Array.isArray(httpsPorts)) httpsPorts = [];
	var pwd = document.getElementById('luci_password');
	var user = document.getElementById('luci_username');
	var pwdToggle = document.getElementById('mf-pwd-toggle');
	var bgBtn = document.getElementById('mf-bg-next');
	var layerA = document.getElementById('mf-photo-a');
	var layerB = document.getElementById('mf-photo-b');

	function setTip(el, text, pos) {
		if (!el) return;
		if (window.maofanTooltip && typeof window.maofanTooltip.set === 'function') {
			window.maofanTooltip.set(el, text, pos);
			return;
		}
		if (text) {
			el.setAttribute('data-mf-tooltip', text);
			if (pos) el.setAttribute('data-mf-tooltip-pos', pos);
		} else {
			el.removeAttribute('data-mf-tooltip');
		}
		el.removeAttribute('title');
	}

	if (pwdToggle && pwd) {
		pwdToggle.addEventListener('click', function() {
			var show = pwd.type === 'password';
			pwd.type = show ? 'text' : 'password';
			pwdToggle.classList.toggle('is-shown', show);
			pwdToggle.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
			setTip(pwdToggle, show ? '隐藏密码' : '显示密码', 'top');
			pwd.focus();
		});
	}

	var caps = document.getElementById('mf-caps');
	if (caps && pwd) {
		var checkCaps = function(event) {
			caps.hidden = !event.getModifierState || !event.getModifierState('CapsLock');
		};
		pwd.addEventListener('keydown', checkCaps);
		pwd.addEventListener('keyup', checkCaps);
		pwd.addEventListener('blur', function() { caps.hidden = true; });
	}

	if (pwd && pwd.form) {
		var form = pwd.form;
		var submit = form.querySelector('[type="submit"]');
		var pendingTimer;
		function resetPending() {
			clearTimeout(pendingTimer);
			form.removeAttribute('aria-busy');
			submit.disabled = false;
		}
		form.addEventListener('submit', function(ev) {
			if (ev.defaultPrevented || submit.disabled) {
				ev.preventDefault();
				return;
			}
			form.setAttribute('aria-busy', 'true');
			submit.disabled = true;
			// A cancelled navigation does not fire pageshow.
			pendingTimer = setTimeout(resetPending, 12000);
		});
		window.addEventListener('pageshow', resetPending);
	}

	// Three-layer wallpaper controller (local -> Bing/custom -> 4 ambient gradients)
	var GRADIENT_COUNT = 4;
	var gradIdx = Math.floor(Math.random() * GRADIENT_COUNT);
	var wpIdx = -1;
	var activeLayer = 0;
	var loadingWp = false;
	var photoFailed = false;

	function setGradient(idx) {
		gradIdx = ((idx % GRADIENT_COUNT) + GRADIENT_COUNT) % GRADIENT_COUNT;
		body.setAttribute('data-gradient', String(gradIdx));
	}

	function showWallpaper(idx) {
		if (!wallpapers.length || loadingWp) {
			setGradient(gradIdx + 1);
			return;
		}
		idx = ((idx % wallpapers.length) + wallpapers.length) % wallpapers.length;
		var item = wallpapers[idx];
		var url = item.url;
		if (item.dynamic)
			url += (url.indexOf('?') === -1 ? '?' : '&') + '_t=' + Date.now();

		loadingWp = true;
		if (bgBtn) bgBtn.classList.add('is-loading');

		function display(photoUrl) {
			loadingWp = false;
			photoFailed = false;
			wpIdx = idx;
			var nextEl = activeLayer === 0 ? layerA : layerB;
			var prevEl = activeLayer === 0 ? layerB : layerA;
			activeLayer = 1 - activeLayer;
			if (nextEl) {
				nextEl.style.backgroundImage = 'url(' + JSON.stringify(photoUrl) + ')';
				nextEl.classList.add('is-visible');
			}
			if (prevEl) prevEl.classList.remove('is-visible');
			body.classList.add('has-photo');
			if (bgBtn) {
				bgBtn.classList.remove('is-loading');
				setTip(bgBtn, item.title ? (item.title + ' · 点击换一张') : '点击换一张壁纸', 'top');
			}
			try { sessionStorage.setItem('maofan-wp-idx', String(idx)); } catch (e) {}
		}

		function load(photoUrl, fallback) {
			var img = new Image();
			var settled = false;
			var timer = setTimeout(failed, fallback ? 8000 : 4000);
			function failed() {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				img.onload = img.onerror = null;
				if (fallback && fallback !== photoUrl) {
					load(fallback);
					return;
				}
				loadingWp = false;
				photoFailed = true;
				if (bgBtn) bgBtn.classList.remove('is-loading');
				setGradient(gradIdx + 1);
			}
			img.onload = function() {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				display(photoUrl);
			};
			img.onerror = failed;
			img.src = photoUrl;
		}
		load(url, item.fallback);
	}

	setGradient(gradIdx);
	if (wallpapers.length) {
		var savedIdx = null;
		try {
			var rawSaved = sessionStorage.getItem('maofan-wp-idx');
			if (rawSaved != null && !isNaN(+rawSaved))
				savedIdx = +rawSaved;
		} catch (e) {}
		var initIdx = (savedIdx != null && savedIdx >= 0 && savedIdx < wallpapers.length)
			? savedIdx
			: Math.floor(Math.random() * wallpapers.length);
		showWallpaper(initIdx);
	}

	if (bgBtn) {
		bgBtn.addEventListener('click', function() {
			if (wallpapers.length > 1 && !photoFailed) {
				var next = (wpIdx + 1) % wallpapers.length;
				showWallpaper(next);
			} else if (wallpapers.length === 1 && wallpapers[0].dynamic && !photoFailed) {
				showWallpaper(0);
			} else {
				body.classList.remove('has-photo');
				if (layerA) layerA.classList.remove('is-visible');
				if (layerB) layerB.classList.remove('is-visible');
				setGradient(gradIdx + 1);
			}
		});
	}

	// Leave the form visible until touch users choose a field.
	if (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) {
		if (user && !user.value)
			user.focus();
		else if (pwd)
			pwd.focus();
	}

	if (body.getAttribute('data-https-probe') === '1' && document.location.protocol !== 'https:') {
		httpsPorts.forEach(function(port) {
			var url = 'https://' + window.location.hostname + ':' + port + window.location.pathname;
			var img = new Image();
			img.onload = function() { window.location = url; };
			img.src = 'https://' + window.location.hostname + ':' + port + body.getAttribute('data-probe-icon') + '?' + Math.random();
			setTimeout(function() { img.src = ''; }, 5000);
		});
	}
})();
