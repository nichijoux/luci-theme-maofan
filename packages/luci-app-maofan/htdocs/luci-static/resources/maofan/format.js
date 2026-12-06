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
	// Specific device types must win over broad brands and "smart".
	if (/docker|container|podman|proxmox|vmware|virtualbox|qemu|kvm|lxc|虚拟机|容器|(^|[\s_.-])vm([\s_.-]|\d|$)/.test(s))
		return 'docker';
	if (/camera|webcam|ipcam|hikvision|dahua|reolink|ezviz|摄像|海康|大华|萤石|(^|[\s_.-])ipc([\s_.-]|\d|$)/.test(s))
		return 'camera';
	if (/printer|laserjet|officejet|deskjet|epson|canon|brother|pantum|lexmark|打印|爱普生|佳能|奔图/.test(s))
		return 'printer';
	if (/air[\s_-]?con|aircondition|airpurifier|humidifier|hvac|washing|washer|fridge|refrigerator|dishwasher|空调|冰箱|洗衣|洗碗|(^|[\s_.-])ac([\s_.-]|$)/.test(s))
		return 'appliance';
	if (/macbook|thinkpad|ideapad|matebook|magicbook|vivobook|zenbook|laptop|notebook|笔记本/.test(s))
		return 'laptop';
	if (/desktop|workstation|imac|mac[\s_-]?(mini|studio|pro)|optiplex|thinkcentre|台式|工作站|(^|[\s_.-])pc([\s_.-]|\d|$)/.test(s))
		return 'desktop';
	if (/synology|qnap|fnos|truenas|unraid|群晖|威联通|(^|[\s_.-])nas([\s_.-]|\d|$)|(^|[\s_.-])ds\d+/.test(s))
		return 'nas';
	if (/ipad|mipad|matepad|tablet|平板|(^|[\s_.-])pad([\s_.-]|\d|$)/.test(s))
		return 'tablet';
	if (/appletv|mitv|bravia|roku|firetv|chromecast|smart[\s_-]?tv|电视|(^|[\s_.-])tv([\s_.-]|\d|$)/.test(s))
		return 'tv';
	if (/router|openwrt|immortalwrt|istoreos|asuswrt|archer|tp[\s_-]?link|tplink|ubiquiti|mikrotik|netgear|tenda|meraki|aruba|cisco|h3c|ruijie|deco|orbi|路由|(^|[\s_.-])rt[-_]?(ac|ax)\d|(^|[\s_.-])(ap|eap|wrt|mesh)([\s_.-]|\d|$)/.test(s))
		return 'router';
	if (/ps5|ps4|playstation|xbox|nintendo|steam[\s_-]?deck|游戏机|(^|[\s_.-])switch([\s_.-]|$)/.test(s))
		return 'game';
	if (/soundbox|homepod|speaker|sonos|xiaoai|音箱|小爱|(^|[\s_.-])(echo|mi-?ai)([\s_.-]|\d|$)/.test(s))
		return 'speaker';
	if (/lumi|aqara|mijia|yeelight|plug|sensor|espressif|tuya|iot|插座|传感|(^|[\s_.-])esp\d*/.test(s))
		return 'iot';
	if (/iphone|redmi|oneplus|pixel|smartphone|android|手机|(^|[\s_.-])(phone|xiaomi|huawei|honor|oppo|vivo|galaxy)([\s_.-]|\d|$)/.test(s))
		return 'phone';
	if (/daikin|gree|midea|haier|美的|格力|海尔|大金/.test(s))
		return 'appliance';
	if (/smart|智能/.test(s))
		return 'iot';
	if (/(^|[\s_.-])(mac|win\d*|windows|ubuntu|linux)([\s_.-]|$)/.test(s))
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
