import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const crontabParserSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/crontab-parser.js',
	import.meta.url
), 'utf8');

const crontabSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/crontab-ui.js',
	import.meta.url
), 'utf8');

function createEl(tag, opts = {}, children = []) {
	const attrs = new Map();
	const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
	const listeners = new Map();
	const el = {
		nodeType: 1,
		tagName: tag.toUpperCase(),
		id: opts.id || '',
		type: opts.type || '',
		value: opts.value || '',
		checked: Boolean(opts.checked),
		disabled: Boolean(opts.disabled),
		hidden: Boolean(opts.hidden),
		parentNode: null,
		get parentElement() { return this.parentNode; },
		children: [],
		childNodes: [],
		get firstChild() { return this.childNodes[0] || null; },
		dataset: {},
		_text: opts.text || '',
		classList: {
			add(...names) { names.forEach(n => classes.add(n)); },
			remove(...names) { names.forEach(n => classes.delete(n)); },
			contains(name) { return classes.has(name); },
			toggle(name, force) {
				if (force === undefined) {
					if (classes.has(name)) { classes.delete(name); return false; }
					classes.add(name); return true;
				}
				if (force) classes.add(name);
				else classes.delete(name);
				return Boolean(force);
			}
		},
		get className() { return Array.from(classes).join(' '); },
		set className(val) {
			classes.clear();
			String(val || '').split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
		},
		get textContent() {
			if (!this.childNodes.length) return this._text;
			return this._text + this.childNodes.map(c => c.textContent || '').join(' ');
		},
		set textContent(val) {
			this._text = String(val || '');
			this.children = [];
			this.childNodes = [];
		},
		getAttribute(name) {
			if (name === 'id') return this.id || null;
			if (name === 'class') return this.className || null;
			return attrs.has(name) ? attrs.get(name) : null;
		},
		setAttribute(name, val) {
			if (name === 'id') this.id = String(val);
			else if (name === 'class') this.className = String(val);
			else attrs.set(name, String(val));
		},
		hasAttribute(name) {
			if (name === 'id') return Boolean(this.id);
			if (name === 'class') return classes.size > 0;
			if (name === 'disabled') return this.disabled || attrs.has('disabled');
			return attrs.has(name);
		},
		removeAttribute(name) { attrs.delete(name); },
		appendChild(child) {
			if (child.parentNode) child.parentNode.removeChild(child);
			child.parentNode = this;
			this.childNodes.push(child);
			if (child.nodeType === 1) this.children.push(child);
			return child;
		},
		insertBefore(child, ref) {
			if (!ref) return this.appendChild(child);
			if (child.parentNode) child.parentNode.removeChild(child);
			child.parentNode = this;
			const nIdx = this.childNodes.indexOf(ref);
			if (nIdx === -1) this.childNodes.push(child);
			else this.childNodes.splice(nIdx, 0, child);
			if (child.nodeType === 1) {
				const eIdx = this.children.indexOf(ref);
				if (eIdx === -1) this.children.push(child);
				else this.children.splice(eIdx, 0, child);
			}
			return child;
		},
		removeChild(child) {
			const idx = this.childNodes.indexOf(child);
			if (idx !== -1) this.childNodes.splice(idx, 1);
			const eidx = this.children.indexOf(child);
			if (eidx !== -1) this.children.splice(eidx, 1);
			child.parentNode = null;
			return child;
		},
		addEventListener(type, fn, capture = false) {
			const key = `${type}:${capture ? 'cap' : 'bub'}`;
			if (!listeners.has(key)) listeners.set(key, []);
			listeners.get(key).push(fn);
		},
		dispatchEvent(ev) {
			const event = { target: this, currentTarget: this, preventDefault() {}, ...ev };
			const path = [];
			let cur = this;
			while (cur) { path.push(cur); cur = cur.parentNode; }
			for (let i = path.length - 1; i >= 0; i--) {
				event.currentTarget = path[i];
				for (const fn of (path[i]._getListeners(event.type, true)))
					fn.call(path[i], event);
			}
			for (let i = 0; i < path.length; i++) {
				event.currentTarget = path[i];
				for (const fn of (path[i]._getListeners(event.type, false)))
					fn.call(path[i], event);
			}
		},
		click() { this.dispatchEvent({ type: 'click' }); },
		_getListeners(type, capture) {
			return listeners.get(`${type}:${capture ? 'cap' : 'bub'}`) || [];
		},
		matches(selector) { return matchAny(this, selector); },
		closest(selector) {
			let cur = this;
			while (cur) {
				if (matchAny(cur, selector)) return cur;
				cur = cur.parentNode;
			}
			return null;
		},
		querySelector(selector) { return queryAll(this, selector)[0] || null; },
		querySelectorAll(selector) { return queryAll(this, selector); }
	};
	if (opts.attrs) {
		for (const [k, v] of Object.entries(opts.attrs))
			el.setAttribute(k, v);
	}
	children.forEach(c => el.appendChild(c));
	return el;
}

