function mountThemePackageUpload(observeLuciContainers, createSvgEl) {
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

	function formatBytes(bytes) {
		if (bytes == null || !Number.isFinite(bytes) || bytes < 0)
			return '';
		if (bytes < 1024)
			return bytes + ' B';
		if (bytes < 1048576)
			return (bytes / 1024).toFixed(1) + ' KB';
		if (bytes < 1073741824)
			return (bytes / 1048576).toFixed(2) + ' MB';
		return (bytes / 1073741824).toFixed(2) + ' GB';
	}

	function makeSvg(paths, cls) {
		if (typeof createSvgEl === 'function') {
			var svg = createSvgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': cls });
			paths.forEach(function(d) {
				svg.appendChild(createSvgEl('path', { d: d }));
			});
			return svg;
		}
		var ns = 'http://www.w3.org/2000/svg';
		var fallback = document.createElementNS(ns, 'svg');
		fallback.setAttribute('viewBox', '0 0 24 24');
		fallback.setAttribute('aria-hidden', 'true');
		fallback.setAttribute('class', cls);
		paths.forEach(function(d) {
			var p = document.createElementNS(ns, 'path');
			p.setAttribute('d', d);
			fallback.appendChild(p);
		});
		return fallback;
	}

	var picker;
	var ready = Promise.all([luci.require('fs'), luci.require('ui'), luci.require('rpc')]).then(async function(modules) {
		var fs = modules[0], ui = modules[1], rpc = modules[2];
		var canAccess = rpc.declare({
			object: 'session',
			method: 'access',
			params: ['scope', 'object', 'function'],
			expect: { access: false }
		});
		var testPath = uploadPrefix + batchId() + '-0.ipk';
		var access = await Promise.all([
			canAccess('file', testPath, 'write'),
			canAccess('file', command + ' install ' + testPath, 'exec')
		]);
		if (!access.every(Boolean))
			return null;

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
			var status = E('span', { 'class': 'mf-up-stat', 'role': 'status' }, text('准备上传…'));
			var pctEl = E('span', { 'class': 'mf-up-pct' }, text('0%'));
			var barFill = E('div', { 'class': 'mf-up-bar-fill', 'style': 'width:0%' });
			var progressBox = E('div', { 'class': 'mf-up-progress mf-pkg-progress' }, [
				E('div', { 'class': 'mf-up-progress-head' }, [status, pctEl]),
				E('div', { 'class': 'mf-up-bar-track' }, [barFill])
			]);
			ui.showModal('上传并安装软件包', [
				progressBox,
				E('div', { 'class': 'right' }, E('button', {
					'type': 'button',
					'class': 'btn',
					'data-mf-modal-dismiss': '',
					'click': function() { ui.hideModal(); }
				}, '关闭'))
			], 'mf-package-upload-modal');
			var installing = false;
			var result;
			var message;
			var cleanupFailed;
			var totalSize = files.reduce(function(sum, f) { return sum + (f.size || 0); }, 0) || 1;
			var uploadedBytes = 0;

			function setProgress(label, pct) {
				var clamped = Math.max(0, Math.min(100, Math.round(pct)));
				status.textContent = label;
				pctEl.textContent = clamped + '%';
				barFill.style.width = clamped + '%';
			}

			try {
				for (var i = 0; i < files.length; i++) {
					var file = files[i], path = prefix + i + '.ipk';
					var label = '正在上传（' + (i + 1) + '/' + files.length + '）' + file.name;
					setProgress(label, uploadedBytes * 100 / totalSize);
					paths.push(path);
					await upload(file, path, function(event) {
						if (event.lengthComputable && event.total) {
							var loaded = uploadedBytes + Math.min(file.size || event.total, event.loaded);
							setProgress(label, loaded * 100 / totalSize);
						}
					});
					uploadedBytes += file.size || 0;
					setProgress(label, uploadedBytes * 100 / totalSize);
				}
				setProgress('上传完成，正在安装 ' + files.length + ' 个软件包…', 100);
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
				ui.showModal('软件包安装结果', content, 'mf-package-upload-modal');
			} else {
				ui.addNotification('软件包安装结果', [
					E('p', {}, text(message)),
					E('button', {
						'type': 'button',
						'class': 'btn',
						'click': function() {
							if (!active)
								ui.showModal('软件包安装结果', content, 'mf-package-upload-modal');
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
				'id': 'mf-package-upload-files',
				'class': 'mf-native-file-hidden',
				'tabindex': '-1',
				'aria-hidden': 'true',
				'data-mf-native': 'true'
			});

			var pending = [];
			var errorText = '';
			var dragDepth = 0;

			var titlePrefix = E('span', { 'class': 'mf-dz-title-prefix' }, text('将 .ipk 软件包拖到此处，或 '));
			var titleLink = E('span', { 'class': 'mf-dz-link' }, text('点击选择文件'));
			var titleEl = E('div', { 'class': 'mf-dz-title' }, [titlePrefix, titleLink]);
			var subEl = E('div', { 'class': 'mf-dz-sub' }, text('支持单选或多选 .ipk 文件，可分批拖入追加'));
			var icoBox = E('div', { 'class': 'mf-dz-ico-box' }, [
				makeSvg(['M12 16V5', 'M7.5 9.5L12 5l4.5 4.5', 'M4 16.5v2A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-2'], 'mf-dz-svg')
			]);
			var emptyWrap = E('div', { 'class': 'mf-dz-empty' }, [icoBox, titleEl, subEl]);

			var summaryTitle = E('div', { 'class': 'mf-dz-file-name' });
			var summarySub = E('div', { 'class': 'mf-dz-file-size' }, text('点击或继续拖入可追加更多 .ipk 软件包'));
			var addMoreBtn = E('button', {
				'type': 'button',
				'class': 'mf-dz-act-btn',
				'click': function(ev) {
					ev.preventDefault();
					ev.stopPropagation();
					input.click();
				}
			}, text('继续添加'));
			var clearAllBtn = E('button', {
				'type': 'button',
				'class': 'mf-dz-act-btn is-clear',
				'aria-label': '清空已选软件包',
				'title': '清空已选软件包',
				'click': function(ev) {
					ev.preventDefault();
					ev.stopPropagation();
					pending = [];
					errorText = '';
					input.value = '';
					render();
				}
			}, text('✕'));
			var summaryWrap = E('div', { 'class': 'mf-dz-selected mf-pkg-dz-summary', 'style': 'display:none' }, [
				E('div', { 'class': 'mf-dz-file-ico' }, [
					makeSvg(['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 14l2 2 4-4'], 'mf-dz-svg')
				]),
				E('div', { 'class': 'mf-dz-file-meta' }, [summaryTitle, summarySub]),
				E('div', { 'class': 'mf-dz-actions' }, [addMoreBtn, clearAllBtn])
			]);

			var errEl = E('div', { 'class': 'mf-dz-error', 'role': 'alert', 'style': 'display:none' });

			var zone = E('div', {
				'class': 'mf-dropzone mf-upload-dropzone mf-pkg-dropzone',
				'role': 'button',
				'tabindex': '0',
				'aria-label': '拖拽 .ipk 软件包到此处，或点击选择文件'
			}, [emptyWrap, summaryWrap, errEl]);

			var list = E('ul', { 'class': 'mf-package-upload-list', 'style': 'display:none' });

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
			}, text('上传并安装'));

			function setDragActive(on) {
				zone.classList.toggle('is-dragover', on);
				if (on) {
					titlePrefix.textContent = '松开鼠标即可添加软件包';
					titleLink.style.display = 'none';
					summarySub.textContent = '松开鼠标即可追加到安装列表';
				} else {
					titlePrefix.textContent = '将 .ipk 软件包拖到此处，或 ';
					titleLink.style.display = '';
					summarySub.textContent = '点击或继续拖入可追加更多 .ipk 软件包';
				}
			}

			function render() {
				var count = pending.length;
				var totalBytes = pending.reduce(function(sum, f) { return sum + (f.size || 0); }, 0);
				zone.classList.toggle('has-file', count > 0);
				emptyWrap.style.display = count > 0 ? 'none' : '';
				summaryWrap.style.display = count > 0 ? 'flex' : 'none';
				if (count > 0)
					summaryTitle.textContent = '已选择 ' + count + ' 个软件包 · 共 ' + formatBytes(totalBytes);

				if (errorText) {
					errEl.textContent = errorText;
					errEl.style.display = '';
				} else {
					errEl.textContent = '';
					errEl.style.display = 'none';
				}

				list.replaceChildren();
				list.style.display = count > 0 ? '' : 'none';
				pending.forEach(function(file, idx) {
					var removeBtn = E('button', {
						'type': 'button',
						'class': 'mf-pkg-item-rm',
						'aria-label': '移除 ' + file.name,
						'title': '移除',
						'click': function(ev) {
							ev.preventDefault();
							ev.stopPropagation();
							pending.splice(idx, 1);
							if (!pending.length)
								errorText = '';
							render();
						}
					}, text('✕'));
					list.appendChild(E('li', { 'class': 'mf-pkg-item' }, [
						E('span', { 'class': 'mf-pkg-item-ico' }, [
							makeSvg(['M12 2L3 7l9 5 9-5-9-5z', 'M3 12l9 5 9-5', 'M3 17l9 5 9-5'], 'mf-pkg-svg')
						]),
						E('span', { 'class': 'mf-pkg-item-meta' }, [
							E('span', { 'class': 'mf-pkg-item-name', 'title': file.name }, text(file.name)),
							E('span', { 'class': 'mf-pkg-item-size' }, text(formatBytes(file.size)))
						]),
						removeBtn
					]));
				});

				submit.disabled = !count;
				submit.textContent = count > 0 ? ('上传并安装 (' + count + ')') : '上传并安装';
			}

			function addFiles(fileList) {
				var incoming = Array.from(fileList || []);
				if (!incoming.length)
					return;
				var invalid = [];
				incoming.forEach(function(file) {
					if (!file || !/\.ipk$/i.test(file.name || '') || !file.size) {
						if (file && file.name)
							invalid.push(file.name);
						return;
					}
					var existing = pending.findIndex(function(item) { return item.name === file.name; });
					if (existing !== -1)
						pending[existing] = file;
					else
						pending.push(file);
				});
				if (invalid.length) {
					errorText = '仅支持非空 .ipk 文件，已忽略：' + invalid.slice(0, 3).join('、')
						+ (invalid.length > 3 ? (' 等 ' + invalid.length + ' 个文件') : '');
				} else {
					errorText = '';
				}
				render();
			}

			input.addEventListener('change', function() {
				addFiles(input.files);
				input.value = '';
			});

			zone.addEventListener('click', function(ev) {
				if (ev.target && (clearAllBtn.contains(ev.target) || addMoreBtn.contains(ev.target)))
					return;
				ev.preventDefault();
				input.click();
			});

			zone.addEventListener('keydown', function(ev) {
				if (ev.key === 'Enter' || ev.key === ' ') {
					ev.preventDefault();
					input.click();
				}
			});

			zone.addEventListener('dragenter', function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				dragDepth++;
				setDragActive(true);
			});

			zone.addEventListener('dragover', function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				if (ev.dataTransfer)
					ev.dataTransfer.dropEffect = 'copy';
				if (!zone.classList.contains('is-dragover'))
					setDragActive(true);
			});

			zone.addEventListener('dragleave', function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				dragDepth = Math.max(0, dragDepth - 1);
				if (dragDepth === 0)
					setDragActive(false);
			});

			zone.addEventListener('drop', function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				dragDepth = 0;
				setDragActive(false);
				if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length)
					addFiles(ev.dataTransfer.files);
			});

			zone._mfAssignFiles = addFiles;
			zone._mfSetDrag = setDragActive;

			var modal = ui.showModal('上传软件包', [
				E('p', { 'class': 'mf-upload-desc' }, text('请选择或拖入一个或多个来自可信来源的 .ipk 软件包。')),
				input,
				zone,
				list,
				E('div', { 'class': 'right' }, [
					E('button', {
						'type': 'button', 'class': 'btn', 'data-mf-modal-dismiss': '',
						'click': function() { ui.hideModal(); }
					}, text('取消')),
					submit
				])
			], 'mf-package-upload-modal');

			// Allow dropping files anywhere onto the modal dialog or backdrop overlay cleanly
			function bindDropSurface(surface, selector) {
				if (!surface || surface._mfPkgDropBound)
					return;
				surface._mfPkgDropBound = true;
				surface.addEventListener('dragover', function(ev) {
					var dz = surface.querySelector(selector);
					if (!dz || dz.style.display === 'none')
						return;
					ev.preventDefault();
					if (ev.dataTransfer)
						ev.dataTransfer.dropEffect = 'copy';
					if (dz._mfSetDrag)
						dz._mfSetDrag(true);
				});
				surface.addEventListener('dragleave', function(ev) {
					if (!surface.contains(ev.relatedTarget)) {
						var dz = surface.querySelector(selector);
						if (dz && dz._mfSetDrag)
							dz._mfSetDrag(false);
					}
				});
				surface.addEventListener('drop', function(ev) {
					var dz = surface.querySelector(selector);
					if (!dz || dz.style.display === 'none')
						return;
					ev.preventDefault();
					ev.stopPropagation();
					if (dz._mfSetDrag)
						dz._mfSetDrag(false);
					if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length && dz._mfAssignFiles)
						dz._mfAssignFiles(ev.dataTransfer.files);
				});
			}

			var dialogEl = modal && modal.classList ? modal : (zone.closest ? zone.closest('.modal') : null);
			var overlayEl = dialogEl && dialogEl.closest ? dialogEl.closest('#modal_overlay') : null;
			bindDropSurface(dialogEl, '.mf-pkg-dropzone');
			bindDropSurface(overlayEl, '.modal .mf-pkg-dropzone');

			render();
			zone.focus();
		}

		return openPicker;
	}).catch(function(error) {
		console.warn('MaoFan package upload unavailable', error);
		return null;
	}).then(function(open) {
		picker = open;
		return open;
	});

	function normalizeLabel(label) {
		return label.trim().replace(/\s*(?:…|\.{3})$/, '').toLowerCase();
	}

	// ImmortalWrt 21.02 does not assign an action identifier to this button.
	var uploadNames = ['Upload Package…', 'Upload Package...', 'Upload Package'];
	if (typeof window._ === 'function')
		uploadNames = uploadNames.concat(uploadNames.map(function(label) { return window._(label); }));
	var uploadLabels = uploadNames.concat('上传软件包').map(normalizeLabel);

	observeLuciContainers(function(container) {
		if (container.id !== 'maincontent')
			return;
		container.addEventListener('click', function(event) {
			var button = event.target.closest('.controls :is(button, .btn, [role="button"])');
			if (picker === null || !button || button.matches(':disabled, [disabled], [aria-disabled="true"]'))
				return;
			if (button.getAttribute('data-command') !== 'upload' && !uploadLabels.includes(normalizeLabel(button.textContent)))
				return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (picker) {
				picker();
				return;
			}
			ready.then(function(open) {
				if (!button.isConnected)
					return;
				if (open)
					open();
				else
					button.click();
			});
		}, true);
	});
}
