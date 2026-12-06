'use strict';
'require baseclass';
'require ui';

/* Self-contained LuCI menu renderer & upload modal enhancer for MaoFan theme */
return baseclass.extend({
	__init__: function() { ui.menu.load().then(L.bind(this.render, this)); },

	render: function(tree) {
		let node = tree, url = '';
		this.renderModeMenu(tree);
		if (L.env.dispatchpath.length >= 3) {
			for (let i = 0; i < 3 && node?.children; i++) {
				node = node.children[L.env.dispatchpath[i]];
				url += (url ? '/' : '') + L.env.dispatchpath[i];
			}
			if (node) this.renderTabMenu(node, url);
		}
	},

	renderTabMenu: function(tree, url, level) {
		const container = document.querySelector('#tabmenu');
		if (!container) return E([]);
		const ul = E('ul', { 'class': 'tabs' });
		let activeNode = null;
		ui.menu.getChildren(tree).forEach(child => {
			const isActive = L.env.dispatchpath[3 + (level || 0)] == child.name;
			ul.appendChild(E('li', { 'class': 'tabmenu-item-%s %s'.format(child.name, isActive ? ' active' : '') }, [
				E('a', { 'href': L.url(url, child.name) }, [ _(child.title) ])
			]));
			if (isActive) activeNode = child;
		});
		if (!ul.children.length) return E([]);
		container.appendChild(ul);
		container.style.display = '';
		if (activeNode) this.renderTabMenu(activeNode, `${url}/${activeNode.name}`, (level || 0) + 1);
		return ul;
	},

	normPath: function(href) {
		if (!href || href === '#') return '#';
		try { return new URL(href, window.location.href).pathname.replace(/\/+$/, ''); }
		catch { return String(href).replace(/\/+$/, ''); }
	},

	normLabel: function(text) {
		return String(text || '').replace(/&darr;|↓/g, '').replace(/\s+/g, ' ').trim();
	},

	getNavChildren: function(tree, isTop, branchName) {
		const weight = c => (isTop && c.name === 'dashboard') ? -1
			: (typeof c.order === 'number' && (isTop || c.order !== 0)) ? c.order : 1000;
		return ui.menu.getChildren(tree).filter(c => typeof c.title === 'string').sort((a, b) => {
			const d = weight(a) - weight(b);
			if (d) return d;
			// Match header.htm when plug-ins share an order.
			if (branchName === 'services' && (a.name === 'upnp') !== (b.name === 'upnp'))
				return a.name === 'upnp' ? -1 : 1;
			return a.name > b.name ? 1 : (a.name < b.name ? -1 : 0);
		});
	},

	buildTreeSignature: function(tree, url) {
		const sig = [];
		for (const child of this.getNavChildren(tree, true)) {
			const sub = this.getNavChildren(child, false, child.name);
			sig.push(`0:${sub.length ? '#' : this.normPath(L.url(url, child.name))}|${this.normLabel(_(child.title))}`);
			for (const s of sub)
				sig.push(`1:${this.normPath(L.url(`${url}/${child.name}`, s.name))}|${this.normLabel(_(s.title))}`);
		}
		return sig.join('\n');
	},

	buildDomSignature: function(ul) {
		const sig = [], labelOf = a => this.normLabel((a.querySelector('.mf-nav-label') || a).textContent);
		for (const li of (ul?.children || [])) {
			const a = li.tagName === 'LI' && li.querySelector(':scope > a');
			if (!a) continue;
			const subUl = li.querySelector(':scope > ul.dropdown-menu');
			sig.push(`0:${subUl ? '#' : this.normPath(a.getAttribute('href'))}|${labelOf(a)}`);
			for (const sli of (subUl?.children || [])) {
				const sa = sli.tagName === 'LI' && sli.querySelector(':scope > a');
				if (sa) sig.push(`1:${this.normPath(sa.getAttribute('href'))}|${labelOf(sa)}`);
			}
		}
		return sig.join('\n');
	},

	renderMainMenu: function(tree, url, level, branchName) {
		const ul = level ? E('ul', { 'class': 'dropdown-menu' }) : document.querySelector('#topmenu');
		if (!ul || level > 1) return E([]);
		const children = this.getNavChildren(tree, !level, branchName);
		if (!children.length) return E([]);
		if (!level && ul.children.length > 0 && this.buildDomSignature(ul) === this.buildTreeSignature(tree, url)) return ul;

		const target = level ? ul : document.createDocumentFragment();
		for (const child of children) {
			const sub = this.renderMainMenu(child, `${url}/${child.name}`, (level || 0) + 1, child.name);
			const hasSub = !!sub.firstElementChild;
			target.appendChild(E('li', { 'class': (!level && hasSub) ? 'dropdown' : '' }, [
				E('a', { 'class': (!level && hasSub) ? 'menu' : '', 'href': hasSub ? '#' : L.url(url, child.name) }, [ _(child.title) ]),
				sub
			]));
		}
		if (!level) {
			const scrollTop = document.querySelector('body > header')?.scrollTop || 0;
			ul.textContent = ''; ul.appendChild(target);
			document.dispatchEvent(new CustomEvent('mf:menu-rebuilt', { detail: { menu: ul, scrollTop } }));
		}
		ul.style.display = '';
		return ul;
	},

	renderModeMenu: function(tree) {
		const ul = document.querySelector('#modemenu');
		if (!ul) return;
		this.getNavChildren(tree, false).forEach((child, idx) => {
			const isActive = L.env.requestpath.length ? child.name === L.env.requestpath[0] : idx === 0;
			ul.appendChild(E('li', { 'class': isActive ? 'active' : '' }, [ E('a', { 'href': L.url(child.name) }, [ _(child.title) ]) ]));
			if (isActive) this.renderMainMenu(child, child.name);
		});
		if (ul.children.length > 1) ul.style.display = '';
	}
});
