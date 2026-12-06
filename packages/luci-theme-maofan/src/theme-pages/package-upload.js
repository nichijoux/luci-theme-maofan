function mountThemePackageUpload(observeLuciContainers) {
	const rt = typeof window !== 'undefined' && window.__mfThemeRuntime;
	const {
		createSvgIcon: svgIcon, formatFileSize: fmtSize,
		createDragDepth: dragDepthFn, THEME_ICON_PATHS: ICONS
	} = rt || { createSvgIcon, formatFileSize, createDragDepth, THEME_ICON_PATHS };
	const luci = window.L;
	const page = rt?.resolvePage ? rt.resolvePage() : document.body.dataset.page;
	if (!/^(admin-system-opkg|admin-system-packages|admin-system-package-manager)$/.test(page)
		|| !luci || !luci.hasViewPermission() || !window.crypto)
		return;

	const uploadPrefix = '/tmp/maofan-opkg-';
	const command = '/usr/libexec/opkg-call';
	const MODAL_CLS = 'mf-package-upload-modal';
	const RESULT_TITLE = '软件包安装结果';
	const batchId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
	/* LuCI's E() may parse strings as markup, so always wrap strings as text nodes. */
	const text = v => document.createTextNode(String(v));
	const h = (tag, attrs, children) => E(
		tag,
		typeof attrs === 'string' ? { class: attrs } : (attrs || {}),
		typeof children === 'string' ? text(children) : children
	);
	const makeSvg = (paths, cls) => svgIcon(paths, { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls });
	const stopEv = ev => { ev.preventDefault(); ev.stopPropagation(); };

	let picker;
	const ready = Promise.all([luci.require('fs'), luci.require('ui'), luci.require('rpc')]).then(async ([fs, ui, rpc]) => {
		const canAccess = rpc.declare({
			object: 'session', method: 'access',
			params: ['scope', 'object', 'function'], expect: { access: false }
		});
		const testPath = `${uploadPrefix}${batchId()}-0.ipk`;
		const access = await Promise.all([
			canAccess('file', testPath, 'write'),
			canAccess('file', `${command} install ${testPath}`, 'exec')
		]);
		if (!access.every(Boolean)) return null;

		let active = false;
		const dismissBtn = (label, click) => h('button', {
			type: 'button', class: 'btn', 'data-mf-modal-dismiss': '', click: click || (() => ui.hideModal())
		}, label);

		async function upload(file, path, progress) {
			const data = new FormData();
			data.append('sessionid', rpc.getSessionID());
			data.append('filename', path);
			data.append('filedata', file);
			const res = await luci.Request.post(`${luci.env.cgi_base}/cgi-upload`, data, { timeout: 0, progress });
			const reply = res.json();
			if (!res.ok || !reply || reply.failure || Number(reply.size) !== file.size)
				throw new Error(reply?.message || reply?.failure || '上传结果与文件大小不符');
		}

		async function removeStaged(paths) {
			const failed = await Promise.all(paths.map(async path => {
				try { await fs.remove(path); return false; }
				catch (err) { return err.name !== 'NotFoundError'; }
			}));
			return failed.some(Boolean);
		}

		async function install(files) {
			const prefix = `${uploadPrefix}${batchId()}-`, paths = [];
			const status = h('span', { class: 'mf-up-stat', role: 'status' }, '准备上传…');
			const pctEl = h('span', 'mf-up-pct', '0%');
			const barFill = h('div', { class: 'mf-up-bar-fill', style: 'width:0%' });
			ui.showModal('上传并安装软件包', [
				h('div', 'mf-up-progress mf-pkg-progress', [
					h('div', 'mf-up-progress-head', [status, pctEl]),
					h('div', 'mf-up-bar-track', [barFill])
				]),
				h('div', 'right', dismissBtn('关闭'))
			], MODAL_CLS);

			let installing = false, result, message, cleanupFailed, uploadedBytes = 0;
			const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0) || 1;
			const setProgress = (label, pct) => {
				const clamped = Math.max(0, Math.min(100, Math.round(pct)));
				status.textContent = label;
				pctEl.textContent = `${clamped}%`;
				barFill.style.width = `${clamped}%`;
			};

			try {
				for (let i = 0; i < files.length; i++) {
					const file = files[i], path = `${prefix}${i}.ipk`;
					const label = `正在上传（${i + 1}/${files.length}）${file.name}`;
					setProgress(label, uploadedBytes * 100 / totalSize);
					paths.push(path);
					await upload(file, path, ev => {
						if (ev.lengthComputable && ev.total)
							setProgress(label, (uploadedBytes + Math.min(file.size || ev.total, ev.loaded)) * 100 / totalSize);
					});
					uploadedBytes += file.size || 0;
					setProgress(label, uploadedBytes * 100 / totalSize);
				}
				setProgress(`上传完成，正在安装 ${files.length} 个软件包…`, 100);
				installing = true;
				result = await fs.exec_direct(command, ['install', ...paths], 'json');
				if (!result || !Number.isInteger(result.code)) {
					result = null;
					throw new Error('opkg 未返回退出状态');
				}
				message = result.code === 0 ? '安装完成。' : `opkg 退出码为 ${result.code}。部分软件包可能已安装，请查看日志。`;
			} catch (err) {
				message = `${installing ? '未能确认安装结果，请检查已安装列表。' : '上传失败，尚未开始安装。'} ${err.message || err}`;
			} finally {
				// When the transport fails during installation, opkg may still be reading the files.
				cleanupFailed = installing && !result || await removeStaged(paths);
			}

			const content = [h('p', {}, message)];
			if (result?.stdout) content.push(h('pre', 'stdout', result.stdout));
			if (result?.stderr) content.push(h('pre', 'stderr', result.stderr));
			if (cleanupFailed) content.push(h('p', {}, '临时文件可能仍保留在路由器的 /tmp 中。'));
			content.push(h('div', 'right', dismissBtn(installing ? '关闭并刷新' : '关闭', () => {
				ui.hideModal();
				if (installing) { ui.menu?.flushCache?.(); window.location.reload(); }
			})));
			active = false;
			if (status.isConnected && document.body.classList.contains('modal-overlay-active')) {
				ui.showModal(RESULT_TITLE, content, MODAL_CLS);
			} else {
				ui.addNotification(RESULT_TITLE, [
					h('p', {}, message),
					h('button', {
						type: 'button', class: 'btn',
						click: () => { if (!active) ui.showModal(RESULT_TITLE, content, MODAL_CLS); }
					}, '查看日志')
				]);
			}
		}

		function bindDropSurface(surface, selector) {
			if (!surface || surface._mfPkgDropBound) return;
			surface._mfPkgDropBound = true;
			surface.addEventListener('dragover', ev => {
				const dz = surface.querySelector(selector);
				if (!dz || dz.style.display === 'none') return;
				ev.preventDefault();
				if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
				dz._mfSetDrag?.(true);
			});
			surface.addEventListener('dragleave', ev => {
				if (!surface.contains(ev.relatedTarget)) surface.querySelector(selector)?._mfSetDrag?.(false);
			});
			surface.addEventListener('drop', ev => {
				const dz = surface.querySelector(selector);
				if (!dz || dz.style.display === 'none') return;
				stopEv(ev);
				dz._mfSetDrag?.(false);
				if (ev.dataTransfer?.files?.length) dz._mfAssignFiles?.(ev.dataTransfer.files);
			});
		}

		function openPicker() {
			if (active) return;

			const input = h('input', {
				type: 'file', accept: '.ipk', multiple: '', id: 'mf-package-upload-files',
				class: 'mf-native-file-hidden', tabindex: '-1', 'aria-hidden': 'true', 'data-mf-native': 'true'
			});
			let pending = [], errorText = '';
			const dragDepth = dragDepthFn();

			const titlePrefix = h('span', 'mf-dz-title-prefix', '将 .ipk 软件包拖到此处，或 ');
			const titleLink = h('span', 'mf-dz-link', '点击选择文件');
			const emptyWrap = h('div', 'mf-dz-empty', [
				h('div', 'mf-dz-ico-box', [makeSvg(ICONS.upload, 'mf-dz-svg')]),
				h('div', 'mf-dz-title', [titlePrefix, titleLink]),
				h('div', 'mf-dz-sub', '支持单选或多选 .ipk 文件，可分批拖入追加')
			]);

			const summaryTitle = h('div', 'mf-dz-file-name');
			const summarySub = h('div', 'mf-dz-file-size', '点击或继续拖入可追加更多 .ipk 软件包');
			const addMoreBtn = h('button', {
				type: 'button', class: 'mf-dz-act-btn', click: ev => { stopEv(ev); input.click(); }
			}, '继续添加');
			const clearAllBtn = h('button', {
				type: 'button', class: 'mf-dz-act-btn is-clear',
				'aria-label': '清空已选软件包', title: '清空已选软件包',
				click: ev => { stopEv(ev); pending = []; errorText = ''; input.value = ''; render(); }
			}, '✕');
			const summaryWrap = h('div', { class: 'mf-dz-selected mf-pkg-dz-summary', style: 'display:none' }, [
				h('div', 'mf-dz-file-ico', [makeSvg(ICONS.document, 'mf-dz-svg')]),
				h('div', 'mf-dz-file-meta', [summaryTitle, summarySub]),
				h('div', 'mf-dz-actions', [addMoreBtn, clearAllBtn])
			]);

			const errEl = h('div', { class: 'mf-dz-error', role: 'alert', style: 'display:none' });
			const zone = h('div', {
				class: 'mf-dropzone mf-upload-dropzone mf-pkg-dropzone',
				role: 'button', tabindex: '0', 'aria-label': '拖拽 .ipk 软件包到此处，或点击选择文件'
			}, [emptyWrap, summaryWrap, errEl]);
			const list = h('ul', { class: 'mf-package-upload-list', style: 'display:none' });
			const submit = h('button', {
				type: 'button', class: 'btn cbi-button-action important', disabled: '',
				click: () => { if (!active && pending.length) { active = true; install(pending); } }
			}, '上传并安装');

			function setDragActive(on) {
				zone.classList.toggle('is-dragover', on);
				titlePrefix.textContent = on ? '松开鼠标即可添加软件包' : '将 .ipk 软件包拖到此处，或 ';
				titleLink.style.display = on ? 'none' : '';
				summarySub.textContent = on ? '松开鼠标即可追加到安装列表' : '点击或继续拖入可追加更多 .ipk 软件包';
			}

			function render() {
				const count = pending.length;
				const totalBytes = pending.reduce((sum, f) => sum + (f.size || 0), 0);
				zone.classList.toggle('has-file', count > 0);
				emptyWrap.style.display = count ? 'none' : '';
				summaryWrap.style.display = count ? 'flex' : 'none';
				if (count) summaryTitle.textContent = `已选择 ${count} 个软件包 · 共 ${fmtSize(totalBytes)}`;

				errEl.textContent = errorText;
				errEl.style.display = errorText ? '' : 'none';

				list.replaceChildren();
				list.style.display = count ? '' : 'none';
				pending.forEach((file, idx) => list.appendChild(h('li', 'mf-pkg-item', [
					h('span', 'mf-pkg-item-ico', [makeSvg(ICONS.package, 'mf-pkg-svg')]),
					h('span', 'mf-pkg-item-meta', [
						h('span', { class: 'mf-pkg-item-name', title: file.name }, file.name),
						h('span', 'mf-pkg-item-size', fmtSize(file.size))
					]),
					h('button', {
						type: 'button', class: 'mf-pkg-item-rm', 'aria-label': `移除 ${file.name}`, title: '移除',
						click: ev => { stopEv(ev); pending.splice(idx, 1); if (!pending.length) errorText = ''; render(); }
					}, '✕')
				])));

				submit.disabled = !count;
				submit.textContent = count ? `上传并安装 (${count})` : '上传并安装';
			}

			function addFiles(fileList) {
				const incoming = Array.from(fileList || []);
				if (!incoming.length) return;
				const invalid = [];
				incoming.forEach(file => {
					if (!file || !/\.ipk$/i.test(file.name || '') || !file.size) {
						if (file?.name) invalid.push(file.name);
						return;
					}
					const idx = pending.findIndex(item => item.name === file.name);
					if (idx !== -1) pending[idx] = file;
					else pending.push(file);
				});
				errorText = invalid.length
					? `仅支持非空 .ipk 文件，已忽略：${invalid.slice(0, 3).join('、')}${invalid.length > 3 ? ` 等 ${invalid.length} 个文件` : ''}`
					: '';
				render();
			}

			input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
			zone.addEventListener('click', ev => {
				if (ev.target && (clearAllBtn.contains(ev.target) || addMoreBtn.contains(ev.target))) return;
				ev.preventDefault();
				input.click();
			});
			zone.addEventListener('keydown', ev => {
				if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); input.click(); }
			});
			zone.addEventListener('dragenter', ev => { stopEv(ev); dragDepth.enter(); setDragActive(true); });
			zone.addEventListener('dragover', ev => {
				stopEv(ev);
				if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
				if (!zone.classList.contains('is-dragover')) setDragActive(true);
			});
			zone.addEventListener('dragleave', ev => { stopEv(ev); if (dragDepth.leave() === 0) setDragActive(false); });
			zone.addEventListener('drop', ev => {
				stopEv(ev); dragDepth.reset(); setDragActive(false);
				if (ev.dataTransfer?.files?.length) addFiles(ev.dataTransfer.files);
			});

			zone._mfAssignFiles = addFiles;
			zone._mfSetDrag = setDragActive;

			const modal = ui.showModal('上传软件包', [
				h('p', 'mf-upload-desc', '请选择或拖入一个或多个来自可信来源的 .ipk 软件包。'),
				input, zone, list,
				h('div', 'right', [dismissBtn('取消'), submit])
			], MODAL_CLS);

			const dialogEl = modal?.classList ? modal : zone.closest?.('.modal');
			bindDropSurface(dialogEl, '.mf-pkg-dropzone');
			bindDropSurface(dialogEl?.closest?.('#modal_overlay'), '.modal .mf-pkg-dropzone');

			render();
			zone.focus();
		}

		return openPicker;
	}).catch(error => {
		console.warn('MaoFan package upload unavailable', error);
		return null;
	}).then(open => (picker = open));

	const normalizeLabel = label => label.trim().replace(/\s*(?:…|\.{3})$/, '').toLowerCase();

	// ImmortalWrt 21.02 does not assign an action identifier to this button.
	let uploadNames = ['Upload Package…', 'Upload Package...', 'Upload Package'];
	if (typeof window._ === 'function') uploadNames = uploadNames.concat(uploadNames.map(l => window._(l)));
	const uploadLabels = uploadNames.concat('上传软件包').map(normalizeLabel);

	observeLuciContainers(container => {
		if (container.id !== 'maincontent' || container._mfPackageUploadMounted) return;
		container._mfPackageUploadMounted = true;
		container.addEventListener('click', ev => {
			const button = ev.target.closest('.controls :is(button, .btn, [role="button"])');
			if (picker === null || !button || button.matches(':disabled, [disabled], [aria-disabled="true"]')) return;
			if (button.getAttribute('data-command') !== 'upload' && !uploadLabels.includes(normalizeLabel(button.textContent))) return;
			ev.preventDefault();
			ev.stopImmediatePropagation();
			if (picker) { picker(); return; }
			ready.then(open => { if (button.isConnected) open ? open() : button.click(); });
		}, true);
	});
}

if (typeof window !== 'undefined' && typeof window.__mfThemeRuntime?.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('package-upload', mountThemePackageUpload);
