import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../packages/luci-theme-maofan/htdocs/luci-static/maofan/login.js', import.meta.url), 'utf8');
const uhd = 'https://cn.bing.com/th?id=Valley_UHD.jpg';
const hd = 'https://cn.bing.com/th?id=Valley_1920x1080.jpg';

function mount(items = [{ url: uhd, fallback: hd }]) {
	const images = [], timers = new Map(), saved = new Map();
	const element = () => {
		const classes = new Set();
		return {
			style: {}, classes, classList: { add: x => classes.add(x), remove: x => classes.delete(x) },
			setAttribute(name, value) { this[name] = value; },
			getAttribute(name) { return this[name]; }, removeAttribute() {},
			addEventListener(type, listener) { this[type] = listener; }
		};
	};
	const body = element(), layer = element(), button = element();
	body['data-wallpapers'] = JSON.stringify(items);
	const document = { body, getElementById: id => ({ 'mf-photo-a': layer, 'mf-bg-next': button })[id] };
	const sessionStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
	class Image { constructor() { images.push(this); } }
	new Function('document', 'window', 'sessionStorage', 'Image', 'setTimeout', 'clearTimeout', source)(
		document, {}, sessionStorage, Image, fn => { timers.set(fn, fn); return fn; }, id => timers.delete(id));
	return { body, button, images, layer, saved, timers };
}

test('login prefers UHD, retries one HD image after errors or timeout and ignores late callbacks', () => {
	for (const failure of ['error', 'timeout']) {
		const { body, button, images, layer, saved, timers } = mount();
		assert.equal(images.length, 1);
		assert.equal(images[0].src, uhd);
		const late = images[0].onload;
		if (failure === 'timeout') [...timers.values()][0]();
		else images[0].onerror();
		assert.equal(images.length, 2);
		assert.equal(images[1].src, hd);
		assert.equal(button.classes.has('is-loading'), true);
		images[1].onload();
		late();
		assert.equal(layer.style.backgroundImage, 'url(' + JSON.stringify(hd) + ')');
		assert.ok(body.classes.has('has-photo'));
		assert.equal(saved.get('maofan-wp-idx'), '0');
		assert.equal(button.classes.has('is-loading'), false);
		assert.equal(timers.size, 0);
	}
});

test('successful UHD and local photos do not load a second image, total failure keeps gradients usable', () => {
	for (const item of [{ url: uhd, fallback: hd }, { url: '/background/mine.webp', local: true }]) {
		const { images, layer, timers } = mount([item]);
		images[0].onload();
		assert.equal(images.length, 1);
		assert.equal(layer.style.backgroundImage, 'url(' + JSON.stringify(item.url) + ')');
		assert.equal(timers.size, 0);
	}
	const { images, body, button, timers } = mount();
	images[0].onerror();
	images[1].onerror();
	assert.equal(images.length, 2);
	assert.equal(timers.size, 0);
	assert.equal(body.classes.has('has-photo'), false);
	const gradient = body['data-gradient'];
	button.click();
	assert.notEqual(body['data-gradient'], gradient);
});
