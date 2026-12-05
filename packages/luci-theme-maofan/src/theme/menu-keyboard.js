/* Keyboard support for the LuCI navigation tree. */
function mountThemeMenuKeyboard(nav, options) {
	function directElement(parent, tagName) {
		for (var i = 0; parent && i < parent.children.length; i++) {
			if (parent.children[i].tagName === tagName)
				return parent.children[i];
		}
		return null;
	}

	function isVisible(link) {
		if (!link || !link.getClientRects().length)
			return false;
		for (var node = link; node && node !== nav; node = node.parentElement) {
			var style = window.getComputedStyle ? window.getComputedStyle(node) : null;
			if (style && (style.display === 'none' || style.visibility === 'hidden'))
				return false;
		}
		return true;
	}

	function linksIn(list) {
		var links = [];
		for (var i = 0; list && i < list.children.length; i++) {
			var item = list.children[i];
			if (item.tagName !== 'LI')
				continue;
			var link = directElement(item, 'A');
			if (isVisible(link))
				links.push(link);
		}
		return links;
	}

	function focusAt(list, link, direction) {
		var links = linksIn(list);
		var index = links.indexOf(link);
		if (index < 0 || !links.length)
			return false;
		var next = (index + direction + links.length) % links.length;
		links[next].focus();
		return true;
	}

	function focusEdge(list, last) {
		var links = linksIn(list);
		if (!links.length)
			return false;
		links[last ? links.length - 1 : 0].focus();
		return true;
	}

	function branchOf(link) {
		return link.closest('.mf-branch');
	}

	function openBranch(branch, last) {
		if (!branch)
			return false;
		if (options.isCollapsed() && window.innerWidth > 800)
			options.expandSidebar();
		var siblings = branch.parentElement ? branch.parentElement.children : [];
		for (var i = 0; i < siblings.length; i++) {
			if (siblings[i] !== branch && siblings[i].classList.contains('mf-branch'))
				options.setBranchOpen(siblings[i], false, true);
		}
		options.setBranchOpen(branch, true, true);
		return focusEdge(directElement(branch, 'UL'), last);
	}

	nav.addEventListener('keydown', function(event) {
		var link = event.target && event.target.closest('a[href]');
		if (!link || !nav.contains(link) || event.altKey || event.ctrlKey || event.metaKey)
			return;

		var branch = branchOf(link);
		var branchLink = branch && directElement(branch, 'A');
		var list = link.parentElement && link.parentElement.parentElement;
		var topLevel = list === nav;

		if (event.key === ' ' && link.getAttribute('role') === 'button') {
			event.preventDefault();
			link.click();
			return;
		}
		if (event.key === 'Escape') {
			if (branch) {
				event.preventDefault();
				options.setBranchOpen(branch, false, true);
				if (branchLink)
					branchLink.focus();
			}
			return;
		}
		if (event.key === 'Home' || event.key === 'End') {
			event.preventDefault();
			focusEdge(list, event.key === 'End');
			return;
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			if (link === branchLink && branch) {
				openBranch(branch, event.key === 'ArrowUp');
				return;
			}
			focusAt(list, link, event.key === 'ArrowDown' ? 1 : -1);
			return;
		}
		if (event.key === 'ArrowRight' && topLevel && options.isTopNav()) {
			event.preventDefault();
			focusAt(nav, link, 1);
			return;
		}
		if (event.key === 'ArrowLeft' && topLevel && options.isTopNav()) {
			event.preventDefault();
			focusAt(nav, link, -1);
			return;
		}
		if (event.key === 'ArrowRight' && link === branchLink && branch) {
			event.preventDefault();
			openBranch(branch, false);
			return;
		}
		if (event.key === 'ArrowLeft' && branch) {
			event.preventDefault();
			options.setBranchOpen(branch, false, true);
			if (branchLink)
				branchLink.focus();
		}
	});
}
