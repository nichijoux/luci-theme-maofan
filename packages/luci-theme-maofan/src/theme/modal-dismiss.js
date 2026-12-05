function bindBackdropDismiss(surface, panel, dismiss) {
	var pressedOutside = false;

	function isOutside(event) {
		if (event.target !== surface)
			return false;
		var bounds = panel.getBoundingClientRect();
		return event.clientX < bounds.left || event.clientX >= bounds.right
			|| event.clientY < bounds.top || event.clientY >= bounds.bottom;
	}

	surface.addEventListener('pointerdown', function(event) {
		pressedOutside = event.button === 0 && isOutside(event);
	});
	surface.addEventListener('pointerup', function(event) {
		pressedOutside = pressedOutside && isOutside(event);
	});
	surface.addEventListener('pointercancel', function() {
		pressedOutside = false;
	});
	surface.addEventListener('click', function(event) {
		var close = (!window.PointerEvent || pressedOutside || event.detail === 0) && isOutside(event);
		pressedOutside = false;
		if (close)
			dismiss();
	});
}

function mountThemeLuciModalDismiss(observeLuciContainers) {
	var activeClass = 'modal-overlay-active';
	var progressSelector = '.alert-message.spinning';

	var boundOverlays = new WeakSet();
	observeLuciContainers(function(root) {
		var overlay = root.id === 'modal_overlay' ? root : root.closest('#modal_overlay');
		if (!overlay || !overlay.firstElementChild || boundOverlays.has(overlay))
			return;
		boundOverlays.add(overlay);

		var panel = overlay.firstElementChild;
		var dismissedProgress = false;

		function hideModal() {
			if (window.L && typeof L.hideModal === 'function')
				L.hideModal();
			else
				document.body.classList.remove(activeClass);
		}

		bindBackdropDismiss(overlay, panel, function() {
			if (!document.body.classList.contains(activeClass))
				return;

			var labels = ['Cancel', 'Dismiss', 'Close'];
			var translated = typeof window._ === 'function' ? labels.map(function(label) { return window._(label); }) : [];
			var dismissLabels = labels.concat(translated, '取消', '关闭').map(function(label) {
				return label.trim().toLowerCase();
			});
			var actions = Array.from(panel.querySelectorAll('button, input[type="button"], .btn, .cbi-button')).filter(function(action) {
				return !action.matches(':disabled, [disabled], [aria-disabled="true"]')
					&& action.getClientRects().length && getComputedStyle(action).visibility === 'visible';
			});
			var cancel = actions.find(function(action) {
				return action.hasAttribute('data-mf-modal-dismiss');
			}) || actions.find(function(action) {
				var label = action.getAttribute('aria-label') || action.textContent.trim() || action.value || '';
				return dismissLabels.includes(label.trim().toLowerCase());
			});

			if (cancel) {
				cancel.click();
				return;
			}

			dismissedProgress = panel.matches(progressSelector);
			hideModal();
		});

		// LuCI redraws pending apply/rollback status while its request is still running.
		new MutationObserver(function() {
			if (!dismissedProgress || !document.body.classList.contains(activeClass))
				return;
			dismissedProgress = panel.matches(progressSelector);
			if (dismissedProgress)
				hideModal();
		}).observe(panel, { childList: true, attributes: true, attributeFilter: ['class'] });
	});
}
