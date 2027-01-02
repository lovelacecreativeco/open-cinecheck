// Price lists and the damage waiver in a browser. An administrator makes a price list (15% off, Support at 20%),
// gives it to a company from the company's page; a contact's invoice prices the tripod at the list and says so; the
// damage waiver (10%, set in Pricing's settings) is added to the draft and taxed with it; the issued invoice's PDF
// prints both; the list then changes and the issued invoice doesn't. The price list pages pass axe, light and dark,
// with no sideways scroll at 320 px. Plugins and the waiver setting are left as they were found.
import { test, expect, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, pluginGear, ready, uninstall } from './helpers';
import { pdfText } from '../helpers/pdf-text';

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
}

/** Open a fold (some start open: Make a price list, while there are none). */
async function unfold(page: Page, title: string) {
	const fold = page.locator('details').filter({ has: page.locator('summary', { hasText: title }) }).first();
	if ((await fold.getAttribute('open')) === null) await fold.locator('summary').first().click();
	await expect(fold).toHaveAttribute('open', /.*/);
}

const installed = async (page: Page, name: string) => {
	await page.goto('/admin/settings/plugins');
	return (await page.getByRole('button', { name: `Uninstall ${name}`, exact: true }).count()) > 0;
};

/** Pricing's damage waiver percent, typed in its settings; the value it had before. */
async function waiverPct(page: Page, pct: string): Promise<string> {
	await page.goto('/admin/settings/plugins/pricing');
	const box = page.locator('#ps-pricing-waiver_pct');
	await expect(box).toBeVisible();
	const was = await box.inputValue();
	await box.fill(pct);
	const save = page.getByRole('button', { name: 'Save Pricing and invoices settings' });
	await save.click();
	await expect(save).toBeEnabled();
	await page.reload();
	await expect(box).toHaveValue(pct);
	return was;
}

