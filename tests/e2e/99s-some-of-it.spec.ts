// Handing over only some of what is out: ticked, asked for, and on a booking of the other person's. On a phone and
// without JavaScript for the form; the hand-over itself with it.
import { expect, test } from '@playwright/test';
import { ownGear, axe, borrowerNamed, install, ready } from './helpers';

test('two of three stands go straight to somebody else, and the third stays', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'Walk-in checkout');
	await install(page, 'Equipment handoff');
	await borrowerNamed(page, 'Ben Ode');
	const codes = await ownGear(page, 'Shared stand', 3);
	await page.goto('/admin/p/walk-in');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created/);
	const booking = page.url().replace(/\?.*$/, ''), number = /(\d+)$/.exec(booking)![1];
	for (const c of codes) {
		const box = page.getByLabel('Scan an item or kit label');
		await box.fill(c);
		await box.press('Enter');
		await expect(page.locator('[data-result="ok"]').first()).toContainText(c);
	}

	// Without JavaScript, on a phone.
	const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 700 }, storageState: await page.context().storageState() }), plain = await ctx.newPage();
	await plain.goto(`/admin/p/handoff/new?booking=${number}`);
	expect(await plain.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
	await plain.getByLabel('New student', { exact: true }).selectOption({ label: 'Ben Ode (Video 1)' });
	for (const c of codes.slice(0, 2)) await plain.getByLabel(`Shared stand (${c})`).check();
	await plain.locator('form#ask button[type="submit"], form#ask button:not([type])').first().click();
	await expect(plain).toHaveURL(/\/p\/handoff\?id=\d+$/);
	await ctx.close();

	await page.goto(`/admin/p/handoff/new?booking=${number}`);
	await page.goto('/admin/p/handoff');
	await expect(page.getByText(`#${number} (2 of it)`).first()).toBeVisible();
	await page.getByRole('button', { name: new RegExp(`^Hand over now: #${number}`) }).click();
	await expect(page.getByText(/Handed over: 2 items, on booking #\d+ for Ben Ode\./)).toBeVisible();
	await axe(page, 'handoffs, some of it done');
	await page.getByRole('link', { name: /^Open checkout #\d+/ }).click();
	await expect(page.locator('main')).toContainText('Ben Ode');
	await expect(page.locator('main')).toContainText(codes[0]);
	await page.goto(booking);
	await expect(page.locator('main')).toContainText('Ada Park');
	await expect(page.locator('main')).toContainText(codes[2]);
});
