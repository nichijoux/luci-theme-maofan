/* Keyboard support for the LuCI navigation tree. */
function mountThemeMenuKeyboard(nav, options) {
	const direct = (p, tag) => [...(p?.children || [])].find(c => c.tagName === tag) || null;
	const isVisible = link => {
		if (!link || !link.getClientRects().length) return false;
		for (let n = link; n && n !== nav; n = n.parentElement) {
			const s = window.getComputedStyle?.(n);
			if (s && (s.display === 'none' || s.visibility === 'hidden')) return false;
		}
		return true;
	};
	const linksIn = list => [...(list?.children || [])]
		.filter(i => i.tagName === 'LI').map(i => direct(i, 'A')).filter(isVisible);
	const focusAt = (list, link, dir) => {
		const links = linksIn(list), idx = links.indexOf(link);
		if (idx < 0 || !links.length) return false;
		links[(idx + dir + links.length) % links.length].focus();
		return true;
	};
	const focusEdge = (list, last) => {
		const links = linksIn(list);
		if (!links.length) return false;
		links[last ? links.length - 1 : 0].focus();
		return true;
	};
	function openBranch(branch, last) {
		if (!branch) return false;
		if (options.isCollapsed() && window.innerWidth > 800) options.expandSidebar();
		for (const sib of (branch.parentElement?.children || []))
			if (sib !== branch && sib.classList.contains('mf-branch')) options.setBranchOpen(sib, false, true);
		options.setBranchOpen(branch, true, true);
		return focusEdge(direct(branch, 'UL'), last);
	}

	nav.addEventListener('keydown', ev => {
		const link = ev.target?.closest('a[href]');
		if (!link || !nav.contains(link) || ev.altKey || ev.ctrlKey || ev.metaKey) return;
		const branch = link.closest('.mf-branch'), branchLink = branch && direct(branch, 'A');
		const list = link.parentElement?.parentElement, topHorizontal = list === nav && options.isTopNav(), k = ev.key;

		if (k === ' ' && link.getAttribute('role') === 'button') { ev.preventDefault(); link.click(); }
		else if (k === 'Home' || k === 'End') { ev.preventDefault(); focusEdge(list, k === 'End'); }
		else if (k === 'ArrowDown' || k === 'ArrowUp') {
			ev.preventDefault();
			if (link === branchLink && branch) openBranch(branch, k === 'ArrowUp');
			else focusAt(list, link, k === 'ArrowDown' ? 1 : -1);
		} else if ((k === 'ArrowRight' || k === 'ArrowLeft') && topHorizontal) {
			ev.preventDefault(); focusAt(nav, link, k === 'ArrowRight' ? 1 : -1);
		} else if (k === 'ArrowRight' && link === branchLink && branch) {
			ev.preventDefault(); openBranch(branch, false);
		} else if ((k === 'Escape' || k === 'ArrowLeft') && branch) {
			ev.preventDefault(); options.setBranchOpen(branch, false, true); branchLink?.focus();
		}
	});
}
