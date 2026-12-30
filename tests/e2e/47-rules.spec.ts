// Settings → Rules: a default and a group's exception set without code; Try a checkout says which value counts and
// why; at the counter a refused checkout lists the rule, and an administrator allows it once with a reason that shows
// on the booking and under the latest refusals. Axe light and dark at 320 px. The rules are cleared at the end.
import { expect, test, type Page } from '@playwright/test';
import { axe, borrowerNamed, ready } from './helpers';

async function check(page: Page, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await axe(page, `${label} ${scheme} 320`);
		await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 900 });
}

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

test('rules: a default, an exception, try a checkout, refused and allowed once', async ({ page }) => {
	await ready(page);
	await borrowerNamed(page, 'Ada Park');
	await borrowerNamed(page, 'Sam Senior', 'Seniors');

	await page.goto('/admin/settings');
	await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Rules' }).click();
	await expect(page.getByRole('heading', { name: 'Rules', level: 1 })).toBeVisible();
	// Every group name in use is a group.
	const groups = page.locator('section', { has: page.locator('#groups-h') });
	await expect(groups.locator('strong').getByText('Seniors', { exact: true })).toBeVisible();
	await check(page, 'rules page');

	// Longest checkout: 2 days for everyone, 7 for Seniors.
	const longest = page.locator('section', { has: page.locator('#rule-longest') });
	await longest.getByLabel('Default (days)').fill('2');
	await longest.getByRole('button', { name: 'Save longest checkout' }).click();
	await expect(longest.getByText('Longest checkout: 2 days for everyone, unless an exception says otherwise.')).toBeVisible();
	await longest.locator('summary', { hasText: 'Add an exception' }).click();
	await longest.locator('select[name="for"]').selectOption({ label: 'Seniors' });
	await longest.getByLabel('Exception (days)').fill('7');
	await longest.getByRole('button', { name: 'Add an exception to longest checkout' }).click();
	await expect(longest.getByText('Longest checkout for Seniors: 7 days.')).toBeVisible();
	await expect(longest.getByText('Group: Seniors • 7 days')).toBeVisible();

	// Try a checkout: five days is fine for Sam (Seniors), refused for Ada (the default).
	const pick = new Date(Date.now() + 3_600_000);
	const back = new Date(pick.getTime() + 5 * 86_400_000);
	const tryBox = page.locator('section', { has: page.locator('#try-h') });
	// The site's word for a borrower: a school's are students.
	const sel = tryBox.getByLabel('Student', { exact: true });
	const sam = (await sel.locator('option').allTextContents()).find((o) => o.startsWith('Sam Senior'))!;
	await sel.selectOption({ label: sam });
	await tryBox.getByLabel('Gear', { exact: true }).selectOption({ label: 'Tripod' });
	await tryBox.getByLabel('Pickup', { exact: true }).fill(local(pick));
	await tryBox.getByLabel('Return', { exact: true }).fill(local(back));
	await tryBox.getByRole('button', { name: 'Try it' }).click();
	await expect(page.getByText('It would pass every rule.')).toBeVisible();
	await expect(page.getByRole('row', { name: /Longest checkout 7 days the exception for Seniors Passes/ })).toBeVisible();
	const adaOpt = (await page.locator('select[name="t_borrower"] option').allTextContents()).find((o) => o.startsWith('Ada Park'))!;
	await page.locator('select[name="t_borrower"]').selectOption({ label: adaOpt });
	await page.getByRole('button', { name: 'Try it' }).click();
	await expect(page.getByText('It would be refused.')).toBeVisible();
	await expect(page.getByRole('row', { name: /Longest checkout 2 days the default Refused: A checkout can run for at most 2 days/ })).toBeVisible();
	await check(page, 'try a checkout, refused');

	// At the counter: refused, the rule named; allowed once with a reason.
	await page.goto('/admin/bookings/new');
	const who = page.locator('select[name="borrower"]');
	await who.selectOption({ label: (await who.locator('option').allTextContents()).find((o) => o.startsWith('Ada Park'))! });
	await page.getByLabel('Pickup', { exact: true }).fill(local(pick));
	await page.getByLabel('Return', { exact: true }).fill(local(back));
	// Whatever is free on these dates (earlier specs may hold every tripod): rules apply to any gear.
	// The free numbers follow the dates by themselves, with the dates in the page's address: wait for that.
	await page.waitForURL(/\?/);
	const free = page.locator('.gear input[type=number]:not([disabled])').first();
	await free.fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Refused by a rule' })).toBeVisible();
	await expect(page.locator('.refused').getByText('Longest checkout:')).toBeVisible();
	await check(page, 'checkout refused by a rule');
	await free.fill('1');
	await page.getByLabel('Allow this once').check();
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page.getByText('Say why it is allowed this once.').first()).toBeVisible();
	await free.fill('1');
	await page.getByLabel('Allow this once').check();
	await page.getByLabel('Why').fill('Week-long documentary shoot, approved by the department');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	await expect(page.getByText(/Allowed once by .*, though Longest checkout refused it\. Reason: “Week-long documentary shoot/)).toBeVisible();

	// On record under the Rules page.
	await page.goto('/admin/settings/rules');
	const rec = page.locator('section', { has: page.locator('#refusals-h') });
	await expect(rec.getByText(/Allowed once/).first()).toBeVisible();
	await expect(rec.getByText(/Refused/).first()).toBeVisible();

});

// The rules are cleared after the test, passed or failed, so one failure here can't refuse checkouts in later files.
test.afterEach(async ({ page }) => {
	await page.goto('/admin/settings/rules');
	const longest = page.locator('section', { has: page.locator('#rule-longest') });
	const remove = longest.getByRole('button', { name: 'Remove the exception for Seniors' });
	if (await remove.count()) {
		await remove.click();
		await expect(longest.getByText('Removed the exception.', { exact: false })).toBeVisible();
	}
	await longest.getByLabel('Default (days)').fill('');
	await longest.getByRole('button', { name: 'Save longest checkout' }).click();
	await expect(longest.getByText(/Longest checkout: No limit \(the most is 366 days\)/)).toBeVisible();
});
