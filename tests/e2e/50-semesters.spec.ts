// Semesters in a browser: an administrator adds a term with a back-by day and a break, a checkout that would come back
// after the back-by day is refused on the Return box with the day to use, one inside it books, and the booking says
// the back-by day. With Calendar on, the term's days show on the week. Its plugin card says it works with Calendar.
// New pages pass axe, light and dark, and fit 320 px. Semesters and Calendar are uninstalled at the end.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

const p2 = (n: number) => String(n).padStart(2, '0');
/** A local day `n` days from today, as a date box takes it. */
const dayFrom = (n: number) => {
	const d = new Date();
	d.setDate(d.getDate() + n);
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

async function fits(page: Page, label: string) {
	const url = page.url();
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('a term: a checkout past its back-by day is refused, one inside it books, and its days show on the Calendar', async ({ page }) => {
	await ready(page);
	await install(page, 'Semesters');
	await page.goto('/admin/p/semesters');
	await expect(page.getByRole('heading', { level: 1, name: 'Semesters' })).toBeVisible();
	await page.getByLabel('Name', { exact: true }).fill('Term test');
	await page.getByLabel('First day', { exact: true }).fill(dayFrom(-10));
	await page.getByLabel('Last day', { exact: true }).fill(dayFrom(30));
	await page.getByLabel('Everything back by').fill(dayFrom(6));
	await page.getByRole('button', { name: 'Add the term' }).click();
	// Adding it opens the term's own page.
	await expect(page.getByRole('heading', { level: 1, name: 'Term test' })).toBeVisible();
	await expect(page.getByText('Term test is added.')).toBeVisible();
	// Its end is near (everything back in 6 days), so it says what is left to close it.
	const closing = page.getByRole('table', { name: 'Closing the term' });
	await expect(closing).toContainText('Gear still out');
	await expect(closing).toContainText('Not added yet');
	await fits(page, 'term');

	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nTerm Light,Lights,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Pickup').fill(`${dayFrom(1)}T11:00`);
	await page.getByLabel('Return').fill(`${dayFrom(9)}T12:00`);
	await page.getByLabel('Term Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	// Said once, under Return: the summary at the top and the refusal box point to it.
	await expect(page.getByText(/In Term test everything is due back by .+\. Choose that day or earlier\./)).toHaveCount(1);
	await expect(page.getByText(/In Term test everything is due back by .+\. Choose that day or earlier\./)).toBeVisible();
	await expect(page.getByRole('link', { name: 'Return: see the note under it' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'see Return, above' })).toBeVisible();
	await expect(page.getByLabel('Return')).toHaveAttribute('aria-invalid', 'true');

	await page.getByLabel('Return').fill(`${dayFrom(5)}T12:00`);
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await expect(page.getByText(/Term test: everything back by/).first()).toBeVisible();
	// Cancel it, so later files find the light free.
	await page.locator('summary', { hasText: /^Cancel this/ }).click();
	await page.getByLabel(/Yes, cancel this/).check();
	await page.getByRole('button', { name: /^Cancel this/ }).click();
	await expect(page.locator('summary', { hasText: /^Cancel this/ })).toHaveCount(0);

	await install(page, 'Calendar');
	await page.goto(`/admin/p/calendar?week=${dayFrom(6)}`);
	await expect(page.getByRole('cell', { name: 'Everything back by' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Term test' }).first()).toBeVisible();
	await fits(page, 'calendar with a term');

	// Its page says what it works with.
	await page.goto('/admin/settings/plugins/semesters');
	await expect(page.getByRole('region', { name: 'Works with' })).toContainText('Calendar (installed)');

	// Gone again: what a plugin knows is kept when it is uninstalled, and another term over these days would be refused.
	await page.goto('/admin/p/semesters');
	await page.getByRole('link', { name: 'Term test' }).first().click();
	await page.locator('summary', { hasText: 'Remove the term' }).click();
	const gone = page.locator('form#remove-form');
	for (const box of await gone.getByRole('checkbox').all()) await box.check();
	await gone.getByRole('button', { name: 'Remove the term' }).click();
	await expect(page.getByRole('link', { name: 'Term test' })).toHaveCount(0);

	await uninstall(page, 'Calendar');
	await uninstall(page, 'Semesters');
});
