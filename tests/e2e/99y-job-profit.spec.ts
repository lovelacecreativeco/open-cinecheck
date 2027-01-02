// What a booking earned, from a day rate to the margin: a cost a day, an order for the booking, another cost, what isn't
// known yet, its report, and who may see it. On a desk screen, and on a phone without JavaScript, light and dark.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, uninstall, workerPage } from './helpers';

const CAM = 'Profit test camera', SUPPLIER = 'Profit test supplier', MINE = ['Job profit', 'Pricing and invoices', 'Suppliers and subrentals', 'Reports and dashboards'];
const fits = async (p: Page, what: string) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(1);
/** The figures at the top of a booking's result: label, then value. */
const top = async (p: Page) => (await p.locator('main').innerText()).replace(/\s+/g, ' ');
let id = '';

test('a booking’s margin: nothing is left out in silence, and each cost lands on it once', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	for (const p of MINE) await install(page, p);
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(CAM);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const model = /\/models\/(\d+)/.exec(page.url())![1];
	await page.goto(`/admin/models/${model}`);
	await page.getByLabel('Day rate (USD)').fill('100');
	await page.locator('form:has([name*="day_rate"])').getByRole('button', { name: /^Save/ }).first().click();
	await page.waitForLoadState('networkidle');
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill('Profit Tester');
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await page.getByLabel(CAM, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	id = /\/bookings\/(\d+)/.exec(page.url())![1];

	// No cost has been said: the margin names what isn't in it, and gives no percentage.
	const own = `/admin/p/profit/booking?id=${id}`;
	await page.goto(own);
	await expect(page.locator('main')).toContainText('Not in it yet');
	await expect(page.locator('main')).toContainText(`What a day of ${CAM} costs`);
	expect(await top(page)).not.toContain('100%');
	await axe(page, 'a result with something missing');

	// A cost a day, written on the model the missing line leads to.
	await page.getByRole('link', { name: `What a day of ${CAM} costs` }).click();
	await expect(page).toHaveURL(/\/models\/\d+/);
	const cost = page.locator('form[action="?/save"]').getByLabel('What a day costs us');
	await cost.fill('twenty');
	await page.locator('form[action="?/save"]').getByRole('button', { name: 'Save', exact: true }).click();
	await expect(cost).toHaveAttribute('aria-invalid', 'true');
	await cost.fill('20');
	await page.locator('form[action="?/save"]').getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.').first()).toBeVisible();
	await axe(page, 'a model with what a day of it costs');
	await page.goto(own);
	await expect(page.locator('main')).not.toContainText('Not in it yet');
	await expect(page.locator('main')).toContainText('80%');

	// An order for this booking alone, then one line of it kept.
	await page.goto('/admin/p/supply/suppliers');
	await page.getByRole('region', { name: 'Add a supplier' }).getByLabel('Name', { exact: true }).fill(SUPPLIER);
	await page.getByRole('region', { name: 'Add a supplier' }).getByRole('button', { name: 'Add the supplier' }).click();
	await page.goto('/admin/p/supply/orders');
	await page.getByRole('region', { name: 'New purchase order' }).getByLabel('Supplier', { exact: true }).selectOption({ label: SUPPLIER });
	await page.getByRole('button', { name: 'Start the order' }).click();
	await expect(page).toHaveURL(/\/p\/supply\/order\?id=\d+/);
	const order = page.url(), line = page.getByRole('region', { name: 'Add a line' });
	await line.getByLabel(/^What it is/).fill('Gaffer tape');
	await line.getByLabel('Price of one (USD)').fill('15');
	await line.getByLabel(/^For \w+ number/).fill(id);
	await line.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByText('Line added.')).toBeVisible();
	await expect(page.getByRole('link', { name: new RegExp(`^\\w+ #${id}$`) }).first()).toBeVisible();
	await page.goto(own);
	await expect(page.locator('main')).toContainText('$15.00');
	await page.goto(order);
	await page.locator('summary', { hasText: 'a line is for' }).click();
	const which = page.locator('form', { has: page.getByRole('button', { name: 'Save', exact: true }) }).filter({ has: page.locator('[name="ours"]') });
	await which.getByLabel(/^For \w+ number/).fill(id);
	await which.getByLabel(/^What happens to it/).selectOption('yes');
	await which.getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForLoadState('networkidle');
	await page.goto(own);
	await expect(page.locator('main')).not.toContainText('$15.00');

	// Another cost, and it can be taken off again.
	await page.getByLabel('What for').fill('Street permit');
	await page.getByLabel(/^What it cost, before tax/).fill('30');
	await page.getByRole('button', { name: 'Add the cost' }).click();
	await expect(page.getByRole('button', { name: 'Take off: Street permit' })).toBeVisible();
	await expect(page.locator('main')).toContainText('$30.00');
	await axe(page, 'a result');

	// On the booking's own page, with a way to where it comes from.
	await page.goto(`/admin/bookings/${id}`);
	const strip = page.locator('.fact-grid.facts'), margin = strip.locator('div', { has: page.getByText('Margin', { exact: true }) }).getByRole('link');
	await expect(margin).toHaveText(/^-?\$[\d,.]+/);
	// On the first screen, on a desk and on a phone, without scrolling.
	for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
		await page.setViewportSize(size);
		const box = (await margin.boundingBox())!;
		expect(box.y + box.height).toBeLessThan(size.height);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await axe(page, 'a booking with its margin');
	await margin.click();
	await expect(page.getByRole('heading', { name: 'Another cost' })).toBeVisible();
});

test('on a phone without JavaScript, light and dark; the reports; and somebody without the right sees none of it', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	const signedIn = await page.context().storageState();
	for (const colorScheme of ['light', 'dark'] as const) {
		const ctx = await browser.newContext({ javaScriptEnabled: false, colorScheme, viewport: { width: 320, height: 640 }, storageState: signedIn }), p = await ctx.newPage();
		for (const at of ['', '?show=back', '?show=low', `/booking?id=${id}`, '/costs', '/costs?show=none']) {
			expect((await p.goto(`/admin/p/profit${at}`))!.status(), at).toBe(200);
			await fits(p, `Job profit ${at} (${colorScheme})`);
		}
		await ctx.close();
	}
	const narrow = await browser.newContext({ colorScheme: 'dark', viewport: { width: 320, height: 640 }, storageState: signedIn }), n = await narrow.newPage();
	for (const at of ['', `/booking?id=${id}`, '/costs']) {
		await n.goto(`/admin/p/profit${at}`);
		await axe(n, `Job profit ${at}, dark, on a phone`);
	}
	await narrow.close();

	for (const [report, words] of [['profit.jobs', 'Margin'], ['profit.path', 'Agreed']] as const) {
		expect((await page.goto(`/admin/p/dashboards/report?name=${report}`))!.status()).toBe(200);
		await expect(page.locator('main')).toContainText(words);
	}

	const worker = await workerPage(browser, page);
	expect((await worker.goto('/admin/p/profit'))!.status()).toBe(403);
	await worker.goto(`/admin/bookings/${id}`);
	await expect(worker.locator('main')).toContainText(CAM);
	await expect(worker.locator('main')).not.toContainText('Margin');
	await worker.context().close();
	for (const p of [...MINE].reverse()) await uninstall(page, p);
});
