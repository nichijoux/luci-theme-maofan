// Native Chrome/Chromium helper with explicit CSS viewport dimensions. Windows
// Chrome clamps --window-size below 500 CSS px, so mobile tests must use CDP.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';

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

export async function openBrowser({ browser, profile, width, height, mobile = false, url }) {
	const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
		{ stdio: ['ignore', 'ignore', 'pipe'] });
	const exited = once(child, 'exit');
	let errors = '', socket;
	try {
		const endpoint = await new Promise((resolve, reject) => {
			const timeout = setTimeout(() => reject(Error('Chrome startup timed out: ' + errors)), 10000);
			child.on('error', reject);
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
				const id = ++next;
				const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timed out: ' + method)); }, 10000);
				pending.set(id, { resolve, reject, timeout });
				socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
			});
		}
		const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
		const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, sessionId);
		await send('Page.navigate', { url }, sessionId);
		return {
			async evaluate(expression) {
				const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
				if (response.exceptionDetails) throw Error(response.exceptionDetails.text);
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
		await exited.catch(() => {});
		throw error;
	}
}
