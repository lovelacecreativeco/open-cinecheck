// Terms that change after a document is fixed don't change the document. Terms version 1 prints
// on invoices and signed checkout agreements; an invoice is issued and an agreement signed; the terms become version
// 2; both PDFs, downloaded again, still carry version 1 (with "Version 1" beside the heading and the same
// fingerprint), and a new invoice carries version 2. The Terms page is checked with axe, light and dark, at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ready, uninstall } from './helpers';
import { pdfText } from '../helpers/pdf-text';

const words = async (body: Buffer) => (await pdfText(body)).flat().join(' ');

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

/** A booking of one Terms camera for Ada Park, starting `days` from now; its id. */
async function book(page: Page, days: number): Promise<string> {
	const at = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Pickup', { exact: true }).fill(`${at(days)}T10:00`);
	await page.getByLabel('Return', { exact: true }).fill(`${at(days + 2)}T10:00`);
	await page.getByLabel('Terms camera', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	return /\/bookings\/(\d+)/.exec(page.url())![1];
}

/** Make the booking's invoice and issue it; the address of its PDF. */
async function issued(page: Page, booking: string): Promise<{ pdf: string; number: string }> {
	await page.goto(`/admin/bookings/${booking}`);
	await page.getByRole('link', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByRole('heading', { level: 1 })).toContainText(/INV-\d{4}-\d{4}/);
	const number = (await page.getByRole('heading', { level: 1 }).textContent())!.match(/INV-\d{4}-\d{4}/)![0];
	return { pdf: (await page.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ }).getAttribute('href'))!, number };
}

