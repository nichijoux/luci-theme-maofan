function createCrontabEngine() {
	var FIELD_DEFS = [
		{ key: 'min', label: '分钟', hint: '0-59', min: 0, max: 59 },
		{ key: 'hour', label: '小时', hint: '0-23', min: 0, max: 23 },
		{ key: 'dom', label: '日期', hint: '1-31', min: 1, max: 31 },
		{ key: 'month', label: '月份', hint: '1-12', min: 1, max: 12 },
		{ key: 'dow', label: '星期', hint: '0-6', min: 0, max: 7 }
	];

	var WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

	function pad2(n) {
		var v = Number(n) || 0;
		return v < 10 ? '0' + v : String(v);
	}

	function parseCronField(raw, min, max, isDow) {
		var expr = String(raw || '').trim();
		if (!expr)
			return null;
		var values = Object.create(null);
		var parts = expr.split(',');
		for (var i = 0; i < parts.length; i++) {
			var part = parts[i].trim();
			if (!part)
				return null;
			var slashIdx = part.indexOf('/');
			var rangePart = slashIdx === -1 ? part : part.slice(0, slashIdx);
			var step = 1;
			if (slashIdx !== -1) {
				var stepStr = part.slice(slashIdx + 1);
				if (!/^\d+$/.test(stepStr))
					return null;
				step = parseInt(stepStr, 10);
				if (step <= 0 || step > (max - min + 1))
					return null;
			}

			var start, end;
			if (rangePart === '*') {
				start = min;
				end = isDow ? 6 : max;
			} else if (/^\d+-\d+$/.test(rangePart)) {
				var bounds = rangePart.split('-');
				start = parseInt(bounds[0], 10);
				end = parseInt(bounds[1], 10);
				if (start < min || end > max || start > end)
					return null;
			} else if (/^\d+$/.test(rangePart)) {
				start = parseInt(rangePart, 10);
				if (start < min || start > max)
					return null;
				end = slashIdx === -1 ? start : (isDow ? 6 : max);
			} else {
				return null;
			}

			for (var v = start; v <= end; v += step) {
				var norm = (isDow && v === 7) ? 0 : v;
				values[norm] = true;
			}
		}
		return values;
	}

	function parseCronExpression(fields) {
		if (!fields || fields.length !== 5)
			return null;
		var parsed = [];
		for (var i = 0; i < 5; i++) {
			var def = FIELD_DEFS[i];
			var map = parseCronField(fields[i], def.min, def.max, i === 4);
			if (!map)
				return null;
			parsed.push(map);
		}
		return {
			min: parsed[0],
			hour: parsed[1],
			dom: parsed[2],
			month: parsed[3],
			dow: parsed[4],
			domAny: fields[2] === '*',
			dowAny: fields[4] === '*'
		};
	}

	function formatWeekdays(dowExpr) {
		var map = parseCronField(dowExpr, 0, 7, true);
		if (!map)
			return '星期 ' + dowExpr;
		var order = [1, 2, 3, 4, 5, 6, 0];
		var picked = [];
		for (var i = 0; i < order.length; i++) {
			if (map[order[i]])
				picked.push(WEEKDAY_NAMES[order[i]]);
		}
		if (picked.length === 7)
			return '每天';
		if (picked.length === 5 && map[1] && map[2] && map[3] && map[4] && map[5] && !map[6] && !map[0])
			return '工作日（周一至周五）';
		if (picked.length === 2 && map[6] && map[0])
			return '周末（周六、周日）';
		return '每' + picked.join('、');
	}

	function describeCron(fields) {
		if (!fields || fields.length !== 5)
			return '表达式格式无效';
		var parsed = parseCronExpression(fields);
		if (!parsed)
			return '表达式格式无效';

		var min = fields[0], hour = fields[1], dom = fields[2], month = fields[3], dow = fields[4];

		if (min === '*' && hour === '*' && dom === '*' && month === '*' && dow === '*')
			return '每分钟执行';

		var mStep = min.match(/^\*\/(\d+)$/);
		if (mStep && hour === '*' && dom === '*' && month === '*' && dow === '*')
			return '每 ' + mStep[1] + ' 分钟执行';

		var hStep = hour.match(/^\*\/(\d+)$/);
		if (/^\d+$/.test(min) && hStep && dom === '*' && month === '*' && dow === '*')
			return '每 ' + hStep[1] + ' 小时的第 ' + min + ' 分钟执行';

		if (/^\d+$/.test(min) && hour === '*' && dom === '*' && month === '*' && dow === '*')
			return '每小时第 ' + pad2(min) + ' 分执行';

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && month === '*' && dow === '*')
			return '每天 ' + pad2(hour) + ':' + pad2(min) + ' 执行';

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && month === '*' && dow !== '*')
			return formatWeekdays(dow) + ' ' + pad2(hour) + ':' + pad2(min) + ' 执行';

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && month === '*' && dow === '*')
			return '每月 ' + dom + ' 日 ' + pad2(hour) + ':' + pad2(min) + ' 执行';

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && /^\d+$/.test(month) && dow === '*')
			return '每年 ' + month + ' 月 ' + dom + ' 日 ' + pad2(hour) + ':' + pad2(min) + ' 执行';

		var parts = [];
		if (month !== '*') parts.push(month + ' 月');
		if (dom !== '*') parts.push(dom + ' 日');
		if (dow !== '*') parts.push(formatWeekdays(dow));
		if (hour === '*') parts.push('每小时');
		else if (hStep) parts.push('每 ' + hStep[1] + ' 小时');
		else parts.push(hour + ' 时');
		if (min === '*') parts.push('每分钟');
		else if (mStep) parts.push('每 ' + mStep[1] + ' 分钟');
		else parts.push(pad2(min) + ' 分');
		return parts.join(' ') + '执行';
	}

	function computeNextRuns(fields, count, baseDate) {
		var parsed = parseCronExpression(fields);
		if (!parsed)
			return [];
		var limit = count || 3;
		var base = new Date(baseDate ? baseDate.getTime() : Date.now());
		var cutoff = new Date(base.getTime());
		cutoff.setFullYear(cutoff.getFullYear() + 1);
		var cur = new Date(base.getTime());
		cur.setSeconds(0, 0);
		cur.setMinutes(cur.getMinutes() + 1);

		var results = [];
		var firstDom = Math.min.apply(null, Object.keys(parsed.dom));
		var checkedMonth = -1;
		while (results.length < limit && cur <= cutoff) {
			var mon = cur.getMonth() + 1;
			if (!parsed.month[mon]) {
				cur.setMonth(cur.getMonth() + 1, 1);
				cur.setHours(0, 0, 0, 0);
				continue;
			}
			// With a restricted weekday, DOM and DOW are ORed: even an
			// impossible date such as February 31 can still match Mondays.
			var monthKey = cur.getFullYear() * 12 + mon;
			if (parsed.dowAny && !parsed.domAny && checkedMonth !== monthKey) {
				checkedMonth = monthKey;
				var lastDay = new Date(cur.getFullYear(), mon, 0).getDate();
				if (firstDom > lastDay) {
					cur.setMonth(cur.getMonth() + 1, 1);
					cur.setHours(0, 0, 0, 0);
					continue;
				}
			}
			var d = cur.getDate();
			var w = cur.getDay();
			var dayOk = (parsed.domAny && parsed.dowAny)
				? true
				: parsed.domAny
					? !!parsed.dow[w]
					: parsed.dowAny
						? !!parsed.dom[d]
						: (!!parsed.dom[d] || !!parsed.dow[w]);
			if (!dayOk) {
				cur.setDate(cur.getDate() + 1);
				cur.setHours(0, 0, 0, 0);
				continue;
			}
			var h = cur.getHours();
			if (!parsed.hour[h]) {
				cur.setHours(h + 1, 0, 0, 0);
				continue;
			}
			var m = cur.getMinutes();
			if (!parsed.min[m]) {
				cur.setMinutes(m + 1, 0, 0);
				continue;
			}
			results.push(pad2(mon) + '-' + pad2(d) + ' ' + pad2(h) + ':' + pad2(m));
			cur.setMinutes(m + 1, 0, 0);
		}
		return results;
	}

	function tryParseTaskBody(body) {
		var m = String(body || '').trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/);
		if (!m)
			return null;
		var fields = [m[1], m[2], m[3], m[4], m[5]];
		if (!parseCronExpression(fields))
			return null;
		var cmd = m[6].trim();
		if (!cmd)
			return null;
		return { fields: fields, expr: fields.join(' '), cmd: cmd };
	}

	function parseCrontabText(text) {
		var rawLines = String(text || '').replace(/\r\n/g, '\n').split('\n');
		if (rawLines.length && rawLines[rawLines.length - 1] === '')
			rawLines.pop();

		var entries = [];
		var errors = [];
		for (var i = 0; i < rawLines.length; i++) {
			var line = rawLines[i];
			var trimmed = line.trim();
			if (!trimmed) {
				entries.push({ kind: 'raw', raw: line });
				continue;
			}
			if (trimmed.charAt(0) === '#') {
				var uncommented = trimmed.replace(/^#+\s*/, '');
				var disabledTask = tryParseTaskBody(uncommented);
				if (disabledTask) {
					entries.push({
						kind: 'task',
						enabled: false,
						fields: disabledTask.fields,
						expr: disabledTask.expr,
						cmd: disabledTask.cmd,
						raw: line
					});
				} else {
					entries.push({ kind: 'raw', raw: line });
				}
				continue;
			}
			if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(trimmed)) {
				entries.push({ kind: 'raw', raw: line });
				continue;
			}
			var activeTask = tryParseTaskBody(trimmed);
			if (activeTask) {
				entries.push({
					kind: 'task',
					enabled: true,
					fields: activeTask.fields,
					expr: activeTask.expr,
					cmd: activeTask.cmd,
					raw: line
				});
			} else {
				entries.push({ kind: 'raw', raw: line, invalid: true });
				errors.push({ line: i + 1, text: trimmed });
			}
		}
		return { entries: entries, errors: errors };
	}

	function serializeEntries(entries) {
		if (!entries.length)
			return '';
		return entries.map(function(e) {
			if (e.kind !== 'task')
				return e.raw;
			var body = e.fields.join(' ') + ' ' + e.cmd;
			return e.enabled ? body : ('# ' + body);
		}).join('\n') + '\n';
	}

	function detectBuilderState(fields) {
		var min = fields[0], hour = fields[1], dom = fields[2], month = fields[3], dow = fields[4];
		var mStep = min.match(/^\*\/(\d+)$/);
		if (mStep && hour === '*' && dom === '*' && month === '*' && dow === '*')
			return { mode: 'minutes', everyMin: parseInt(mStep[1], 10) || 10 };
		if (min === '*' && hour === '*' && dom === '*' && month === '*' && dow === '*')
			return { mode: 'minutes', everyMin: 1 };

		var hStep = hour.match(/^\*\/(\d+)$/);
		if (/^\d+$/.test(min) && (hour === '*' || hStep) && dom === '*' && month === '*' && dow === '*')
			return { mode: 'hourly', minute: parseInt(min, 10), everyHour: hStep ? parseInt(hStep[1], 10) : 1 };

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && month === '*' && dow === '*')
			return { mode: 'daily', hour: parseInt(hour, 10), minute: parseInt(min, 10) };

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && month === '*' && dow !== '*') {
			var map = parseCronField(dow, 0, 7, true);
			if (map) {
				var days = [];
				[1, 2, 3, 4, 5, 6, 0].forEach(function(d) {
					if (map[d]) days.push(d);
				});
				return { mode: 'weekly', hour: parseInt(hour, 10), minute: parseInt(min, 10), weekdays: days.length ? days : [1] };
			}
		}

		if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && month === '*' && dow === '*')
			return { mode: 'monthly', dom: parseInt(dom, 10), hour: parseInt(hour, 10), minute: parseInt(min, 10) };

		return { mode: 'custom' };
	}

	return {
		FIELD_DEFS: FIELD_DEFS,
		WEEKDAY_NAMES: WEEKDAY_NAMES,
		parseCronExpression: parseCronExpression,
		describeCron: describeCron,
		computeNextRuns: computeNextRuns,
		parseCrontabText: parseCrontabText,
		serializeEntries: serializeEntries,
		detectBuilderState: detectBuilderState
	};
}
