// Catalog checks before saving: Add items on a model refuses a serial typed twice and one the model already has (naming
// the item), keeping what was typed; an item's own serial can't be changed to another item's. A model with an option
// says what goes with it when deleted. On Items, ticked items go to Print labels. Axe light and dark, 320 px.
import { expect, test, type Page } from '@playwright/test';
import { axe, ready } from './helpers';

const MODEL = 'Check Recorder';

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

test('serials are checked before saving, and ticked items print their labels', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(MODEL);
	await page.getByLabel('Keep it as').selectOption('serial');
	await page.getByLabel('How many').fill('0');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const model = page.url().replace(/\?.*$/, '');

	const add = page.locator('form[action="?/add"]');
	await add.getByLabel('Or serial numbers, one per line').fill('CR-1\nCR-2');
	await add.getByRole('button', { name: 'Add items' }).click();
	await expect(page.locator('tbody tr')).toHaveCount(2);

	// Typed twice: refused, nothing added, the list stays.
	await add.getByLabel('Or serial numbers, one per line').fill('CR-3\ncr-3');
	await add.getByRole('button', { name: 'Add items' }).click();
	await expect(page.getByText('Serial number cr-3 is in the list twice. Each item has its own.')).toBeVisible();
	await expect(add.getByLabel('Or serial numbers, one per line')).toHaveValue('CR-3\ncr-3');
	await expect(page.locator('tbody tr')).toHaveCount(2);
	await fits(page, 'add items refused');

	// Already on the model: refused, and the item that has it is named.
	await page.goto(model);
	await add.getByLabel('Or serial numbers, one per line').fill('cr-1');
	await add.getByRole('button', { name: 'Add items' }).click();
	await expect(page.getByText(/^Item \S+ of this model already has serial number cr-1\.$/)).toBeVisible();

	// An item can't take another item's serial; keeping its own is fine.
	await page.goto(model);
	await page.locator('tbody tr', { hasText: 'CR-2' }).getByRole('link').first().click();
	await expect(page).toHaveURL(/\/items\/\d+$/);
	await page.getByRole('link', { name: 'Edit details' }).click();
	await page.getByLabel('Serial number', { exact: true }).fill('CR-1');
	await page.locator('form[action^="?/save#"]:has([name="serial"])').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText(/already has serial number CR-1\./)).toBeVisible();
	await expect(page.getByLabel('Serial number', { exact: true })).toHaveValue('CR-1');
	await page.getByLabel('Serial number', { exact: true }).fill('CR-2');
	await page.locator('form[action^="?/save#"]:has([name="serial"])').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText(/already has serial number/)).toHaveCount(0);

	// Ticked items on Items go to Print labels.
	await page.goto(`/admin/items?q=${encodeURIComponent(MODEL)}`);
	await page.locator('input[name="ids"]').first().check();
	// With a row ticked the bar opens by itself.
	const print = page.getByRole('button', { name: 'Print their labels' });
	if (!(await print.isVisible())) await page.getByText('Change several at once').click();
	await print.click();
	await expect(page).toHaveURL(/\/labels\?.*ids=\d+/);
	await expect(page.getByRole('heading', { name: '1 label: the 1 item you picked' })).toBeVisible();
	await axe(page, 'labels for ticked items');

	// A model with no items and one option: deleting it says the option goes with it.
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(`${MODEL} Two`);
	await page.getByLabel('Keep it as').selectOption('serial');
	await page.getByLabel('How many').fill('0');
	await page.getByRole('button', { name: 'Add model' }).click();
	await page.getByLabel('Add an option').fill('Black');
	await page.locator('form[action="?/addOption"]').getByRole('button', { name: 'Add' }).click();
	await page.getByRole('heading', { name: 'Delete this model' }).click();
	await expect(page.getByText('Deleting it also removes its 1 option.')).toBeVisible();
});
