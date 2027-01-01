// What used to go wrong without a word: a booking's note, a box of cables scanned back, a day closed with bookings on
// it, gear that is out in an audit, time kept free between bookings, and a kit with a piece in maintenance.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });
const p = (n: number) => String(n).padStart(2, '0');
/** That `weekday` of the first full week at least a week ahead, `days` later, at `h`: always in order, whatever today is. */
const at = (weekday: number, h: number, days = 0) => {
	const d = new Date();
	d.setDate(d.getDate() + 7 + ((8 - d.getDay()) % 7) + (weekday - 1) + days);
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(h)}:00`;
};
async function book(page: Page, who: string, gear: string, n: number, from: string, to: string, note = '') {
	await borrowerNamed(page, who);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: `${who} (Video 1)` });
	await page.getByLabel('Pickup').fill(from);
	await page.getByLabel('Return').fill(to);
	await page.getByLabel(gear, { exact: true }).fill(String(n));
	if (note) await page.getByLabel('Note (optional)').fill(note);
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
}
const small = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('a note is on the booking, and a counted label asks how many came back', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nBD Lamp,Bad day gear,2\nBD Stand,Bad day gear,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill('BD Cable');
	await page.getByLabel('Keep it as').selectOption('bulk');
	await page.getByLabel('How many').fill('20');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/created=1/);
	const label = (await page.locator('.code, .mono').filter({ hasText: /^[A-Z0-9-]{6,}$/ }).first().innerText()).trim();

	const now = new Date();
	const today = (h: number) => { const d = new Date(now.getTime() + h * 3600_000); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
	await book(page, 'Bea Note', 'BD Cable (counted)', 8, today(0), today(20), 'Her mother picks it up');
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await expect(page.getByLabel('Note', { exact: true }).first()).toContainText('Her mother picks it up');
	await page.getByText('Change the note').click();
	await page.getByRole('textbox', { name: 'Note' }).first().fill('Her brother picks it up');
	await page.getByRole('button', { name: 'Save the note' }).click();
	await expect(page.getByText('Note saved.')).toBeVisible();
	await axe(page, 'booking with a note');

	const out = page.locator('form[action="?/countOut"]');
	await out.getByLabel('Count out').fill('8');
	await out.getByRole('button', { name: 'Count out' }).click();
	await expect(page.getByText(/8 out/).first()).toBeVisible();
	await page.reload();
	if (!(await page.locator('#incode').isVisible())) await page.locator('summary', { hasText: 'Check in' }).click();
	await page.locator('#incode').fill(label);
	await page.locator('#incode').press('Enter');
	await expect(page.getByText('How many came back?').first()).toBeVisible();
	await axe(page, 'how many came back');
	await page.setViewportSize({ width: 320, height: 700 });
	await small(page);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.locator('#incode-back').fill('5');
	await page.locator('.how-many').first().getByRole('button', { name: 'Count back' }).click();
	await expect(page.getByText(/3 out/).first()).toBeVisible();
});

test('closing a day shows what it falls on first, and a pick-up left there stays listed', async ({ page }) => {
	await ready(page);
	await install(page, 'Opening hours and closures');
	await book(page, 'Cal Closed', 'BD Lamp', 1, at(1, 10), at(3, 15));
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await book(page, 'Dee Early', 'BD Lamp', 1, at(3, 11), at(4, 12));
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const dee = page.url().match(/bookings\/(\d+)/)![1];
	await page.goto('/admin/p/hours');
	await page.getByLabel('Date').fill(at(3, 0).slice(0, 10));
	await page.getByLabel('Why').fill('Power is off');
	await page.getByRole('button', { name: 'Close it' }).click();
	await expect(page.getByText('Nothing has changed yet.')).toBeVisible();
	await expect(page.locator('tr', { hasText: 'Cal Closed' })).toContainText(/Moves to \w+/);
	await expect(page.locator('tr', { hasText: 'Dee Early' })).toContainText('Stays. Agree another time with them');
	await axe(page, 'before closing a day');
	await page.setViewportSize({ width: 320, height: 700 });
	await small(page);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.getByRole('button', { name: 'Close it' }).click();
	// At least these two: a booking an earlier file made so many days ahead can fall on that day too.
	await expect(page.getByText(/Closed on .* [1-9]\d* returns? due then moved to when we’re open\. [1-9]\d* times? needs? a look/)).toBeVisible();
	await page.goto('/admin/p/hours');
	await expect(page.locator('tr', { hasText: 'Dee Early' })).toContainText('Pick-up');
	await axe(page, 'opening hours with something left');
	await page.goto(`/admin/bookings/${dee}`);
	await expect(page.getByText('Picked up when we’re closed')).toBeVisible();
	await page.goto('/admin/p/hours');
	await page.locator('tr', { hasText: 'Dee Early' }).getByRole('button', { name: /It’s fine/ }).click();
	await expect(page.getByText('Taken off the list.')).toBeVisible();
	await expect(page.locator('tr', { hasText: 'Dee Early' })).toHaveCount(0);
	await uninstall(page, 'Opening hours and closures');
});

test('time between bookings: how many are closer is said before it is saved, then a new one is refused', async ({ page }) => {
	await ready(page);
	await book(page, 'Eli First', 'BD Stand', 1, at(1, 9), at(1, 12));
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await book(page, 'Fay Second', 'BD Stand', 1, at(1, 12), at(1, 14));
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await page.goto('/admin/settings/rules');
	const rule = page.locator('section', { has: page.locator('#rule-gap') });
	await rule.getByText('Add an exception').click();
	await rule.locator('#for-gap').selectOption({ label: 'BD Stand' });
	await rule.getByLabel(/^Exception/).fill('60');
	await rule.getByRole('button', { name: /Add an exception to/ }).click();
	await expect(rule.getByText(/Nothing is saved yet\. 2 (checkouts|bookings) are already closer together than 1 hour/)).toBeVisible();
	await axe(page, 'time between bookings asked');
	await rule.getByRole('button', { name: 'Save it anyway' }).click();
	await expect(rule.getByText('Time between checkouts for BD Stand: 1 hour.')).toBeVisible();
	await book(page, 'Gil Third', 'BD Stand', 1, at(1, 14), at(1, 16));
	await expect(page).toHaveURL(/\/bookings\/new/);
	await expect(page.getByText(/BD Stand is kept free for 1 hour between (checkouts|bookings)/).first()).toBeVisible();
});

test('an audit lists what is out as out, and a kit names the piece that keeps it here', async ({ page }) => {
	await ready(page);
	await install(page, 'Inventory audits');
	await page.goto('/admin/p/audits');
	await page.locator('select[name="scope"]').selectOption({ label: 'Category: Bad day gear' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page.getByText('Out with somebody')).toBeVisible();
	await page.getByRole('button', { name: 'Close the audit' }).click();
	await expect(page.getByRole('button', { name: /Look again for these 3/ })).toBeVisible();
	await axe(page, 'closed audit');
	await page.getByRole('button', { name: /Look again for these 3/ }).click();
	await expect(page.getByRole('heading', { name: /second look/ })).toBeVisible();
	await page.getByRole('button', { name: 'Close the audit' }).click();
	await page.getByLabel('All 3 are lost').check();
	await axe(page, 'not found twice');
	const csv = await page.request.get((await page.getByRole('link', { name: 'As a spreadsheet (CSV)' }).getAttribute('href'))!);
	expect(await csv.text()).toContain('Missing,BD Lamp');
	await uninstall(page, 'Inventory audits');

	await page.goto('/admin/kits');
	const kits = await page.locator('main a[href^="/admin/kits/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
	await page.goto(kits.find((h) => /^\/admin\/kits\/\d+$/.test(h))!);
	await expect(page.getByRole('heading', { name: 'In this kit' })).toBeVisible();
	const at_ = page.url(), piece = await page.locator('.members a[href^="/admin/items/"]').first().getAttribute('href');
	const status = async (to: string) => {
		await page.goto(`${piece}?edit=details`);
		if (!(await page.getByLabel('Status').count())) await page.locator('a.part-edit').first().click();
		await page.getByLabel('Status').selectOption(to);
		await page.getByRole('button', { name: 'Save', exact: true }).first().click();
		await expect(page.getByText('Saved.')).toBeVisible();
	};
	await status('maintenance');
	await expect(page.getByText(/can’t go out yet/)).toBeVisible();
	await page.goto(at_);
	await expect(page.getByText(/can’t go out yet/)).toBeVisible();
	await axe(page, 'kit that can’t go out');
	await status('in_service');
	await expect(page.getByText(/can’t go out yet/)).toHaveCount(0);
});
