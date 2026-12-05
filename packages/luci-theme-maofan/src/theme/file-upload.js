function mountThemeFileUploads(observeLuciContainers, createSvgEl) {
	/* ============================================================================
	 * Drag-and-Drop File Upload Enhancer (.mf-dropzone)
	 * Upgrades LuCI ui.uploadFile() modals & inline <input type="file"> natively
	 * ============================================================================ */
	function formatFileSize(bytes) {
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

	function matchesAcceptRule(file, acceptStr) {
		if (!acceptStr || !String(acceptStr).trim())
			return true;
		var rules = String(acceptStr).split(',').map(function(s) { return s.trim().toLowerCase(); }).filter(Boolean);
		if (!rules.length)
			return true;
		var name = (file.name || '').toLowerCase();
		var type = (file.type || '').toLowerCase();
		return rules.some(function(rule) {
			if (rule === '*' || rule === '*/*')
				return true;
			if (rule.charAt(0) === '.')
				return name.endsWith(rule);
			if (rule.endsWith('/*'))
				return type.indexOf(rule.slice(0, -1)) === 0;
			return type === rule;
		});
	}

	function enhanceFileInput(input) {
		if (!input || input.tagName !== 'INPUT' || input.type !== 'file')
			return;
		if (input._mfDropzone || input.dataset.mfNative === 'true' || !input.parentNode)
			return;

		var zone = document.createElement('div');
		zone.className = 'mf-dropzone';
		zone.setAttribute('role', 'button');
		zone.setAttribute('tabindex', '0');
		zone.setAttribute('aria-label', '拖拽文件到此处，或点击选择文件');

		// Empty / prompt view
		var emptyWrap = document.createElement('div');
		emptyWrap.className = 'mf-dz-empty';

		var icoBox = document.createElement('div');
		icoBox.className = 'mf-dz-ico-box';
		var upSvg = createSvgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-dz-svg' });
		upSvg.appendChild(createSvgEl('path', { d: 'M12 16V5' }));
		upSvg.appendChild(createSvgEl('path', { d: 'M7.5 9.5L12 5l4.5 4.5' }));
		upSvg.appendChild(createSvgEl('path', { d: 'M4 16.5v2A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-2' }));
		icoBox.appendChild(upSvg);

		var titleEl = document.createElement('div');
		titleEl.className = 'mf-dz-title';
		var titlePrefix = document.createElement('span');
		titlePrefix.className = 'mf-dz-title-prefix';
		titlePrefix.textContent = '将文件拖到此处，或 ';
		var titleLink = document.createElement('span');
		titleLink.className = 'mf-dz-link';
		titleLink.textContent = '点击选择文件';
		titleEl.appendChild(titlePrefix);
		titleEl.appendChild(titleLink);

		var subEl = document.createElement('div');
		subEl.className = 'mf-dz-sub';

		emptyWrap.appendChild(icoBox);
		emptyWrap.appendChild(titleEl);
		emptyWrap.appendChild(subEl);

		// Selected file card view
		var selWrap = document.createElement('div');
		selWrap.className = 'mf-dz-selected';
		selWrap.style.display = 'none';

		var fileIcoBox = document.createElement('div');
		fileIcoBox.className = 'mf-dz-file-ico';
		var docSvg = createSvgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-dz-svg' });
		docSvg.appendChild(createSvgEl('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }));
		docSvg.appendChild(createSvgEl('path', { d: 'M14 3v5h5' }));
		docSvg.appendChild(createSvgEl('path', { d: 'M9 14l2 2 4-4' }));
		fileIcoBox.appendChild(docSvg);

		var fileMeta = document.createElement('div');
		fileMeta.className = 'mf-dz-file-meta';
		var fileNameEl = document.createElement('div');
		fileNameEl.className = 'mf-dz-file-name';
		var fileSizeEl = document.createElement('div');
		fileSizeEl.className = 'mf-dz-file-size';
		fileMeta.appendChild(fileNameEl);
		fileMeta.appendChild(fileSizeEl);

		var actions = document.createElement('div');
		actions.className = 'mf-dz-actions';
		var replaceBtn = document.createElement('button');
		replaceBtn.type = 'button';
		replaceBtn.className = 'mf-dz-act-btn';
		replaceBtn.textContent = '更换';
		var clearBtn = document.createElement('button');
		clearBtn.type = 'button';
		clearBtn.className = 'mf-dz-act-btn is-clear';
		clearBtn.setAttribute('aria-label', '清除已选文件');
		clearBtn.title = '清除已选文件';
		clearBtn.textContent = '✕';
		actions.appendChild(replaceBtn);
		actions.appendChild(clearBtn);

		selWrap.appendChild(fileIcoBox);
		selWrap.appendChild(fileMeta);
		selWrap.appendChild(actions);

		var errEl = document.createElement('div');
		errEl.className = 'mf-dz-error';
		errEl.style.display = 'none';

		zone.appendChild(emptyWrap);
		zone.appendChild(selWrap);
		zone.appendChild(errEl);

		input._mfDropzone = zone;
		input.classList.add('mf-native-file-hidden');
		input.tabIndex = -1;
		input.setAttribute('aria-hidden', 'true');

		var modal = input.closest('.modal');
		var isLuciUploadModal = !!(modal && !input.closest('.cbi-value, .cbi-section'));
		if (isLuciUploadModal) {
			modal.classList.add('mf-upload-modal');
			zone.classList.add('mf-upload-dropzone');
			var rowContainer = input.parentNode;
			while (rowContainer && rowContainer.parentNode && rowContainer.parentNode !== modal)
				rowContainer = rowContainer.parentNode;

			if (rowContainer && rowContainer.parentNode === modal) {
				var rowBtns = rowContainer.querySelectorAll('button, .btn');
				if (input.parentNode !== rowContainer && input.parentNode.parentNode === rowContainer && rowContainer.children.length >= 2) {
					// Stock LuCI ui.uploadFile() layout: <div style="display:flex"><div class="left"><input><button Browse></div><div class="right"><Cancel><Upload></div></div>
					modal.insertBefore(zone, rowContainer);
					input.parentNode.classList.add('mf-upload-native-browse-hide');
					rowContainer.classList.add('mf-upload-footer');
				} else if (input.parentNode === rowContainer && rowBtns.length >= 2) {
					// Flat button-row layout: [input, Browse, Cancel, Upload]
					modal.insertBefore(zone, rowContainer);
					var nextEl = input.nextElementSibling;
					if (nextEl && nextEl.tagName === 'BUTTON' && rowBtns.length >= 3)
						nextEl.classList.add('mf-upload-native-browse-hide');
					rowContainer.classList.add('mf-upload-footer');
				} else {
					input.parentNode.insertBefore(zone, input.nextSibling);
				}
			} else {
				input.parentNode.insertBefore(zone, input.nextSibling);
			}
		} else {
			input.parentNode.insertBefore(zone, input.nextSibling);
		}

		function showError(msg) {
			if (!msg) {
				errEl.style.display = 'none';
				errEl.textContent = '';
				return;
			}
			errEl.textContent = msg;
			errEl.style.display = '';
		}

		function syncState() {
			var hidden = isLuciUploadModal
				? false
				: (input.hidden || input.style.display === 'none' || input.classList.contains('hidden'));
			zone.style.display = hidden ? 'none' : '';
			zone.classList.toggle('is-disabled', !!input.disabled);
			zone.setAttribute('tabindex', input.disabled ? '-1' : '0');

			var accept = (input.getAttribute('accept') || '').trim();
			var subParts = [];
			if (accept)
				subParts.push('支持格式：' + accept);
			else
				subParts.push(input.multiple ? '支持多文件拖拽或点击浏览' : '支持直接拖拽文件或点击浏览');
			subEl.textContent = subParts.join(' · ');

			var files = input.files;
			if (files && files.length > 0) {
				zone.classList.add('has-file');
				emptyWrap.style.display = 'none';
				selWrap.style.display = 'flex';
				var totalBytes = 0;
				var names = [];
				for (var i = 0; i < files.length; i++) {
					totalBytes += files[i].size || 0;
					names.push(files[i].name);
				}
				var displayName = files.length === 1
					? files[0].name
					: (files[0].name + ' 等 ' + files.length + ' 个文件');
				fileNameEl.textContent = displayName;
				fileNameEl.title = names.join('\n');
				fileSizeEl.textContent = (files.length > 1 ? ('共 ' + files.length + ' 个文件 · ') : '') + formatFileSize(totalBytes) + ' · 支持再次拖入替换';
				showError('');
			} else {
				zone.classList.remove('has-file');
				emptyWrap.style.display = '';
				selWrap.style.display = 'none';
			}
		}

		function assignDroppedFiles(fileList) {
			if (input.disabled || !fileList || !fileList.length)
				return;
			var accept = input.getAttribute('accept') || '';
			var valid = [];
			for (var i = 0; i < fileList.length; i++) {
				if (matchesAcceptRule(fileList[i], accept)) {
					valid.push(fileList[i]);
					if (!input.multiple)
						break;
				}
			}
			if (!valid.length) {
				showError('文件格式不匹配，仅支持：' + accept);
				return;
			}
			showError('');
			try {
				var dt = new DataTransfer();
				valid.forEach(function(f) { dt.items.add(f); });
				input.files = dt.files;
				input.dispatchEvent(new Event('input', { bubbles: true }));
				input.dispatchEvent(new Event('change', { bubbles: true }));
				syncState();
			} catch (e) {
				showError('当前浏览器不支持直接拖放赋值，请点击选择文件');
			}
		}

		var dragDepth = 0;
		function setDragActive(active) {
			zone.classList.toggle('is-dragover', active);
			if (active) {
				titlePrefix.textContent = '松开鼠标即可添加文件';
				titleLink.style.display = 'none';
			} else {
				titlePrefix.textContent = '将文件拖到此处，或 ';
				titleLink.style.display = '';
			}
		}

		zone.addEventListener('click', function(ev) {
			if (input.disabled)
				return;
			if (ev.target && (ev.target === clearBtn || clearBtn.contains(ev.target)))
				return;
			ev.preventDefault();
			input.click();
		});

		zone.addEventListener('keydown', function(ev) {
			if (input.disabled)
				return;
			if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				input.click();
			}
		});

		replaceBtn.addEventListener('click', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (!input.disabled)
				input.click();
		});

		clearBtn.addEventListener('click', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (input.disabled)
				return;
			input.value = '';
			try {
				input.files = new DataTransfer().files;
			} catch (e) {}
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
			showError('');
			syncState();
		});

		zone.addEventListener('dragenter', function(ev) {
			if (input.disabled)
				return;
			ev.preventDefault();
			ev.stopPropagation();
			dragDepth++;
			setDragActive(true);
		});

		zone.addEventListener('dragover', function(ev) {
			if (input.disabled)
				return;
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
				assignDroppedFiles(ev.dataTransfer.files);
		});

		zone._mfAssignFiles = assignDroppedFiles;
		zone._mfSetDrag = setDragActive;

		// If inside a LuCI modal, allow dropping anywhere onto the modal dialog or backdrop overlay cleanly
		if (modal && !modal._mfModalDropBound) {
			modal._mfModalDropBound = true;
			modal.addEventListener('dragover', function(ev) {
				var dz = modal.querySelector('.mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (ev.dataTransfer)
					ev.dataTransfer.dropEffect = 'copy';
				if (dz._mfSetDrag)
					dz._mfSetDrag(true);
			});
			modal.addEventListener('dragleave', function(ev) {
				if (!modal.contains(ev.relatedTarget)) {
					var dz = modal.querySelector('.mf-dropzone');
					if (dz && dz._mfSetDrag)
						dz._mfSetDrag(false);
				}
			});
			modal.addEventListener('drop', function(ev) {
				var dz = modal.querySelector('.mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (dz._mfSetDrag)
					dz._mfSetDrag(false);
				if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length && dz._mfAssignFiles)
					dz._mfAssignFiles(ev.dataTransfer.files);
			});
		}

		var overlay = modal ? modal.closest('#modal_overlay') : null;
		if (overlay && !overlay._mfUploadOverlayBound) {
			overlay._mfUploadOverlayBound = true;
			overlay.addEventListener('dragover', function(ev) {
				var dz = overlay.querySelector('.modal .mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (ev.dataTransfer)
					ev.dataTransfer.dropEffect = 'copy';
				if (dz._mfSetDrag)
					dz._mfSetDrag(true);
			});
			overlay.addEventListener('dragleave', function(ev) {
				if (!overlay.contains(ev.relatedTarget)) {
					var dz = overlay.querySelector('.modal .mf-dropzone');
					if (dz && dz._mfSetDrag)
						dz._mfSetDrag(false);
				}
			});
			overlay.addEventListener('drop', function(ev) {
				var dz = overlay.querySelector('.modal .mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (dz._mfSetDrag)
					dz._mfSetDrag(false);
				if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length && dz._mfAssignFiles)
					dz._mfAssignFiles(ev.dataTransfer.files);
			});
		}

		input.addEventListener('change', syncState);
		if (input.form)
			input.form.addEventListener('reset', function() { setTimeout(syncState, 0); });

		if (typeof MutationObserver === 'function') {
			new MutationObserver(syncState).observe(input, {
				attributes: true,
				attributeFilter: ['disabled', 'hidden', 'style', 'class', 'accept', 'multiple']
			});
		}

		syncState();
	}

	function enhanceFileInputsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.tagName === 'INPUT' && container.type === 'file') {
			enhanceFileInput(container);
			return;
		}
		var list = container.querySelectorAll('input[type="file"]');
		for (var i = 0; i < list.length; i++)
			enhanceFileInput(list[i]);
	}

	function initFileDropzones() {
		observeLuciContainers(function(target) {
			enhanceFileInputsIn(target);
			if (typeof MutationObserver === 'function') {
				new MutationObserver(function(mutations) {
					for (var i = 0; i < mutations.length; i++) {
						var mut = mutations[i];
						if (mut.addedNodes && mut.addedNodes.length) {
							for (var j = 0; j < mut.addedNodes.length; j++) {
								var n = mut.addedNodes[j];
								if (n && n.nodeType === 1 && !n.classList.contains('mf-dropzone'))
									enhanceFileInputsIn(n);
							}
						}
					}
				}).observe(target, { childList: true, subtree: true });
			}
		});
	}

	initFileDropzones();
}
