// The home page of a program without a shop gives a visitor something to do (opencinecheck.com/docs/settings/home-page): a way to ask, and a
// list of the gear by name and picture at /gear when an administrator turns it on. Changes can be looked at before they
// are saved. A wrong address keeps the way back.
import { expect, test } from '@playwright/test';
import { axe, ready, uninstall } from './helpers';
import { BASE } from '../../playwright.config';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

test('changes are looked at first, then a visitor finds the gear, asks for it, and gets back from a wrong address', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	const out = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
	// With the shop on, it shows the gear itself and these two choices are gone.
	for (const p of ['Customer portal', 'Storefront']) await uninstall(page, p);
	await page.goto('/admin/settings/home');
	await page.getByLabel('Headline').fill('Make something this week');
	await page.getByLabel('Email').fill('cage@example.org');
	await page.getByRole('checkbox', { name: /^Show the kinds of/ }).check();
	await page.getByRole('checkbox', { name: /^Let visitors look through/ }).check();
	await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: PNG });
	await page.getByRole('button', { name: 'See it before saving' }).click();

	// The draft is for whoever wrote it; visitors have the page from before, and no list yet.
	await expect(page).toHaveURL(/\/\?draft/);
	await expect(page.getByRole('heading', { level: 1, name: 'Make something this week' })).toBeVisible();
	await expect(page.getByText(/Visitors still see the one from before/)).toBeVisible();
	await axe(page, 'home page draft');
	for (const url of ['/', '/?draft']) {
		await out.goto(url);
		await expect(out).toHaveURL(`${BASE}/`);
		await expect(out.getByText('Make something this week')).toHaveCount(0);
	}
	// (404, or 503 where a shop was switched off.)
	expect((await out.request.get('/gear')).ok()).toBe(false);
	// Nor does the photo's own address open for them until it is saved.
	const photo = (await page.locator('main img[src*="/pictures/home-"]').getAttribute('src'))!;
	const mine = await page.request.get(photo);
	expect([mine.status(), mine.headers()['cache-control'], (await out.request.get(photo)).status()]).toEqual([200, 'private, no-store', 404]);

	// Back to the boxes with nothing lost, then saved for everyone.
	await page.getByRole('link', { name: 'Keep editing' }).click();
	await expect(page.getByLabel('Headline')).toHaveValue('Make something this week');
	await expect(page.getByText(/^These changes aren’t saved yet/)).toBeVisible();
	await page.getByRole('link', { name: 'See it', exact: true }).click();
	await page.getByRole('button', { name: 'Save it for everyone' }).click();
	await expect(page.getByText('Saved. See the home page')).toBeVisible();
	await expect(page.getByText(/^These changes aren’t saved yet/)).toHaveCount(0);

	// A visitor, without JavaScript.
	await out.goto('/');
	expect((await out.request.get(photo)).status()).toBe(200);
	await expect(out.getByRole('link', { name: /^Ask for / })).toHaveAttribute('href', '/#find-us');
	await out.getByRole('link', { name: /^See the / }).click();
	await expect(out).toHaveURL(`${BASE}/gear`);
	const list = out.getByRole('main').getByRole('listitem');
	await expect(list.first()).toBeVisible();
	// Each thing can be asked for by name, and the tab has its icon.
	const ask = list.first().getByRole('link', { name: /^Ask for this \(.+\)$/ });
	await expect(ask).toHaveAttribute('href', /^mailto:cage@example\.org\?subject=Request%3A%20\S+/);
	expect((await out.request.get((await out.locator('link[rel="icon"]').getAttribute('href'))!)).headers()['content-type']).toContain('image/svg');
	await expect(out.getByRole('main').locator('a[href^="/admin"]')).toHaveCount(0);
	await out.getByRole('searchbox', { name: 'Search' }).fill('tripod');
	await out.getByRole('button', { name: 'Search' }).click();
	await expect(list.first()).toContainText(/tripod/i);
	await out.getByRole('searchbox', { name: 'Search' }).fill('no such thing');
	await out.getByRole('button', { name: 'Search' }).click();
	await expect(out.getByRole('status')).toContainText('Nothing matches');
	// A kind on the home page opens the list at that kind.
	await out.goto('/');
	const kind = out.getByRole('main').locator('a[href^="/gear?kind="]').first(), name = (await kind.innerText()).trim();
	await kind.click();
	await expect(out.getByLabel('Kind').locator('option:checked')).toHaveText(name);
	expect(await (await out.request.get('/sitemap.xml')).text()).toContain('/gear<');

	// A wrong address: said once, with the menu and two ways on.
	const lost = await out.goto('/nope');
	expect(lost?.status()).toBe(404);
	await expect(out.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: /gear/i })).toBeVisible();
	await expect(out.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/');
	await expect(out.getByRole('link', { name: /^See the / })).toHaveAttribute('href', '/gear');
	await out.context().close();

	const seen = await (await browser.newContext()).newPage();
	for (const [url, label] of [['/', 'home page'], ['/gear', 'gear list'], ['/nope', 'wrong address']])
		for (const scheme of ['light', 'dark'] as const) {
			await seen.emulateMedia({ colorScheme: scheme });
			await seen.setViewportSize({ width: 320, height: 700 });
			await seen.goto(url);
			await axe(seen, `${label} ${scheme}`);
			expect(await seen.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(320);
		}
	await seen.context().close();

	// Thrown away: the boxes go back to what visitors see. Then all of it off again.
	await page.goto('/admin/settings/home');
	await page.getByLabel('Headline').fill('Never mind');
	await page.getByRole('button', { name: 'See it before saving' }).click();
	await page.getByRole('link', { name: 'Keep editing' }).click();
	await page.getByRole('button', { name: 'Throw these changes away' }).click();
	await expect(page.getByLabel('Headline')).toHaveValue('Make something this week');
	for (const box of ['Headline', 'Email']) await page.getByLabel(box).fill('');
	await page.getByRole('checkbox', { name: /^Show the kinds of/ }).uncheck();
	await page.getByRole('checkbox', { name: /^Let visitors look through/ }).uncheck();
	await page.getByRole('button', { name: 'Save the home page' }).click();
	await expect(page.getByText('Saved. See the home page')).toBeVisible();
	expect((await page.request.get('/gear')).ok()).toBe(false);
});