test('a price list given to a company prices its contact’s invoice; the damage waiver is added and taxed', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Lena Ortiz');
	const had = { pricing: await installed(page, 'Pricing and invoices'), crm: await installed(page, 'CRM') };
	await install(page, 'Pricing and invoices');
	await install(page, 'CRM');
	const wasPct = await waiverPct(page, '10');

	await page.goto('/admin/models?q=Plugin');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();

	// A price list: 15% off, Support (the tripod's category) 20% off.
	// The Invoices list's other pages are two short labeled lists, not one line of links.
	await page.goto('/admin/p/pricing');
	await expect(page.getByRole('list', { name: 'Money', exact: true }).getByRole('link', { name: 'Quotes' })).toBeVisible();
	await page.getByRole('list', { name: 'Prices and rules' }).getByRole('link', { name: 'Price lists' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/price-lists/);
	await unfold(page, 'Make a price list');
	await page.getByLabel('Name', { exact: true }).fill('Dockside rate');
	await page.getByLabel('Percent off the day rates').fill('15');
	await page.getByRole('button', { name: 'Make the price list' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/price-lists\?id=\d+/);
	const listUrl = page.url().replace(/&.*$/, '');
	await expect(page.getByRole('heading', { level: 1, name: 'Price list: Dockside rate' })).toBeVisible();
	await unfold(page, 'Give a category its own percent');
	await page.getByLabel('Category', { exact: true }).selectOption({ label: 'Support' });
	await page.getByLabel('Percent off its day rates').fill('20');
	await page.getByRole('button', { name: 'Save the percent' }).click();
	await expect(page.getByRole('table', { name: 'Categories with their own percent' }).getByText('Support')).toBeVisible();

	// A company with Lena as its contact, given the list from its own page.
	await page.goto('/admin/p/crm/company');
	await page.getByLabel('Company name').fill('Pier Nine Pictures');
	await page.getByRole('button', { name: 'Add the company' }).click();
	await expect(page).toHaveURL(/\/p\/crm\/company\?id=\d+/);
	const companyUrl = page.url().replace(/&.*$/, '');
	await page.getByRole('link', { name: 'Add a person at Pier Nine Pictures' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Lena Ortiz');
	await page.locator('select[name="borrower"]').selectOption({ label: 'Lena Ortiz (Video 1)' });
	await page.getByRole('button', { name: 'Add the contact' }).click();
	await expect(page).toHaveURL(/\/p\/crm\/contact\?id=\d+/);
	await page.goto(companyUrl);
	await expect(page.getByText('None: full day rates')).toBeVisible();
	await page.getByRole('link', { name: 'Give it a price list' }).click();
	const forCompany = page.locator('form:has(input[name="holder"][value="company"])');
	await expect(forCompany.getByLabel('Company', { exact: true })).toHaveValue(/^\d+$/);
	await forCompany.getByLabel('Price list (optional)', { exact: true }).selectOption({ label: 'Dockside rate' });
	await forCompany.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved. New invoices and quotes for them are priced with it.')).toBeVisible();
	await expect(page.getByRole('table', { name: 'Who has a price list' }).getByText('Pier Nine Pictures')).toBeVisible();
	await page.goto(companyUrl);
	await expect(page.getByText(/Dockside rate: 15% off day rates/)).toBeVisible();
	await page.goto('/admin/borrowers?q=Lena%20Ortiz');
	await page.getByRole('link', { name: 'Lena Ortiz', exact: true }).click();
	await expect(page.getByText('Price list: Dockside rate')).toBeVisible();
	await expect(page.getByText('From their company, Pier Nine Pictures.')).toBeVisible();

	// Her booking's invoice: the tripod at 20% off $12.50 = $10.00 a day, and the line says so.
	// Two days exactly, whatever the time is while this runs.
	const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA');
	await page.goto(`/admin/bookings/new?pickup=${day(1)}T10:00&return=${day(3)}T10:00`);
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Lena Ortiz (Video 1)' });
	await page.getByLabel('Plugin tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = /\/bookings\/(\d+)/.exec(page.url())![1];
	await page.goto(`/admin/bookings/${booking}`);
	await page.getByRole('link', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	const invoiceUrl = page.url().replace(/&.*$/, '');
	// The price a day in its own column; the list and what it takes off said once, above the lines.
	await expect(page.getByRole('row', { name: /^Plugin tripod.* 1 2 \$10\.00 \$20\.00/ })).toBeVisible();
	await expect(page.getByText('Dockside rate: 20% off')).toBeVisible();
	await expect(page.getByText(/Priced at the Dockside rate/)).toBeVisible();

	// The damage waiver: none until added; then 10% of the rental, on its own line.
	await unfold(page, 'Damage waiver');
	await page.getByRole('button', { name: 'Add the damage waiver' }).click();
	await expect(page.getByText(/Damage waiver \(10% of the rental, \$\d+\.\d\d\)/).first()).toBeVisible();
	await looks(page, invoiceUrl, 'draft invoice with a waiver');

	await page.goto(invoiceUrl);
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByRole('heading', { level: 1 })).toContainText(/INV-\d{4}-\d{4}/);
	const pdf = (await page.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ }).getAttribute('href'))!;
	const read = async () => (await pdfText(await (await page.request.get(pdf)).body())).flat().join(' ');
	const printed = await read();
	expect(printed).toContain('Dockside rate: 20% off');
	expect(printed).toMatch(/Damage waiver 1 \$2\.00 10% of the rental, \$20\.00/);

	// The list changes; the issued invoice keeps what it printed.
	await page.goto(listUrl);
	await unfold(page, 'Change the name or percent');
	await page.getByLabel('Percent off the day rates').fill('30');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved. Drafts take it when they are recalculated.')).toBeVisible();
	await page.getByRole('button', { name: 'Remove Support’s own percent' }).click();
	await expect(page.getByText('Removed: that category takes the list’s own percent.')).toBeVisible();
	await page.goto(invoiceUrl);
	await expect(page.getByRole('row', { name: /^Plugin tripod.* 1 2 \$10\.00 \$20\.00/ })).toBeVisible();
	await expect(page.getByText('Dockside rate: 20% off')).toBeVisible();
	expect(await read()).toBe(printed);

	await looks(page, '/admin/p/pricing/price-lists', 'price lists');
	await looks(page, listUrl, 'one price list');

	// As found: the list taken off the company, the waiver setting back, plugins installed only if they were.
	await page.goto('/admin/p/pricing/price-lists');
	await page.getByRole('button', { name: 'Take it off Pier Nine Pictures' }).click();
	await expect(page.getByText('Taken off: they pay full day rates on new invoices.')).toBeVisible();
	await waiverPct(page, wasPct || '0');
	if (!had.crm) await uninstall(page, 'CRM');
	if (!had.pricing) await uninstall(page, 'Pricing and invoices');
});
