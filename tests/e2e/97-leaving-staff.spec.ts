// Somebody leaves the staff, in a browser: what they still hold is listed first, given to somebody else in the same
// step, and what was left can be given on later. Also with JavaScript off. Phone width, light and dark.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready } from './helpers';

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/leave-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/leave-${label.replace(/\W+/g, '-')}.png`, fullPage: true });
}

test('what they still hold is shown first, and given on in one step, now or later', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Staffing schedule');
	await install(page, 'Class rosters');
	for (const [name, email] of [['Lee Leaver', 'lee@example.org'], ['Sky Stays', 'sky@example.org']]) {
		await page.goto('/admin/settings/people');
		await page.getByText('Add someone', { exact: true }).click();
		await page.getByLabel('Name', { exact: true }).fill(name);
		await page.getByLabel('Email', { exact: true }).fill(email);
		await page.getByLabel(/^Password/).last().fill('a long enough one');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.locator('.staff-list')).toContainText(email);
	}
	// Two shifts, and classes in two terms.
	for (const day of ['Monday', 'Tuesday']) {
		await page.goto('/admin/p/staffing/schedule');
		await page.locator('summary', { hasText: 'Add a shift by hand' }).click();
		const f = page.locator('#add-shift-form');
		await f.locator('select[name="who"]').selectOption({ label: 'Lee Leaver' });
		// Asked where only once there is more than one place.
		if (await f.locator('select[name="place"]').count()) await f.locator('select[name="place"]').selectOption({ label: 'The counter' });
		await f.locator('select[name="day"]').selectOption({ label: day });
		await f.locator('select[name="start"]').selectOption({ label: '10:00 am' });
		await f.locator('select[name="end"]').selectOption({ label: '1:00 pm' });
		await f.getByRole('button').last().click();
		await expect(page.getByText(new RegExp(`Added: Lee Leaver, ${day}`)).first()).toBeVisible();
	}
	await page.goto('/admin/p/rosters');
	await page.getByLabel('Roster file (CSV)').setInputFiles({ name: 'r.csv', mimeType: 'text/csv', buffer: Buffer.from('Class,Name,Email,Instructor,Term\nLeaving 1,Ann Leavetest,ann.lt@example.org,Lee Leaver,Last fall\nLeaving 2,Ann Leavetest,ann.lt@example.org,Lee Leaver,This spring\n') });
	await page.getByRole('button', { name: 'Check the roster' }).click();
	await page.getByRole('button', { name: 'Import 2 rows' }).click();
	await expect(page.getByRole('table', { name: 'Classes' })).toContainText('Leaving 2');

	await page.goto('/admin/settings/people');
	await page.getByText('Change Lee Leaver’s password, role or devices, or remove them').click();
	await page.getByRole('link', { name: 'Remove Lee Leaver' }).click();
	await expect(page.getByRole('heading', { name: 'Remove Lee Leaver', level: 1 })).toBeVisible();
	const shifts = page.getByRole('checkbox', { name: /^2 shifts a week, 6 h/ });
	await expect(shifts).toBeChecked();
	await expect(page.getByRole('checkbox', { name: '1 class to teach, This spring' })).toBeChecked();
	await expect(page.getByRole('checkbox', { name: '1 class to teach, Last fall' })).not.toBeChecked();
	await both(page, 'before');
	await page.locator('select[name="to"]').selectOption({ label: 'Sky Stays' });
	await page.getByRole('checkbox', { name: 'Yes, remove Lee Leaver' }).check();
	await page.getByRole('button', { name: 'Remove Lee Leaver' }).click();
	const said = page.getByRole('status').filter({ hasText: 'is removed and signed out everywhere' });
	await expect(said).toContainText('2 shifts are Sky Stays’s now');
	await expect(said).toContainText('Sky Stays is the instructor of 1 class now');
	await expect(page.getByRole('heading', { name: 'Lee Leaver left', level: 1 })).toBeVisible();
	await both(page, 'after');
	await page.goto('/admin/p/staffing/schedule');
	await expect(page.locator('main')).not.toContainText('Lee Leaver');

	// Later, from the list of people who left, without JavaScript: the class that stayed.
	const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
	const p2 = await plain.newPage();
	await p2.goto('/admin/settings/people');
	await p2.locator('summary', { hasText: 'People who left' }).click();
	await p2.getByRole('link', { name: 'Lee Leaver' }).click();
	await p2.getByRole('checkbox', { name: '1 class to teach, Last fall' }).check();
	await p2.locator('select[name="to"]').selectOption({ label: 'Sky Stays' });
	await p2.getByRole('button', { name: 'Give or stop the ticked ones' }).click();
	await expect(p2.getByText('Sky Stays is the instructor of 1 class now.')).toBeVisible();
	await expect(p2.getByText('Nothing is waiting on Lee Leaver.')).toBeVisible();
	await plain.close();
	// Whoever is left with nothing goes in one step.
	await page.goto('/admin/settings/people');
	await axe(page, 'people, with somebody who left');
});
