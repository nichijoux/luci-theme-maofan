(function() {
	'use strict';

	var root = document.documentElement;
	var storageKey = 'maofan-mode';
	var system = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
	var preference = 'auto';
	var toggleButtons = [];
	var legacyButtons = [];
	var ORDER = ['light', 'dark', 'auto'];

	function nextMode(mode) {
		var idx = ORDER.indexOf(mode);
		return ORDER[(idx + 1) % ORDER.length];
	}

	function toggleLabel(mode, isDark) {
		if (mode === 'light')
			return '外观：浅色（点击切换深色）';
		if (mode === 'dark')
			return '外观：深色（点击切换跟随系统）';
		return '外观：跟随系统·' + (isDark ? '深色' : '浅色') + '（点击切换浅色）';
	}

	function syncTooltip(button, text) {
		button.setAttribute('aria-label', text);
		var pos = button.getAttribute('data-mf-tooltip-pos') || 'top';
		if (window.maofanTooltip && typeof window.maofanTooltip.set === 'function')
			window.maofanTooltip.set(button, text, pos);
		else
			button.setAttribute('data-mf-tooltip', text);
	}

	function apply(mode) {
		preference = mode === 'light' || mode === 'dark' ? mode : 'auto';
		var dark = preference === 'dark' || (preference === 'auto' && system && system.matches);
		root.setAttribute('data-theme-mode', preference);
		root.setAttribute('data-darkmode', String(!!dark));
		root.style.colorScheme = dark ? 'dark' : 'light';
		var label = toggleLabel(preference, dark);
		toggleButtons.forEach(function(button) {
			button.setAttribute('data-current-mode', preference);
			syncTooltip(button, label);
		});
		legacyButtons.forEach(function(button) {
			var selected = button.getAttribute('data-mode') === preference;
			button.classList.toggle('is-active', selected);
			button.setAttribute('aria-pressed', String(selected));
		});
	}

	function setMode(mode) {
		apply(mode);
		try { localStorage.setItem(storageKey, preference); } catch (e) {}
		return preference;
	}

	function cycleMode() {
		return setMode(nextMode(preference));
	}

	window.maofanAppearance = {
		getMode: function() { return preference; },
		setMode: setMode,
		cycleMode: cycleMode
	};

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
		toggleButtons = Array.from(document.querySelectorAll('.mf-mode-switch button[data-mode-toggle]'));
		toggleButtons.forEach(function(button) {
			button.addEventListener('click', function() {
				cycleMode();
			});
		});
		legacyButtons = Array.from(document.querySelectorAll('.mf-mode-switch button[data-mode]'));
		legacyButtons.forEach(function(button) {
			button.addEventListener('click', function() {
				setMode(button.getAttribute('data-mode'));
			});
		});
		apply(preference);
	});
})();
