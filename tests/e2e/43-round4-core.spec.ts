// Round 4's core fixes, in the browser: a booking for a later day handed over now (refused in words when the gear
// isn't free from now), Settings → Plugins' "Find a plugin" with and without JavaScript, and Today on a school
// program (no rental sample). The rental sample itself is made and removed in tests/unit/rental-sample.test.ts:
// setup runs once per database, in 01-first-run.
import { expect, test, type Page } from '@playwright/test';
import { axe, signIn } from './helpers';

async function importRows(page: Page, rows: string) {
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${rows}\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
}

/** Book one of `model` for Ada Park from day `from` at `fromTime` to day `to` at `toTime` (days from today, in the
 *  program's time zone as the form reads it). Returns the booking's address. */
async function book(page: Page, model: string, from: number, fromTime: string, to: number, toTime: string) {
	await page.goto('/admin/bookings/new');
	const today = (await page.getByLabel('Pickup').inputValue()).slice(0, 10);
	const day = (n: number, time: string) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10) + 'T' + time;
	await page.getByLabel('Pickup').fill(day(from, fromTime));
	await page.getByLabel('Return').fill(day(to, toTime));
	await page.waitForURL(/\?/); // the free numbers follow the dates by themselves
	await expect(page.getByLabel(model, { exact: true })).toBeEnabled();
	const sel = page.locator('select[name="borrower"]');
	const ada = (await sel.locator('option').allTextContents()).find((o) => o.startsWith('Ada Park'));
	await sel.selectOption({ label: ada! });
	await page.getByLabel(model, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	return page.url().replace(/\?.*$/, '');
}

test('a booking for a later day is handed over now, and refused in words when the gear isn’t free from now', async ({ page }) => {
	await signIn(page);
	await importRows(page, 'R4 Field monitor,Cameras,1\nR4 Light meter,Lighting,1');
	await page.goto('/admin/items?q=R4%20Field%20monitor');
	const code = (await page.locator('tbody a.code').first().innerText()).trim();

	// Picked up the day after tomorrow: no scan box, and the notice offers to hand it over now.
	const later = await book(page, 'R4 Field monitor', 2, '09:30', 4, '17:00');
	await page.goto(later);
	await expect(page.getByText(/The labels are scanned out on that day\./)).toBeVisible();
	await expect(page.getByLabel('Scan an item or kit label')).toHaveCount(0);
	await axe(page, 'booking for a later day');
	await page.getByRole('button', { name: 'Hand it over now' }).click();
	await expect(page.getByText('The pickup is now. Scan the labels to hand the gear over.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Hand it over now' })).toHaveCount(0);
	const box = page.getByLabel('Scan an item or kit label');
	await expect(box).toBeVisible();
	await box.fill(code);
	await box.press('Enter');
	await expect(page.locator('[data-result="ok"]').first()).toContainText('is out');

	// The one light meter is booked tomorrow, so a booking for the day after can't have it from now.
	await book(page, 'R4 Light meter', 1, '09:00', 1, '17:00');
	const blocked = await book(page, 'R4 Light meter', 2, '09:00', 3, '17:00');
	await page.goto(blocked);
	await page.getByRole('button', { name: 'Hand it over now' }).click();
	await expect(page.getByRole('alert')).toContainText('R4 Light meter isn’t free from now');
	await expect(page.getByText(/The labels are scanned out on that day\./)).toBeVisible();
	await expect(page.getByLabel('Scan an item or kit label')).toHaveCount(0);
});

test('Settings → Plugins: find a plugin by its words, filter installed or not, and jump to a group', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/plugins');
	const find = page.getByLabel('Find a plugin');
	await expect(find).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Plugin groups' }).getByRole('link', { name: /^Money/ })).toBeVisible();
	await axe(page, 'plugins with the finder');

	// With JavaScript the list follows each key press.
	await find.fill('invoices');
	await expect(page.locator('#plugin-pricing')).toBeVisible();
	await expect(page.locator('#plugin-kiosks')).toHaveCount(0);
	await expect(page.getByText(/\d+ of \d+ shown\./)).toBeVisible();
	const chip = (name: RegExp) => page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name });
	await chip(/^Installed/).click();
	await expect(chip(/^Installed/)).toHaveAttribute('aria-current', 'page');
	// The search stays on as the chips switch.
	await expect(find).toHaveValue('invoices');
	await expect(page.locator('#plugin-pricing')).toHaveCount(0);
	await chip(/^Not installed/).click();
	await expect(page.locator('#plugin-pricing')).toBeVisible();
	// Installed from a filtered list, a plugin stays in view with its answer.
	await page.getByRole('button', { name: 'Install Pricing and invoices' }).click();
	await expect(page.locator('#plugin-pricing').getByText('Pricing and invoices is installed.')).toBeVisible();
	await page.getByRole('button', { name: 'Uninstall Pricing and invoices' }).click();
	const anyway = page.getByRole('button', { name: 'Uninstall anyway' });
	const off = page.getByText('Pricing and invoices is uninstalled');
	await expect(off.or(anyway)).toBeVisible();
	if (await anyway.isVisible()) await anyway.click();
	await expect(off).toBeVisible();
	// Found by what it adds: its row says which line had the word.
	await find.fill('overdue');
	await expect(page.locator('li.plugin .found-by').first()).toContainText(/overdue/i);
	await find.fill('zzzz nothing like this');
	await expect(page.getByText(/No plugin matches “zzzz nothing like this”/)).toBeVisible();
	await page.getByRole('link', { name: 'clear the filters' }).click();
	await expect(page.locator('#plugin-kiosks')).toBeVisible();

	// A jump link goes to its group.
	await page.getByRole('navigation', { name: 'Plugin groups' }).getByRole('link', { name: /^Spaces/ }).click();
	await expect(page).toHaveURL(/#pg-Spaces$/);
});

test('Find a plugin works without JavaScript, as a plain search', async ({ browser }) => {
	const ctx = await browser.newContext({ javaScriptEnabled: false });
	const page = await ctx.newPage();
	await signIn(page);
	await page.goto('/admin/settings/plugins');
	await page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name: /^Not installed/ }).click();
	await page.getByLabel('Find a plugin').fill('slack');
	await page.getByRole('button', { name: 'Find', exact: true }).click();
	await expect(page).toHaveURL(/\/settings\/plugins\?q=slack&show=not&for=all/);
	await expect(page.locator('#plugin-slack')).toBeVisible();
	await expect(page.locator('#plugin-pricing')).toHaveCount(0);
	await expect(page.getByLabel('Find a plugin')).toHaveValue('slack');
	await expect(page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name: /^Not installed/ })).toHaveAttribute('aria-current', 'page');
	await ctx.close();
});

test('Today on a school program has no rental sample, and the sidebar rows are 44 px on a touch screen', async ({ browser }) => {
	const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 1180, height: 820 } });
	const page = await ctx.newPage();
	await signIn(page);
	await page.goto('/admin');
	await expect(page.getByRole('heading', { name: 'The sample' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Remove the sample' })).toHaveCount(0);
	// (pointer: coarse) holds on a touch context: every sidebar link is at least 44 px tall.
	const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
	if (coarse) {
		await page.goto('/admin/models');
		const heights = await page.locator('.side .nav-list a').evaluateAll((as) => as.filter((a) => (a as HTMLElement).offsetParent).map((a) => a.getBoundingClientRect().height));
		expect(heights.length).toBeGreaterThan(3);
		for (const h of heights) expect(h).toBeGreaterThanOrEqual(43.5);
	}
	await ctx.close();
});
