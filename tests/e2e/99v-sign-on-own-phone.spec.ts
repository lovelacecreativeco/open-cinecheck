// The borrower signs the checkout agreement on their own phone: the counter shows a code, the phone opens it without
// signing in, and the counter's page says so by itself. The link is good once, and only the newest one works.
import { expect, test } from '@playwright/test';
import { ownGear, axe, install, ready, uninstall } from './helpers';

test('a code on the counter’s screen, the signature from a phone, and a link that is spent', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'Walk-in checkout');
	const [code] = await ownGear(page, 'Signed stand', 1);
	await install(page, 'Checkout agreement');
	try {
		await page.goto('/admin/p/walk-in');
		await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
		await page.getByRole('button', { name: 'Start scanning' }).click();
		await expect(page).toHaveURL(/\/bookings\/\d+\?created/);
		const id = /bookings\/(\d+)/.exec(page.url())![1];
		const box = page.getByLabel('Scan an item or kit label');
		await box.fill(code);
		await box.press('Enter');
		await expect(page.locator('[data-result="waiting"]')).toBeVisible();

		await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
		await page.getByRole('button', { name: 'Sign on their own phone' }).click();
		await expect(page.getByRole('heading', { name: 'Sign on their own phone' })).toBeVisible();
		const first = (await page.locator('.address').innerText()).trim();
		await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
		await page.getByRole('button', { name: 'Sign on their own phone' }).click();
		await expect(page.locator('.address')).not.toHaveText(first);
		const link = (await page.locator('.address').innerText()).trim();
		await axe(page, 'a code to sign with a phone');

		// Their phone: signed in to nothing, and the first link is no use any more.
		const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, colorScheme: 'dark' }), phone = await ctx.newPage();
		expect((await phone.goto(first))!.status()).toBeGreaterThanOrEqual(200);
		await expect(phone.getByRole('button', { name: 'Sign for this gear' })).toHaveCount(0);
		await phone.goto(link);
		await expect(phone.getByText('Signed stand').first()).toBeVisible();
		expect(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
		await axe(phone, 'the agreement on their own phone');
		for (const tick of await phone.locator('.section-agree input').all()) await tick.check();
		await phone.getByLabel('Type your full name').fill('Ada Park');
		await phone.getByRole('button', { name: 'I can’t draw a signature' }).click();
		await phone.getByRole('button', { name: 'Sign for this gear' }).click();
		await expect(phone.getByRole('button', { name: 'Sign for this gear' })).toHaveCount(0);
		await expect(phone.locator('main')).toContainText('igned');

		// The counter hears of it without a press.
		await expect(page.getByText('Signed on their phone.')).toBeVisible({ timeout: 15_000 });
		await phone.goto(link);
		await expect(phone.getByRole('button', { name: 'Sign for this gear' })).toHaveCount(0);
		await ctx.close();
	} finally {
		await uninstall(page, 'Checkout agreement');
	}
});
