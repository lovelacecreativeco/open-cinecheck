// What every desk page shares (DESIGN.md): one height for buttons, boxes and rows, one header bar, a menu that keeps its
// place on a record, one color for a state, and the Theme picker on Your account.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

/** The heights of what is on screen, each once. */
const heights = (page: Page, what: string) =>
	page.locator(what).evaluateAll((all) => [...new Set(all.map((e) => e.getBoundingClientRect().height).filter((h) => h > 0).map(Math.round))].sort((a, b) => a - b));

test('desk controls are 32 px, one-line rows 36, and the header bar one height', async ({ page }) => {
	await ready(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	for (const path of ['/admin/bookings', '/admin/models', '/admin/items', '/admin/borrowers', '/admin/settings', '/admin/settings/general', '/admin/settings/people']) {
		await page.goto(path);
		const bar = Math.round((await page.locator('main .page-head').first().boundingBox())!.height);
		expect(bar, `${path}: header bar`).toBeGreaterThanOrEqual(48);
		expect(bar, `${path}: header bar`).toBeLessThanOrEqual(49);
		expect(await heights(page, 'main .page-head .btn'), `${path}: header buttons`).toEqual((await page.locator('main .page-head .btn').count()) ? [32] : []);
		expect(await heights(page, "main .list-tools :is(.btn, input[type='search'], select)"), `${path}: filter bar`).toEqual((await page.locator("main .list-tools :is(.btn, input[type='search'], select)").count()) ? [32] : []);
	}
	await page.goto('/admin/models');
	const rows = await heights(page, 'main tbody tr');
	expect(rows[0]).toBeGreaterThanOrEqual(36);
	expect(rows[0]).toBeLessThanOrEqual(37);
	// Settings pages have the same bar as every page, and it stays in view.
	await page.goto('/admin/settings/rules');
	await page.mouse.wheel(0, 900);
	await expect.poll(async () => Math.round((await page.locator('main .page-head').boundingBox())!.y)).toBe(0);
});

test('an item’s page keeps Items lit in the menu', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/items');
	await page.locator('main tbody td a').first().click();
	await expect(page).toHaveURL(/\/admin\/items\/\d+/);
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Items', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('the Theme picker is on Your account, not under every page, and works without JavaScript', async ({ page, browser }) => {
	await ready(page);
	await page.goto('/admin/bookings');
	await expect(page.locator('#theme-pick')).toHaveCount(0);
	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const plain = await ctx.newPage();
	await plain.goto('/admin/me');
	await plain.getByLabel('Theme').selectOption('dark');
	await plain.getByRole('button', { name: 'Set', exact: true }).click();
	await expect(plain).toHaveURL(/\/admin\/me/);
	await expect(plain.locator('html')).toHaveAttribute('data-scheme', 'dark');
	await ctx.close();
	await axe(page, 'bookings, shared look');
	// Somebody with no account here has it at the foot of the page.
	const out = await browser.newContext();
	const guest = await out.newPage();
	await guest.goto('/admin/signin');
	await expect(guest.locator('footer #theme-pick')).toBeVisible();
	await out.close();
});