function matchSimple(el, part) {
	let rest = part.trim();
	if (!rest) return false;
	const nots = [];
	rest = rest.replace(/:not\(([^()]+)\)/g, (_, inner) => { nots.push(inner.trim()); return ''; });
	const attrChecks = [];
	rest = rest.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_, name, val) => { attrChecks.push([name.trim(), val]); return ''; });
	const idMatch = rest.match(/#([A-Za-z0-9_-]+)/);
	if (idMatch) {
		if (el.id !== idMatch[1]) return false;
		rest = rest.replace(idMatch[0], '');
	}
	const classMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(m => m[1]);
	for (const cls of classMatches) {
		if (!el.classList.contains(cls)) return false;
	}
	rest = rest.replace(/\.[A-Za-z0-9_-]+/g, '');
	const tag = rest.trim();
	if (tag && tag !== '*' && el.tagName !== tag.toUpperCase()) return false;
	for (const [name, val] of attrChecks) {
		if (!el.hasAttribute(name)) return false;
		if (val !== undefined && el.getAttribute(name) !== val) return false;
	}
	for (const neg of nots) {
		if (matchSimple(el, neg)) return false;
	}
	return true;
}

function matchAny(el, selector) {
	return selector.split(',').some(sel => matchSimple(el, sel.trim()));
}

function matchDescendantChain(el, tokens, root) {
	if (!matchSimple(el, tokens[tokens.length - 1])) return false;
	let idx = tokens.length - 2;
	let cur = el;
	while (idx >= 0) {
		const op = tokens[idx];
		if (op === '>') {
			const parentSel = tokens[idx - 1];
			cur = cur.parentNode;
			if (!cur || !matchSimple(cur, parentSel)) return false;
			idx -= 2;
		} else {
			let found = null;
			let p = cur.parentNode;
			while (p) {
				if (matchSimple(p, op)) { found = p; break; }
				if (p === root) break;
				p = p.parentNode;
			}
			if (!found) return false;
			cur = found;
			idx -= 1;
		}
	}
	return true;
}

function queryAll(root, selector) {
	const results = [];
	const seen = new Set();
	for (const rawSel of selector.split(',')) {
		const sel = rawSel.trim();
		const tokens = sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/).filter(Boolean);
		const visit = (node) => {
			for (const child of node.children) {
				if (matchDescendantChain(child, tokens, root) && !seen.has(child)) {
					seen.add(child);
					results.push(child);
				}
				visit(child);
			}
		};
		visit(root);
	}
	return results;
}

function buildCrontabFixture(initialValue) {
	const textarea = createEl('textarea', { value: initialValue });
	const view = createEl('div', { id: 'view' }, [
		createEl('h2', { text: '计划任务' }),
		createEl('p', { className: 'cbi-section-descr', text: '这是系统计划任务。' }),
		createEl('p', {}, [textarea])
	]);
	const body = createEl('body', { attrs: { 'data-page': 'admin-system-crontab' } }, [view]);
	const document = {
		body,
		createElement: tag => createEl(tag),
		addEventListener() {}
	};
	const mount = new Function('document', 'MutationObserver', 'requestAnimationFrame', 'setTimeout',
		`${crontabParserSrc}\n${crontabSrc}\nreturn mountThemeCrontabUI;`
	)(document, undefined, cb => cb(), cb => cb());
	mount(cb => cb(view));
	return { view, textarea };
}

