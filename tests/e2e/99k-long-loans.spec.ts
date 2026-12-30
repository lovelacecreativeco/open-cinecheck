import { expect, test } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

// A camera somebody keeps: booked with no end date, never late, listed by Long loans until somebody has seen it.
test('a loan with no end date is booked, listed, and given an end', async ({ page }) => {
	const shot = async (name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };
	await signIn(page);
	await uninstall(page, 'Pricing and invoices');
	await install(page, 'Long loans');
	await page.goto('/admin/models');
	await page.locator('input#name').fill('Studio Deck');
	await page.locator('input#category').fill('Cameras');
	await page.locator('input#count').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page.locator('main')).toContainText('Studio Deck');

	await page.goto('/admin/bookings/new?no_end=yes');
	const noEnd = page.getByRole('checkbox', { name: /^No end date/ });
	await expect(noEnd).toBeChecked();
	await axe(page, 'a new booking with no end date');
	await page.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel(/^Studio Deck/).first().fill('1');
	await shot('no-end-new');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/admin\/bookings\/\d+/);
	await expect(page.locator('main')).toContainText('No end date');
	await expect(page.locator('main')).not.toContainText('9999');
	const booking = new URL(page.url()).pathname;

	await page.goto('/admin/items?q=Studio+Deck');
	const code = (await page.locator('main').innerText()).match(/\b[A-Z0-9]{6}\b/)![0];
	await page.goto(booking);
	await page.locator('main').getByLabel(/^Scan/).first().fill(code);
	await page.keyboard.press('Enter');
	await expect(page.locator('main')).toContainText('A long loan');
	await shot('no-end-booking');

	await page.goto('/admin/p/long-loans');
	const row = page.getByRole('row', { name: /Ada Park/ }).filter({ hasText: 'No end date' }).first();
	await expect(row).toBeVisible();
	await axe(page, 'long loans');
	await shot('long-loans');
	await page.setViewportSize({ width: 320, height: 700 });
	await axe(page, 'long loans at 320 px');
	await shot('long-loans-phone');
	await page.setViewportSize({ width: 1280, height: 900 });
	await row.getByRole('button', { name: /^Seen/ }).click();
	await expect(page.getByRole('status').filter({ hasText: 'was seen today' })).toBeVisible();

	// Given an end, it is an ordinary booking again.
	await page.goto(booking);
	await page.locator('summary', { hasText: 'Change the return time' }).click();
	await page.locator('form[action*="due"] input[name="no_end"]').uncheck();
	const d = new Date(Date.now() + 2 * 86_400_000);
	await page.locator('form[action*="due"] input[name="return"]').fill(`${d.toISOString().slice(0, 10)}T12:00`);
	await page.getByRole('button', { name: 'Change it', exact: true }).click();
	await expect(page.locator('main')).toContainText('Return time changed.');
	await page.goto('/admin/p/long-loans');
	await expect(page.locator('main')).toContainText('Nobody has gear on a long loan.');
	await uninstall(page, 'Long loans');
});
