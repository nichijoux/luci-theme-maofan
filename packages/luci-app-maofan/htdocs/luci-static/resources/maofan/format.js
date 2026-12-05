'use strict';
'require baseclass';

function formatUptime(v) {
	if (v == null)
		return '—';
	var d = Math.floor(v / 86400);
	var h = Math.floor((v % 86400) / 3600);
	var m = Math.floor((v % 3600) / 60);
	if (d > 0)
		return d + ' 天 ' + h + ' 小时';
	return h + ' 小时 ' + m + ' 分钟';
}

function formatLastSeen(ts, nowSec) {
	if (!ts || !Number.isFinite(ts))
		return '近期曾在线';
	var diff = Math.max(0, (nowSec || Math.floor(Date.now() / 1000)) - ts);
	var d = new Date(ts * 1000);
	var hh = String(d.getHours()).padStart(2, '0');
	var mm = String(d.getMinutes()).padStart(2, '0');
	if (diff < 120)
		return '刚刚离线';
	if (diff < 3600)
		return Math.floor(diff / 60) + ' 分钟前 · ' + hh + ':' + mm;
	if (diff < 86400)
		return Math.floor(diff / 3600) + ' 小时前 · ' + hh + ':' + mm;
	var days = Math.floor(diff / 86400);
	if (days === 1)
		return '昨天 ' + hh + ':' + mm;
	return days + ' 天前 · ' + (d.getMonth() + 1) + '-' + d.getDate();
}

function guessDeviceIcon(name) {
	var s = String(name || '').toLowerCase();
	if (/tv|appletv|mitv|sony|lg|bravia|roku|firetv|chromecast/.test(s))
		return 'tv';
	if (/ps5|ps4|playstation|xbox|switch|nintendo|steamdeck/.test(s))
		return 'game';
	if (/ipad|tablet|pad/.test(s))
		return 'tablet';
	if (/iphone|xiaomi|redmi|huawei|honor|oppo|vivo|oneplus|pixel|galaxy|phone|android/.test(s))
		return 'phone';
	if (/nas|synology|qnap|fnos|truenas|unraid|ds\d+/.test(s))
		return 'nas';
	if (/soundbox|homepod|echo|speaker|xiaoai|mi?ai/.test(s))
		return 'speaker';
	if (/lumi|aqara|mijia|yeelight|camera|plug|sensor|esp|tuya|iot|smart/.test(s))
		return 'iot';
	if (/mac|imac|macbook|pc|desktop|laptop|win|thinkpad|ubuntu|linux|book/.test(s))
		return 'laptop';
	return 'devices';
}

function formatWanProto(proto) {
	var p = String(proto || '').toLowerCase();
	if (p === 'pppoe')
		return 'PPPoE 拨号';
	if (p === 'dhcp')
		return 'DHCP 动态';
	if (p === 'static')
		return '静态 IP';
	if (p === 'dhcpv6')
		return 'DHCPv6';
	return p ? p.toUpperCase() : '未知协议';
}

return baseclass.extend({
	formatUptime: formatUptime,
	formatLastSeen: formatLastSeen,
	guessDeviceIcon: guessDeviceIcon,
	formatWanProto: formatWanProto
});