test('issued invoices and signed records keep the terms version they were made with', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await borrowerNamed(page, 'Ada Park');
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nTerms camera,Cameras,1\nTerms camera,Cameras,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await install(page, 'Pricing and invoices');
	await install(page, 'Checkout agreement');
	await install(page, 'Terms');

	await page.goto('/admin/models?q=Terms%20camera');
	await page.getByRole('link', { name: 'Terms camera' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('20');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$20.00').first()).toBeVisible();

	// Version 1, on invoices and signed checkout agreements, with the new placeholders.
	await page.goto('/admin/p/terms');
	await expect(page.getByText('{{due}} (the invoice’s due date; blank on other documents)')).toBeVisible();
	await page.getByLabel('Heading').fill('Pinned terms');
	await page.locator('textarea[name="body"]').fill('TERMS-ALPHA: {{borrower}} pays within 14 days for {{booking}}. Invoice {{invoice}} is due {{due}}.');
	await page.getByLabel('Print on signed checkout agreements').check();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved version 1.')).toBeVisible();
	const termsEdit = page.url().replace(/&saved=\d+/, '');
	await looks(page, termsEdit, 'terms page');

	const booking = await book(page, 30);
	const first = await issued(page, booking);
	// The page to sign shows the terms that will be pinned and printed, filled as the record fills
	// them, with their own tick: without it nothing is signed.
	await page.goto(`/admin/p/checkout-agreement/sign?booking=${booking}`);
	await expect(page.getByRole('heading', { name: 'Pinned terms • Version 1', level: 2 })).toBeVisible();
	await expect(page.getByText(new RegExp(`TERMS-ALPHA: Ada Park pays within 14 days for (Booking|Checkout) #${booking}\\. Invoice is due\\.`))).toBeVisible();
	const termsBox = page.getByLabel('I agree to “Pinned terms • Version 1”');
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await termsBox.uncheck();
	await page.getByLabel('Type your full name').fill('Ada Park');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await termsBox.evaluate((el) => el.removeAttribute('required'));
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(page.getByRole('link', { name: 'Pinned terms • Version 1' }).first()).toBeVisible();
	await expect(termsBox).toHaveAttribute('aria-invalid', 'true');
	await expect(page).toHaveURL(/\/p\/checkout-agreement\/sign/);
	await termsBox.check();
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/bookings/${booking}\\?signed=`));
	const recordPdf = `/admin/p/checkout-agreement/files/record.pdf?booking=${booking}`;
	await page.goto(`/admin/p/checkout-agreement/record?booking=${booking}`);
	const fp = (await page.locator('.print code').first().innerText()).trim();

	const read = async (href: string) => {
		const r = await page.request.get(href);
		expect(r.headers()['content-type']).toBe('application/pdf');
		return words(await r.body());
	};
	const before = { inv: await read(first.pdf), rec: await read(recordPdf) };
	expect(before.inv).toContain('Pinned terms • Version 1');
	// {{booking}} uses the program's own word for a booking (this template says checkout).
	expect(before.inv).toMatch(new RegExp(`TERMS-ALPHA: Ada Park pays within 14 days for (Booking|Checkout) #${booking}\\. Invoice ${first.number} is due \\w{3} \\d{1,2}, \\d{4}\\.`));
	expect(before.rec).toContain('Pinned terms • Version 1');
	expect(before.rec).toMatch(new RegExp(`TERMS-ALPHA: Ada Park pays within 14 days for (Booking|Checkout) #${booking}\\. Invoice is due\\.`));
	expect(before.rec).toContain(fp);

	// Version 2.
	await page.goto(termsEdit);
	await page.locator('textarea[name="body"]').fill('TERMS-BETA: {{borrower}} pays within 3 days, plus a 20% late charge.');
	await page.getByRole('button', { name: 'Save a new version' }).click();
	await expect(page.getByText('Saved version 2.')).toBeVisible();

	const after = { inv: await read(first.pdf), rec: await read(recordPdf) };
	for (const [what, w] of Object.entries(after)) {
		expect(w, what).toContain('TERMS-ALPHA');
		expect(w, what).toContain('Pinned terms • Version 1');
		expect(w, what).not.toContain('TERMS-BETA');
	}
	expect(after.rec).toContain(fp);
	await page.goto(`/admin/p/checkout-agreement/record?booking=${booking}`);
	expect((await page.locator('.print code').first().innerText()).trim()).toBe(fp);

	// A new invoice carries version 2.
	const later = await issued(page, await book(page, 40));
	const fresh = await read(later.pdf);
	expect(fresh).toContain('Pinned terms • Version 2');
	expect(fresh).toContain('TERMS-BETA: Ada Park pays within 3 days');
	expect(fresh).not.toContain('TERMS-ALPHA');

	// Terms changed between showing the page and signing: refused in words, the page shows the new terms, and the
	// record pins and prints what was shown when it is signed.
	const third = await book(page, 50);
	await page.goto(`/admin/p/checkout-agreement/sign?booking=${third}`);
	await expect(page.getByText('TERMS-BETA: Ada Park pays within 3 days')).toBeVisible();
	const other = await page.context().newPage();
	await other.goto(termsEdit);
	await other.locator('textarea[name="body"]').fill('TERMS-GAMMA: {{borrower}} returns gear clean.');
	await other.getByRole('button', { name: 'Save a new version' }).click();
	await expect(other.getByText('Saved version 3.')).toBeVisible();
	await other.close();
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await page.getByLabel('Type your full name').fill('Ada Park');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(page.getByText('The program’s terms changed while you were signing.')).toBeVisible();
	await expect(page.getByText('TERMS-GAMMA: Ada Park returns gear clean.')).toBeVisible();
	await expect(page.getByText('TERMS-BETA')).toHaveCount(0);
	for (const box of await page.locator('.section-agree input').all()) await box.check();
	await page.getByLabel('Type your full name').fill('Ada Park');
	await page.getByRole('button', { name: 'I can’t draw a signature' }).click();
	await page.getByRole('button', { name: 'Sign for this gear' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/bookings/${third}\\?signed=`));
	const thirdRec = await read(`/admin/p/checkout-agreement/files/record.pdf?booking=${third}`);
	expect(thirdRec).toContain('Pinned terms • Version 3');
	expect(thirdRec).toContain('TERMS-GAMMA');
	expect(thirdRec).not.toContain('TERMS-BETA');

	await uninstall(page, 'Terms');
	await uninstall(page, 'Checkout agreement');
	await uninstall(page, 'Pricing and invoices');
});
