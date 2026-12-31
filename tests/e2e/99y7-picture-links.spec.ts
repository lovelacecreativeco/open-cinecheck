// Pictures from links in a spreadsheet: the check names a site that isn't allowed, one press allows it, and the pictures
// follow the import. Settings has the list, what waits and what couldn't be fetched. Works without JavaScript, at phone
// width and in the dark.
import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { axe, ready } from './helpers';

const PORT = Number(process.env.E2E_STUB_PORT), HERE = `http://127.0.0.1:${PORT}`;
const JPEG = readFileSync('src/lib/samples/gear/tripod.jpg');
const SET = '/admin/settings/pictures';
let srv: Server;
const asked: string[] = [];
test.beforeAll(async () => {
	srv = createServer((q, a) => {
		asked.push(q.url!);
		if (q.url!.startsWith('/pic/')) return void a.writeHead(200, { 'content-type': 'image/jpeg' }).end(JPEG);
		if (q.url === '/page') return void a.writeHead(200, { 'content-type': 'text/html' }).end('<html>A page about it</html>');
		a.writeHead(404).end('no');
	});
	await new Promise<void>((r) => srv.listen(PORT, '127.0.0.1', () => r()));
});
test.afterAll(() => new Promise<void>((r) => srv.close(() => r())));
const broken: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => broken.push(e.message)); });
test.afterEach(() => expect(broken.splice(0), 'went wrong in the browser').toEqual([]));

const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };
/** The page as it is, on a phone and in the dark, without anything running off the side. */
async function looks(page: Page, name: string) {
	await shot(page, name);
	await axe(page, name);
	await page.setViewportSize({ width: 320, height: 720 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} at 320 px`).toBeLessThanOrEqual(320);
	await axe(page, `${name}, on a phone`);
	await page.setViewportSize({ width: 390, height: 844 });
	await shot(page, `${name}-phone`);
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.setViewportSize({ width: 1280, height: 900 });
	await shot(page, `${name}-dark`);
	await axe(page, `${name}, dark`);
	await page.emulateMedia({ colorScheme: 'light' });
}
async function check(page: Page, csv: string) {
	await page.goto('/admin/sheets?sheet=models', { waitUntil: 'networkidle' });
	await page.locator('input[type=file]').first().setInputFiles({ name: 'gear.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
	await page.getByRole('button', { name: /^Check/ }).first().click();
	await expect(page.locator('#prev-h')).toBeVisible();
}

test('the check names the site, one press allows it, and the pictures come after the import', async ({ page }) => {
	await ready(page);
	await page.goto(SET);
	await expect(page.getByText('No sites yet')).toBeVisible();
	await looks(page, 'pictures-empty');
	await check(page, `Name,Image URL\nLink tripod,${HERE}/pic/1.jpg\nLink slider,"${HERE}/pic/2.jpg, https://photos.example.com/3.jpg"\nLink dolly,${HERE}/page\nLink rail,rail.jpg\n`);
	await expect(page.getByText('2 sites aren’t allowed yet')).toBeVisible();
	await expect(page.getByText('Row 5: “rail.jpg” isn’t a web address.')).toBeVisible();
	await looks(page, 'pictures-check');
	expect(asked, 'nothing is asked of a site before it is allowed').toEqual([]);
	await page.getByRole('checkbox', { name: /127\.0\.0\.1/ }).check();
	await page.getByRole('button', { name: 'Allow the ticked sites' }).click();
	await expect(page.getByText('photos.example.com isn’t an allowed site yet')).toBeVisible();
	await page.getByRole('button', { name: /^Apply/ }).first().click();
	await expect(page).toHaveURL(/done=\d+/);
	await expect.poll(async () => (await page.reload(), page.locator('main').innerText()), { timeout: 20_000 }).toContain('2 pictures fetched');
	await expect(page.locator('main')).toContainText('1 picture waiting for photos.example.com to be allowed, and 1 picture couldn’t be fetched');
	await shot(page, 'pictures-done');
	await page.goto('/admin/models?q=Link+tripod');
	await page.getByRole('link', { name: 'Link tripod' }).first().click();
	await expect(page.locator('main img[alt="Link tripod"]').first()).toBeVisible();
});

test('Settings has the list, what waits and what couldn’t be fetched, without JavaScript', async ({ browser, page }) => {
	await ready(page);
	await page.goto(SET);
	await expect(page.getByText('What is there isn’t a JPEG, PNG or WebP picture.')).toBeVisible();
	await looks(page, 'pictures-settings');
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: test.info().project.use.baseURL });
	const p = await plain.newPage();
	await p.goto(SET);
	await p.getByLabel('Add a site').fill('not a site');
	await p.getByRole('button', { name: 'Allow this site' }).click();
	await expect(p.getByText(/isn’t a site’s name/).first()).toBeVisible();
	await p.getByLabel('Add a site').fill('https://images.shop.example/a/b.jpg');
	await p.getByRole('button', { name: 'Allow this site' }).click();
	await expect(p.getByRole('button', { name: 'Remove images.shop.example' })).toBeVisible();
	await p.getByRole('button', { name: 'Remove images.shop.example' }).click();
	await expect(p.getByText('Taken off the list.')).toBeVisible();
	await p.getByRole('button', { name: /^Forget them.*photos.example.com/ }).click();
	await expect(p.getByText('Waiting for their site')).toHaveCount(0);
	await p.getByRole('button', { name: /^Try again.*Link dolly/ }).click();
	await expect(p.getByText('Trying 1 link again.')).toBeVisible();
	await expect.poll(async () => (await p.goto(SET), p.getByRole('button', { name: /^Forget it.*Link dolly/ }).count()), { timeout: 20_000 }).toBe(1);
	await p.getByRole('button', { name: /^Forget it.*Link dolly/ }).click();
	await expect(p.getByText('Couldn’t be fetched')).toHaveCount(0);
	await p.getByRole('button', { name: 'Remove 127.0.0.1' }).click();
	await expect(p.getByText('No sites yet')).toBeVisible();
	await plain.close();
});
