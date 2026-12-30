// Documents in a browser: the letterhead's lines and a sample PDF, terms written once and printed on invoices, and a
// checkout agreement that needs a staff sign-off before the gear goes out, with its signed record read back as a PDF.
import { expect, test } from '@playwright/test';
import { axe, install, signIn, uninstall } from './helpers';
import { pdfText } from '../helpers/pdf-text';

const words = async (body: Buffer) => (await pdfText(body)).flat().join(' ');

test('letterhead lines print on the sample paper, terms on theirs, and no invoice is spoken of where none are made', async ({ page }) => {
	await signIn(page);
	await uninstall(page, 'Pricing and invoices');
	await page.goto('/admin/settings');
	await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Documents' }).click();
	await expect(page.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible();
	// Nothing here makes papers with prices, so the page doesn't mention them.
	await expect(page.locator('main')).not.toContainText(/invoice|quote/i);
	await page.getByLabel('Lines').fill('12 Harbor Street, Long Beach\nTax number 98-7654321');
	await page.locator('form[action="?/letterhead"]').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved. New documents use it')).toBeVisible();
	await axe(page, 'settings documents');
	// Too many lines: refused in words, what was typed kept.
	await page.getByLabel('Lines').fill('a\nb\nc\nd\ne\nf');
	await page.locator('form[action="?/letterhead"]').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Use at most 5 lines (there are 6).')).toBeVisible();
	await expect(page.getByLabel('Lines')).toHaveAttribute('aria-invalid', 'true');

	await install(page, 'Terms');
	await page.goto('/admin/p/terms');
	await axe(page, 'terms (empty)');
	await page.getByLabel('Heading').fill('Rental terms');
	await page.locator('textarea[name="body"]').fill('{{borrower}} returns everything by the date on {{number}}.\n- Late gear is charged a day at a time.');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved version 1.')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Rental terms' })).toBeVisible();
	// A made-up placeholder is refused before it reaches a document.
	await page.locator('textarea[name="body"]').fill('Pay {{deposit}} first.');
	await page.getByRole('button', { name: 'Save a new version' }).click();
	await expect(page.getByText('{{deposit}} isn’t a placeholder.')).toBeVisible();
	await axe(page, 'terms with an error');

	const sample = await page.request.get('/admin/settings/documents/sample.pdf');
	expect(sample.headers()['content-type']).toBe('application/pdf');
	const text = await words(await sample.body());
	for (const w of ['12 Harbor Street, Long Beach', 'Tax number 98-7654321', 'Checkout list', 'Sample student', 'TRI-0001, TRI-0002']) expect(text).toContain(w);
	expect(text).not.toMatch(/invoice|\$/i);
	const terms = await words(await (await page.request.get('/admin/p/terms/files/sample.pdf?id=1')).body());
	for (const w of ['12 Harbor Street, Long Beach', 'Rental terms', 'returns everything by the date on SAMPLE-0001.', 'Late gear is charged a day at a time.']) expect(terms).toContain(w);
	// The staff-only sample isn't there for someone signed out.
	const out = await page.context().browser()!.newContext();
	expect((await (await out.newPage()).request.get(`${new URL(page.url()).origin}/admin/settings/documents/sample.pdf`, { maxRedirects: 0 })).status()).not.toBe(200);
	await out.close();
});

test('a staff sign-off before checkout, and the signed record as a PDF', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nSO Light,Lights,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto('/admin/items?q=SO%20Light');
	const code = (await page.locator('tbody a.code').first().innerText()).trim();

	await install(page, 'Checkout agreement');
	await page.goto('/admin/settings/plugins/checkout-agreement');
	const card = page.locator('#plugin-checkout-agreement');
	await card.getByLabel('Staff sign off before anything goes out').check();
	await card.getByRole('button', { name: 'Save Checkout agreement settings' }).click();
	await expect(card.getByText('Saved.')).toBeVisible();

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('SO Light', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const id = /\/bookings\/(\d+)/.exec(page.url())![1];
	await page.goto(`/admin/p/checkout-agreement/sign?booking=${id}`);
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await page.getByLabel('Type your full name').fill('Ada Park');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/bookings/${id}\\?signed=`));

	// Signed, not signed off: the scan waits and says who acts next.
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
	await expect(page.locator('[data-result="waiting"]')).toContainText('A staff member signs off');
	await page.locator('[data-result="waiting"]').getByRole('link', { name: 'Sign off' }).click();
	await expect(page.getByRole('heading', { name: 'Sign off the checkout' })).toBeVisible();
	await axe(page, 'checkout sign-off form');
	await page.getByRole('button', { name: 'Sign off', exact: true }).click();
	await expect(page.getByText('Signed off. The gear can go out.')).toBeVisible();
	await expect(page.getByText(/Checkout: .+, /)).toBeVisible();

	await page.goto(`/admin/bookings/${id}`);
	await page.getByRole('button', { name: 'Check out the waiting item' }).click();
	await expect(page.getByText('1 item checked out.')).toBeVisible();

	await page.goto(`/admin/p/checkout-agreement/record?booking=${id}`);
	const fp = (await page.locator('.print code').first().innerText()).trim();
	const pdf = await page.request.get((await page.getByRole('link', { name: 'Download the agreement (PDF)' }).getAttribute('href'))!);
	expect(pdf.headers()['content-type']).toBe('application/pdf');
	const text = await words(await pdf.body());
	for (const w of ['SO Light', 'Ada Park', 'Checked out by (staff)', fp, 'Signed with their typed name.']) expect(text).toContain(w);
});
