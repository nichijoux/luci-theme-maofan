'use strict';
'require baseclass';
'require ui';

/* Self-contained LuCI menu renderer & upload modal enhancer for MaoFan theme */
return baseclass.extend({
	__init__: function() {
		ui.menu.load().then(L.bind(this.render, this));
	},

	render: function(tree) {
		var node = tree;
		var url = '';

		this.renderModeMenu(tree);

		if (L.env.dispatchpath.length >= 3) {
			for (var i = 0; i < 3 && node && node.children; i++) {
				node = node.children[L.env.dispatchpath[i]];
				url = url + (url ? '/' : '') + L.env.dispatchpath[i];
			}

			if (node)
				this.renderTabMenu(node, url);
		}
	},

	renderTabMenu: function(tree, url, level) {
		var container = document.querySelector('#tabmenu');
		if (!container || container.hasAttribute('data-mf-ssr'))
			return E([]);

		var ul = E('ul', { 'class': 'tabs' });
		var children = ui.menu.getChildren(tree);
		var activeNode = null;

		children.forEach(function(child) {
			var isActive = (L.env.dispatchpath[3 + (level || 0)] == child.name);
			var activeClass = isActive ? ' active' : '';
			var className = 'tabmenu-item-%s %s'.format(child.name, activeClass);

			ul.appendChild(E('li', { 'class': className }, [
				E('a', { 'href': L.url(url, child.name) }, [ _(child.title) ])
			]));

			if (isActive)
				activeNode = child;
		});

		if (ul.children.length == 0)
			return E([]);

		container.appendChild(ul);
		container.style.display = '';

		if (activeNode)
			this.renderTabMenu(activeNode, url + '/' + activeNode.name, (level || 0) + 1);

		return ul;
	},

	normPath: function(href) {
		if (!href || href === '#')
			return '#';
		try {
			return new URL(href, window.location.href).pathname.replace(/\/+$/, '');
		} catch (e) {
			return String(href).replace(/\/+$/, '');
		}
	},

	normLabel: function(text) {
		return String(text || '').replace(/&darr;|↓/g, '').replace(/\s+/g, ' ').trim();
	},

	getNavChildren: function(tree, isTop, branchName) {
		var children = ui.menu.getChildren(tree);
		function weight(child) {
			if (isTop && child.name === 'dashboard')
				return -1;
			return (typeof child.order === 'number' && (isTop || child.order !== 0)) ? child.order : 1000;
		}
		return children.filter(function(child) {
			return typeof child.title === 'string';
		}).sort(function(a, b) {
			var wA = weight(a);
			var wB = weight(b);
			if (wA !== wB)
				return wA - wB;
			// Match header.htm when plug-ins share an order.
			if (branchName === 'services' && (a.name === 'upnp') !== (b.name === 'upnp'))
				return a.name === 'upnp' ? -1 : 1;
			return a.name > b.name ? 1 : (a.name < b.name ? -1 : 0);
		});
	},

	buildTreeSignature: function(tree, url) {
		var sig = [];
		var top = this.getNavChildren(tree, true);
		for (var i = 0; i < top.length; i++) {
			var child = top[i];
			var sub = this.getNavChildren(child, false, child.name);
			var href = sub.length ? '#' : this.normPath(L.url(url, child.name));
			sig.push('0:' + href + '|' + this.normLabel(_(child.title)));
			for (var j = 0; j < sub.length; j++) {
				var s = sub[j];
				sig.push('1:' + this.normPath(L.url(url + '/' + child.name, s.name)) + '|' + this.normLabel(_(s.title)));
			}
		}
		return sig.join('\n');
	},

	buildDomSignature: function(ul) {
		var sig = [];
		var items = ul ? ul.children : [];
		for (var i = 0; i < items.length; i++) {
			var li = items[i];
			if (li.tagName !== 'LI')
				continue;
			var a = li.querySelector(':scope > a');
			if (!a)
				continue;
			var lblEl = a.querySelector('.mf-nav-label');
			var lbl = this.normLabel(lblEl ? lblEl.textContent : a.textContent);
			var subUl = li.querySelector(':scope > ul.dropdown-menu');
			var href = subUl ? '#' : this.normPath(a.getAttribute('href'));
			sig.push('0:' + href + '|' + lbl);
			if (subUl) {
				var subItems = subUl.children;
				for (var j = 0; j < subItems.length; j++) {
					var sli = subItems[j];
					if (sli.tagName !== 'LI')
						continue;
					var sa = sli.querySelector(':scope > a');
					if (!sa)
						continue;
					var slblEl = sa.querySelector('.mf-nav-label');
					var slbl = this.normLabel(slblEl ? slblEl.textContent : sa.textContent);
					sig.push('1:' + this.normPath(sa.getAttribute('href')) + '|' + slbl);
				}
			}
		}
		return sig.join('\n');
	},

	renderMainMenu: function(tree, url, level, branchName) {
		var ul = level ? E('ul', { 'class': 'dropdown-menu' }) : document.querySelector('#topmenu');
		if (!ul)
			return E([]);

		// The dispatcher already rendered this request's authorized links.
		// A cached client tree can have older labels, order or permissions.
		if (!level && ul.querySelector(':scope > li[data-mf-ssr-item="1"]'))
			return ul;

		if (level > 1)
			return E([]);
		var children = this.getNavChildren(tree, !level, branchName);
		if (children.length == 0)
			return E([]);

		if (!level && ul.children.length > 0) {
			if (this.buildDomSignature(ul) === this.buildTreeSignature(tree, url)) {
				return ul;
			}
		}

		var target = level ? ul : document.createDocumentFragment();
		children.forEach(L.bind(function(child) {
			var submenu = this.renderMainMenu(child, url + '/' + child.name, (level || 0) + 1, child.name);
			var subclass = (!level && submenu.firstElementChild) ? 'dropdown' : '';
			var linkclass = (!level && submenu.firstElementChild) ? 'menu' : '';
			var linkurl = submenu.firstElementChild ? '#' : L.url(url, child.name);

			var li = E('li', { 'class': subclass }, [
				E('a', { 'class': linkclass, 'href': linkurl }, [ _(child.title) ]),
				submenu
			]);

			target.appendChild(li);
		}, this));

		if (!level) {
			var header = document.querySelector('body > header');
			var scrollTop = header ? header.scrollTop : 0;
			ul.textContent = '';
			ul.appendChild(target);
			document.dispatchEvent(new CustomEvent('mf:menu-rebuilt', { detail: { menu: ul, scrollTop: scrollTop } }));
		}

		ul.style.display = '';
		return ul;
	},

	renderModeMenu: function(tree) {
		var ul = document.querySelector('#modemenu');
		if (!ul)
			return;

		var children = this.getNavChildren(tree, false);
		children.forEach(L.bind(function(child, index) {
			var isActive = L.env.requestpath.length
				? child.name === L.env.requestpath[0]
				: index === 0;

			ul.appendChild(E('li', { 'class': isActive ? 'active' : '' }, [
				E('a', { 'href': L.url(child.name) }, [ _(child.title) ])
			]));

			if (isActive)
				this.renderMainMenu(child, child.name);
		}, this));

		if (ul.children.length > 1)
			ul.style.display = '';
	}
});
