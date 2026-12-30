// A van with what lives in it: added, given a paper that runs out soon and a loadout, booked with that loadout in one press,
// scanned out with one label, driven, checked in whole, and kept off the road; the same pages without JavaScript.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ready, uninstall } from './helpers';

const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true }); };
/** The page as it is, on a phone and in the dark, without anything running off the side. */
async function looks(page: Page, name: string) {
	await shot(page, name);
	await axe(page, name);
	await page.setViewportSize({ width: 320, height: 720 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} at 320 px`).toBeLessThanOrEqual(320);
	await page.setViewportSize({ width: 390, height: 844 });
	await shot(page, `${name}-phone`);
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.setViewportSize({ width: 1280, height: 900 });
	await shot(page, `${name}-dark`);
	await axe(page, `${name}, dark`);
	await page.emulateMedia({ colorScheme: 'light' });
}
const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000), p = (x: number) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const broken: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => broken.push(e.message)); });
test.afterEach(() => expect(broken.splice(0), 'went wrong in the browser').toEqual([]));

test('a van is added, booked with a loadout in one press, goes out with one scan, and its trip is written', async ({ page, browser }) => {
	await ready(page);
	for (const p of ['Packages', 'Vehicles']) await install(page, p);
	await borrowerNamed(page, 'Ada Park');
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill('Truck light');
	await page.getByLabel('Keep it as').selectOption('serial');
	await page.getByLabel('How many').fill('3');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	await page.goto('/admin/p/packages');
	await page.locator('form:has(button:text-is("Make the package")) input[name=name]').fill('Two-light interview');
	await page.getByRole('button', { name: 'Make the package' }).click();
	const add = page.locator('form:has(select[name=part])');
	await add.locator('select[name=part]').selectOption((await add.locator('select[name=part] option', { hasText: 'Truck light' }).first().getAttribute('value'))!);
	await add.locator('input[name=qty]').fill('2');
	await add.getByRole('button', { name: 'Add to the package' }).click();
	await expect(page.getByText('2 × Truck light in it now.')).toBeVisible();

	await page.goto('/admin/p/vehicles');
	await expect(page.getByText('No vehicles yet')).toBeVisible();
	await page.locator('main').getByRole('link', { name: 'Add a vehicle' }).first().click();
	await looks(page, 'van-add');
	await page.getByLabel('Name', { exact: true }).fill('Sprinter');
	await page.getByLabel(/^License plate/).fill('8ABC123');
	await page.getByLabel(/^Seats/).fill('3');
	await page.getByLabel(/^On the dial now/).fill('41200');
	await page.getByRole('button', { name: 'Add the vehicle' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Sprinter' })).toBeVisible();
	await page.locator('summary', { hasText: 'Add a paper' }).click();
	const paper = page.locator('form:has(button:text-is("Add the paper"))');
	await paper.getByLabel(/^What it is/).selectOption('insurance');
	await paper.getByLabel(/^Good through/).fill(day(12));
	await paper.getByRole('button', { name: 'Add the paper' }).click();
	await expect(page.getByText(/Insurance runs out in 1[123] days/).first()).toBeVisible();
	await page.getByLabel(/^Offer a package as a loadout/).selectOption({ label: 'Two-light interview' });
	await page.getByRole('button', { name: 'Offer it' }).click();
	await expect(page.getByText('The loadouts are saved.')).toBeVisible();
	await looks(page, 'van');
	const van = page.url().replace(/[&#].*$/, '');

	// One press, and the van and its loadout are both on the new booking.
	await page.getByRole('link', { name: 'Book it with Two-light interview' }).click();
	await expect(page).toHaveURL(/bookings\/new/);
	await page.waitForLoadState('networkidle');
	await page.locator('select[name=borrower]').selectOption({ index: 1 });
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/\?.*$/, '');
	await expect(page.locator('main')).toContainText('Sprinter');
	await expect(page.locator('main')).toContainText('Truck light');
	await page.goto(van);
	await page.getByRole('link', { name: 'Its kit and label' }).click();
	const label = (await page.locator('main dd .mono').first().textContent())!.trim();
	await page.goto(booking);
	await page.locator('input[name="code"]').first().fill(label);
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-result="ok"] .verdict')).toContainText('Sprinter');
	await page.goto(van);
	await expect(page.locator('main')).toContainText('Out with');
	await page.goto('/admin/p/vehicles');
	await expect(page.getByRole('img', { name: /The next two weeks of Sprinter: Out with/ })).toBeVisible();
	await looks(page, 'vans');

	// The trip, without JavaScript.
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() }), p = await plain.newPage();
	await p.goto(`/admin/p/vehicles/trip?booking=${booking.split('/').pop()}`);
	await expect(p.getByRole('heading', { level: 1 })).toContainText('Sprinter');
	await p.getByLabel(/^Somebody else’s name/).fill('Kim Ito');
	await p.locator('input[name="distance_back"]').fill('41100');
	await p.getByRole('button', { name: 'Save the trip' }).click();
	await expect(p.getByText(/less on the dial than the 41,200/).first()).toBeVisible();
	await p.locator('input[name="distance_back"]').fill('41320');
	await p.getByRole('button', { name: 'Save the trip' }).click();
	await expect(p.getByText('The trip is saved.')).toBeVisible();
	await expect(p.locator('main')).toContainText('120');
	await plain.close();
	await page.goto(`/admin/p/vehicles/trip?booking=${booking.split('/').pop()}`);
	await looks(page, 'van-trip');

	// Back with its own label, since nothing else lives in it.
	await page.goto('/admin/checkin');
	await page.locator('input[name="code"]').first().fill(label);
	await page.keyboard.press('Enter');
	await expect(page.getByText(/^Sprinter \([A-Z0-9]{6}\) is back$/)).toBeVisible();
	await page.goto('/admin/p/vehicles/trips');
	await expect(page.getByRole('row', { name: /Sprinter.*Kim Ito.*120.*Back/ })).toBeVisible();
	await looks(page, 'van-trips');
});

test('a day in the shop can’t be booked, and the menu goes with the plugin', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/p/vehicles');
	await page.getByRole('link', { name: 'Sprinter', exact: true }).click();
	await page.locator('summary', { hasText: 'Keep it off the road' }).click();
	const form = page.locator('form:has(button:text-is("Keep it off the road"))');
	await form.getByLabel(/^From/).fill(`${day(30)}T08:00`);
	await form.getByLabel(/^Until/).fill(`${day(32)}T18:00`);
	await form.getByLabel(/^Why/).fill('New tires');
	await form.getByRole('button', { name: 'Keep it off the road' }).click();
	await expect(page.getByText('It is kept off the road then.')).toBeVisible();
	await page.goto(`${await page.getByRole('link', { name: 'Book Sprinter' }).getAttribute('href')}&pickup=${day(31)}T10:00&return=${day(33)}T10:00`);
	await page.waitForLoadState('networkidle');
	await page.locator('select[name=borrower]').selectOption({ index: 1 });
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page.getByText('Sprinter: none free.')).toBeVisible();
	await expect(page).not.toHaveURL(/\/bookings\/\d+/);
	await page.goto('/admin/p/vehicles/papers');
	await expect(page.getByRole('row', { name: /Sprinter.*Insurance/ })).toBeVisible();
	await uninstall(page, 'Vehicles');
	await uninstall(page, 'Packages');
	await page.goto('/admin/kits');
	await expect(page.getByRole('link', { name: 'Sprinter' }).first()).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Main' }).getByText('Vehicles')).toHaveCount(0);
});
