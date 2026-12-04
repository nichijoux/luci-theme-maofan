(function() {
	'use strict';

	var root = document.documentElement;
	var storageKey = 'maofan-mode';
	var system = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
	var preference = 'auto';
	var controls = [];

	function apply(mode) {
		preference = mode === 'light' || mode === 'dark' ? mode : 'auto';
		var dark = preference === 'dark' || (preference === 'auto' && system && system.matches);
		root.setAttribute('data-theme-mode', preference);
		root.setAttribute('data-darkmode', String(!!dark));
		root.style.colorScheme = dark ? 'dark' : 'light';
		controls.forEach(function(button) {
			var selected = button.getAttribute('data-mode') === preference;
			button.classList.toggle('is-active', selected);
			button.setAttribute('aria-pressed', String(selected));
		});
	}

	try { preference = localStorage.getItem(storageKey); } catch (e) {}
	apply(preference);

	if (system) {
		var onSystemChange = function() {
			if (preference === 'auto')
				apply('auto');
		};
		if (system.addEventListener)
			system.addEventListener('change', onSystemChange);
		else if (system.addListener)
			system.addListener(onSystemChange);
	}

	window.addEventListener('storage', function(event) {
		if (event.key === storageKey || event.key === null)
			apply(event.newValue);
	});

	document.addEventListener('DOMContentLoaded', function() {
		controls = Array.from(document.querySelectorAll('.mf-mode-switch button[data-mode]'));
		controls.forEach(function(button) {
			button.addEventListener('click', function() {
				apply(button.getAttribute('data-mode'));
				try { localStorage.setItem(storageKey, preference); } catch (e) {}
			});
		});
		apply(preference);
	});
})();
