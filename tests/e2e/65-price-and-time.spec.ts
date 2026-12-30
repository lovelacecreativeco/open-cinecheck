// A rental's price and time at the counter: handed over a day early it costs what was booked, a gear list's day rates go
// on its models, and past its return time the page says what to do instead of offering a scan that is refused.
import { expect, test } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

const local = (h: number) => { const d = new Date(Date.now() + h * 3600_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

test('day rates in a gear list, an early hand-over at the booked price, and the damage page with nothing chosen', async ({ page }) => {
	await ready(page);
	await install(page, 'Pricing and invoices');
	const check = async (csv: string) => {
		await page.goto('/admin/sheets?sheet=items');
		await page.getByLabel('Paste your gear list').fill(csv);
		await page.getByRole('button', { name: 'Check it' }).click();
	};
	await check('Name,Qty,Day rate\nEarly dolly,2,$45.00\n');
	await expect(page.getByText(/Columns read: Name as Model, Qty as Quantity, Day rate/)).toBeVisible();
	await page.getByRole('button', { name: 'Apply', exact: true }).first().click();
	await expect(page.getByText('2 items added')).toBeVisible();
	// The model has a rate now: another in a file is said, and left.
	await check('Name,Serial,Day rate\nEarly dolly,ED-9,$50.00\n');
	await expect(page.getByText(/Early dolly: day rate \$45\.00.*, the file says \$50\.00/)).toBeVisible();
	await axe(page, 'a model keeps its rate');

	// Booked for tomorrow, one day; handed over now, still one day.
	await page.goto(`/admin/bookings/new?pickup=${local(26)}&return=${local(48)}`);
	await page.locator('#borrower').selectOption((await page.locator('#borrower option', { hasText: 'Ada Park' }).first().getAttribute('value'))!);
	await page.getByRole('spinbutton', { name: /^Early dolly/ }).fill('1');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await expect(page.getByText(/For 1 day/).first()).toBeVisible();
	await expect(page.getByText('The price stays as booked.')).toBeVisible();
	await page.getByRole('button', { name: 'Hand it over now' }).click();
	await expect(page.getByText(/The pickup is now/)).toBeVisible();
	await expect(page.getByText(/For 1 day/).first()).toBeVisible();
	await page.getByText(/No label to scan\? Hand one over/).click();
	await page.locator('.hand-list button').first().click();
	await expect(page.locator('.handed td.code').first()).toBeVisible();

	// Damaged or missing: nothing is chosen for them.
	await page.getByRole('link', { name: 'Missing or damaged?' }).click();
	await expect(page.locator('input[name=what]:checked')).toHaveCount(0);
	await axe(page, 'damaged or missing');
	await uninstall(page, 'Pricing and invoices');
});
