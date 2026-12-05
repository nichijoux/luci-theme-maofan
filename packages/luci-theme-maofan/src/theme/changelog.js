function mountThemeChangelog() {
	var trigger = document.getElementById('mf-changelog-trigger');
	var dialog = document.getElementById('mf-changelog');
	if (!trigger || !dialog)
		return;

	trigger.addEventListener('click', function() {
		if (typeof dialog.showModal === 'function') {
			if (!dialog.open)
				dialog.showModal();
			return;
		}

		L.require('ui').then(function(ui) {
			ui.showModal(document.getElementById('mf-changelog-title').textContent, [
				dialog.querySelector('.mf-changelog-content').cloneNode(true),
				E('div', { 'class': 'right' },
					E('button', { 'type': 'button', 'class': 'btn', 'data-mf-modal-dismiss': '', 'click': function() {
						ui.hideModal();
						trigger.focus();
					} }, '关闭'))
			]);
		});
	});

	bindBackdropDismiss(dialog, dialog, function() {
		dialog.close();
	});
}
