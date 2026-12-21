/* LuCI owns document navigation, form submission and history. Limit the
 * outgoing page to selection feedback until the request is noticeably slow. */
function mountThemeNavigation(selects, isTopNav, setBranchOpen) {
	var header = document.querySelector('body > header');
	var main = document.getElementById('maincontent');
	if (!main || !header) return;

	var pending;
	function reset() {
		if (!pending) return;
		clearTimeout(pending.progressTimer);
		clearTimeout(pending.previewTimer);
		clearTimeout(pending.guard);
		window.removeEventListener('resize', align);
		if (pending.line) pending.line.remove();
		if (pending.preview) pending.preview.remove();
		pending.changes.forEach(function(change) {
			if (change.old) change.old.classList.add(change.name);
			if (change.next) change.next.classList.remove(change.name);
		});
		pending.link.removeAttribute('data-mf-going');
		pending = null;
	}

	function align() {
		var nav = header.getBoundingClientRect();
		var above = nav.width > window.innerWidth * .7;
		var top = (above ? Math.max(0, nav.bottom) : 0) + 'px';
		if (pending.line) {
			pending.line.style.top = top;
			pending.line.style.left = (above ? 0 : nav.right) + 'px';
		}
		if (pending.preview) {
			var bounds = main.getBoundingClientRect();
			var style = getComputedStyle(main);
			pending.preview.style.top = top;
			pending.preview.style.left = Math.max(0, bounds.left) + 'px';
			pending.preview.style.right = Math.max(0, document.documentElement.clientWidth - bounds.right) + 'px';
			pending.preview.style.paddingInline = style.paddingLeft + ' ' + style.paddingRight;
		}
	}

	function showProgress() {
		if (!pending || document.hidden) return;
		pending.line = document.createElement('div');
		pending.line.className = 'mf-route-wait';
		pending.line.setAttribute('aria-hidden', 'true');
		align();
		document.body.appendChild(pending.line);
		window.addEventListener('resize', align);
	}

	function showPreview() {
		if (!pending || document.hidden || !window.mfSkeleton) return;
		pending.preview = window.mfSkeleton.createNavigationPreview(pending.link.pathname);
		if (!pending.preview) return;
		align();
		document.body.appendChild(pending.preview);
	}

	// Mirror the destination's selection while waiting. Restore the original
	// classes on cancellation and before the browser caches the previous page.
	function select(menu, next, name) {
		var old = menu.querySelector('li.' + name);
		if (old === next) return;
		pending.changes.push({ old: old, next: next, name: name });
		if (old) old.classList.remove(name);
		if (next) next.classList.add(name);
	}

	function begin(link) {
		reset();
		selects.closeAll();
		pending = { link: link, changes: [] };
		link.setAttribute('data-mf-going', '');
		var menu = link.closest('#topmenu, #tabmenu ul.tabs');
		if (menu) {
			var primary = menu.id === 'topmenu';
			select(menu, link.parentElement, primary ? 'mf-current' : 'active');
			if (primary && isTopNav()) {
				var branch = link.closest('li.mf-branch');
				select(menu, branch, 'mf-current-branch');
				if (branch) setBranchOpen(branch, false, false);
			}
		}

		// JS views already render a #view skeleton in the incoming document.
		pending.progressTimer = setTimeout(showProgress, 180);
		if (link.hasAttribute('data-mf-server-view'))
			pending.previewTimer = setTimeout(showPreview, 320);
		pending.guard = setTimeout(reset, 8000);
	}

	window.addEventListener('click', function(event) {
		if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
			return;
		var link = event.target.closest && event.target.closest('#topmenu a[href], #tabmenu a[href], header a.brand[href]');
		if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')
			|| link.getAttribute('role') === 'button' || link.getAttribute('href').charAt(0) === '#'
			|| link.origin !== location.origin || !/\/admin\//.test(link.pathname)
			|| /\/(?:release_ram|logout|reboot|restart|shutdown|download)(?:\/|$)/.test(link.pathname))
			return;
		if (link.pathname === location.pathname && link.search === location.search) {
			if (!pending && link.href === location.href && !link.hash) event.preventDefault();
			return;
		}
		if (pending && pending.link.href === link.href) {
			event.preventDefault();
			return;
		}
		begin(link);
	});

	document.addEventListener('keydown', function(event) {
		if (event.key === 'Escape') reset();
	});
	window.addEventListener('pagehide', reset);
	window.addEventListener('pageshow', reset);
}
