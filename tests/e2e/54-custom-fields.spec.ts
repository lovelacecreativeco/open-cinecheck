// Custom fields (opencinecheck.com/docs/developers/core-and-plugins): an administrator adds a text field and a pick list to items under
// Settings → Custom fields; an item's page then has them under More details, saves them, and shows them in the list
// column asked for. Renaming keeps the value; removing takes the values with it. Axe light and dark, 320 px.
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

test('an administrator adds custom fields, and an item keeps their values', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings');
	await page.locator('main').getByRole('link', { name: 'Custom fields' }).click();
	await expect(page.getByRole('heading', { name: 'Custom fields', level: 1 })).toBeVisible();

	// A text field shown as a list column, and a pick list.
	await page.getByLabel('Kept on').selectOption('item');
	await page.getByLabel('Name', { exact: true }).fill('Brand');
	await page.getByLabel('Show it as a column in the list').check();
	await page.getByRole('button', { name: 'Add this field' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.getByLabel('Kept on').selectOption('item');
	await page.getByLabel('Name', { exact: true }).fill('Department');
	await page.getByLabel('Answer').selectOption('select');
	await page.getByLabel('Choices').fill('Camera\nSound');
	await page.getByRole('button', { name: 'Add this field' }).click();
	await expect(page.locator('#kind-item')).toBeVisible();
	await expect(page.getByText('One of a list: Camera, Sound')).toBeVisible();
	await fits(page, 'custom fields');

	// An item's page has them under More details.
	await page.goto('/admin/items');
	await page.locator('main tbody a').first().click();
	await expect(page).toHaveURL(/\/items\/\d+$/);
	const item = page.url();
	await page.getByRole('link', { name: 'Edit more details' }).click();
	await expect(page.getByRole('group', { name: 'More details' })).toBeVisible();
	await page.getByLabel('Brand').fill('Aputure');
	await page.getByLabel('Department').selectOption('Sound');
	await page.getByRole('button', { name: 'Save', exact: true }).first().click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.goto(item);
	const more = page.getByRole('region', { name: 'More details' });
	await expect(more).toContainText('Aputure');
	await expect(more).toContainText('Sound');
	await page.goto('/admin/items');
	await expect(page.locator('thead')).toContainText('Brand');
	await expect(page.locator('tbody')).toContainText('Aputure');

	// Renamed, the value stays; removed, it goes.
	await page.goto('/admin/settings/fields');
	await page.getByRole('link', { name: 'Change Brand' }).click();
	// The change form replaces the add form once the page has moved: type into it, not the one going away.
	await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
	await page.getByLabel('Name', { exact: true }).fill('Maker');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page).toHaveURL(/saved=/);
	await page.goto(item);
	await expect(page.getByRole('region', { name: 'More details' })).toContainText(/Maker\s*Aputure/);
	await page.goto('/admin/settings/fields');
	const dept = page.locator('li', { hasText: 'Department' });
	await dept.getByLabel('Yes, remove it and its values').check();
	await dept.getByRole('button', { name: 'Remove Department' }).click();
	await expect(page.getByText('Removed, with the 1 value it held.')).toBeVisible();
	await page.goto(item);
	await expect(page.getByLabel('Department')).toHaveCount(0);
});
