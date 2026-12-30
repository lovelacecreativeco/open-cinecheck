// Calendar and Waitlist in a browser. Calendar: a booking shows in its week, a feed link is made and read signed out
// (the booking's UID in it), turned off, and then answers 404. Waitlist: Ada is added for a model and listed.
import { expect, test } from '@playwright/test';
import { axe, install, signIn } from './helpers';

test('the week shows a booking; a feed link serves it signed out until it is turned off', async ({ page, browser }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nCal Light,Lights,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	// A Wednesday at least two days out, 10 am to 4 pm: inside opening hours if the Hours plugin is on.
	const d = new Date(Date.now() + 2 * 86400_000);
	d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7));
	const pickup = `${d.toISOString().slice(0, 10)}T10:00`;
	await page.locator('input[name="pickup"]').fill(pickup);
	await page.locator('input[name="return"]').fill(`${d.toISOString().slice(0, 10)}T16:00`);
	await page.getByLabel('Cal Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];

	await install(page, 'Calendar');
	await page.goto(`/admin/p/calendar?week=${pickup.slice(0, 10)}`);
	await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible();
	const link = page.getByRole('link', { name: `Ada Park (#${id})` }).first();
	await expect(link).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Pick-up' }).first()).toBeVisible();
	await axe(page, 'calendar week');
	// Filtered to its own model, it is still there.
	await page.getByLabel('Only this model').selectOption({ label: 'Cal Light' });
	await page.getByRole('button', { name: 'Show', exact: true }).click();
	await expect(page.getByRole('link', { name: `Ada Park (#${id})` }).first()).toBeVisible();
	await page.getByRole('link', { name: 'Next week' }).click();
	await expect(page).toHaveURL(/week=\d{4}-\d{2}-\d{2}/);

	await page.goto('/admin/p/calendar/feeds');
	await page.getByLabel(/Name it/).fill('My phone');
	await page.getByRole('button', { name: 'Make a feed link' }).click();
	await expect(page.getByText('Made. Copy the link')).toBeVisible();
	const url = await page.locator('#reveal-value').inputValue();
	expect(url).toMatch(/\/pub\/calendar\/files\/feed\/[0-9a-f]{48}\.ics$/);
	await axe(page, 'calendar feeds');

	const outside = await browser.newContext();
	const res = await outside.request.get(url);
	expect(res.status()).toBe(200);
	expect(res.headers()['content-type']).toContain('text/calendar');
	const ics = await res.text();
	expect(ics).toContain('BEGIN:VCALENDAR\r\n');
	expect(ics.replace(/\r\n[ \t]/g, '')).toMatch(new RegExp(`UID:booking-${id}@`));
	expect(ics).toContain('SUMMARY:Ada Park: Cal Light');

	await page.reload();
	await expect(page.getByRole('cell', { name: 'My phone' })).toBeVisible();
	await page.getByRole('button', { name: 'Turn off' }).first().click();
	await page.getByRole('dialog').getByRole('button', { name: /Turn off|Yes|Confirm/ }).click();
	await expect(page.getByText('Turned off.')).toBeVisible();
	const gone = await outside.request.get(url);
	expect(gone.status()).toBe(404);
	const made = await outside.request.get(url.replace(/[0-9a-f]{48}\.ics$/, `${'0'.repeat(48)}.ics`));
	expect(made.status()).toBe(404);
	expect(await made.text()).toBe(await gone.text());
	await outside.close();
});

test('staff put Ada on the waitlist for a model and see her listed', async ({ page }) => {
	await signIn(page);
	await install(page, 'Waitlist');
	await page.goto('/admin/p/waitlist');
	await expect(page.getByRole('heading', { level: 1, name: 'Waitlist' })).toBeVisible();
	await axe(page, 'waitlist, empty');
	const add = page.locator('form').filter({ has: page.getByRole('button', { name: 'Add to the waitlist' }) });
	await add.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	await add.locator('select[name="gear"]').selectOption({ label: 'Cal Light' });
	await add.getByLabel('How many').fill('1');
	const next = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
	await add.getByLabel('Pick-up').fill(`${next}T10:00`);
	await add.getByLabel('Return').fill(`${next}T16:00`);
	await page.getByRole('button', { name: 'Add to the waitlist' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Added.' })).toBeVisible();
	const row = page.getByRole('row').filter({ hasText: 'Ada Park' });
	await expect(row).toContainText('1 × Cal Light');
	await expect(row.getByRole('button', { name: 'Book it' })).toBeVisible();
	await axe(page, 'waitlist with an entry');
});
