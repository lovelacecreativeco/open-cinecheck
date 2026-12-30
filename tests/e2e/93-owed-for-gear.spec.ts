// What is owed for lost gear, in a browser: a lens is lost, somebody pays a part of it, and then it turns up. The page
// says what to decide, the money goes back, and the lens can be booked. Checked at phone width in light and dark, and
// once with JavaScript off.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready } from './helpers';

test.describe.configure({ mode: 'serial' });
const LENS = 'Owed test lens';

async function both(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('lost, paid for in part, found again, money back', async ({ page }) => {
	await ready(page);
	await install(page, 'Incidents and repairs');
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(LENS);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const code = (await page.locator('tbody tr .code').first().innerText()).trim();

	await page.goto('/admin/p/incidents?report=1');
	await page.getByLabel(/^Scan or type the item/).fill(code);
	await page.getByLabel('What happened').selectOption({ label: 'Lost or missing' });
	await page.getByLabel('What is wrong').fill('Left on the bus.');
	await page.getByRole('button', { name: 'Open the incident' }).click();
	const owed = page.getByRole('region', { name: 'What is owed' });
	await expect(owed.getByRole('heading', { name: 'What is owed' })).toBeVisible();

	// Nobody chosen: said at the box, and what was typed stays.
	await owed.getByLabel('What it comes to').fill('200');
	await owed.locator('select[name="borrower"]').selectOption({ index: 0 });
	await owed.locator('select[name="borrower"]').evaluate((el) => (el as HTMLSelectElement).removeAttribute('required'));
	await owed.getByRole('button', { name: 'Write it down' }).click();
	await expect(page.getByText('Choose who pays for it.').first()).toBeVisible();
	await expect(owed.getByLabel('What it comes to')).toHaveValue('200');
	await owed.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	await owed.getByRole('button', { name: 'Write it down' }).click();
	await expect(page.getByText(/Ada Park owes \$200\.00/).first()).toBeVisible();

	await owed.getByLabel('Amount').first().fill('50');
	await owed.getByLabel('Paid by').selectOption({ label: 'Cash' });
	await owed.getByRole('button', { name: 'Record the payment' }).click();
	await expect(page.getByText('$50.00 received. $150.00 is still owed.').first()).toBeVisible();
	const pdf = await page.request.get((await owed.getByRole('link', { name: 'PDF' }).getAttribute('href'))!);
	expect(pdf.headers()['content-type']).toContain('application/pdf');
	await both(page, 'an incident with a debt');

	const incident = page.url().replace(/[?&]opened=1/, '').replace(/#.*/, '');
	await page.goto('/admin/p/incidents/owed');
	await expect(page.getByText('Still owed: $150.00 in all')).toBeVisible();
	await both(page, 'what is owed');
	await page.goto('/admin/borrowers/1');
	await expect(page.getByText(new RegExp(`Owes \\$150\\.00 for ${LENS}`))).toBeVisible();

	// Scanned at the desk while it is lost: one press to its incident.
	await page.goto('/admin/scan');
	await page.getByLabel('Scan a label').fill(code);
	await page.getByLabel('Scan a label').press('Enter');
	await expect(page.getByRole('link', { name: /^It turned up: incident/ })).toBeVisible();
	await page.goto(incident);
	await page.getByLabel('New status').selectOption({ label: 'It turned up (back in service)' });
	await page.getByRole('button', { name: 'Change the status' }).click();
	await expect(page.getByText('It is back, and it is still owed for')).toBeVisible();
	await page.goto('/admin/p/incidents/owed');
	await expect(page.getByText('It turned up: decide about the money')).toBeVisible();
	await page.goto(incident);
	await owed.locator('summary', { hasText: 'Give money back' }).click();
	await owed.getByLabel('Given back by').selectOption({ label: 'Cash' });
	await owed.getByRole('button', { name: 'Record it as given back' }).click();
	await expect(page.getByText('$50.00 given back. Nothing more is owed.').first()).toBeVisible();
	await expect(owed.getByText(/^It turned up, /)).toBeVisible();
});

test('gear marked lost on its own page gets its incident without JavaScript', async ({ browser, page }) => {
	await ready(page);
	await page.goto(`/admin/models?q=${encodeURIComponent(LENS)}`);
	await page.getByRole('link', { name: LENS }).first().click();
	const item = (await page.locator('tbody tr a[href*="/items/"]').first().getAttribute('href'))!;
	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState(), baseURL: new URL(page.url()).origin });
	const plain = await ctx.newPage();
	await plain.goto(`${item}?edit=details`);
	await plain.locator('select[name="status"]').selectOption('lost');
	await plain.locator('form', { has: plain.locator('select[name="status"]') }).getByRole('button', { name: /^Save/ }).click();
	await plain.goto('/admin/p/incidents/owed');
	await expect(plain.getByText('Lost, and nothing is written down about it')).toBeVisible();
	await plain.getByRole('button', { name: new RegExp(`Open an incident for ${LENS}`) }).click();
	await expect(plain).toHaveURL(/\/incident\?id=\d+/);
	await expect(plain.getByRole('region', { name: 'What is owed' }).getByLabel('What it comes to')).toBeVisible();
	await ctx.close();
});
