// Find (Ctrl K) and the settings: each thing it knows is where it says, and choosing one puts the cursor there. In the shop
// the same keys go to the shop's own search.
import { expect, test, type Page } from '@playwright/test';
import { CORE_SETTINGS } from '../../src/lib/find-setting';
import { axe, install, onShop, ownGear, ready, uninstall } from './helpers';

/** Presses Ctrl K until it is answered: right after a page opens its script may still be on the way. */
const ctrlK = (page: Page, there: () => Promise<boolean>) => expect(async () => {
	if (!(await there())) await page.keyboard.press('Control+k');
	expect(await there()).toBe(true);
}).toPass({ timeout: 10_000 });

test('every setting Find knows is at the place it leads to', async ({ page }) => {
	await ready(page);
	const places = Map.groupBy(CORE_SETTINGS.filter((r) => r.href.includes('#')), (r) => r.href.split('#')[0]), gone: string[] = [];
	expect(places.size).toBeGreaterThan(12);
	for (const [path, rows] of places) {
		await page.goto(path);
		const ids = new Set(await page.locator('main [id]').evaluateAll((all) => all.map((e) => e.id)));
		for (const r of rows) if (!ids.has(r.href.split('#')[1])) gone.push(`${r.where}: ${r.label} (${r.href})`);
	}
	expect(gone).toEqual([]);
});

test('Ctrl K, a few letters and Enter: the cursor is in the setting', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/bookings');
	const find = page.getByRole('dialog', { name: 'Find' }), box = find.getByRole('searchbox'), look = async (words: string, first: RegExp) => {
		await ctrlK(page, () => find.isVisible());
		await box.fill(words);
		await expect(find.getByRole('link').first()).toHaveText(first);
	};
	await look('replies go', /^Replies go to/);
	await axe(page, 'Find, with a setting');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/admin\/settings\/email#reply_to$/);
	await expect(page.locator('#reply_to')).toBeFocused();
	await expect(find).toHaveCount(0);
	// Another on the page that is open already.
	await look('from sender', /^From/);
	await page.keyboard.press('Enter');
	await expect(page.locator('#from')).toBeFocused();
	await expect(find).toHaveCount(0);
	// A whole part of a page: it is brought into view.
	await look('2fa', /^Second step at sign-in/);
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/admin\/settings\/roles#second-h$/);
	await expect(page.locator('#second-h')).toBeInViewport();
	// Something to do, not only somewhere to go; and what Enter opens is marked.
	await look('new booking', /^New /);
	await expect(find.locator('a.first')).toHaveAttribute('href', '/admin/bookings/new');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.type('s');
	await expect(box).toBeFocused();
	await expect(box).toHaveValue('new bookings');
	await page.keyboard.press('Escape');
	// Closed without choosing, the cursor is back where it was.
	await page.goto('/admin/settings/general#time_zone');
	await page.locator('#time_zone').focus();
	await ctrlK(page, () => find.isVisible());
	await expect(box).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(page.locator('#time_zone')).toBeFocused();
});

test('a plugin nobody installed is found, and in the shop the keys go to its search', async ({ page }) => {
	await ready(page);
	await uninstall(page, 'Long loans').catch(() => {});
	await page.goto('/admin/find?q=long+loans');
	await expect(page.getByRole('main').getByRole('link', { name: /Long loans.*not installed/ })).toHaveAttribute('href', '/admin/settings/plugins#plugin-long-loans');
	await install(page, 'Storefront');
	await ownGear(page, 'Find me light', 1);
	await onShop(page, 'Find me light');
	// Its search is there once there is something to search for.
	await page.goto('/gear?q=light');
	const own = page.getByRole('main').getByRole('searchbox');
	await ctrlK(page, () => own.evaluate((e) => e === document.activeElement));
	await expect(page.getByRole('dialog', { name: 'Find' })).toHaveCount(0);
	await uninstall(page, 'Storefront');
});
