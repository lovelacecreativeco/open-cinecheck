// Pictures of gear from the web. For everyone: a link that searches Google Images in a new tab, and a copied picture
// pasted or dropped back, made to fit first. With Picture search installed: Brave or a SearXNG answers on the page (a
// stand-in for both, and for the pictures' own site), one is kept with where it is from, and one that can't be had leaves
// the rest to choose from. Works without JavaScript. Axe light and dark at 320 px.
import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { axe, install, ready, uninstall } from './helpers';

const PORT = Number(process.env.E2E_STUB_PORT);
const HERE = `http://127.0.0.1:${PORT}`;
const JPEG = readFileSync('src/lib/samples/gear/tripod.jpg');
const asked: string[] = [];
const keys: unknown[] = [];
let json = true;
let srv: Server;
const names = ['Tripod, side view', 'Tripod in its bag', 'Tripod head'];

test.beforeAll(async () => {
	srv = createServer((req, res) => {
		const u = new URL(req.url!, 'http://x'), q = u.searchParams.get('q');
		asked.push(u.pathname + u.search);
		const say = (o: unknown, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
		const found = q === 'nothing here' ? [] : names;
		if (u.pathname === '/brave/res/v1/images/search') {
			keys.push(req.headers['x-subscription-token']);
			if (req.headers['x-subscription-token'] !== 'made-up-key') return say({ error: { code: 'SUBSCRIPTION_TOKEN_INVALID' } }, 422);
			return say({ results: found.map((title, i) => ({ title, url: `https://www.shop${i}.example/tripod`, thumbnail: { src: `${HERE}/small/${i}.jpg` }, properties: { url: `${HERE}/${i === 1 ? 'gone' : 'full'}/${i}.jpg`, width: 1200, height: 900 } })) });
		}
		if (u.pathname === '/searx/search') return json ? say({ results: found.map((title, i) => ({ title, url: `https://maker${i}.example/tripod`, img_src: `${HERE}/full/${i}.jpg`, thumbnail_src: `${HERE}/small/${i}.jpg`, resolution: '1200 x 900' })) }) : say({}, 403);
		if (/^\/(full|small)\//.test(u.pathname)) return void res.writeHead(200, { 'content-type': 'image/jpeg' }).end(JPEG);
		res.writeHead(404).end('no');
	});
	await new Promise<void>((r) => srv.listen(PORT, '127.0.0.1', () => r()));
});
test.afterAll(() => new Promise<void>((r) => srv.close(() => r())));

async function check(page: Page, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await axe(page, `${label} ${scheme} 320`);
		await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 900 });
}
async function newModel(page: Page, name: string): Promise<string> {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	return page.url().replace(/\?.*$/, '');
}
/** Paste as a browser hands it over, without touching this computer's own clipboard: a drawn picture this wide, or words. */
const paste = (page: Page, wide: number, html = '') =>
	page.evaluate(async ([w, h]) => {
		const d = new DataTransfer();
		if (w) {
			const c = document.createElement('canvas');
			c.width = w as number;
			c.height = (w as number) / 2;
			const on = c.getContext('2d')!, px = on.createImageData(c.width, c.height);
			// Noise, so a wide one is far over 3 MB as a PNG.
			for (let i = 0; i < px.data.length; i += 65536) crypto.getRandomValues(px.data.subarray(i, i + 65536));
			for (let i = 3; i < px.data.length; i += 4) px.data[i] = 255;
			on.putImageData(px, 0, 0);
			d.items.add(new File([await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/png'))], 'image.png', { type: 'image/png' }));
		} else d.setData('text/plain', 'words');
		if (h) d.setData('text/html', h as string);
		document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
	}, [wide, html] as const);

test('for everyone: search in a new tab, paste the picture back, made to fit', async ({ page }) => {
	await ready(page);
	await newModel(page, 'Pasted tripod');
	const google = page.getByRole('link', { name: 'Find on Google Images' });
	await expect(google).toHaveAttribute('href', 'https://www.google.com/search?udm=2&q=Pasted+tripod');
	await expect(google).toHaveAttribute('rel', /noopener noreferrer/);
	// No plugin that searches: nothing here offers one.
	await expect(page.getByRole('heading', { name: 'Find a picture on the web' })).toHaveCount(0);

	// Copied words do nothing; a copied picture is shown first, smaller, with its words and where it is from filled in.
	await paste(page, 0);
	await expect(page.getByAltText('The one you are adding')).toHaveCount(0);
	await paste(page, 3000, '<img src="https://cdn.maker.example/tripod.png">');
	await expect(page.getByText('This is the picture. Press Add the picture to keep it.')).toBeVisible();
	await expect(page.getByAltText('The one you are adding')).toBeVisible();
	await expect(page.getByText(/^2000 × 1000, /)).toBeVisible();
	await expect(page.getByLabel('What the picture shows')).toHaveValue('Pasted tripod');
	await expect(page.getByLabel(/Where it came from/)).toHaveValue('https://cdn.maker.example/tripod.png');
	await check(page, 'a picture about to be added');
	await page.getByLabel('What the picture shows').fill('Tripod, legs spread');
	await page.getByRole('button', { name: 'Add the picture' }).click();
	await expect(page.getByText('Picture added.')).toBeVisible();
	const kept = page.getByRole('list', { name: 'Pictures of Pasted tripod' });
	await expect(kept.getByRole('img', { name: 'Tripod, legs spread' })).toHaveAttribute('width', '2000');
	// A picture that can be see-through has white behind it on a dark page too, so black gear doesn't vanish.
	await page.evaluate(() => { const i = new Image(); i.id = 'clear'; i.src = '/pictures/0-0.webp'; document.querySelector('main')!.append(i); });
	await page.emulateMedia({ colorScheme: 'dark' });
	expect(await page.locator('#clear').evaluate((i) => getComputedStyle(i).backgroundColor)).toBe('rgb(255, 255, 255)');
	await page.emulateMedia({ colorScheme: 'light' });
	await page.locator('#clear').evaluate((i) => i.remove());
	await expect(kept.getByRole('link', { name: 'cdn.maker.example' })).toHaveAttribute('href', 'https://cdn.maker.example/tripod.png');
	// Ready for the next one.
	await expect(page.getByAltText('The one you are adding')).toHaveCount(0);
	await expect(page.getByLabel('What the picture shows')).toHaveValue('');

	// The Paste button, when what was copied was the address and not the picture.
	await page.evaluate(() => { navigator.clipboard.read = async () => [new ClipboardItem({ 'text/plain': new Blob(['https://x'], { type: 'text/plain' }) })]; });
	await page.getByRole('button', { name: 'Paste a picture' }).click();
	await expect(page.getByText(/There is no copied picture.*“Copy image”/)).toBeVisible();
	// A file that isn't a picture is said at once, and not sent.
	await page.getByLabel('Picture file').setInputFiles({ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') });
	await expect(page.getByText(/couldn’t be read as a picture/)).toBeVisible();
	expect(await page.getByLabel('Picture file').evaluate((i: HTMLInputElement) => i.files!.length)).toBe(0);
	// Not a web address: refused in words, and what was typed stays.
	await page.getByLabel('Picture file').setInputFiles({ name: 'tripod.jpg', mimeType: 'image/jpeg', buffer: JPEG });
	await expect(page.getByAltText('The one you are adding')).toBeVisible();
	await page.getByLabel(/Where it came from/).fill('ftp://maker.example/x');
	await page.getByRole('button', { name: 'Add the picture' }).click();
	await expect(page.getByText(/Give the web address of the page/)).toBeVisible();
	await expect(page.getByLabel(/Where it came from/)).toHaveValue('ftp://maker.example/x');
	await page.getByLabel(/Where it came from/).fill('');
	await page.getByRole('button', { name: 'Add the picture' }).click();
	await expect(page.getByText('Picture added.')).toBeVisible();
	await expect(kept.getByRole('listitem')).toHaveCount(2);
});

test('Picture search with Brave: set up, tested, one kept with where it is from', async ({ page }) => {
	await ready(page);
	await install(page, 'Picture search');
	// It opens at what it needs: only the chosen search's boxes show.
	await expect(page).toHaveURL(/\/settings\/plugins\/picture-search/);
	await expect(page.getByLabel('Address of your SearXNG')).toBeHidden();
	await page.getByLabel('API key for Brave', { exact: true }).fill('wrong-key');
	await page.getByRole('button', { name: /^Save/ }).click();
	await page.goto('/admin/p/picture-search');
	await page.getByRole('button', { name: 'Test it' }).click();
	await expect(page.getByText(/Brave didn’t accept the key/)).toBeVisible();
	await page.goto('/admin/settings/plugins/picture-search');
	await page.getByLabel('API key for Brave', { exact: true }).fill('made-up-key');
	await page.getByRole('button', { name: /^Save/ }).click();
	await page.goto('/admin/p/picture-search');
	await page.getByRole('button', { name: 'Test it' }).click();
	await expect(page.getByText(/It works: Brave found 3 pictures of “tripod”/)).toBeVisible();
	await expect(page.getByText('2 of 1000')).toBeVisible();
	await check(page, 'Picture search');

	const model = await newModel(page, 'Web tripod');
	await expect(page.getByLabel('Look for')).toHaveValue('Web tripod');
	await page.getByLabel('Look for').fill('nothing here');
	await page.getByRole('button', { name: 'Search Brave' }).click();
	await expect(page.getByText(/Nothing found for “nothing here”/)).toBeVisible();
	await page.getByLabel('Look for').fill('tripod');
	await page.getByRole('button', { name: 'Search Brave' }).click();
	const results = page.getByRole('list', { name: 'Pictures found for tripod' });
	await expect(results.getByRole('listitem')).toHaveCount(3);
	const small = results.getByRole('img', { name: 'Tripod, side view' });
	await expect(small).toHaveAttribute('src', /^\/admin\/models\/web-pictures\/[\w.-]+$/);
	await expect.poll(() => small.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
	await expect(results.getByRole('link', { name: /^shop0\.example/ })).toHaveAttribute('href', 'https://www.shop0.example/tripod');
	// The page never names the picture's own address, and never has the key.
	const html = await page.content();
	expect(html).not.toContain(HERE);
	expect(html).not.toContain('made-up-key');
	await check(page, 'picture search results');

	// Its site won't hand it over: said, with its page, and the others stay to choose from. No new search is made.
	const before = asked.filter((a) => a.startsWith('/brave')).length;
	await results.getByRole('button', { name: /result 2/ }).click();
	await expect(page.getByText(/didn’t hand the picture over/)).toBeVisible();
	await expect(page.getByRole('link', { name: 'Open its page' })).toHaveAttribute('href', 'https://www.shop1.example/tripod');
	await expect(results.getByRole('listitem')).toHaveCount(3);
	await page.getByLabel('What the picture shows').first().fill('Tripod on a hill');
	await results.getByRole('button', { name: /result 1/ }).click();
	await expect(page.getByText('Picture added, with a link to where it came from.')).toBeVisible();
	const kept = page.getByRole('list', { name: 'Pictures of Web tripod' });
	await expect(kept.getByRole('img', { name: 'Tripod on a hill' })).toBeVisible();
	await expect(kept.getByRole('link', { name: 'Tripod, side view' })).toHaveAttribute('href', 'https://www.shop0.example/tripod');
	await expect(page.locator('a.model-picture img')).toHaveAttribute('alt', 'Tripod on a hill');
	await expect(results).toHaveCount(0);
	expect(asked.filter((a) => a.startsWith('/brave')).length).toBe(before);
	expect(new Set(keys)).toEqual(new Set(['wrong-key', 'made-up-key']));
	expect(page.url().replace(/[?#].*$/, '')).toBe(model);
});

test('a SearXNG instead, one that doesn’t answer programs yet, and without JavaScript', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/settings/plugins/picture-search');
	await page.getByLabel('Look in').selectOption({ label: 'SearXNG' });
	await expect(page.getByLabel('API key for Brave', { exact: true })).toBeHidden();
	await page.getByLabel('Address of your SearXNG').fill(`${HERE}/searx/`);
	await page.getByRole('button', { name: /^Save/ }).click();
	await page.goto('/admin/p/picture-search');
	json = false;
	await page.getByRole('button', { name: 'Test it' }).click();
	await expect(page.getByText(/Add “json” to the list “formats” under “search”/).first()).toBeVisible();
	json = true;
	await page.getByRole('button', { name: 'Test it' }).click();
	await expect(page.getByText(/It works: SearXNG found 3 pictures/)).toBeVisible();

	const model = await newModel(page, 'Plain tripod');
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const p = await plain.newPage();
	await p.goto(model);
	await expect(p.getByText('Save a picture there, then choose the file here.')).toBeVisible();
	await expect(p.getByRole('button', { name: 'Paste a picture' })).toHaveCount(0);
	await p.getByRole('button', { name: 'Search SearXNG' }).click();
	await p.getByRole('list', { name: 'Pictures found for Plain tripod' }).getByRole('button', { name: /result 3/ }).click();
	await expect(p.getByText('Picture added, with a link to where it came from.')).toBeVisible();
	await expect(p.getByRole('list', { name: 'Pictures of Plain tripod' }).getByRole('link', { name: 'Tripod head' })).toHaveAttribute('href', 'https://maker2.example/tripod');
	await plain.close();

	// Off: the search goes, the kept picture stays.
	await uninstall(page, 'Picture search');
	await page.goto(model);
	await expect(page.getByRole('heading', { name: 'Find a picture on the web' })).toHaveCount(0);
	await expect(page.getByRole('list', { name: 'Pictures of Plain tripod' }).getByRole('img', { name: 'Plain tripod' })).toBeVisible();
});
