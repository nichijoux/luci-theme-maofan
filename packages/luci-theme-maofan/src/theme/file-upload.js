function mountThemeFileUploads(observeLuciContainers, createSvgEl) {
	/* Drag-and-Drop File Upload Enhancer (.mf-dropzone) for LuCI modals & inline file inputs */
	const SVG_ATTRS = { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-dz-svg' };

	function matchesAcceptRule(file, acceptStr) {
		const rules = String(acceptStr || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
		if (!rules.length) return true;
		const name = (file.name || '').toLowerCase(), type = (file.type || '').toLowerCase();
		return rules.some(r => r === '*' || r === '*/*' || (r[0] === '.' ? name.endsWith(r) : r.endsWith('/*') ? type.startsWith(r.slice(0, -1)) : type === r));
	}

	function bindDropSurface(surface, flag, selector, stopOnDrop) {
		if (!surface || surface[flag]) return;
		surface[flag] = true;
		const activeZone = () => {
			const dz = surface.querySelector(selector);
			return dz && dz.style.display !== 'none' && !dz.classList.contains('is-disabled') ? dz : null;
		};
		surface.addEventListener('dragover', ev => {
			const dz = activeZone();
			if (!dz) return;
			ev.preventDefault();
			if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
			dz._mfSetDrag?.(true);
		});
		surface.addEventListener('dragleave', ev => {
			if (!surface.contains(ev.relatedTarget)) surface.querySelector(selector)?._mfSetDrag?.(false);
		});
		surface.addEventListener('drop', ev => {
			const dz = activeZone();
			if (!dz) return;
			ev.preventDefault();
			if (stopOnDrop) ev.stopPropagation();
			dz._mfSetDrag?.(false);
			if (ev.dataTransfer?.files?.length) dz._mfAssignFiles?.(ev.dataTransfer.files);
		});
	}

	const emitInputChange = input => {
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new Event('change', { bubbles: true }));
	};

	function enhanceFileInput(input) {
		if (!input || input.tagName !== 'INPUT' || input.type !== 'file' || input._mfDropzone || input.dataset.mfNative === 'true' || !input.parentNode) return;

		const titlePrefix = mfEl('span', 'mf-dz-title-prefix', '将文件拖到此处，或 ');
		const titleLink = mfEl('span', 'mf-dz-link', '点击选择文件');
		const subEl = mfEl('div', 'mf-dz-sub');
		const emptyWrap = mfEl('div', 'mf-dz-empty', null, null, [
			mfEl('div', 'mf-dz-ico-box', null, null, [createSvgIcon(THEME_ICON_PATHS.upload, SVG_ATTRS)]),
			mfEl('div', 'mf-dz-title', null, null, [titlePrefix, titleLink]),
			subEl
		]);
		const fileNameEl = mfEl('div', 'mf-dz-file-name'), fileSizeEl = mfEl('div', 'mf-dz-file-size');
		const replaceBtn = mfEl('button', 'mf-dz-act-btn', '更换', { type: 'button' });
		const clearBtn = mfEl('button', 'mf-dz-act-btn is-clear', '✕', { type: 'button', 'aria-label': '清除已选文件', title: '清除已选文件' });
		const selWrap = mfEl('div', 'mf-dz-selected', null, null, [
			mfEl('div', 'mf-dz-file-ico', null, null, [createSvgIcon(THEME_ICON_PATHS.document, SVG_ATTRS)]),
			mfEl('div', 'mf-dz-file-meta', null, null, [fileNameEl, fileSizeEl]),
			mfEl('div', 'mf-dz-actions', null, null, [replaceBtn, clearBtn])
		]);
		selWrap.style.display = 'none';
		const errEl = mfEl('div', 'mf-dz-error');
		errEl.style.display = 'none';
		const zone = mfEl('div', 'mf-dropzone', null, { role: 'button', tabindex: '0', 'aria-label': '拖拽文件到此处，或点击选择文件' }, [emptyWrap, selWrap, errEl]);

		input._mfDropzone = zone;
		input.classList.add('mf-native-file-hidden');
		input.tabIndex = -1;
		input.setAttribute('aria-hidden', 'true');

		const modal = input.closest('.modal');
		const isLuciModal = !!(modal && !input.closest('.cbi-value, .cbi-section'));
		let placed = false;
		if (isLuciModal) {
			modal.classList.add('mf-upload-modal');
			zone.classList.add('mf-upload-dropzone');
			let row = input.parentNode;
			while (row?.parentNode && row.parentNode !== modal) row = row.parentNode;
			if (row?.parentNode === modal) {
				const rowBtns = row.querySelectorAll('button, .btn');
				if (input.parentNode !== row && input.parentNode.parentNode === row && row.children.length >= 2) {
					modal.insertBefore(zone, row);
					input.parentNode.classList.add('mf-upload-native-browse-hide');
					row.classList.add('mf-upload-footer');
					placed = true;
				} else if (input.parentNode === row && rowBtns.length >= 2) {
					modal.insertBefore(zone, row);
					if (input.nextElementSibling?.tagName === 'BUTTON' && rowBtns.length >= 3)
						input.nextElementSibling.classList.add('mf-upload-native-browse-hide');
					row.classList.add('mf-upload-footer');
					placed = true;
				}
			}
		}
		if (!placed) input.parentNode.insertBefore(zone, input.nextSibling);

		const showError = msg => { errEl.textContent = msg || ''; errEl.style.display = msg ? '' : 'none'; };

		function syncState() {
			const hidden = !isLuciModal && (input.hidden || input.style.display === 'none' || input.classList.contains('hidden'));
			zone.style.display = hidden ? 'none' : '';
			zone.classList.toggle('is-disabled', !!input.disabled);
			zone.setAttribute('tabindex', input.disabled ? '-1' : '0');
			const accept = (input.getAttribute('accept') || '').trim();
			subEl.textContent = accept ? `支持格式：${accept}` : (input.multiple ? '支持多文件拖拽或点击浏览' : '支持直接拖拽文件或点击浏览');

			const files = input.files;
			if (files?.length > 0) {
				zone.classList.add('has-file');
				emptyWrap.style.display = 'none'; selWrap.style.display = 'flex';
				let totalBytes = 0;
				const names = [];
				for (const f of files) { totalBytes += f.size || 0; names.push(f.name); }
				fileNameEl.textContent = files.length === 1 ? files[0].name : `${files[0].name} 等 ${files.length} 个文件`;
				fileNameEl.title = names.join('\n');
				fileSizeEl.textContent = `${files.length > 1 ? `共 ${files.length} 个文件 · ` : ''}${formatFileSize(totalBytes)} · 支持再次拖入替换`;
				showError('');
			} else {
				zone.classList.remove('has-file');
				emptyWrap.style.display = ''; selWrap.style.display = 'none';
			}
		}

		function assignDroppedFiles(fileList) {
			if (input.disabled || !fileList?.length) return;
			const accept = input.getAttribute('accept') || '', valid = [];
			for (const f of fileList) {
				if (matchesAcceptRule(f, accept)) { valid.push(f); if (!input.multiple) break; }
			}
			if (!valid.length) { showError(`文件格式不匹配，仅支持：${accept}`); return; }
			showError('');
			try {
				const dt = new DataTransfer();
				valid.forEach(f => dt.items.add(f));
				input.files = dt.files;
				emitInputChange(input);
				syncState();
			} catch { showError('当前浏览器不支持直接拖放赋值，请点击选择文件'); }
		}

		const dragDepth = createDragDepth();
		const setDragActive = active => {
			zone.classList.toggle('is-dragover', active);
			titlePrefix.textContent = active ? '松开鼠标即可添加文件' : '将文件拖到此处，或 ';
			titleLink.style.display = active ? 'none' : '';
		};

		zone.addEventListener('click', ev => {
			if (!input.disabled && !(ev.target && (ev.target === clearBtn || clearBtn.contains(ev.target)))) { ev.preventDefault(); input.click(); }
		});
		zone.addEventListener('keydown', ev => {
			if (!input.disabled && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); input.click(); }
		});
		replaceBtn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); if (!input.disabled) input.click(); });
		clearBtn.addEventListener('click', ev => {
			ev.preventDefault(); ev.stopPropagation();
			if (input.disabled) return;
			input.value = '';
			try { input.files = new DataTransfer().files; } catch {}
			emitInputChange(input); showError(''); syncState();
		});
		zone.addEventListener('dragenter', ev => {
			if (input.disabled) return;
			ev.preventDefault(); ev.stopPropagation(); dragDepth.enter(); setDragActive(true);
		});
		zone.addEventListener('dragover', ev => {
			if (input.disabled) return;
			ev.preventDefault(); ev.stopPropagation();
			if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
			if (!zone.classList.contains('is-dragover')) setDragActive(true);
		});
		zone.addEventListener('dragleave', ev => { ev.preventDefault(); ev.stopPropagation(); if (dragDepth.leave() === 0) setDragActive(false); });
		zone.addEventListener('drop', ev => {
			ev.preventDefault(); ev.stopPropagation(); dragDepth.reset(); setDragActive(false);
			if (ev.dataTransfer?.files?.length) assignDroppedFiles(ev.dataTransfer.files);
		});

		zone._mfAssignFiles = assignDroppedFiles;
		zone._mfSetDrag = setDragActive;
		bindDropSurface(modal, '_mfModalDropBound', '.mf-dropzone', true);
		bindDropSurface(modal?.closest('#modal_overlay'), '_mfUploadOverlayBound', '.modal .mf-dropzone', false);

		input.addEventListener('change', syncState);
		input.form?.addEventListener('reset', () => setTimeout(syncState, 0));
		if (typeof MutationObserver === 'function') {
			new MutationObserver(syncState).observe(input, { attributes: true, attributeFilter: ['disabled', 'hidden', 'style', 'class', 'accept', 'multiple'] });
		}
		syncState();
	}

	observeLuciContainers(c => {
		if (!c || c.nodeType !== 1) return;
		if (c.tagName === 'INPUT' && c.type === 'file') enhanceFileInput(c);
		else c.querySelectorAll('input[type="file"]').forEach(enhanceFileInput);
	});
}
