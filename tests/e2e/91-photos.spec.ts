// Photos as phones and cameras take them: a file box that takes pictures makes a large one smaller before it is sent, the
// right way up, and says what to do with an iPhone's HEIC when this browser can't read it.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

/** A real picture, drawn in the page: noise, so it is as heavy as a photo. `turned` adds the note a phone writes when it was held upright. */
async function photo(page: Page, w: number, h: number, type: string, turned = false): Promise<Buffer> {
	const b64 = await page.evaluate(async ([w, h, type, turned]) => {
		const c = document.createElement('canvas');
		c.width = w as number; c.height = h as number;
		const on = c.getContext('2d')!, d = on.createImageData(c.width, c.height);
		for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, i + 65536));
		for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255;
		on.putImageData(d, 0, 0);
		let b = new Uint8Array(await (await new Promise<Blob>((ok) => c.toBlob((x) => ok(x!), type as string, 0.9))).arrayBuffer());
		if (turned) {
			const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
			b = new Uint8Array([...b.slice(0, 2), ...exif, ...b.slice(2)]);
		}
		let s = '';
		for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
		return btoa(s);
	}, [w, h, type, turned] as const);
	return Buffer.from(b64, 'base64');
}
const chosen = (page: Page) => page.locator('#photo').evaluate(async (e: HTMLInputElement) => {
	const f = e.files![0];
	if (!f) return null;
	const m = await createImageBitmap(f);
	return { name: f.name, type: f.type, size: f.size, w: m.width, h: m.height, ready: e.validity.valid };
});

test('a photo too large to send is made smaller, the right way up; an iPhone’s HEIC gets words that help', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/home');
	const box = page.locator('#photo'), said = page.locator('#photo ~ .said');
	const big = await photo(page, 2400, 1500, 'image/png');
	expect(big.length).toBeGreaterThan(5_000_000);
	await box.setInputFiles({ name: 'counter.png', mimeType: 'image/png', buffer: big });
	await expect(said).toHaveText(/^Made smaller to send: /);
	const now = await chosen(page);
	expect(now).toMatchObject({ name: 'counter.jpg', type: 'image/jpeg', w: 2000, h: 1250, ready: true });
	expect(now!.size).toBeLessThan(2 * 1024 * 1024);

	// Held upright: the file is wide with a note to turn it. Made again, it is really tall.
	await box.setInputFiles({ name: 'up.jpg', mimeType: 'image/jpeg', buffer: await photo(page, 6400, 160, 'image/jpeg', true) });
	await expect(said).toHaveText(/^Made smaller/);
	expect(await chosen(page)).toMatchObject({ w: 50, h: 2000 });

	// A small one goes as it is, and nothing is said.
	const small = await photo(page, 200, 120, 'image/jpeg');
	await box.setInputFiles({ name: 'small.jpg', mimeType: 'image/jpeg', buffer: small });
	await expect(said).toHaveText('');
	expect(await chosen(page)).toMatchObject({ name: 'small.jpg', size: small.length });

	await box.setInputFiles({ name: 'IMG_1.HEIC', mimeType: 'image/heic', buffer: Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1') });
	await expect(said).toHaveText(/iPhone photo saved as HEIC.*save it as a JPEG first/);
	expect(await chosen(page)).toBeNull();
	await axe(page, 'a photo that can’t be read');
});
