// Changing a booking after it is made, in the browser.
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('a booked item can’t be deleted, and its import can’t be undone, while a booking needs it', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nR3 Drone,Cameras,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import 1 item$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('R3 Drone', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];

	// Undo now needs a tick, and is refused with the booking named.
	await page.goto('/admin/import');
	const row = page.locator('.recent li').first();
	await row.getByLabel('Yes, take them off').check();
	await row.getByRole('button', { name: /Undo the import/ }).click();
	await expect(page.getByText(/can’t be undone now/)).toContainText(`#${id} (Ada Park)`);

	// Deleting the item is refused the same way, and the booking still has it.
	await page.goto('/admin/items?q=R3%20Drone');
	await page.locator('tbody a.code').first().click();
	await page.locator('summary', { hasText: 'Delete this item' }).click();
	await page.getByLabel(/Yes, delete this item/).check();
	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(page.getByText(/ahead would be short/)).toContainText(`#${id}`);
	await page.goto(`/admin/bookings/${id}`);
	await expect(page.getByText('1 × R3 Drone')).toBeVisible();
});

test('a line can be changed in place, never below what has gone out', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Tripod', { exact: true }).fill('2');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	await page.getByText('Change the number').first().click();
	await page.getByLabel('How many of Tripod').fill('1');
	await page.getByRole('button', { name: 'Save' }).first().click();
	await expect(page.getByText('Updated.')).toBeVisible();
	await page.reload();
	await expect(page.getByText('1 × Tripod')).toBeVisible();
});

test('on a 280 px phone New checkout fits, and the Book it bar only sticks once something is chosen', async ({ page }) => {
	await page.setViewportSize({ width: 280, height: 653 });
	await signIn(page);
	await page.goto('/admin/bookings/new');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(280);
	await expect(page.locator('.book-bar')).not.toHaveClass(/stuck/);
	await page.getByLabel('Tripod', { exact: true }).fill('1');
	await expect(page.locator('.book-bar')).toHaveClass(/stuck/);
});
