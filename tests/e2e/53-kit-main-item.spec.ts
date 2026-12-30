// A kit's main item: on a kit's page each item has a thumbnail and "Make it the main item"; the kit then takes that
// item's model's category (and picture, when it has one), shown on the kit's page and on the Kits list. The Items,
// Kits and Kit models lists show a thumbnail on every row. A kit model's main model gives the kit model its category,
// and its kits without a main item of their own too. Axe light and dark, 320 px.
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

async function oneItem(page: Page, name: string, category: string) {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	// The add form's box: the bulk bar above the list has a Category box too.
	await page.locator('#category').fill(category);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	return (await page.locator('main a.code').first().textContent())!.trim();
}

test('a kit takes its main item’s category, and catalog lists show thumbnails', async ({ page }) => {
	await ready(page);
	const head = await oneItem(page, 'Main Lamp Head', 'Main Lighting');
	const stand = await oneItem(page, 'Main Light Stand', 'Main Grip');

	await page.goto('/admin/kits');
	await page.getByLabel('Name', { exact: true }).fill('Main light kit 1');
	await page.getByRole('button', { name: 'Add kit' }).click();
	await expect(page).toHaveURL(/\/kits\/\d+\?created=1/);
	const kit = page.url().replace(/\?.*$/, '');
	for (const code of [stand, head]) {
		await page.getByLabel('Scan or type the item’s code').fill(code);
		await page.getByRole('button', { name: 'Put in' }).click();
		await expect(page.getByText(new RegExp(`Added .*\\(${code}\\)`))).toBeVisible();
	}
	await expect(page.locator('.facts, dl').filter({ hasText: 'Category' }).first()).toContainText('None');
	await expect(page.locator('.members li .thumb')).toHaveCount(2);

	await page.getByRole('button', { name: `Make it the main item: Main Lamp Head ${head}` }).click();
	await expect(page.getByText(`Main Lamp Head (${head}) is the main item.`)).toBeVisible();
	await expect(page.locator('.members li').first()).toContainText('Main item');
	await expect(page.locator('.members li').first()).toContainText(head);
	await expect(page.getByText('Main Lighting', { exact: true })).toBeVisible();
	await fits(page, 'kit page');

	// The Kits list says it too, with a thumbnail on the row.
	await page.goto('/admin/kits');
	const row = page.locator('tbody tr').filter({ hasText: 'Main light kit 1' });
	await expect(row).toContainText('Main Lighting');
	await expect(row.locator('.thumb')).toHaveCount(1);
	await fits(page, 'kits list');

	// Taken out, it stops being the main one.
	await page.goto(kit);
	await page.getByRole('button', { name: `Take out Main Lamp Head ${head}` }).click();
	await expect(page.getByText('Taken out of the kit. It is now a loose item.')).toBeVisible();
	await expect(page.locator('.facts, dl').filter({ hasText: 'Category' }).first()).toContainText('None');

	// The kind's main model: the kit model takes its category, and the kit with no main item of its own does too.
	await page.getByRole('link', { name: 'Main light kit', exact: true }).click();
	await expect(page).toHaveURL(/\/kits\/models\/\d+$/);
	await expect(page.getByText('Choose a main model')).toBeVisible();
	await page.getByLabel('The model that stands for this kind of kit').selectOption({ label: 'Main Lamp Head' });
	await page.getByRole('button', { name: 'Save main model' }).click();
	await expect(page.getByText('Main Lamp Head is the main model.')).toBeVisible();
	await expect(page.getByText('Main Lighting', { exact: true })).toBeVisible();
	await expect(page.locator('tbody tr .thumb')).toHaveCount(1);
	await fits(page, 'kit model page');
	await page.goto(kit);
	await expect(page.getByText('Main Lighting', { exact: true })).toBeVisible();
	await expect(page.getByText('from Main light kit')).toBeVisible();
	await page.goto('/admin/kits/models');
	await expect(page.locator('tbody tr').filter({ hasText: 'Main light kit' })).toContainText('Main Lighting');

	// Items and Kit models: a thumbnail on every row.
	for (const path of ['/admin/items', '/admin/kits/models']) {
		await page.goto(path);
		const rows = await page.locator('tbody tr').count();
		expect(rows, path).toBeGreaterThan(0);
		await expect(page.locator('tbody tr .thumb')).toHaveCount(rows);
	}
	await fits(page, 'kit models list');
});
