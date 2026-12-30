// Holds in a browser: Ada has a booking, an administrator puts her on hold, the scan is refused with the reason and a
// link; her page says she is on hold; lifted, the scan goes out.
import { expect, test } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

test('a hold refuses checkout, and lifting it lets the gear go out', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nHD Light,Lights,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto('/admin/items?q=HD%20Light');
	const code = (await page.locator('tbody a.code').first().innerText()).trim();
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('HD Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const booking = page.url().replace(/\?.*$/, '');

	await install(page, 'Holds, strikes and no-shows');
	await page.goto('/admin/p/holds');
	await page.locator('#add-hold summary').first().click();
	await page.locator('#add-hold select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	await page.locator('#add-hold').getByLabel('Why (administrators only)').fill('Unpaid replacement');
	await page.getByRole('button', { name: 'Put on hold' }).click();
	await expect(page.getByText('On hold. They can’t book or take gear out until it ends.')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Until lifted' })).toBeVisible();
	await axe(page, 'holds and strikes');

	await page.goto(booking);
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
	await expect(page.getByText('Ada Park is on hold until an administrator lifts it, so nothing can go out to them.')).toBeVisible();
	await axe(page, 'checkout refused by a hold');

	await page.goto('/admin/p/holds');
	await page.getByRole('button', { name: 'Lift the hold' }).click();
	await page.getByRole('dialog').getByRole('button', { name: /Lift the hold|Yes|Confirm/ }).click();
	await expect(page.getByText('Lifted.')).toBeVisible();
	await page.goto(booking);
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.locator('.page-head')).toContainText('Out');
	await expect(page.locator('section, .card').filter({ has: page.getByRole('heading', { name: 'Items handed over' }) }).getByText(code).first()).toBeVisible();
	await uninstall(page, 'Holds, strikes and no-shows');
});
