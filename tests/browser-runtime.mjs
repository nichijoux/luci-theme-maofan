// Native Chrome/Chromium helper with explicit CSS viewport dimensions. Windows
// Chrome clamps --window-size below 500 CSS px, so mobile tests must use CDP.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function removeProfileDir(directory) {
	for (let attempt = 0; attempt < 20; attempt++) {
		try {
			await rm(directory, { recursive: true, force: true });
			return;
		} catch (error) {
			if (error?.code === 'ENOENT')
				return;
			if (!['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(error?.code))
				throw error;
			await new Promise(resolve => setTimeout(resolve, 100));
		}
	}
	try {
		await rm(directory, { recursive: true, force: true });
	} catch (error) {
		if (!['ENOTEMPTY', 'EBUSY', 'EPERM', 'ENOENT'].includes(error?.code))
			throw error;
	}
}

export async function connect(t, options = {}) {
	const profile = await mkdtemp(join(tmpdir(), 'maofan-browser-'));
	let session;
	t.after(async () => {
		try { await session?.close(); }
		finally { await removeProfileDir(profile); }
	});
	session = await openBrowser({ browser: process.env.MAOFAN_TEST_BROWSER, ...options, profile });
	return session;
}

export async function openBrowser({ browser, profile, width = 1280, height = 860, mobile = false, url }) {
	const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
		{ stdio: ['ignore', 'ignore', 'pipe'] });
	const exited = once(child, 'exit').catch(() => {});
	let errors = '', socket;
	try {
		const endpoint = await new Promise((resolve, reject) => {
			const timeout = setTimeout(() => reject(Error('Chrome startup timed out: ' + errors)), 10000);
			child.once('error', error => { clearTimeout(timeout); reject(error); });
			child.stderr.setEncoding('utf8');
			child.stderr.on('data', text => {
				errors += text;
				const match = errors.match(/DevTools listening on (ws:\/\/[^\s]+)/);
				if (match) { clearTimeout(timeout); resolve(match[1]); }
			});
			child.once('exit', code => { clearTimeout(timeout); reject(Error('Chrome exited ' + code + ': ' + errors)); });
		});
		socket = new WebSocket(endpoint);
		await once(socket, 'open');
		let next = 0;
		const pending = new Map();
		socket.addEventListener('close', () => {
			for (const request of pending.values()) {
				clearTimeout(request.timeout);
				request.reject(Error('Browser connection closed'));
			}
			pending.clear();
		});
		socket.addEventListener('message', event => {
			const message = JSON.parse(event.data);
			const request = pending.get(message.id);
			if (!request) return;
			pending.delete(message.id); clearTimeout(request.timeout);
			if (message.error) request.reject(Error(message.error.message));
			else request.resolve(message.result);
		});
		function send(method, params = {}, sessionId) {
			return new Promise((resolve, reject) => {
				if (socket.readyState !== WebSocket.OPEN) return reject(Error('Browser connection closed'));
				const id = ++next;
				const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timed out: ' + method)); }, 10000);
				pending.set(id, { resolve, reject, timeout });
				socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
			});
		}
		const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
		const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sessionId);
		const command = (method, params) => send(method, params, sessionId);
		async function navigate(method, params) {
			await command('Page.enable');
			let listener, timer;
			const loaded = new Promise((resolve, reject) => {
				listener = event => {
					const msg = JSON.parse(event.data);
					if (msg.sessionId === sessionId && msg.method === 'Page.loadEventFired') resolve();
				};
				socket.addEventListener('message', listener);
				timer = setTimeout(() => reject(Error('Page load timed out')), 15000);
			});
			try { await Promise.all([command(method, params), loaded]); }
			finally {
				clearTimeout(timer);
				socket.removeEventListener('message', listener);
			}
		}
		if (url && url !== 'about:blank') await navigate('Page.navigate', { url });
		return {
			send: command, navigate,
			async evaluate(expression) {
				const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
				if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
				return response.result.value;
			},
			async screenshot() {
				const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
				return Buffer.from(data, 'base64');
			},
			async close() {
				await send('Browser.close').catch(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
				await exited;
				socket.close();
			}
		};
	} catch (error) {
		if (socket) socket.close();
		if (child.exitCode === null && child.signalCode === null) child.kill();
		await exited;
		throw error;
	}
}
