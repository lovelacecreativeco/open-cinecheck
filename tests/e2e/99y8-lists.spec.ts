// Bookings and Who has what as spreadsheets: sorted by a heading, narrowed, with the columns a person chose, and saved as they are.
// Money comes from Pricing and goes with it. Each kind of thing has a color of its own. All of it works without JavaScript too.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { axe, borrowerNamed, install, ownGear, ready, uninstall } from './helpers';

const broken: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => broken.push(e.message)); });
test.afterEach(() => expect(broken.splice(0), 'went wrong in the browser').toEqual([]));

/** As it is, on a phone and in the dark, with nothing running off the side. */
async function looks(page: Page, name: string) {
	await axe(page, name);
	await page.setViewportSize({ width: 320, height: 720 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} at 320 px`).toBeLessThanOrEqual(320);
	await axe(page, `${name}, on a phone`);
	// Every view is in sight: none of them is cut off at the edge of the line.
	for (const width of [1200, 1280, 1366, 1440, 1600]) {
		await page.setViewportSize({ width, height: 900 });
		expect(await page.locator('.list-tools .ui-tabs ul').evaluate((ul) => ul.scrollWidth - ul.clientWidth), `${name}: views cut off at ${width} px`).toBeLessThanOrEqual(0);
	}
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.emulateMedia({ colorScheme: 'dark' });
	await axe(page, `${name}, dark`);
	await page.emulateMedia({ colorScheme: 'light' });
}
/** One piece, booked for somebody and handed over. */
async function out(page: Page, who: string, code: string, gear: string) {
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: who });
	await page.getByLabel(gear, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];
	await page.goto(`/admin/bookings/${id}`);
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('region', { name: 'Items handed over' })).toContainText(code);
}
const firsts = (page: Page) => page.locator('tbody tr td:first-child').allInnerTexts();
/** A browser without JavaScript, signed in as this one is. */
async function plain(page: Page) {
	const c = await page.context().browser()!.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
	return c.newPage();
}
let codes: string[] = [];

test('Who has what is a row for each thing: sorted by a heading, narrowed by class, in groups, and saved as it is', async ({ page }) => {
	test.setTimeout(120_000);
	await ready(page);
	codes = await ownGear(page, 'List lamp', 3);
	await borrowerNamed(page, 'Zed Alder', 'Listclass One');
	await borrowerNamed(page, 'Amy Zorn', 'Listclass Two');
	await out(page, 'Zed Alder (Listclass One)', codes[0], 'List lamp');
	await out(page, 'Amy Zorn (Listclass Two)', codes[1], 'List lamp');

	await page.goto('/admin/who?q=List+lamp');
	await expect(page.locator('tbody tr')).toHaveCount(2);
	await page.getByRole('columnheader', { name: 'Student' }).getByRole('link').first().click();
	await expect(page.locator('th[aria-sort=ascending]')).toContainText('Student');
	expect((await firsts(page))[0]).toContain('Amy Zorn');
	await page.getByRole('columnheader', { name: 'Student' }).getByRole('link').first().click();
	await expect(page.locator('th[aria-sort=descending]')).toContainText('Student');
	expect((await firsts(page))[0]).toContain('Zed Alder');

	// Each class has a color of its own, and the same one on both lists.
	const color = async (name: string) => page.locator('tbody .tag, tbody [class*=tint-]').filter({ hasText: name }).first().evaluate((e) => getComputedStyle(e).backgroundColor);
	const one = await color('Listclass One');
	await looks(page, 'who has what, sorted');

	// Without JavaScript: the filter is a form, and what it narrows to comes off again by a link.
	const still = await plain(page);
	await still.goto('/admin/who?q=List+lamp');
	await still.locator('summary, button').filter({ hasText: 'Filter' }).first().click();
	await still.locator('select[name=group]').selectOption('Listclass One');
	await still.locator('form', { has: still.locator('select[name=group]') }).getByRole('button', { name: 'Show these' }).click();
	await expect(still.locator('tbody tr')).toHaveCount(1);
	await expect(still.locator('tbody tr')).toContainText('Zed Alder');
	await still.goto('/admin/who?q=List+lamp&by=person');
	await expect(still.locator('tr.under')).toHaveCount(2);
	await still.context().close();

	const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download as CSV' }).click()]);
	const csv = readFileSync(await file.path(), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
	expect([file.suggestedFilename(), csv.length]).toEqual(['who-has-what.csv', 3]);
	expect(csv[1]).toContain('Zed Alder');
	expect(csv.join('\n')).toContain(codes[1]);

	await page.goto('/admin/bookings?q=List+lamp');
	expect(await color('Listclass One')).toBe(one);
});

test('the columns somebody chose stay on this device, and a plugin’s come and go with it', async ({ page }) => {
	test.setTimeout(120_000);
	await ready(page);
	await install(page, 'Pricing and invoices');
	await page.goto('/admin/bookings?q=List+lamp');
	await expect(page.getByRole('columnheader', { name: 'Still owed' })).toBeVisible();
	await page.locator('summary, button').filter({ hasText: 'Columns' }).first().click();
	await page.getByRole('checkbox', { name: 'Still owed' }).uncheck();
	await page.getByRole('checkbox', { name: 'Days late' }).check();
	await axe(page, 'the columns to choose from');
	await page.locator('form', { has: page.getByRole('checkbox', { name: 'Days late' }) }).getByRole('button', { name: 'Show these' }).click();
	await expect(page).toHaveURL(/bookings\?q=List/);
	await expect(page.getByRole('columnheader', { name: 'Still owed' })).toHaveCount(0);
	await expect(page.getByRole('columnheader', { name: 'Days late' })).toBeVisible();
	await looks(page, 'bookings with other columns');
	await page.goto('/admin/bookings?show=out');
	await expect(page.getByRole('columnheader', { name: 'Days late' })).toBeVisible();

	// The plugin goes, and its columns with it; an address that sorted by one still opens.
	await uninstall(page, 'Pricing and invoices');
	await page.goto('/admin/bookings?sort=-pricing.owed');
	await expect(page.getByRole('columnheader', { name: 'Comes to' })).toHaveCount(0);
	expect(await page.locator('tbody tr').count()).toBeGreaterThan(0);

	// The usual ones again, without JavaScript.
	const still = await plain(page);
	await still.goto('/admin/bookings');
	await still.locator('summary, button').filter({ hasText: 'Columns' }).first().click();
	await still.getByRole('button', { name: /usual/i }).click();
	await expect(still.getByRole('columnheader', { name: 'Days late' })).toHaveCount(0);
	await still.context().close();
});

test('each area of the menu has its color, on its icon there and on its shortcuts', async ({ page }) => {
	await ready(page);
	await page.goto('/admin');
	const ink = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).getPropertyValue('--a').trim());
	const all = await Promise.all(['operations', 'resources', 'settings'].map((k) => ink(`.area-${k}`)));
	expect(new Set(all).size).toBe(3);
	await page.goto('/admin/settings');
	await axe(page, 'Settings in the areas’ colors');
});
