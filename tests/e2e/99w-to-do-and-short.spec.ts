// Tasks and keywords on a record, time off asked and answered, a booking that comes up short of gear, a supplier's
// bill, and an Excel file: on a desk screen, on a phone, and without JavaScript.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, opened, ready, uninstall, workerPage } from './helpers';

const LAMP = 'Short test lamp';
const fits = async (p: Page, what: string) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(1);
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
let booking = '';

test('a booking comes up short: its page, Home and the list say so, with a task on it', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	for (const p of ['Incidents and repairs', 'Tasks', 'Keywords']) await install(page, p);
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(LAMP);
	await page.getByLabel('How many').fill('2');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const model = /\/models\/(\d+)/.exec(page.url())![1], code = (await page.locator('tbody tr .code').first().innerText()).trim();
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill('Short Tester');
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await page.getByLabel(LAMP, { exact: true }).fill('2');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	booking = page.url().replace(/[?#].*$/, '');
	await expect(page.locator('#short')).toHaveCount(0);

	// One of the two breaks before the pickup.
	await page.goto('/admin/p/incidents');
	const report = await opened(page, 'report');
	await report.getByLabel('Scan or type the item or kit code').fill(code);
	await report.getByLabel('What happened').selectOption('damage');
	await report.getByLabel(/^What is wrong/).fill('The dimmer sticks');
	await report.getByLabel(/take it out of service anyway/).check();
	await report.getByRole('button', { name: 'Open the incident' }).click();
	await expect(page).toHaveURL(/incidents\/incident\?id=\d+/);

	await page.goto(booking);
	await expect(page.locator('#short')).toContainText(`${LAMP}: 2 booked, 1 free then.`);
	await axe(page, 'a booking short of gear');

	// To do about it, from the booking's own page, on a phone without JavaScript.
	const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 640 }, storageState: await page.context().storageState() }), p = await ctx.newPage();
	await p.goto(booking);
	await p.goto((await p.getByRole('link', { name: 'Add a task' }).first().getAttribute('href'))!);
	await p.getByLabel(/^What is to be done/).fill('Borrow a lamp for Short Tester');
	await p.getByLabel(/^By/).fill(day(-1));
	await p.locator('main').getByRole('button', { name: 'Add it' }).click();
	await expect(p).toHaveURL(/p\/tasks\/task\?id=\d+/);
	await fits(p, 'a task');
	await p.goto('/admin/p/tasks');
	await expect(p.locator('main')).toContainText('Borrow a lamp for Short Tester');
	await fits(p, 'the tasks');
	await ctx.close();
	await page.goto('/admin');
	await expect(page.locator('main')).toContainText('1 task of yours is due');
	await page.goto('/admin/p/tasks');
	await axe(page, 'tasks');
	await page.getByRole('button', { name: /^Done/ }).first().click();
	await expect(page.locator('main')).not.toContainText('Borrow a lamp for Short Tester');

	// Words of your own on the lamp, and everything they are on.
	await page.goto(`/admin/models/${model}`);
	await page.getByRole('link', { name: 'Add keywords' }).first().click();
	await page.locator('main').getByLabel(/^Keywords/).fill('Fragile, Needs a stand');
	await page.locator('main').getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.locator('main')).toContainText('Added Fragile, Needs a stand.');
	await page.locator('main').getByRole('link', { name: 'Fragile' }).click();
	await expect(page.locator('main')).toContainText(LAMP);
	await axe(page, 'a keyword');

	// Nothing is offered for a record that isn't there.
	await page.goto('/admin/p/incidents/incident?id=99999');
	await expect(page.locator('main')).toContainText('isn’t here');
	await expect(page.getByRole('link', { name: 'Add a task' })).toHaveCount(0);
});

test('time off is asked for by one and answered by another', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'Staffing schedule');
	const jo = await workerPage(browser, page);
	await jo.goto('/admin/p/staffing/leave');
	const form = await opened(jo, 'ask-form');
	await form.getByLabel(/^First day/).fill(day(20));
	await form.getByLabel(/^Last day/).fill(day(22));
	await form.getByLabel(/^Note/).fill('My sister’s wedding');
	await form.getByRole('button', { name: 'Ask' }).click();
	await expect(jo.locator('main')).toContainText('Waiting');
	await page.goto('/admin/p/staffing/leave');
	await expect(page.locator('main')).toContainText('My sister’s wedding');
	await axe(page, 'time off, waiting for an answer');
	await page.getByRole('button', { name: /^Approve: Jo Worker/ }).click();
	await expect(page.locator('main')).toContainText('Who is off');
	await jo.reload();
	await expect(jo.locator('main')).toContainText('Approved');
	await jo.setViewportSize({ width: 320, height: 640 });
	await fits(jo, 'time off');
	await jo.context().close();
	await uninstall(page, 'Staffing schedule');
});

test('a supplier’s bill is written down, approved and paid in two parts', async ({ page }) => {
	await ready(page);
	await install(page, 'Suppliers and subrentals');
	await page.goto('/admin/p/supply/suppliers');
	const add = page.locator('form:has(input[name="name"])').first();
	await add.evaluate((e) => { for (let d = e.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true; });
	await add.getByLabel(/^Name/).fill('Bill Test Supply');
	await add.getByRole('button').last().click();
	await expect(page).toHaveURL(/supply\/supplier\?id=\d+/);
	await page.goto('/admin/p/supply/add-bill');
	const m = page.locator('main');
	await m.getByLabel(/^Supplier/).first().selectOption({ label: 'Bill Test Supply' });
	await m.getByLabel(/^Its number/).fill('BT-1');
	await m.getByLabel(/^Before tax/).fill('100.00');
	await page.setViewportSize({ width: 320, height: 800 });
	await fits(page, 'a new bill');
	await page.setViewportSize({ width: 1280, height: 800 });
	await m.getByRole('button', { name: 'Save it' }).click();
	await expect(page).toHaveURL(/supply\/bill\?id=\d+/);
	await m.getByRole('button', { name: /^Approve it/ }).click();
	await axe(page, 'a bill to pay');
	for (const amount of ['60.00', '40.00']) {
		await m.locator('form').filter({ has: page.getByRole('button', { name: 'Write it down' }) }).getByLabel(/^(Amount|How much)/).fill(amount);
		await m.getByRole('button', { name: 'Write it down' }).click();
		await expect(m.getByRole('status').or(m.locator('.notice')).first()).toBeVisible();
	}
	await expect(m).toContainText('Paid');
	await expect(m.getByRole('button', { name: 'Write it down' })).toHaveCount(0);
	await uninstall(page, 'Suppliers and subrentals');
});

test('a sheet comes as an Excel file too', async ({ page }) => {
	await ready(page);
	const r = await page.request.get('/admin/sheets/models/export.xlsx');
	expect(r.status()).toBe(200);
	expect(r.headers()['content-type']).toContain('spreadsheetml');
	expect((await r.body()).subarray(0, 2).toString()).toBe('PK');
	for (const p of ['Tasks', 'Keywords', 'Incidents and repairs']) await uninstall(page, p);
});
