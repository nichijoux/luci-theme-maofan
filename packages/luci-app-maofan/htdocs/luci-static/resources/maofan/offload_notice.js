'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.icons as icons';

var DISMISS_KEY = 'maofan.offload-notice.dismissed.v1';

function create() {
	var dismissed = false;
	try { dismissed = window.localStorage.getItem(DISMISS_KEY) === '1'; } catch (e) {}
	var message = dom.el('span', 'mf-offload-notice-text');
	var close = dom.el('button', 'mf-offload-notice-dismiss', '不再提示');
	close.type = 'button';
	close.setAttribute('aria-label', '不再提示流量加速统计说明');
	var notice = dom.add(dom.el('div', 'mf-notice warn mf-offload-notice'), [
		icons.icon('alert', 'mf-notice-svg'), message, close
	]);
	notice.setAttribute('role', 'status');
	notice.style.display = 'none';
	close.onclick = function() {
		dismissed = true;
		notice.style.display = 'none';
		try { window.localStorage.setItem(DISMISS_KEY, '1'); } catch (e) {}
	};
	return {
		el: notice,
		update: function(features) {
			var offload = features && features.offload;
			var visible = !dismissed && offload && offload.enabled === true
				&& (offload.mode === 'hw' || offload.mode === 'sfe');
			if (visible) {
				dom.setText(message, '已开启' + (offload.mode === 'hw' ? '硬件加速' : 'SFE 加速')
					+ '，部分流量可能绕过统计，客户端速率和流量可能偏低或为 0。');
			}
			notice.style.display = visible ? '' : 'none';
		}
	};
}

return baseclass.extend({ create: create });
