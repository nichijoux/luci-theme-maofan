function createCrontabEngine() {
	const FIELD_DEFS = [
		{ key: 'min', label: '分钟', hint: '0-59', min: 0, max: 59 },
		{ key: 'hour', label: '小时', hint: '0-23', min: 0, max: 23 },
		{ key: 'dom', label: '日期', hint: '1-31', min: 1, max: 31 },
		{ key: 'month', label: '月份', hint: '1-12', min: 1, max: 12 },
		{ key: 'dow', label: '星期', hint: '0-6', min: 0, max: 7 }
	];
	const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
	const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
	const NUM_RE = /^\d+$/;
	const STEP_RE = /^\*\/(\d+)$/;
	const pad2 = n => String(Number(n) || 0).padStart(2, '0');

	function parseCronField(raw, min, max, isDow) {
		const expr = String(raw || '').trim();
		if (!expr) return null;
		const values = Object.create(null);
		for (const rawPart of expr.split(',')) {
			const part = rawPart.trim();
			if (!part) return null;
			const [rangePart, stepStr, extra] = part.split('/');
			if (extra !== undefined) return null;
			let step = 1;
			if (stepStr !== undefined) {
				if (!NUM_RE.test(stepStr)) return null;
				step = +stepStr;
				if (step <= 0 || step > max - min + 1) return null;
			}
			let start, end;
			if (rangePart === '*') {
				start = min;
				end = isDow ? 6 : max;
			} else if (/^\d+-\d+$/.test(rangePart)) {
				[start, end] = rangePart.split('-').map(Number);
				if (start < min || end > max || start > end) return null;
			} else if (NUM_RE.test(rangePart)) {
				start = +rangePart;
				if (start < min || start > max) return null;
				end = stepStr === undefined ? start : (isDow ? 6 : max);
			} else {
				return null;
			}
			for (let v = start; v <= end; v += step)
				values[isDow && v === 7 ? 0 : v] = true;
		}
		return values;
	}

	function parseCronExpression(fields) {
		if (!fields || fields.length !== 5) return null;
		const parsed = FIELD_DEFS.map((d, i) => parseCronField(fields[i], d.min, d.max, i === 4));
		if (parsed.some(m => !m)) return null;
		const [min, hour, dom, month, dow] = parsed;
		return { min, hour, dom, month, dow, domAny: fields[2] === '*', dowAny: fields[4] === '*' };
	}

	function formatWeekdays(dowExpr) {
		const map = parseCronField(dowExpr, 0, 7, true);
		if (!map) return `星期 ${dowExpr}`;
		const picked = WEEKDAY_ORDER.filter(d => map[d]).map(d => WEEKDAY_NAMES[d]);
		if (picked.length === 7) return '每天';
		if (picked.length === 5 && !map[6] && !map[0]) return '工作日（周一至周五）';
		if (picked.length === 2 && map[6] && map[0]) return '周末（周六、周日）';
		return `每${picked.join('、')}`;
	}

	function describeCron(fields) {
		if (!parseCronExpression(fields)) return '表达式格式无效';
		const [min, hour, dom, month, dow] = fields;
		const mNum = NUM_RE.test(min), hNum = NUM_RE.test(hour), dNum = NUM_RE.test(dom);
		const mStep = min.match(STEP_RE), hStep = hour.match(STEP_RE);
		const dmAny = dom === '*' && month === '*', dmdAny = dmAny && dow === '*';
		const hm = `${pad2(hour)}:${pad2(min)}`;

		if (min === '*' && hour === '*' && dmdAny) return '每分钟执行';
		if (mStep && hour === '*' && dmdAny) return `每 ${mStep[1]} 分钟执行`;
		if (mNum && hStep && dmdAny) return `每 ${hStep[1]} 小时的第 ${min} 分钟执行`;
		if (mNum && hour === '*' && dmdAny) return `每小时第 ${pad2(min)} 分执行`;
		if (mNum && hNum) {
			if (dmdAny) return `每天 ${hm} 执行`;
			if (dmAny && dow !== '*') return `${formatWeekdays(dow)} ${hm} 执行`;
			if (dNum && month === '*' && dow === '*') return `每月 ${dom} 日 ${hm} 执行`;
			if (dNum && NUM_RE.test(month) && dow === '*') return `每年 ${month} 月 ${dom} 日 ${hm} 执行`;
		}

		const parts = [];
		if (month !== '*') parts.push(`${month} 月`);
		if (dom !== '*') parts.push(`${dom} 日`);
		if (dow !== '*') parts.push(formatWeekdays(dow));
		parts.push(hour === '*' ? '每小时' : hStep ? `每 ${hStep[1]} 小时` : `${hour} 时`);
		parts.push(min === '*' ? '每分钟' : mStep ? `每 ${mStep[1]} 分钟` : `${pad2(min)} 分`);
		return `${parts.join(' ')}执行`;
	}

	function computeNextRuns(fields, count, baseDate) {
		const parsed = parseCronExpression(fields);
		if (!parsed) return [];
		const limit = count || 3;
		const baseMs = baseDate ? baseDate.getTime() : Date.now();
		const cutoff = new Date(baseMs);
		cutoff.setFullYear(cutoff.getFullYear() + 1);
		const cur = new Date(baseMs);
		cur.setSeconds(0, 0);
		cur.setMinutes(cur.getMinutes() + 1);

		const results = [];
		const firstDom = Math.min(...Object.keys(parsed.dom));
		let checkedMonth = -1;
		while (results.length < limit && cur <= cutoff) {
			const mon = cur.getMonth() + 1;
			if (!parsed.month[mon]) { cur.setMonth(cur.getMonth() + 1, 1); cur.setHours(0, 0, 0, 0); continue; }
			// With a restricted weekday, DOM and DOW are ORed: impossible dates like Feb 31 can still match Mondays.
			const monthKey = cur.getFullYear() * 12 + mon;
			if (parsed.dowAny && !parsed.domAny && checkedMonth !== monthKey) {
				checkedMonth = monthKey;
				if (firstDom > new Date(cur.getFullYear(), mon, 0).getDate()) {
					cur.setMonth(cur.getMonth() + 1, 1);
					cur.setHours(0, 0, 0, 0);
					continue;
				}
			}
			const d = cur.getDate(), w = cur.getDay();
			const dayOk = (parsed.domAny && parsed.dowAny) ? true
				: parsed.domAny ? !!parsed.dow[w]
				: parsed.dowAny ? !!parsed.dom[d]
				: (!!parsed.dom[d] || !!parsed.dow[w]);
			if (!dayOk) { cur.setDate(d + 1); cur.setHours(0, 0, 0, 0); continue; }
			const h = cur.getHours();
			if (!parsed.hour[h]) { cur.setHours(h + 1, 0, 0, 0); continue; }
			const m = cur.getMinutes();
			if (!parsed.min[m]) { cur.setMinutes(m + 1, 0, 0); continue; }
			results.push(`${pad2(mon)}-${pad2(d)} ${pad2(h)}:${pad2(m)}`);
			cur.setMinutes(m + 1, 0, 0);
		}
		return results;
	}

	function tryParseTaskBody(body) {
		const m = String(body || '').trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/);
		if (!m) return null;
		const fields = m.slice(1, 6), cmd = m[6].trim();
		return cmd && parseCronExpression(fields) ? { fields, expr: fields.join(' '), cmd } : null;
	}

	const makeTask = (t, enabled, raw) => ({ kind: 'task', enabled, fields: t.fields, expr: t.expr, cmd: t.cmd, raw });

	function parseCrontabText(text) {
		const rawLines = String(text || '').replace(/\r\n/g, '\n').split('\n');
		if (rawLines.length && rawLines[rawLines.length - 1] === '') rawLines.pop();
		const entries = [], errors = [];
		rawLines.forEach((line, i) => {
			const trimmed = line.trim();
			if (!trimmed || /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(trimmed)) {
				entries.push({ kind: 'raw', raw: line });
			} else if (trimmed[0] === '#') {
				const disabled = tryParseTaskBody(trimmed.replace(/^#+\s*/, ''));
				entries.push(disabled ? makeTask(disabled, false, line) : { kind: 'raw', raw: line });
			} else {
				const active = tryParseTaskBody(trimmed);
				if (active) entries.push(makeTask(active, true, line));
				else { entries.push({ kind: 'raw', raw: line, invalid: true }); errors.push({ line: i + 1, text: trimmed }); }
			}
		});
		return { entries, errors };
	}

	const serializeEntries = entries => entries.length
		? `${entries.map(e => e.kind !== 'task' ? e.raw : `${e.enabled ? '' : '# '}${e.fields.join(' ')} ${e.cmd}`).join('\n')}\n`
		: '';

	function detectBuilderState(fields) {
		const [min, hour, dom, month, dow] = fields;
		const mStep = min.match(STEP_RE), hStep = hour.match(STEP_RE);
		const mNum = NUM_RE.test(min), hNum = NUM_RE.test(hour);
		const dmAny = dom === '*' && month === '*', dmdAny = dmAny && dow === '*';

		if (mStep && hour === '*' && dmdAny) return { mode: 'minutes', everyMin: +mStep[1] || 10 };
		if (min === '*' && hour === '*' && dmdAny) return { mode: 'minutes', everyMin: 1 };
		if (mNum && (hour === '*' || hStep) && dmdAny)
			return { mode: 'hourly', minute: +min, everyHour: hStep ? +hStep[1] : 1 };
		if (mNum && hNum) {
			if (dmdAny) return { mode: 'daily', hour: +hour, minute: +min };
			if (dmAny && dow !== '*') {
				const map = parseCronField(dow, 0, 7, true);
				if (map) {
					const days = WEEKDAY_ORDER.filter(d => map[d]);
					return { mode: 'weekly', hour: +hour, minute: +min, weekdays: days.length ? days : [1] };
				}
			}
			if (NUM_RE.test(dom) && month === '*' && dow === '*')
				return { mode: 'monthly', dom: +dom, hour: +hour, minute: +min };
		}
		return { mode: 'custom' };
	}

	return {
		FIELD_DEFS, WEEKDAY_NAMES, parseCronExpression, describeCron,
		computeNextRuns, parseCrontabText, serializeEntries, detectBuilderState
	};
}
