'use strict';
'require baseclass';

const ICON_RULES = [
	['docker', /docker|container|podman|proxmox|vmware|virtualbox|qemu|kvm|lxc|虚拟机|容器|(^|[\s_.-])vm([\s_.-]|\d|$)/],
	['camera', /camera|webcam|ipcam|hikvision|dahua|reolink|ezviz|axis communications|摄像|海康|大华|萤石|(^|[\s_.-])ipc([\s_.-]|\d|$)/],
	['printer', /printer|laserjet|officejet|deskjet|epson|canon|brother|pantum|lexmark|打印|爱普生|佳能|奔图/],
	['appliance', /air[\s_-]?con|aircondition|airpurifier|humidifier|hvac|daikin|gree|midea|haier|panasonic|washing|washer|fridge|refrigerator|dishwasher|空调|冰箱|洗衣|洗碗|美的|格力|海尔|大金|(^|[\s_.-])ac([\s_.-]|$)/],
	['nas', /nas|synology|qnap|fnos|truenas|unraid|群晖|威联通|(^|[\s_.-])ds\d+/],
	['laptop', /macbook|thinkpad|ideapad|yoga|matebook|magicbook|vivobook|zenbook|laptop|notebook|笔记本/],
	['desktop', /desktop|workstation|imac|mac[\s_-]?(mini|studio|pro)|optiplex|thinkcentre|台式|工作站|(^|[\s_.-])pc([\s_.-]|\d|$)/],
	['tablet', /ipad|mipad|matepad|xiaoxinpad|tablet|平板|(^|[\s_.-])pad([\s_.-]|\d|$)/],
	['speaker', /soundbox|homepod|speaker|sonos|xiaoai|音箱|小爱|(^|[\s_.-])(echo|mi-?ai)([\s_.-]|\d|$)/],
	['tv', /appletv|mitv|bravia|roku|firetv|chromecast|smart[\s_-]?tv|电视|(^|[\s_.-])tv([\s_.-]|\d|$)/],
	['router', /router|openwrt|immortalwrt|istoreos|kwrt|asuswrt|archer|(^|[\s_.-])rt[-_]?(ac|ax)\d|tp[\s_-]?link|tplink|ubiquiti|mikrotik|netgear|tenda|meraki|aruba|cisco|h3c|ruijie|deco|orbi|路由|锐捷|新华三|(^|[\s_.-])(ap|eap|wrt|mesh)([\s_.-]|\d|$)/],
	['game', /ps5|ps4|playstation|xbox|nintendo|steam[\s_-]?deck|游戏机|(^|[\s_.-])switch([\s_.-]|$)/],
	['iot', /lumi|aqara|mijia|yeelight|plug|sensor|espressif|tuya|iot|插座|传感|(^|[\s_.-])esp\d*/],
	['phone', /iphone|redmi|oneplus|pixel|smartphone|android|手机|(^|[\s_.-])(phone|xiaomi|huawei|honor|oppo|vivo|galaxy)([\s_.-]|\d|$)/],
	['iot', /smart|智能/]
];

const WAN_PROTOS = { pppoe: 'PPPoE 拨号', dhcp: 'DHCP 动态', static: '静态 IP', dhcpv6: 'DHCPv6' };

function formatUptime(v) {
	if (v == null) return '—';
	const d = Math.floor(v / 86400), h = Math.floor((v % 86400) / 3600), m = Math.floor((v % 3600) / 60);
	return d > 0 ? `${d} 天 ${h} 小时` : `${h} 小时 ${m} 分钟`;
}

function formatLastSeen(ts, nowSec) {
	if (!ts || !Number.isFinite(ts)) return '近期曾在线';
	const diff = Math.max(0, (nowSec || Math.floor(Date.now() / 1000)) - ts);
	const d = new Date(ts * 1000);
	const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	if (diff < 120) return '刚刚离线';
	if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前 · ${hm}`;
	if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前 · ${hm}`;
	const days = Math.floor(diff / 86400);
	return days === 1 ? `昨天 ${hm}` : `${days} 天前 · ${d.getMonth() + 1}-${d.getDate()}`;
}

function guessDeviceIcon(name, vendor) {
	const match = value => {
		const s = String(value || '').toLowerCase();
		const hit = ICON_RULES.find(([, re]) => re.test(s));
		return hit ? hit[0] : null;
	};
	return match(name) || match(vendor) || 'devices';
}

function formatWanProto(proto) {
	const p = String(proto || '').toLowerCase();
	return WAN_PROTOS[p] || (p ? p.toUpperCase() : '未知协议');
}

return baseclass.extend({ formatUptime, formatLastSeen, guessDeviceIcon, formatWanProto });
