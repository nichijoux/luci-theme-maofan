'use strict';
'require baseclass';

function clean(value) {
	if (typeof value !== 'string') return '';
	var text = value.replace(/[\x00-\x1f\x7f]/g, ' ')
		.replace(/\b(?:to\s+be\s+filled\s+by\s+o\.?e\.?m|default\s+string|system\s+manufacturer|system\s+product\s+name|system\s+version|not\s+specified|not\s+applicable|unknown|none|n\/?a|null|invalid|o\.?e\.?m)\b\.?/gi, ' ')
		.replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, ' ')
		.replace(/\s+/g, ' ').replace(/^[\s,;:|/_.-]+|[\s,;:|/_.-]+$/g, '');
	return text;
}

// Older collectors expose raw DMI strings; keep their dashboard readable too.
function model(board) {
	board = board || {};
	var release = board.release || {};
	var name = clean(board.model);
	if (name) return name;
	var cpu = clean(board.cpu_model) || clean(board.system);
	var arch = clean(board.arch) || clean(release.architecture) || clean(release.target);
	var distro = clean(board.distro) || clean(release.description) || clean(release.distribution);
	if (cpu) return cpu + (arch ? ' · ' + arch : '');
	if (arch) return arch + (distro ? ' · ' + distro : '');
	return distro || 'OpenWrt';
}

return baseclass.extend({ clean: clean, model: model });
