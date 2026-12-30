import { expect, test } from '@playwright/test';
import { axe, signIn } from './helpers';

// Gear left at the counter with no time to scan it: said in one press, no longer late, still out until it is scanned.
test('a pile dropped off is no longer late, and is scanned in later', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/models');
	await page.locator('input#name').fill('Drop Light');
	await page.locator('input#category').fill('Lighting');
	await page.locator('input#count').fill('2');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page.locator('main')).toContainText('Drop Light');

	await page.goto('/admin/bookings/new');
	await page.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	const gear = page.getByLabel(/^Drop Light/).first();
	await gear.fill('1');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/admin\/bookings\/\d+/);
	const at = new URL(page.url()).pathname;
	await expect(page.getByRole('button', { name: 'It’s here, no time to scan it' })).toHaveCount(0);

	await page.goto('/admin/items?q=Drop+Light');
	const code = (await page.locator('main').innerText()).match(/\b[A-Z0-9]{6}\b/)![0];
	await page.goto(at);
	await page.locator('main').getByLabel(/^Scan/).first().fill(code);
	await page.keyboard.press('Enter');
	const press = page.getByRole('button', { name: 'It’s here, no time to scan it' });
	await expect(press).toBeVisible();
	await press.click();
	await expect(page.locator('main')).toContainText('not scanned in yet');
	await axe(page, 'a booking dropped off');
	const shot = async (name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };
	await shot('dropped-booking');

	await page.goto('/admin');
	await expect(page.locator('main')).toContainText('dropped off, to scan in');
	await shot('dropped-today');
	await page.setViewportSize({ width: 375, height: 812 });
	await axe(page, 'Today with a pile dropped off, on a phone');
	await shot('dropped-today-phone');
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(at);
	await page.getByRole('button', { name: 'The rest wasn’t there' }).click();
	await expect(press).toBeVisible();
	await press.click();
	await expect(press).toHaveCount(0);

	await page.goto('/admin/scan');
	await page.locator('input[name="code"]').first().fill(code);
	await page.keyboard.press('Enter');
	await expect(page.locator('main')).toContainText('Recorded as back');
	await page.goto(at);
	await expect(page.locator('main')).not.toContainText('not scanned in yet');
});
