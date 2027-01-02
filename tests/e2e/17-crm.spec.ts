// The CRM in a browser, after 01-first-run.spec.ts (the admin and Ada Park): a company with two people, one of them Ada,
// a booking for Ada, an invoice billed to the company (Pricing installed), both on the company's timeline, the
// company in the PDF. Every CRM page passes axe, light and dark, with no sideways scroll at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, pluginGear, ready } from './helpers';
import { pdfText } from '../helpers/pdf-text';

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label} ${scheme}`).toBeLessThanOrEqual(321);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
}

/** The company as an invoice says it: a line for each part, as on the paper. */
const BILLED = 'Harbor Light Films\n12 Harbor St\nLong Beach CA 90802\nTax ID 12-3456789\nAttn: Ada Park';

test('a company, its people, a booking and an invoice billed to it', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Ada Park');
	await install(page, 'Pricing and invoices');
	await install(page, 'CRM');

	// A price on the gear, so the invoice has something to bill.
	await page.goto('/admin/models?q=Plugin%20tripod');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();

	// A company.
	await page.goto('/admin/p/crm');
	await page.getByRole('link', { name: 'Add a company' }).click();
	await page.getByLabel('Company name').fill('Harbor Light Films');
	await page.getByLabel(/^Billing address/).fill('12 Harbor St\nLong Beach CA 90802');
	await page.getByLabel(/^Tax ID/).fill('12-3456789');
	await page.getByLabel(/^Email/).fill('billing@harborlight.example');
	// A refusal says where, in words, and marks the box.
	await page.getByLabel(/^Website/).fill('ftp://harborlight.example');
	await page.getByRole('button', { name: 'Add the company' }).click();
	await expect(page.getByLabel(/^Website/)).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByRole('link', { name: /^Go to Website/ })).toBeVisible();
	await page.getByLabel(/^Website/).fill('harborlight.example');
	await page.getByRole('button', { name: 'Add the company' }).click();
	await expect(page).toHaveURL(/\/p\/crm\/company\?id=\d+/);
	const companyUrl = page.url().replace(/&saved=.*$/, '');
	await expect(page.getByRole('heading', { level: 1, name: 'Harbor Light Films' })).toBeVisible();

	// Two people: Ada (a borrower) and someone who never borrows.
	await page.getByRole('link', { name: 'Add a person at Harbor Light Films' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Ada Park');
	await page.getByLabel(/^Role or title/).fill('Producer');
	await page.locator('select[name="borrower"]').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByRole('button', { name: 'Add the contact' }).click();
	await expect(page).toHaveURL(/\/p\/crm\/contact\?id=\d+/);
	const adaContact = page.url().replace(/&saved=.*$/, '');
	await page.goto(companyUrl);
	await page.getByRole('link', { name: 'Add a person at Harbor Light Films' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Rosa Vega');
	await page.getByLabel(/^Role or title/).fill('Accounts payable');
	await page.getByLabel(/^Phone/).fill('+1 562 555 0100');
	await page.getByRole('button', { name: 'Add the contact' }).click();
	await expect(page).toHaveURL(/\/p\/crm\/contact\?id=\d+/);
	await page.goto(companyUrl);
	const people = page.getByRole('table', { name: 'People' });
	await expect(people.locator('a[href^="/admin/p/crm/contact"]', { hasText: 'Ada Park' })).toBeVisible();
	await expect(people.locator('a[href^="/admin/borrowers/"]', { hasText: 'Ada Park' })).toBeVisible();
	await expect(people.getByRole('link', { name: 'Rosa Vega' })).toBeVisible();

	// A booking for Ada; it links back to her contact.
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Plugin tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = /\/bookings\/(\d+)/.exec(page.url())![1];
	await page.goto(`/admin/bookings/${booking}`);
	await expect(page.getByRole('link', { name: 'CRM: Ada Park at Harbor Light Films' })).toBeVisible();

	// Her invoice is billed to the company from the start, with a way to bill her instead.
	await page.getByRole('link', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await expect(page.locator('dd', { hasText: 'Harbor Light Films' })).toHaveText(BILLED);
	await page.getByRole('link', { name: 'Bill Ada Park instead, or another company' }).click();
	await expect(page).toHaveURL(/\/p\/crm\/bill\?invoice=\d+/);
	await looks(page, page.url(), 'crm bill');
	await expect(page.getByLabel('Bill to', { exact: true })).toHaveValue(/^\d+$/);
	await page.getByLabel('Bill to', { exact: true }).selectOption({ label: 'Ada Park (no company)' });
	await page.getByRole('button', { name: 'Save who it is billed to' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	await expect(page.locator('dd', { hasText: '12 Harbor St' })).toHaveCount(0);
	await page.getByRole('link', { name: 'Bill Harbor Light Films instead' }).click();
	await page.getByRole('button', { name: 'Save who it is billed to' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	await expect(page.locator('dd', { hasText: 'Harbor Light Films' })).toHaveText(BILLED);
	await page.getByRole('button', { name: /^Issue it/ }).click();
	const number = (await page.getByRole('heading', { level: 1 }).textContent())!.match(/INV-\d{4}-\d{4}/)![0];
	const pdf = await page.request.get((await page.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ }).getAttribute('href'))!);
	expect(pdf.headers()['content-type']).toBe('application/pdf');
	const words = (await pdfText(await pdf.body())).flat().join(' ');
	expect(words).toContain('Harbor Light Films');
	expect(words).toContain('Tax ID 12-3456789');
	expect(words).toContain(number);

	// Both on the company's timeline, and on Ada's.
	for (const url of [companyUrl, adaContact]) {
		await page.goto(url);
		const timeline = page.getByRole('table', { name: 'Timeline' });
		await expect(timeline.getByRole('link', { name: new RegExp(`#${booking} for Ada Park`) })).toBeVisible();
		await expect(timeline.getByRole('link', { name: new RegExp(`^Invoice ${number}: .*billed to Harbor Light Films`) })).toBeVisible();
	}
	// A dated note.
	await page.goto(companyUrl);
	await page.getByLabel(/^Note/).fill('Sent a quote for the spring shoot');
	await page.getByRole('button', { name: 'Add the note' }).click();
	await expect(page.getByRole('table', { name: 'Timeline' }).getByText(/Sent a quote for the spring shoot/)).toBeVisible();

	// Ada's borrower page says who she is in the CRM; search finds both.
	await page.goto('/admin/borrowers?q=Ada%20Park');
	await page.getByRole('link', { name: 'Ada Park', exact: true }).click();
	await expect(page.getByText('In the CRM: Ada Park, Producer at Harbor Light Films')).toBeVisible();
	await page.goto('/admin/p/crm?q=harbor');
	await expect(page.getByRole('table', { name: 'Companies' }).getByRole('link', { name: 'Harbor Light Films' })).toBeVisible();
	await expect(page.getByRole('table', { name: 'Contacts' }).getByRole('link', { name: 'Rosa Vega' })).toBeVisible();

	await looks(page, '/admin/p/crm', 'crm home');
	await looks(page, '/admin/p/crm?q=harbor', 'crm search');
	await looks(page, companyUrl, 'crm company');
	await looks(page, adaContact, 'crm contact');
	await looks(page, '/admin/p/crm/company', 'crm new company');
	await looks(page, '/admin/p/crm/contact', 'crm new contact');
	await looks(page, '/admin/p/crm/import', 'crm import');

	// Export, then delete Rosa for good.
	const csv = await page.request.get('/admin/p/crm/files/contacts.csv');
	expect(await csv.text()).toContain("'+1 562 555 0100");
	await page.goto('/admin/p/crm?q=rosa');
	await page.getByRole('button', { name: 'Delete' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
	await expect(page.getByText('The contact was deleted, with every note about them.')).toBeVisible();
	await page.goto('/admin/p/crm?q=rosa');
	await expect(page.getByText('Nobody matches.')).toBeVisible();
});
