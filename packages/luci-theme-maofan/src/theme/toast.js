/* Theme-wide non-blocking action toast with undo and cancellable countdown support. */
function mountThemeToast() {
	if (window.mfToast)
		return window.mfToast;

	var stack = null;
	var items = new Map();
	var seq = 0;

	function ensureStack() {
		if (stack && stack.isConnected)
			return stack;
		stack = document.createElement('div');
		stack.className = 'mf-toast-stack';
		stack.setAttribute('aria-live', 'polite');
		stack.setAttribute('aria-relevant', 'additions text');
		if (document.body)
			document.body.appendChild(stack);
		return stack;
	}

	function createToastIcon(tone) {
		var paths = {
			ok: ['M20 6L9 17l-5-5'],
			warn: ['M12 9v4', 'M12 17h.01', 'M10.3 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.7 3.86a2 2 0 0 0-3.4 0z'],
			danger: ['M18 6L6 18', 'M6 6l12 12'],
			info: ['M12 16v-4', 'M12 8h.01', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z']
		};
		return createSvgIcon(paths[tone] || paths.info, {
			viewBox: '0 0 24 24',
			width: '16',
			height: '16',
			fill: 'none',
			stroke: 'currentColor',
			'stroke-width': '2',
			'stroke-linecap': 'round',
			'stroke-linejoin': 'round',
			'aria-hidden': 'true',
			'class': 'mf-toast-ico'
		});
	}

	function dismiss(id, reason) {
		var entry = items.get(id);
		if (!entry || entry.closed)
			return;
		entry.closed = true;
		clearTimeout(entry.timer);
		clearInterval(entry.interval);
		items.delete(id);
		if (reason === 'cancel' && typeof entry.onCancel === 'function')
			entry.onCancel();
		entry.el.classList.remove('is-open');
		entry.el.classList.add('is-leaving');
		setTimeout(function() {
			if (entry.el.parentNode)
				entry.el.parentNode.removeChild(entry.el);
		}, 180);
	}

	function show(opts) {
		opts = opts || {};
		var host = ensureStack();
		if (!host)
			return { id: '', dismiss: function() {} };

		var id = opts.id ? String(opts.id) : ('mf-toast-' + (++seq));
		if (items.has(id))
			dismiss(id, 'replace');

		var tone = opts.tone || 'info';
		var countdownSec = Number(opts.countdownSec) > 0 ? Math.ceil(Number(opts.countdownSec)) : 0;
		var duration = countdownSec > 0
			? countdownSec * 1000
			: (opts.duration != null ? Number(opts.duration) : (opts.actionLabel ? 6000 : 4000));

		var card = document.createElement('div');
		card.className = 'mf-toast tone-' + tone;
		card.setAttribute('role', (tone === 'danger' || tone === 'warn') ? 'alert' : 'status');

		var body = document.createElement('div');
		body.className = 'mf-toast-body';
		var msgEl = document.createElement('div');
		msgEl.className = 'mf-toast-msg';
		msgEl.textContent = String(opts.message || '');
		body.appendChild(msgEl);

		var detailEl = null;
		if (opts.detail) {
			detailEl = document.createElement('div');
			detailEl.className = 'mf-toast-detail';
			detailEl.textContent = String(opts.detail);
			body.appendChild(detailEl);
		}

		var actions = document.createElement('div');
		actions.className = 'mf-toast-actions';

		var entry = {
			id: id,
			el: card,
			closed: false,
			timer: null,
			interval: null,
			remaining: duration,
			startedAt: Date.now(),
			paused: false,
			onCancel: opts.onCancel || null
		};

		if (opts.actionLabel && typeof opts.onAction === 'function') {
			var actionBtn = document.createElement('button');
			actionBtn.type = 'button';
			actionBtn.className = 'mf-toast-btn mf-toast-btn-primary';
			actionBtn.textContent = String(opts.actionLabel);
			actionBtn.addEventListener('click', function() {
				var fn = opts.onAction;
				dismiss(id, 'action');
				fn();
			});
			actions.appendChild(actionBtn);
		}

		if (opts.secondaryLabel && typeof opts.onSecondary === 'function') {
			var secBtn = document.createElement('button');
			secBtn.type = 'button';
			secBtn.className = 'mf-toast-btn';
			secBtn.textContent = String(opts.secondaryLabel);
			secBtn.addEventListener('click', function() {
				var fn = opts.onSecondary;
				dismiss(id, 'secondary');
				fn();
			});
			actions.appendChild(secBtn);
		}

		var closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'mf-toast-close';
		closeBtn.setAttribute('aria-label', countdownSec > 0 ? '取消操作' : '关闭提示');
		closeBtn.appendChild(createSvgIcon(['M18 6L6 18', 'M6 6l12 12'], {
			viewBox: '0 0 24 24', width: '13', height: '13', fill: 'none',
			stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'aria-hidden': 'true'
		}));
		closeBtn.addEventListener('click', function() {
			dismiss(id, countdownSec > 0 ? 'cancel' : 'close');
		});
		actions.appendChild(closeBtn);

		card.appendChild(createToastIcon(tone));
		card.appendChild(body);
		card.appendChild(actions);

		var bar = null;
		if (duration > 0) {
			var track = document.createElement('div');
			track.className = 'mf-toast-track';
			bar = document.createElement('div');
			bar.className = 'mf-toast-progress';
			bar.style.transitionDuration = duration + 'ms';
			track.appendChild(bar);
			card.appendChild(track);
		}

		function startTimer(ms) {
			if (ms <= 0 || entry.closed)
				return;
			entry.startedAt = Date.now();
			entry.remaining = ms;
			if (bar) {
				bar.style.transitionDuration = '0ms';
				bar.style.transform = 'scaleX(' + (ms / duration).toFixed(4) + ')';
				void bar.offsetWidth;
				bar.style.transitionDuration = ms + 'ms';
				bar.style.transform = 'scaleX(0)';
			}
			entry.timer = setTimeout(function() {
				if (entry.closed)
					return;
				if (countdownSec > 0 && typeof opts.onComplete === 'function') {
					var complete = opts.onComplete;
					dismiss(id, 'complete');
					complete();
				} else {
					dismiss(id, 'timeout');
				}
			}, ms);
		}

		function pauseTimer() {
			if (countdownSec > 0 || entry.paused || entry.closed || duration <= 0)
				return;
			entry.paused = true;
			clearTimeout(entry.timer);
			entry.remaining = Math.max(400, entry.remaining - (Date.now() - entry.startedAt));
			if (bar) {
				bar.style.transitionDuration = '0ms';
				bar.style.transform = 'scaleX(' + Math.max(0, entry.remaining / duration).toFixed(4) + ')';
			}
		}

		function resumeTimer() {
			if (countdownSec > 0 || !entry.paused || entry.closed || duration <= 0)
				return;
			entry.paused = false;
			startTimer(entry.remaining);
		}

		card.addEventListener('mouseenter', pauseTimer);
		card.addEventListener('mouseleave', resumeTimer);
		card.addEventListener('focusin', pauseTimer);
		card.addEventListener('focusout', resumeTimer);

		if (countdownSec > 0 && typeof opts.formatCountdown === 'function') {
			var left = countdownSec;
			msgEl.textContent = opts.formatCountdown(left);
			entry.interval = setInterval(function() {
				left--;
				if (left > 0 && !entry.closed)
					msgEl.textContent = opts.formatCountdown(left);
			}, 1000);
		}

		// Cap visible stack to 4 concurrent toasts so UI stays uncluttered
		if (items.size >= 4) {
			var oldestKey = items.keys().next().value;
			if (oldestKey)
				dismiss(oldestKey, 'evict');
		}

		items.set(id, entry);
		host.appendChild(card);

		requestAnimationFrame(function() {
			if (entry.closed)
				return;
			card.classList.add('is-open');
			if (duration > 0)
				startTimer(duration);
		});

		return {
			id: id,
			dismiss: function(reason) { dismiss(id, reason || 'manual'); }
		};
	}

	document.addEventListener('keydown', function(ev) {
		if (ev.key !== 'Escape')
			return;
		var openDialog = document.querySelector('dialog[open], .mf-overlay-backdrop.is-open');
		if (openDialog)
			return;
		var toCancel = [];
		items.forEach(function(entry, key) {
			if (typeof entry.onCancel === 'function')
				toCancel.push(key);
		});
		if (toCancel.length) {
			ev.preventDefault();
			toCancel.forEach(function(key) { dismiss(key, 'cancel'); });
		}
	});

	var api = {
		show: show,
		dismiss: dismiss,
		clear: function() {
			Array.from(items.keys()).forEach(function(key) { dismiss(key, 'clear'); });
		}
	};
	window.mfToast = api;
	return api;
}