test('crontab visual mode parses active & commented tasks, preserves comments, and syncs toggles to native textarea', () => {
	const initial = [
		'# ShellCrash tasks',
		'0 3 * * * /etc/ShellCrash/task/task.sh 103 重启服务',
		'*/10 * * * * /etc/ShellCrash/task/task.sh 106 保存配置',
		'# 0 4 * * 1 /sbin/reboot',
		''
	].join('\n');

	const { view, textarea } = buildCrontabFixture(initial);

	// Must keep exactly one <textarea> for LuCI handleSave()
	assert.equal(view.querySelectorAll('textarea').length, 1);
	assert.equal(view.querySelector('textarea'), textarea);

	const items = view.querySelectorAll('.mf-cron-item');
	assert.equal(items.length, 3);
	assert.equal(view.querySelector('.mf-cron-summary').textContent, '共 3 项 · 2 启用');
	assert.equal(items[0].querySelector('.mf-cron-human').textContent, '每天 03:00 执行');
	assert.equal(items[1].querySelector('.mf-cron-human').textContent, '每 10 分钟执行');
	assert.equal(items[2].classList.contains('is-disabled'), true);
	assert.equal(items[2].querySelector('.mf-cron-human').textContent, '每周一 04:00 执行');

	// Pause first task -> comments it out while keeping header comment intact
	const firstToggle = items[0].querySelector('.mf-cron-switch input');
	firstToggle.checked = false;
	firstToggle.dispatchEvent({ type: 'change' });

	assert.match(textarea.value, /^# ShellCrash tasks\n# 0 3 \* \* \* \/etc\/ShellCrash\/task\/task\.sh 103 重启服务\n/);
	assert.equal(view.querySelector('.mf-cron-summary').textContent, '共 3 项 · 1 启用');
	assert.equal(view.querySelector('.mf-cron-dirty').hidden, false);
});

test('crontab guided builder creates tasks with templates, validates invalid custom fields, and edits existing tasks', () => {
	const { view, textarea } = buildCrontabFixture('0 3 * * * /usr/bin/a.sh\n');

	// Open builder via "+ 新建任务"
	view.querySelector('.mf-cron-bar .mf-cron-primary-btn').click();
	const builder = view.querySelector('.mf-cron-builder');
	assert.equal(builder.hidden, false);

	// Click first command template ("定时安全重启") -> fills command and preset 0 4 * * *
	const tplBtn = builder.querySelector('.mf-cron-tpl-btn');
	tplBtn.click();
	const cmdInput = builder.querySelector('.mf-cron-cmd-input');
	assert.equal(cmdInput.value, 'sleep 70 && touch /etc/banner && reboot');
	assert.equal(builder.querySelector('.mf-cron-expr-code').textContent, '0 4 * * *');
	assert.equal(builder.querySelector('.mf-cron-preview-desc').textContent, '每天 04:00 执行');
	assert.match(builder.querySelector('.mf-cron-preview-next').textContent, /预计最近执行：/);

	// Submit adds task and syncs textarea
	builder.querySelector('.mf-cron-builder-btns .mf-cron-primary-btn').click();
	assert.equal(builder.hidden, true);
	assert.equal(view.querySelectorAll('.mf-cron-item').length, 2);
	assert.match(textarea.value, /0 4 \* \* \* sleep 70 && touch \/etc\/banner && reboot/);

	// Switch to custom mode and verify invalid field blocks submission
	view.querySelector('.mf-cron-bar .mf-cron-primary-btn').click();
	builder.querySelector('button[data-sched="custom"]').click();
	const minInput = builder.querySelector('input[data-field="min"]');
	minInput.value = '99';
	minInput.dispatchEvent({ type: 'input' });
	assert.equal(builder.querySelector('.mf-cron-preview').classList.contains('is-invalid'), true);

	builder.querySelector('.mf-cron-cmd-input').value = '/bin/true';
	builder.querySelector('.mf-cron-builder-btns .mf-cron-primary-btn').click();
	assert.equal(builder.querySelector('.mf-cron-builder-error').hidden, false);
	assert.equal(view.querySelectorAll('.mf-cron-item').length, 2);
});

test('crontab raw mode toggles cleanly, flags syntax errors live, and syncs valid edits back to visual mode', () => {
	const { view, textarea } = buildCrontabFixture('0 3 * * * /bin/echo hi\n');

	const rawTab = view.querySelector('button[data-mode="raw"]');
	rawTab.click();
	assert.equal(view.querySelector('.mf-cron-visual-pane').hidden, true);
	assert.equal(view.querySelector('.mf-cron-raw-card').hidden, false);

	// Enter an invalid line -> linter flags line 2
	textarea.value = '0 3 * * * /bin/echo hi\nbad line here\n';
	textarea.dispatchEvent({ type: 'input' });
	assert.equal(view.querySelector('.mf-cron-lint-pill').textContent, '1 行语法异常');
	assert.equal(view.querySelector('.mf-cron-lint-detail').hidden, false);
	assert.equal(view.querySelector('.mf-cron-warn-banner').hidden, false);

	// Fix raw line -> linter returns green & visual list updates to 2 items
	textarea.value = '0 3 * * * /bin/echo hi\n*/15 * * * * /bin/echo ok\n';
	textarea.dispatchEvent({ type: 'input' });
	assert.equal(view.querySelector('.mf-cron-lint-pill').textContent, '语法正常');
	assert.equal(view.querySelector('.mf-cron-lint-detail').hidden, true);
	assert.equal(view.querySelectorAll('.mf-cron-item').length, 2);
});
