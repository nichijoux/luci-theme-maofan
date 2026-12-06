function mountMobileMenu(nav, trigger) {
	if (!trigger) return;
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

	function closeMenu() {
		if (dialog.open) dialog.close();
		if (nav.parentNode === dialog) header.insertBefore(nav, dialog);
		root.classList.remove('mf-mobile-menu-open');
		trigger.setAttribute('aria-expanded', 'false');
	}

	trigger.setAttribute('aria-haspopup', 'dialog');
	trigger.setAttribute('aria-controls', dialog.id);
	trigger.addEventListener('click', function() {
		if (!viewport.matches || dialog.open) return;
		dialog.appendChild(nav);
		dialog.showModal();
		root.classList.add('mf-mobile-menu-open');
		trigger.setAttribute('aria-expanded', 'true');
	});
	dialog.addEventListener('cancel', function(ev) { ev.preventDefault(); closeMenu(); });
	bindBackdropDismiss(dialog, dialog, closeMenu);
	dialog.addEventListener('click', function(ev) {
		if (!ev.defaultPrevented && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !ev.altKey
			&& ev.target.closest('#mf-mobile-menu-close, #topmenu a[href]:not([role="button"])'))
			closeMenu();
	});
	var onChange = function(ev) { if (!ev.matches) closeMenu(); };
	(viewport.addEventListener ? viewport.addEventListener('change', onChange) : viewport.addListener(onChange));
}
