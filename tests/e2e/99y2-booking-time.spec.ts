// Staff time on a booking: Start and Stop from its own page, minutes written down after, a cost an hour, and the margin with
// it. On a desk screen, and on a phone without JavaScript, light and dark.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, uninstall, workerPage } from './helpers';

const CAM = 'Time test camera', MINE = ['Time on bookings', 'Job profit', 'Pricing and invoices', 'Reports and dashboards'];
const fits = async (p: Page, what: string) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(1);
let id = '';

test('the timer is one press from the booking, and its hours are in the margin', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	for (const p of MINE) await install(page, p);
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(CAM);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill('Time Tester');
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await page.getByLabel(CAM, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	id = /\/bookings\/(\d+)/.exec(page.url())![1];

	// Start, on the booking's page, and back on it with the button to stop.
	const strip = page.locator('.fact-grid.facts');
	await expect(strip).toContainText('None yet');
	await strip.getByRole('button', { name: 'Start my timer' }).click();
	await expect(page).toHaveURL(new RegExp(`/bookings/${id}\\?pressed=booking-time$`));
	await expect(strip).toContainText('yours since');
	// Said on top, in sight, and the scan box didn't take the page away from it.
	await expect(page.getByRole('status').filter({ hasText: 'yours since' })).toBeInViewport();
	expect(await page.evaluate(() => scrollY)).toBeLessThan(5);
	// A slip of the finger isn't time. Pressed at once: past ten seconds it counts, so nothing slow goes in between.
	await strip.getByRole('button', { name: 'Stop my timer' }).click();
	await expect(strip).toContainText('None yet');

	// Written down after, with what can't be true refused in words.
	await strip.getByRole('link', { name: 'None yet' }).click();
	await expect(page.getByRole('heading', { name: `Staff time on #${id}` })).toBeVisible();
	await page.locator('summary', { hasText: 'Write down time' }).click();
	const add = page.locator('form', { has: page.getByRole('button', { name: 'Write it down' }) });
	await add.getByLabel(/^Minutes/).fill('90');
	await add.getByLabel(/^What it was/).selectOption({ label: 'Prep' });
	await add.getByLabel(/^A note/).fill('Two lenses cleaned');
	await add.getByRole('button', { name: 'Write it down' }).click();
	await expect(page.getByText('Written down: 1 h 30 min.')).toBeVisible();
	await expect(page.locator('main')).toContainText('Two lenses cleaned');
	await axe(page, 'staff time on a booking');

	// Nobody has said what an hour costs: the margin says so, and leads to where it is said.
	await page.goto(`/admin/p/profit/booking?id=${id}`);
	await expect(page.locator('main')).toContainText('What an hour of staff time costs');
	await page.goto('/admin/p/booking-time/costs');
	const pay = page.locator('form', { has: page.getByRole('button', { name: 'Save', exact: true }) });
	// It offers whoever's time is in no margin yet, and an earlier test may have left somebody else's.
	await pay.getByLabel('Who', { exact: true }).selectOption({ label: 'Sam Rivera' });
	await expect(pay.getByLabel(/^Hours they work/)).toBeHidden();
	await pay.getByLabel(/^They are paid/).selectOption({ label: 'By the year' });
	// Wide enough to read which it is.
	expect((await pay.getByLabel(/^They are paid/).boundingBox())!.width).toBeGreaterThan(200);
	await pay.getByLabel(/^Pay/).fill('56400');
	await pay.getByLabel(/^On top/).fill('20');
	await pay.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.locator('.field-error, .error-summary').first()).toBeVisible();
	await pay.getByLabel(/^Hours they work/).fill('1880');
	await pay.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.locator('main')).toContainText('$36.00');
	await axe(page, 'what staff cost');
	await page.goto(`/admin/p/profit/booking?id=${id}`);
	await expect(page.locator('main')).toContainText('Staff time: 1 h 30 min');
	await expect(page.locator('main')).toContainText('$54.00');

	// Put right.
	await page.goto(`/admin/p/booking-time/booking?id=${id}`);
	await page.getByRole('button', { name: /^Change .*prep$/ }).click();
	const change = page.getByRole('region', { name: /^Change .* time$/ });
	await change.getByLabel(/^Minutes/).fill('60');
	await change.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('heading', { name: /^Change / })).toHaveCount(0);
	await expect(page.locator('main')).toContainText('$36.00');
});

test('on a phone without JavaScript, light and dark; the reports; and staff see hours, never a cost', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	const signedIn = await page.context().storageState();
	for (const colorScheme of ['light', 'dark'] as const) {
		const ctx = await browser.newContext({ javaScriptEnabled: false, colorScheme, viewport: { width: 320, height: 640 }, storageState: signedIn }), p = await ctx.newPage();
		for (const at of ['', `/booking?id=${id}`, '/costs']) {
			expect((await p.goto(`/admin/p/booking-time${at}`))!.status(), at).toBe(200);
			await fits(p, `Time on bookings ${at} (${colorScheme})`);
		}
		await p.goto(`/admin/bookings/${id}`);
		await p.getByRole('button', { name: 'Start my timer' }).click();
		await expect(p).toHaveURL(new RegExp(`/bookings/${id}\\?pressed=booking-time$`));
		await fits(p, `a booking with a timer (${colorScheme})`);
		await p.getByRole('button', { name: 'Stop my timer' }).click();
		await expect(p.getByRole('button', { name: 'Start my timer' })).toBeVisible();
		await ctx.close();
	}
	const narrow = await browser.newContext({ colorScheme: 'dark', viewport: { width: 320, height: 640 }, storageState: signedIn }), n = await narrow.newPage();
	for (const at of ['', `/booking?id=${id}`, '/costs']) {
		await n.goto(`/admin/p/booking-time${at}`);
		await axe(n, `Time on bookings ${at}, dark, on a phone`);
	}
	await narrow.close();

	for (const [report, words] of [['booking-time.time', 'Minutes for each piece'], ['booking-time.paid', 'which isn’t installed']] as const) {
		expect((await page.goto(`/admin/p/dashboards/report?name=${report}`))!.status()).toBe(200);
		await expect(page.locator('main')).toContainText(words);
	}

	const worker = await workerPage(browser, page);
	expect((await worker.goto('/admin/p/booking-time/costs'))!.status()).toBe(403);
	await worker.goto(`/admin/p/booking-time/booking?id=${id}`);
	await expect(worker.locator('main')).toContainText('1 h');
	await expect(worker.locator('main')).not.toContainText('$');
	// Somebody else's time isn't theirs to take off.
	await expect(worker.getByRole('button', { name: /^Take off/ })).toHaveCount(0);
	await worker.goto(`/admin/bookings/${id}`);
	await worker.getByRole('button', { name: 'Start my timer' }).click();
	await page.goto(`/admin/bookings/${id}`);
	await expect(page.locator('.fact-grid.facts')).toContainText(/since \d/);
	await axe(worker, 'a booking with a timer running');
	await worker.getByRole('button', { name: 'Stop my timer' }).click();
	await worker.context().close();
	for (const p of [...MINE].reverse()) await uninstall(page, p);
});
