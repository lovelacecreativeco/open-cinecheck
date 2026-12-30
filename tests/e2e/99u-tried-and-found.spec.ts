// What a workflow would do is said before it is turned on, in sight on a phone; Find knows workflows and reports; a
// browser can be signed out by itself; the shop counts what it hasn't got.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, opened, pluginGear, ready, signIn, uninstall } from './helpers';

const fits = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('a ready-made workflow is tried before it is taken, turned on in one press, and found', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Workflows');
	await page.goto('/admin/p/workflows/templates?see=late&try=1');
	await expect(page.locator('#tried')).toHaveText(/^(It would|Right now it would do nothing)/);
	await expect(page.locator('#tried')).toBeFocused();
	await axe(page, 'a ready-made workflow, tried');
	await page.getByRole('button', { name: 'Turn it on' }).first().click();
	await expect(page).toHaveURL(/workflows\/edit\?id=\d+/);
	await expect(page.locator('#on')).toBeFocused();
	await expect(page.locator('#on')).toContainText(/^\s*It is on\. Next run/);
	const at = page.url().replace('&on=1', '');
	await expect(page.locator('main')).toContainText('Next run');
	await page.goto('/admin/p/workflows');
	await expect(page.locator('main')).toContainText('Write to everybody who is late');

	await page.goto('/admin/find?q=everybody+late');
	await page.locator('main').getByRole('link', { name: /Write to everybody who is late/ }).first().click();
	await expect(page).toHaveURL(/p\/workflows/);

	const state = await page.context().storageState();
	const phone = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, storageState: state }), p = await phone.newPage();
	const top = async (what: string) => (await p.locator(what).boundingBox())!.y;
	await p.goto(at);
	await p.locator('.card-box').nth(2).click();
	await expect(p.locator('#beside h2 >> nth=0')).toBeFocused();
	await expect.poll(() => top('#beside h2 >> nth=0')).toBeLessThan(300);
	expect(await top('#beside h2 >> nth=0')).toBeGreaterThan(0);
	await p.goto(`${at}&panel=try`);
	await p.getByRole('button', { name: 'Try it now' }).click();
	await expect(p.locator('#tried')).toBeFocused();
	// With little to say the page ends soon after it, so it can't always reach the top: in sight is what counts.
	await expect(p.locator('#tried')).toBeInViewport({ ratio: 1 });
	expect(await fits(p)).toBeLessThanOrEqual(1);
	await phone.close();

	const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 568 }, storageState: state }), q = await plain.newPage();
	await q.goto(`${at}&panel=try`);
	await q.getByRole('button', { name: 'Try it now' }).click();
	await expect(q.locator('#tried')).toBeVisible();
	await q.goto('/admin/p/workflows/new');
	await q.getByRole('button', { name: /^By hand/ }).click();
	await expect(q).toHaveURL(/workflows\/edit\?id=\d+/);
	expect(await fits(q)).toBeLessThanOrEqual(1);
	await plain.close();
	await uninstall(page, 'Workflows');
});

test('one browser is signed out, the others stay', async ({ page, browser }) => {
	await signIn(page);
	const other = await browser.newContext(), o = await other.newPage();
	await signIn(o);
	await page.goto('/admin/me');
	await expect(page.locator('main')).toContainText('this one');
	await axe(page, 'the browsers somebody is signed in on');
	// Past five the older ones lie behind a fold, so all of them are counted, in sight or not.
	const all = page.locator('form[action="?/endBrowser"] button');
	const n = await all.count();
	await page.getByRole('button', { name: /^Sign out of / }).first().click();
	await expect(page.getByText('Signed out there.')).toBeVisible();
	// The list holds the last hundred: after a whole run of sign-ins an older one takes the empty place.
	if (n < 99) await expect(all).toHaveCount(n - 1);
	await o.goto('/admin/me');
	await expect(o).toHaveURL(/signin/);
	await page.reload();
	await expect(page).toHaveURL(/\/admin\/me/);
	await other.close();
	const app = await page.request.get('/manifest.webmanifest');
	expect(app.ok()).toBe(true);
	expect((await app.json()).icons.length).toBeGreaterThan(0);
});

test('what visitors looked for and didn’t find is shown to staff', async ({ page, browser }) => {
	await signIn(page);
	await pluginGear(page);
	await install(page, 'Pricing and invoices');
	await install(page, 'Storefront');
	await page.goto('/admin/p/storefront');
	const add = await opened(page, 'add');
	// An earlier file may have put it there.
	if (await add.getByLabel('Gear', { exact: true }).locator('option', { hasText: 'Plugin tripod' }).count()) {
		await add.getByLabel('Gear', { exact: true }).selectOption({ label: 'Plugin tripod' });
		await add.getByRole('button', { name: 'Put it on the shop' }).click();
		await expect(page.getByText('It’s on the shop.')).toBeVisible();
	}
	const visitor = await browser.newContext(), v = await visitor.newPage();
	await v.goto('/gear?q=hovercraft');
	await visitor.close();
	await page.goto('/admin/p/storefront');
	await expect(page.locator('main')).toContainText('hovercraft');
	await page.setViewportSize({ width: 320, height: 640 });
	expect(await fits(page)).toBeLessThanOrEqual(1);
	await uninstall(page, 'Pricing and invoices');
	await install(page, 'Storefront');
});
