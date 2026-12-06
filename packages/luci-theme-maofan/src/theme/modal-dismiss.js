function bindBackdropDismiss(surface, panel, dismiss) {
	var pressedOutside = false;
	function isOutside(ev) {
		if (ev.target !== surface) return false;
		var b = panel.getBoundingClientRect();
		return ev.clientX < b.left || ev.clientX >= b.right || ev.clientY < b.top || ev.clientY >= b.bottom;
	}
	surface.addEventListener('pointerdown', function(ev) { pressedOutside = ev.button === 0 && isOutside(ev); });
	surface.addEventListener('pointerup', function(ev) { pressedOutside = pressedOutside && isOutside(ev); });
	surface.addEventListener('pointercancel', function() { pressedOutside = false; });
	surface.addEventListener('click', function(ev) {
		var close = (!window.PointerEvent || pressedOutside || ev.detail === 0) && isOutside(ev);
		pressedOutside = false;
		if (close) dismiss();
	});
}

function mountThemeLuciModalDismiss(observeLuciContainers) {
	var activeClass = 'modal-overlay-active';
	var progressSel = '.alert-message.spinning';
	var boundOverlays = new WeakSet();

	observeLuciContainers(function(root) {
		var overlay = root.id === 'modal_overlay' ? root : root.closest('#modal_overlay');
		if (!overlay || !overlay.firstElementChild || boundOverlays.has(overlay)) return;
		boundOverlays.add(overlay);

		var panel = overlay.firstElementChild;
		var dismissedProgress = false;
		function hideModal() {
			if (window.L && typeof L.hideModal === 'function') L.hideModal();
			else document.body.classList.remove(activeClass);
		}

		bindBackdropDismiss(overlay, panel, function() {
			if (!document.body.classList.contains(activeClass)) return;
			var labels = ['Cancel', 'Dismiss', 'Close'];
			var translated = typeof window._ === 'function' ? labels.map(function(l) { return window._(l); }) : [];
			var dismissLabels = labels.concat(translated, '取消', '关闭').map(function(l) { return l.trim().toLowerCase(); });
			var actions = Array.from(panel.querySelectorAll('button, input[type="button"], .btn, .cbi-button')).filter(function(a) {
				return !a.matches(':disabled, [disabled], [aria-disabled="true"]')
					&& a.getClientRects().length && getComputedStyle(a).visibility === 'visible';
			});
			var cancel = actions.find(function(a) { return a.hasAttribute('data-mf-modal-dismiss'); })
				|| actions.find(function(a) {
					var label = a.getAttribute('aria-label') || a.textContent.trim() || a.value || '';
					return dismissLabels.includes(label.trim().toLowerCase());
				});
			if (cancel) { cancel.click(); return; }
			dismissedProgress = panel.matches(progressSel);
			hideModal();
		});

		// LuCI redraws pending apply/rollback status while its request is still running.
		new MutationObserver(function() {
			if (!dismissedProgress || !document.body.classList.contains(activeClass)) return;
			dismissedProgress = panel.matches(progressSel);
			if (dismissedProgress) hideModal();
		}).observe(panel, { childList: true, attributes: true, attributeFilter: ['class'] });
	});
}
