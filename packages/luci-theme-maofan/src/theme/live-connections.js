/* Keep LuCI's live connection rows in place: it owns sorting, polling and
 * reverse DNS. Only visible rows need labels, protocol pills and mobile cards. */
function mountThemeLiveConnections(observe) {
	if (document.body.dataset.page !== 'admin-status-realtime-connections')
		return;

	var mobile = window.matchMedia('(max-width: 800px)');
	var table, bar, search, count, previous, next, position, empty;
	var start = 0;
	var size = mobile.matches ? 8 : 20;

	function arrow(label, path, step) {
		var button = document.createElement('button');
		button.type = 'button';
		button.className = 'mf-page-arrow';
		button.setAttribute('aria-label', label);
		button.appendChild(createSvgIcon(path, { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' }));
		button.addEventListener('click', function() {
			start += step * size;
			render();
			var wrapper = bar.parentElement;
			if (wrapper.getBoundingClientRect().top < 0)
				wrapper.scrollIntoView({ block: 'start', behavior: 'instant' });
		});
		return button;
	}

	function mount(node) {
		if (bar) { bar.remove(); empty.remove(); }
		table = node;
		start = 0;
		table.setAttribute('data-mf-table', 'cards');
		table.setAttribute('data-mf-paged', '1');
		bar = document.createElement('div');
		bar.className = 'mf-live-toolbar';
		count = document.createElement('span');
		count.className = 'mf-pill mf-live-count';
		previous = arrow('上一页', 'M10 3L5 8l5 5', -1);
		next = arrow('下一页', 'M6 3l5 5-5 5', 1);
		position = document.createElement('span');
		position.className = 'mf-page-index';
		position.setAttribute('aria-live', 'polite');
		search = document.createElement('input');
		search.type = 'search';
		search.placeholder = '地址、端口或协议';
		search.setAttribute('aria-label', '筛选实时连接');
		search.setAttribute('aria-controls', 'connections');
		search.setAttribute('data-mf-slash-search', '1');
		search.autocomplete = 'off';
		search.spellcheck = false;
		search.addEventListener('input', function(event) {
			if (event.isComposing) return;
			start = 0;
			render();
		});
		search.addEventListener('compositionend', function() { start = 0; render(); });
		bar.append(search, count, previous, position, next);
		empty = document.createElement('div');
		empty.className = 'mf-live-empty';
		empty.textContent = '没有匹配的连接';
		empty.hidden = true;
		table.before(bar, empty);
	}

	function mark(row, labels) {
		setAttrIfChanged(row, 'data-mf-current-row', '1');
		Array.from(row.children).forEach(function(cell, index) {
			if (labels[index]) setAttrIfChanged(cell, 'data-title', labels[index]);
			setAttrIfChanged(cell, 'data-mf-span', index < 2 ? 'half' : 'full');
			if (index > 1 || cell.firstElementChild) return;
			var name = normalizeText(cell.textContent).toUpperCase();
			if (!/^(IPV[46]|TCP|UDP|ICMP(?:V6)?)$/.test(name)) return;
			var pill = document.createElement('span');
			pill.className = 'mf-pill is-mono tone-' + (name === 'TCP' ? 'info' : name === 'UDP' ? 'ok' : index ? 'warn' : 'muted');
			pill.textContent = name;
			cell.replaceChildren(pill);
		});
	}

	function render() {
		if (!table || !table.isConnected) return;
		var head = table.querySelector('.table-titles, thead tr');
		if (!head) return;
		setAttrIfChanged(head, 'data-mf-table-head', '1');
		var labels = Array.from(head.children, function(cell) { return normalizeText(cell.textContent); });
		var needle = search.value.trim().toLowerCase();
		var rows = Array.from(table.rows || table.children).filter(function(row) {
			if (row === head || !row.matches('tr, .tr') || row.matches('.placeholder, .table-titles')) return false;
			return !needle || Array.prototype.some.call(row.children, function(cell) {
				return cell.textContent.toLowerCase().indexOf(needle) !== -1;
			});
		});
		var total = rows.length;
		var pages = Math.max(1, Math.ceil(total / size));
		start = Math.max(0, Math.min(start, (pages - 1) * size));
		var visible = rows.slice(start, start + size);
		table.querySelectorAll('[data-mf-current-row]').forEach(function(row) {
			if (visible.indexOf(row) === -1) row.removeAttribute('data-mf-current-row');
		});
		visible.forEach(function(row) { mark(row, labels); });
		previous.disabled = start <= 0;
		next.disabled = start + size >= total;
		empty.hidden = !needle || total > 0;
		var pageText = (1 + start / size) + ' / ' + pages;
		if (position.textContent !== pageText) position.textContent = pageText;
		if (count.textContent !== total + ' 条') count.textContent = total + ' 条';
	}

	function resize() {
		size = mobile.matches ? 8 : 20;
		start = Math.floor(start / size) * size;
		render();
	}
	if (mobile.addEventListener) mobile.addEventListener('change', resize);
	else if (mobile.addListener) mobile.addListener(resize);

	observe(function(root) {
		if (!root || !root.closest || !root.closest('#maincontent')) return;
		var node = root.closest('#connections') || root.querySelector('#connections');
		if (!node || !node.matches('table, .table') || !node.querySelector('.table-titles, thead tr')) return;
		if (node !== table || !bar.isConnected) mount(node);
		render();
	});
}
