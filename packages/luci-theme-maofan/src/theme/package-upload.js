function mountThemePackageUpload(observeLuciContainers) {
	var luci = window.L;
	if (!/^(admin-system-opkg|admin-system-package-manager)$/.test(document.body.dataset.page)
		|| !luci || !luci.hasViewPermission() || !window.crypto)
		return;

	var uploadPrefix = '/tmp/maofan-opkg-';
	var command = '/usr/libexec/opkg-call';

	function batchId() {
		return Array.from(crypto.getRandomValues(new Uint8Array(16)), function(byte) {
			return ('0' + byte.toString(16)).slice(-2);
		}).join('');
	}

	function text(value) {
		// LuCI's E() may parse strings as markup.
		return document.createTextNode(String(value));
	}

	Promise.all([luci.require('fs'), luci.require('ui'), luci.require('rpc')]).then(async function(modules) {
		var fs = modules[0], ui = modules[1], rpc = modules[2];
		var canAccess = rpc.declare({
			object: 'session',
			method: 'access',
			params: ['scope', 'object', 'function'],
			expect: { access: false }
		});
		if (!await canAccess('file', uploadPrefix + batchId() + '-0.ipk', 'write'))
			return;

		var active = false;

		async function upload(file, path, progress) {
			var data = new FormData();
			data.append('sessionid', rpc.getSessionID());
			data.append('filename', path);
			data.append('filedata', file);
			var response = await luci.Request.post(luci.env.cgi_base + '/cgi-upload', data, {
				timeout: 0,
				progress: progress
			});
			var reply = response.json();
			if (!response.ok || !reply || reply.failure || Number(reply.size) !== file.size)
				throw new Error(reply && (reply.message || reply.failure) || '上传结果与文件大小不符');
		}

		async function removeStaged(paths) {
			var failed = await Promise.all(paths.map(async function(path) {
				try {
					await fs.remove(path);
					return false;
				} catch (err) {
					return err.name !== 'NotFoundError';
				}
			}));
			return failed.some(Boolean);
		}

		async function install(files) {
			var prefix = uploadPrefix + batchId() + '-';
			var paths = [];
			var status = E('p', { 'role': 'status' });
			ui.showModal('批量安装软件包', [
				status,
				E('div', { 'class': 'right' }, E('button', {
					'type': 'button',
					'class': 'btn',
					'data-mf-modal-dismiss': '',
					'click': function() { ui.hideModal(); }
				}, '关闭'))
			], 'mf-batch-package-modal');
			var installing = false;
			var result;
			var message;
			var cleanupFailed;
			try {
				for (var i = 0; i < files.length; i++) {
					var file = files[i], path = prefix + i + '.ipk';
					var label = '正在上传（' + (i + 1) + '/' + files.length + '）' + file.name;
					status.textContent = label;
					paths.push(path);
					await upload(file, path, function(event) {
						if (event.lengthComputable && event.total)
							status.textContent = label + ' · ' + Math.round(event.loaded * 100 / event.total) + '%';
					});
				}
				status.textContent = '上传完成，正在安装 ' + files.length + ' 个软件包…';
				installing = true;
				result = await fs.exec_direct(command, ['install'].concat(paths), 'json');
				if (!result || !Number.isInteger(result.code)) {
					result = null;
					throw new Error('opkg 未返回退出状态');
				}
				message = result.code === 0 ? '安装完成。' : 'opkg 退出码为 ' + result.code + '。部分软件包可能已安装，请查看日志。';
			} catch (err) {
				message = (installing ? '未能确认安装结果，请检查已安装列表。' : '上传失败，尚未开始安装。')
					+ ' ' + (err.message || err);
			} finally {
				// When the transport fails during installation, opkg may still be reading the files.
				cleanupFailed = installing && !result || await removeStaged(paths);
			}

			var content = [E('p', {}, text(message))];
			if (result && result.stdout)
				content.push(E('pre', { 'class': 'stdout' }, text(result.stdout)));
			if (result && result.stderr)
				content.push(E('pre', { 'class': 'stderr' }, text(result.stderr)));
			if (cleanupFailed)
				content.push(E('p', {}, text('临时文件可能仍保留在路由器的 /tmp 中。')));
			content.push(E('div', { 'class': 'right' }, E('button', {
				'type': 'button',
				'class': 'btn',
				'data-mf-modal-dismiss': '',
				'click': function() {
					ui.hideModal();
					if (installing) {
						if (ui.menu && ui.menu.flushCache)
							ui.menu.flushCache();
						window.location.reload();
					}
				}
			}, installing ? '关闭并刷新' : '关闭')));
			active = false;
			if (status.isConnected && document.body.classList.contains('modal-overlay-active')) {
				ui.showModal('批量安装结果', content, 'mf-batch-package-modal');
			} else {
				ui.addNotification('批量安装结果', [
					E('p', {}, text(message)),
					E('button', {
						'type': 'button',
						'class': 'btn',
						'click': function() {
							if (!active)
								ui.showModal('批量安装结果', content, 'mf-batch-package-modal');
						}
					}, '查看日志')
				]);
			}
		}

		function openPicker() {
			if (active)
				return;
			var input = E('input', {
				'type': 'file',
				'accept': '.ipk',
				'multiple': '',
				'id': 'mf-batch-packages',
				'data-mf-native': 'true'
			});
			var pending = [];
			var list = E('ul', { 'class': 'mf-batch-package-list' });
			var hint = E('p', { 'role': 'status' });
			var submit = E('button', {
				'type': 'button',
				'class': 'btn cbi-button-action important',
				'disabled': '',
				'click': function() {
					if (active || !pending.length)
						return;
					active = true;
					install(pending);
				}
			}, '上传并安装');
			input.addEventListener('change', function() {
				pending = Array.from(input.files);
				var invalid = pending.find(function(file) { return !/\.ipk$/i.test(file.name) || !file.size; });
				list.replaceChildren();
				pending.forEach(function(file) {
					list.appendChild(E('li', {}, text(file.name)));
				});
				submit.disabled = !pending.length || !!invalid;
				hint.textContent = invalid
					? '请选择非空的 .ipk 文件。无法使用：' + invalid.name
					: '已选择 ' + pending.length + ' 个软件包';
			});
			ui.showModal('批量上传软件包', [
				E('p', {}, '请选择来自可信来源的 .ipk 文件。确认后会一并安装。'),
				E('label', { 'for': input.id }, '选择软件包'),
				input, hint, list,
				E('div', { 'class': 'right' }, [
					E('button', {
						'type': 'button', 'class': 'btn', 'data-mf-modal-dismiss': '',
						'click': function() { ui.hideModal(); }
					}, '取消'),
					submit
				])
			], 'mf-batch-package-modal');
			input.focus();
		}

		observeLuciContainers(function(container) {
			if (container.id !== 'maincontent')
				return;
			function addButton() {
				var update = container.querySelector('.controls button[data-command="update"]:enabled');
				if (!update || update.parentNode.querySelector('.mf-batch-package-button'))
					return;
				update.parentNode.appendChild(E('button', {
					'type': 'button',
					'class': 'btn cbi-button-action mf-batch-package-button',
					'click': openPicker
				}, '批量上传…'));
			}
			addButton();
			new MutationObserver(addButton).observe(container, { childList: true, subtree: true });
		});
	}).catch(function(error) {
		console.warn('MaoFan batch upload unavailable', error);
	});
}
