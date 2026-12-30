// Opening hours in a browser: a pick-up on a Sunday is refused with the reason; so are a return on a Sunday and a
// return time changed to one, with the next open time to use; a closed day is added and listed.
import { expect, test } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';

const nextDay = (weekday: number, h: number) => {
	const d = new Date();
	d.setDate(d.getDate() + (((weekday - d.getDay()) + 7) % 7 || 7));
	d.setHours(h, 0, 0, 0);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(h)}:00`;
};

/** `days` after a datetime-local value, at hour `h`. */
const plus = (v: string, days: number, h: number) => {
	const d = new Date(v);
	d.setDate(d.getDate() + days);
	d.setHours(h, 0, 0, 0);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(h)}:00`;
};

test('a booking outside opening hours is refused with the reason', async ({ page }) => {
	await signIn(page);
	await install(page, 'Opening hours and closures');
	await page.goto('/admin/p/hours');
	await expect(page.getByRole('cell', { name: 'Sunday' })).toBeVisible();
	await axe(page, 'opening hours');
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nHR Light,Lights,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Pickup').fill(nextDay(0, 11)); // a Sunday
	await page.getByLabel('Return').fill(plus(nextDay(0, 11), 2, 12)); // the Tuesday after (counted from the Sunday, so it holds on a Monday too)
	await page.getByLabel('HR Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page.getByText('We’re closed on Sundays, so the pick-up can’t be then.').first()).toBeVisible();
	await expect(page).toHaveURL(/\/bookings\/new/);
	// Marked on the Pickup box, and the summary's link goes there, not to the gear list.
	await expect(page.getByLabel('Pickup')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByRole('link', { name: 'Pickup: see the note under it' })).toHaveAttribute('href', '#pickup');
	await expect(page.locator('#gear.error-text')).toHaveCount(0);
	await axe(page, 'booking refused by opening hours');

	// A return on a closed day is refused under the Return box with the time to use, never moved without a word.
	await page.getByLabel('Pickup').fill(nextDay(5, 10)); // a Friday
	await page.getByLabel('Return').fill(plus(nextDay(5, 10), 2, 12)); // the Sunday after
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page.getByText(/We’re closed on Sundays, so the return can’t be then\. Use Mon, \w+ \d+(, \d{4})?, 5 PM, or an earlier day\./).first()).toBeVisible();
	await expect(page.getByLabel('Return')).toHaveAttribute('aria-invalid', 'true');
	await expect(page).toHaveURL(/\/bookings\/new/);
	// Booked to the Monday instead; changing its return to a Sunday is refused the same way.
	await page.getByLabel('Return').fill(plus(nextDay(5, 10), 3, 12));
	await page.getByLabel('HR Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await page.getByText('Change the return time').click();
	await page.getByLabel('Due back').fill(plus(nextDay(5, 10), 2, 12));
	await page.getByRole('button', { name: 'Change it' }).click();
	await expect(page.getByText(/We’re closed on Sundays, so the return can’t be then\. Use Mon/).first()).toBeVisible();
	await expect(page.getByText('Return time changed.')).toHaveCount(0);

	// Stepping out: said in one press, and it goes by itself (the home page is checked in hours.test.ts, at a set time).
	await page.goto('/admin/p/hours');
	await page.getByLabel('Back in', { exact: true }).selectOption('15');
	await page.getByRole('button', { name: 'Say it' }).click();
	await expect(page.getByText(/^Visitors read “Back at \d+(:\d\d)? [AP]M”/)).toBeVisible();
	await page.getByLabel('Back in', { exact: true }).selectOption('0');
	await page.getByRole('button', { name: 'Say it' }).click();
	await expect(page.getByText('The line is gone.')).toBeVisible();
	await expect(page.getByText(/^Visitors read/)).toHaveCount(0);

	// Close a day: it is listed with its reason.
	await page.goto('/admin/p/hours');
	// Five weeks on, so no other test’s booking falls on it (then it asks first: 83-bad-days).
	await page.getByLabel('Date').fill(plus(nextDay(3, 0), 35, 0).slice(0, 10));
	await page.getByLabel('Why').fill('Inventory day');
	await page.getByRole('button', { name: 'Close it' }).click();
	await expect(page.getByRole('status').filter({ hasText: /Closed on \w+, \w+ \d+(, \d{4})?\./ })).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Inventory day' })).toBeVisible();
	await uninstall(page, 'Opening hours and closures');
});
