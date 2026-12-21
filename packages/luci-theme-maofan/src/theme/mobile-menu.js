function mountMobileMenu(nav, trigger) {
	if (!trigger)
		return;

	var dialog = document.getElementById('mf-mobile-menu');
	if (!dialog || typeof dialog.showModal !== 'function') {
		trigger.addEventListener('click', function() {
			trigger.setAttribute('aria-expanded', String(nav.classList.toggle('mf-mobile-open')));
		});
		return;
	}

	var viewport = window.matchMedia('(max-width: 800px)');
	var header = nav.parentNode;
	var root = document.documentElement;

	function restoreMenu() {
		// Commands and native dialog dismissal can close the drawer independently.
		if (dialog.open)
			return;
		if (nav.parentNode === dialog)
			header.insertBefore(nav, dialog);
		root.classList.remove('mf-mobile-menu-open');
		trigger.setAttribute('aria-expanded', 'false');
	}

	function closeMenu() {
		if (dialog.open)
			dialog.close();
		restoreMenu();
	}

	dialog.addEventListener('close', restoreMenu);
	trigger.setAttribute('aria-haspopup', 'dialog');
	trigger.setAttribute('aria-controls', dialog.id);
	trigger.addEventListener('click', function() {
		if (!viewport.matches || dialog.open)
			return;
		dialog.appendChild(nav);
		dialog.showModal();
		root.classList.add('mf-mobile-menu-open');
		trigger.setAttribute('aria-expanded', 'true');
	});

	dialog.addEventListener('cancel', function(event) {
		event.preventDefault();
		closeMenu();
	});
	bindBackdropDismiss(dialog, dialog, closeMenu);
	dialog.addEventListener('click', function(event) {
		if (!event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
			&& event.target.closest('#mf-mobile-menu-close, #topmenu a[href]:not([role="button"])')) {
			closeMenu();
		}
	});
	var onViewportChange = function(event) {
		if (!event.matches)
			closeMenu();
	};
	if (viewport.addEventListener)
		viewport.addEventListener('change', onViewportChange);
	else
		viewport.addListener(onViewportChange);
}
