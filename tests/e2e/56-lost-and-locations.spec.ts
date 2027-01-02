// Lost and Locations (opencinecheck.com/docs/developers/core-and-plugins, steps 3 and 4): an item set to Lost shows under the Lost chip; an
// item's location is typed on its page, listed on Settings → Locations with its count, and shown on the Items list.
// Axe light and dark, 320 px.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

async function fits(page: Page, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.reload();
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('an item gets a location and can be marked lost', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/items');
	await page.locator('main tbody a.code').first().click();
	await expect(page).toHaveURL(/\/items\/\d+$/);
	const item = page.url();
	const code = (await page.locator('h1 .code').textContent())!.trim();

	await page.getByRole('link', { name: 'Edit details' }).click();
	await page.getByLabel('Location').fill('Cage Z');
	await page.getByRole('button', { name: 'Save', exact: true }).first().click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.goto(item);
	await expect(page.getByRole('region', { name: 'Details', exact: true })).toContainText('Cage Z');

	await page.goto('/admin/settings/locations');
	await expect(page.locator('main strong', { hasText: 'Cage Z' })).toBeVisible();
	await fits(page, 'locations');
	await page.getByRole('link', { name: '1 item' }).click();
	await expect(page.getByRole('link', { name: /^Take off: Location: / })).toBeVisible();
	await expect(page.locator('tbody')).toContainText('Cage Z');

	await page.goto(item);
	await page.getByRole('link', { name: 'Edit details' }).click();
	await page.getByLabel('Status').selectOption('lost');
	await page.getByRole('button', { name: 'Save', exact: true }).first().click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.goto('/admin/items?status=lost');
	await expect(page.locator('tbody')).toContainText(code);
	// Found again: back in service.
	await page.goto(item);
	await page.getByRole('link', { name: 'Edit details' }).click();
	await page.getByLabel('Status').selectOption('in_service');
	await page.getByRole('button', { name: 'Save', exact: true }).first().click();
	await expect(page.getByText('Saved.')).toBeVisible();
});
