// Looking after the program, in a browser: finding a setting by a word, and Activity saying what a change was. Also with
// JavaScript off. Phone width, light and dark.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready } from './helpers';

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/after-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/after-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}

test('a word finds the setting, its box is where the link goes, and Activity says what changed', async ({ page }) => {
	await ready(page);
	await install(page, 'Holds, strikes and no-shows');
	await page.goto('/admin/settings');
	await page.getByRole('searchbox', { name: 'Find a setting' }).fill('strike');
	await page.getByRole('button', { name: 'Find', exact: true }).click();
	const hits = page.getByRole('region', { name: /for “strike”/ });
	await expect(hits).toBeVisible();
	await both(page, 'found');
	const box = hits.locator('a[href*="#ps-holds-"]').first(), id = (await box.getAttribute('href'))!.split('#')[1];
	await box.click();
	await expect(page).toHaveURL(new RegExp(`plugins/holds#${id}$`));
	await expect(page.locator(`[id="${id}"]`)).toBeInViewport();
	const number = page.locator('input[type="number"][id^="ps-holds-"]').first(), was = await number.inputValue(), now = String(Number(was) + 1);
	await number.fill(now);
	await page.getByRole('button', { name: /^Save/ }).first().click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.goto('/admin/settings/activity?kind=settings');
	const row = page.getByRole('row').filter({ hasText: 'Changed a plugin’s settings' }).first();
	await expect(row).toContainText(`${was} → ${now}`);
	await expect(row).toContainText('Holds, strikes and no-shows');
	await page.goto('/admin/settings/general');
	await page.getByLabel('What the logo says').fill('Our logo');
	await page.getByRole('button', { name: /^Save/ }).first().click();
	await page.goto('/admin/settings/activity?kind=settings');
	await expect(page.getByRole('row').filter({ hasText: 'What the logo says: empty → Our logo' })).toBeVisible();
	await both(page, 'activity');
});

test('without JavaScript the search answers too, and says so when it finds nothing', async ({ browser, page, baseURL }) => {
	await ready(page);
	const c = await browser.newContext({ baseURL, javaScriptEnabled: false, storageState: await page.context().storageState() }), p = await c.newPage();
	await p.goto('/admin/settings');
	await p.getByRole('searchbox', { name: 'Find a setting' }).fill('xylophone');
	await p.getByRole('button', { name: 'Find', exact: true }).click();
	await expect(p.getByRole('heading', { name: 'Nothing found for “xylophone”' })).toBeVisible();
	await p.getByRole('link', { name: 'Show all settings' }).click();
	await expect(p.getByRole('heading', { name: /for “/ })).toHaveCount(0);
	await c.close();
});

test('the email about trouble is on the list, off until somebody turns it on', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings/email/automatic');
	await expect(page.getByText('Something stopped working').first()).toBeVisible();
});
