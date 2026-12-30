// What is kept, in a browser: choosing shows what would go and changes nothing, saving needs a tick, and one person's
// details go while their history stays. Also with JavaScript off, at phone width, light and dark.
import { test, expect } from '@playwright/test';
import { axe, ready, signIn } from './helpers';

test('what is kept: look first, then a tick, and it can be undone within the week', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings');
	await page.locator('main').getByRole('link', { name: /^What is kept/ }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'What is kept' })).toBeVisible();
	await expect(page.getByText('Nothing is removed by itself now.')).toBeVisible();
	const shot = async (name: string) => {
		for (const colorScheme of ['light', 'dark'] as const) {
			await page.setViewportSize({ width: 320, height: 800 });
			await page.emulateMedia({ colorScheme });
			await axe(page, `${name} ${colorScheme}`);
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
			if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-320-${colorScheme}.png`, fullPage: true });
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.emulateMedia({ colorScheme: null });
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true });
	};
	await shot('keep');
	await page.getByLabel('Emails that were sent').selectOption('90');
	await page.getByLabel(/^Details of/).selectOption('24');
	await page.getByRole('button', { name: 'See what would go' }).click();
	const card = page.getByRole('region', { name: 'If you save this' });
	await expect(card).toContainText('90 days');
	await expect(card).toContainText('2 years');
	await shot('keep-look');
	await card.getByRole('checkbox', { name: /^Yes, remove/ }).check();
	await card.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toContainText('Change it here before then');
	await page.goto('/admin/settings/keep');
	await expect(page.getByLabel('Emails that were sent')).toHaveValue('90');
	await page.getByLabel('Emails that were sent').selectOption('0');
	await page.getByLabel(/^Details of/).selectOption('0');
	await page.getByRole('button', { name: 'See what would go' }).click();
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Everything is kept.' })).toBeVisible();
});

test('one person’s details go, their booking stays, without JavaScript', async ({ browser, baseURL }) => {
	const ctx = await browser.newContext({ javaScriptEnabled: false, baseURL });
	const page = await ctx.newPage();
	await signIn(page);
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name', { exact: true }).fill('Forget Me');
	await page.getByLabel('Email').fill('forget@example.org');
	await page.getByRole('button', { name: /^Add/ }).first().click();
	await expect(page).toHaveURL(/\/admin\/borrowers\/\d+/);
	const at = new URL(page.url()).pathname, id = at.split('/').pop()!;
	// Nobody with no booking needs it: they can be deleted whole.
	await expect(page.locator('#forget')).toHaveCount(0);
	await page.goto(`/admin/bookings/new?borrower=${id}`);
	await page.locator('input[type="number"]:enabled').first().fill('1');
	await page.getByRole('button', { name: /^(Book|Make|Create|Save)/ }).first().click();
	await expect(page).toHaveURL(/\/admin\/bookings\/\d+/);
	const booking = new URL(page.url()).pathname;
	await page.goto(at);
	await page.locator('#forget summary').click();
	await expect(page.locator('#forget')).toContainText('1 open');
	await page.goto(booking);
	await page.locator('summary').filter({ hasText: /^Cancel this/ }).first().click();
	await page.getByLabel(/Yes, cancel this/).check();
	await page.getByRole('button', { name: /^Cancel this/ }).first().click();
	await expect(page.locator('summary').filter({ hasText: /^Cancel this/ })).toHaveCount(0);
	await page.goto(at);
	await page.locator('#forget summary').click();
	await page.getByRole('checkbox', { name: /^Yes, take their details off/ }).check();
	await page.getByRole('button', { name: 'Remove their details' }).click();
	await expect(page.getByRole('heading', { level: 1, name: `Removed person ${id}` })).toBeVisible();
	await expect(page.getByText('Their details were taken off on')).toBeVisible();
	await expect(page.locator('body')).not.toContainText('forget@example.org');
	await page.goto(booking);
	await expect(page.locator('body')).toContainText(`Removed person ${id}`);
	await page.goto('/admin/borrowers?q=Forget');
	await expect(page.locator('main')).not.toContainText('Forget Me');
	await ctx.close();
});
