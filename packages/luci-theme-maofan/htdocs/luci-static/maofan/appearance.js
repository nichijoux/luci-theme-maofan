(function() {
	'use strict';
	var root = document.documentElement;
	var storageKey = 'maofan-mode';
	var system = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
	var preference = 'auto', controls = [];

	function apply(mode) {
		preference = (mode === 'light' || mode === 'dark') ? mode : 'auto';
		var dark = preference === 'dark' || (preference === 'auto' && system && system.matches);
		root.setAttribute('data-theme-mode', preference);
		root.setAttribute('data-darkmode', String(!!dark));
		root.style.colorScheme = dark ? 'dark' : 'light';
		controls.forEach(function(btn) {
			var on = btn.getAttribute('data-mode') === preference;
			btn.classList.toggle('is-active', on);
			btn.setAttribute('aria-pressed', String(on));
		});
	}

	try { preference = localStorage.getItem(storageKey); } catch (e) {}
	apply(preference);

	if (system) {
		var onChange = function() { if (preference === 'auto') apply('auto'); };
		if (system.addEventListener) system.addEventListener('change', onChange);
		else if (system.addListener) system.addListener(onChange);
	}
	window.addEventListener('storage', function(ev) {
		if (ev.key === storageKey || ev.key === null) apply(ev.newValue);
	});
	document.addEventListener('DOMContentLoaded', function() {
		controls = Array.from(document.querySelectorAll('.mf-mode-switch button[data-mode]'));
		controls.forEach(function(btn) {
			btn.addEventListener('click', function() {
				apply(btn.getAttribute('data-mode'));
				try { localStorage.setItem(storageKey, preference); } catch (e) {}
			});
		});
		apply(preference);
	});
})();
