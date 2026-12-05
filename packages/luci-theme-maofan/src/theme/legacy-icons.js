function mountThemeLegacyIcons(observeLuciContainers, createSvgEl) {
	/* ============================================================================
	 * Legacy LuCI Bitmap Icon Modernizer (Zero package conflict, Light/Dark aware)
	 * Replaces stock 21.02 /icons/*.png & /cbi/*.gif with crisp MaoFan vector SVGs
	 * ============================================================================ */
	function buildSignalSvg(bars, tone) {
		var svg = createSvgEl('svg', {
			viewBox: '0 0 20 16',
			'aria-hidden': 'true',
			'class': 'mf-luci-svg mf-luci-sig tone-' + tone
		});
		var heights = [4, 7.5, 11, 14.5];
		heights.forEach(function(h, idx) {
			svg.appendChild(createSvgEl('rect', {
				x: (1 + idx * 4.9).toFixed(1),
				y: (15.2 - h).toFixed(1),
				width: '3.4',
				height: h.toFixed(1),
				rx: '1.1',
				'class': idx < bars ? 'is-on' : 'is-off'
			}));
		});
		return svg;
	}

	function buildLineSvg(spec) {
		var cls = 'mf-luci-svg tone-' + (spec.tone || 'muted');
		if (spec.spin)
			cls += ' mf-luci-spin';
		var svg = createSvgEl('svg', {
			viewBox: '0 0 24 24',
			'aria-hidden': 'true',
			'class': cls
		});
		if (spec.circles) {
			spec.circles.forEach(function(c) {
				svg.appendChild(createSvgEl('circle', c));
			});
		}
		if (spec.paths) {
			spec.paths.forEach(function(d) {
				svg.appendChild(createSvgEl('path', { d: d }));
			});
		}
		return svg;
	}

	function resolveLegacyIcon(src, img) {
		if (!src)
			return null;
		var m = String(src).match(/(?:^|\/)(icons|cbi)\/([^/?#]+)\.(png|gif|svg)(?:[?#].*)?$/i);
		if (!m)
			return null;
		var dir = m[1].toLowerCase();
		var raw = m[2].toLowerCase();

		if (dir === 'icons') {
			if (raw === 'signal-75-100')
				return { kind: 'signal', bars: 4, tone: 'ok', badge: 'signal' };
			if (raw === 'signal-50-75')
				return { kind: 'signal', bars: 3, tone: 'ok', badge: 'signal' };
			if (raw === 'signal-25-50')
				return { kind: 'signal', bars: 2, tone: 'warn', badge: 'signal' };
			if (raw === 'signal-0-25')
				return { kind: 'signal', bars: 1, tone: 'danger', badge: 'signal' };
			if (raw === 'signal-0')
				return { kind: 'signal', bars: 0, tone: 'danger', badge: 'signal' };
			if (raw === 'signal-none')
				return { kind: 'signal', bars: 0, tone: 'muted', badge: 'signal' };

			var disabled = /(?:_disabled|_down)$/.test(raw);
			var big = /_big(?:_disabled|_down)?$/.test(raw);
			var base = raw.replace(/(?:_disabled|_down|_up)$/, '').replace(/_big$/, '');

			if (base === 'wifi') {
				return {
					kind: 'line',
					badge: 'wifi',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: disabled
						? ['M2.5 8.8a14.5 14.5 0 0 1 19 0', 'M6 12.6a9.5 9.5 0 0 1 12 0', 'M9.5 16.3a4.8 4.8 0 0 1 5 0', 'M3 3l18 18']
						: ['M2.5 8.8a14.5 14.5 0 0 1 19 0', 'M6 12.6a9.5 9.5 0 0 1 12 0', 'M9.5 16.3a4.8 4.8 0 0 1 5 0'],
					circles: [{ cx: 12, cy: 19.6, r: 1.25, fill: 'currentColor', stroke: 'none' }]
				};
			}
			if (base === 'ethernet' || base === 'port') {
				var isPortUp = raw === 'port_up' || raw === 'ethernet_up';
				return {
					kind: 'line',
					badge: 'net',
					tone: isPortUp ? 'ok' : (disabled ? 'muted' : 'info'),
					disabled: disabled,
					large: big,
					paths: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10.5a1.5 1.5 0 0 1-1.5 1.5H15l-1 2.2h-4L9 17.5H5.5A1.5 1.5 0 0 1 4 16z', 'M8.5 4v4', 'M12 4v4', 'M15.5 4v4']
				};
			}
			if (base === 'switch_vlan') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M3 6.5A2 2 0 0 1 5 4.5h14a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M7 9.25h.01', 'M10.35 9.25h.01', 'M13.65 9.25h.01', 'M17 9.25h.01', 'M7.5 14v2.5a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2V14', 'M12 18.5V21']
				};
			}
			if (base === 'bridge' || base === 'bond' || base === 'bonding' || base === 'batadv') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M9 3h6v5H9z', 'M3 16h6v5H3z', 'M15 16h6v5h-6z', 'M12 8v4', 'M6 16v-4h12v4']
				};
			}
			if (base === 'vlan' || base === '8021q' || base === '8021ad' || base === 'macvlan' || base === 'ipvlan' || base === 'veth' || base === 'vrf') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M12 3L3 8l9 5 9-5-9-5z', 'M3 12.5l9 5 9-5', 'M3 17l9 5 9-5']
				};
			}
			if (base === 'switch') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M7 12h.01', 'M10.5 12h.01', 'M14 12h.01', 'M17.5 12h.01']
				};
			}
			if (base === 'tunnel' || base === 'wireguard' || base === 'wg' || base === 'openvpn' || base === 'gre' || base === 'gretap' || base === 'ipip' || base === 'sit' || base === '6in4' || base === '6to4' || base === '6rd' || base === 'dslite' || base === 'l2tp' || base === 'pptp' || base === 'xfrm' || base === 'ipsec' || base === 'vxlan' || base === 'tun' || base === 'tap' || base === 'zerotier' || base === 'tailscale') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z', 'M9 12l2 2 4-4']
				};
			}
			if (base === 'alias' || base === 'loopback' || base === 'lo' || base === 'dummy') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M10 13a4.5 4.5 0 0 0 6.4 0l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4L11 5.6', 'M14 11a4.5 4.5 0 0 0-6.4 0L5 13.6a4.5 4.5 0 0 0 6.4 6.4L13 18.4']
				};
			}
			if (base === 'cellular' || base === 'mobile' || base === 'modem' || base === 'wwan' || base === 'qmi' || base === 'ncm' || base === 'mbim' || base === '3g' || base === '4g' || base === '5g' || base === 'lte' || base === 'usb') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M12 12v9', 'M8 21h8', 'M8.5 8.5a5 5 0 0 0 0 7', 'M15.5 8.5a5 5 0 0 1 0 7', 'M5.5 5.5a9.5 9.5 0 0 0 0 13', 'M18.5 5.5a9.5 9.5 0 0 1 0 13'],
					circles: [{ cx: 12, cy: 11, r: 1.4, fill: 'currentColor', stroke: 'none' }]
				};
			}
			if (base === 'ppp' || base === 'pppoe' || base === 'dhcp' || base === 'dhcpv6' || base === 'static' || base === 'wan' || base === 'lan' || base === 'unknown') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : (base === 'unknown' ? 'muted' : 'info'),
					disabled: disabled,
					large: big,
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M3 12h18', 'M12 3a13.5 13.5 0 0 1 0 18', 'M12 3a13.5 13.5 0 0 0 0 18']
				};
			}
			if (raw === 'loading' || raw === 'spinner') {
				return {
					kind: 'line',
					tone: 'info',
					spin: true,
					circles: [{ cx: 12, cy: 12, r: 9, opacity: '0.24' }],
					paths: ['M12 3a9 9 0 0 1 9 9']
				};
			}
			if (raw === 'help') {
				return {
					kind: 'line',
					tone: 'muted',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6', 'M12 17.5h.01']
				};
			}
			if (raw === 'info') {
				return {
					kind: 'line',
					tone: 'info',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M12 16v-4', 'M12 8h.01']
				};
			}
			if (raw === 'warning') {
				return {
					kind: 'line',
					tone: 'warn',
					paths: ['M12 3L2.5 19.5h19L12 3z', 'M12 9.5v4.5', 'M12 17h.01']
				};
			}
			if (raw === 'error') {
				return {
					kind: 'line',
					tone: 'danger',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M15 9l-6 6', 'M9 9l6 6']
				};
			}
			if (raw === 'ok' || raw === 'check') {
				return {
					kind: 'line',
					tone: 'ok',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M8.5 12.5l2.3 2.3 4.7-5']
				};
			}
			if (img && img.closest && img.closest('.ifacebadge, .ifacebox-body')) {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10.5a1.5 1.5 0 0 1-1.5 1.5H15l-1 2.2h-4L9 17.5H5.5A1.5 1.5 0 0 1 4 16z', 'M8.5 4v4', 'M12 4v4', 'M15.5 4v4']
				};
			}
		}

		if (dir === 'cbi') {
			if (raw === 'help') {
				return {
					kind: 'line',
					tone: 'muted',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6', 'M12 17.5h.01']
				};
			}
			if (raw === 'add' || raw === 'fieldadd')
				return { kind: 'line', tone: 'info', paths: ['M12 5v14', 'M5 12h14'] };
			if (raw === 'remove' || raw === 'delete')
				return { kind: 'line', tone: 'danger', paths: ['M6 6l12 12', 'M18 6L6 18'] };
			if (raw === 'edit')
				return { kind: 'line', tone: 'info', paths: ['M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z', 'M13.5 6.5l4 4'] };
			if (raw === 'up')
				return { kind: 'line', tone: 'muted', paths: ['M12 19V5', 'M6 11l6-6 6 6'] };
			if (raw === 'down')
				return { kind: 'line', tone: 'muted', paths: ['M12 5v14', 'M6 13l6 6 6-6'] };
			if (raw === 'reload' || raw === 'reset')
				return { kind: 'line', tone: 'info', paths: ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'] };
			if (raw === 'apply' || raw === 'save')
				return { kind: 'line', tone: 'ok', paths: ['M5 13l4 4L19 7'] };
			if (raw === 'find')
				return { kind: 'line', tone: 'info', paths: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4.2-4.2'] };
			if (raw === 'download')
				return { kind: 'line', tone: 'info', paths: ['M12 3v12', 'M7 10l5 5 5-5', 'M5 20h14'] };
			if (raw === 'upload')
				return { kind: 'line', tone: 'info', paths: ['M12 16V4', 'M7 9l5-5 5 5', 'M5 20h14'] };
			if (raw === 'link')
				return { kind: 'line', tone: 'info', paths: ['M10 13a4.5 4.5 0 0 0 6.4 0l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4L11 5.6', 'M14 11a4.5 4.5 0 0 0-6.4 0L5 13.6a4.5 4.5 0 0 0 6.4 6.4L13 18.4'] };
			if (raw === 'arrow')
				return { kind: 'line', tone: 'muted', paths: ['M5 12h14', 'M13 6l6 6-6 6'] };
			if (raw === 'folder')
				return { kind: 'line', tone: 'info', paths: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'] };
			if (raw === 'file')
				return { kind: 'line', tone: 'muted', paths: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'] };
			if (raw === 'key')
				return { kind: 'line', tone: 'warn', circles: [{ cx: 8, cy: 15, r: 4 }], paths: ['M11 12l9-9', 'M17 6l2.5 2.5', 'M14.5 8.5l2 2'] };
			if (raw === 'user')
				return { kind: 'line', tone: 'muted', circles: [{ cx: 12, cy: 8, r: 4 }], paths: ['M4.5 20a7.5 7.5 0 0 1 15 0'] };
			if (raw === 'network')
				return { kind: 'line', tone: 'info', circles: [{ cx: 12, cy: 12, r: 9 }], paths: ['M3 12h18', 'M12 3a13.5 13.5 0 0 1 0 18', 'M12 3a13.5 13.5 0 0 0 0 18'] };
		}

		return null;
	}

	function upgradeLegacyImg(img) {
		if (!img || img.tagName !== 'IMG')
			return;
		var src = img.getAttribute('src') || '';
		var spec = resolveLegacyIcon(src, img);
		var existing = img._mfIconNode;

		if (!spec) {
			if (existing && existing.parentNode)
				existing.parentNode.removeChild(existing);
			img._mfIconNode = null;
			img.classList.remove('mf-legacy-icon-hidden');
			delete img.dataset.mfIconSrc;
			return;
		}

		if (img.dataset.mfIconSrc === src && existing && existing.parentNode === img.parentNode)
			return;

		var wrap = existing && existing.parentNode === img.parentNode ? existing : document.createElement('span');
		var wrapCls = 'mf-luci-ico tone-' + (spec.tone || 'muted');
		if (spec.large)
			wrapCls += ' is-lg';
		if (spec.kind === 'signal')
			wrapCls += ' is-sig';
		wrap.className = wrapCls;
		var tip = img.getAttribute('title') || img.getAttribute('alt') || '';
		if (tip)
			wrap.setAttribute('title', tip);
		else
			wrap.removeAttribute('title');

		var svg = spec.kind === 'signal' ? buildSignalSvg(spec.bars, spec.tone) : buildLineSvg(spec);
		wrap.textContent = '';
		wrap.appendChild(svg);

		img.classList.add('mf-legacy-icon-hidden');
		img.dataset.mfIconSrc = src;
		img._mfIconNode = wrap;

		if (wrap.parentNode !== img.parentNode && img.parentNode)
			img.parentNode.insertBefore(wrap, img.nextSibling);

		var badge = img.closest('.ifacebadge');
		if (badge) {
			if (spec.badge)
				badge.setAttribute('data-mf-badge', spec.badge);
			if (spec.tone)
				badge.setAttribute('data-mf-tone', spec.tone);
			if (spec.disabled)
				badge.setAttribute('data-mf-disabled', 'true');
			else
				badge.removeAttribute('data-mf-disabled');
		}
	}

	function upgradeLegacyIconsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.tagName === 'IMG') {
			upgradeLegacyImg(container);
			return;
		}
		var imgs = container.querySelectorAll('img[src*="icons/"], img[src*="cbi/"]');
		for (var i = 0; i < imgs.length; i++)
			upgradeLegacyImg(imgs[i]);
	}

	function initLegacyIconModernizer() {
		observeLuciContainers(function(target) {
			upgradeLegacyIconsIn(target);
			if (typeof MutationObserver === 'function') {
				new MutationObserver(function(mutations) {
					for (var i = 0; i < mutations.length; i++) {
						var mut = mutations[i];
						if (mut.type === 'attributes' && mut.target && mut.target.tagName === 'IMG') {
							upgradeLegacyImg(mut.target);
						} else if (mut.addedNodes && mut.addedNodes.length) {
							for (var j = 0; j < mut.addedNodes.length; j++) {
								var n = mut.addedNodes[j];
								if (n && n.nodeType === 1 && !n.classList.contains('mf-luci-ico'))
									upgradeLegacyIconsIn(n);
							}
						}
					}
				}).observe(target, {
					childList: true,
					subtree: true,
					attributes: true,
					attributeFilter: ['src']
				});
			}
		});
	}

	initLegacyIconModernizer();
}
