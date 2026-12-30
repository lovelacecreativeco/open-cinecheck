// Quotes, deposits and credit notes in a browser: staff make a quote from scratch (catalog gear and a fee, a 25%
// deposit) and send it; the borrower opens it signed out and accepts it, which books the gear; staff make the invoice
// from it (the same total), issue it, record a payment and issue a partial credit note, then download its PDF. Every
// new page is checked with axe, light and dark, at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, pluginGear, ready } from './helpers';
import { pdfText } from '../helpers/pdf-text';

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
}

const day = (n: number) => {
	const d = new Date(Date.now() + n * 86_400_000);
	return d.toISOString().slice(0, 10);
};

test('a quote is accepted signed out, invoiced with the same total, paid and partly refunded', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Ada Park');
	await install(page, 'Pricing and invoices');

	// From scratch: who, the dates, how long it is good for.
	await page.goto('/admin/p/pricing/quotes');
	await page.getByRole('link', { name: 'Make a quote' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/quote\?new=1/);
	await looks(page, page.url(), 'new quote');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel(/^Pickup/).fill(`${day(41)}T10:00`);
	await page.getByLabel(/^Return/).fill(`${day(43)}T10:00`);
	await page.getByLabel('Valid until', { exact: true }).fill(day(10));
	await page.getByRole('button', { name: 'Make the quote' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/quote\?id=\d+/);
	const quoteUrl = page.url();

	// Lines: a tripod from the catalog for 2 days at 12.50, and a 10.00 fee.
	await page.getByLabel(/^Catalog gear/).selectOption({ label: 'Plugin tripod' });
	await expect(page.getByLabel('Days', { exact: true })).toHaveValue('2');
	await page.getByLabel('Price', { exact: true }).fill('12.50');
	await page.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByText('Line added.')).toBeVisible();
	await page.getByLabel(/^Catalog gear/).selectOption('');
	await page.getByLabel('Description').fill('Delivery to the set');
	await page.getByLabel('Charged').selectOption('once');
	await page.getByLabel('Price', { exact: true }).fill('10');
	await page.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByRole('cell', { name: 'Delivery to the set', exact: true })).toBeVisible();
	// A rate that isn't money is refused in words, on the box.
	await page.getByLabel('Description').fill('Oops');
	await page.getByLabel('Price', { exact: true }).fill('ten');
	await page.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByLabel('Price', { exact: true })).toHaveAttribute('aria-invalid', 'true');
	await page.locator('summary', { hasText: 'Deposit' }).click();
	await page.getByLabel(/^Deposit( \(optional\))?$/).selectOption('percent');
	await page.getByLabel('Amount or percent').fill('25');
	await page.getByRole('button', { name: 'Save the deposit' }).click();
	await expect(page.getByText('Deposit saved.')).toBeVisible();
	const facts = page.locator('main');
	await expect(facts.getByText('$35.00').first()).toBeVisible();
	await expect(facts.getByText('$8.75').first()).toBeVisible();
	await looks(page, quoteUrl, 'quote draft');
	// A lens hired in, typed by hand for some days at four figures: with the gear, not the charges, and at 320 px the
	// button that takes a line off covers none of its figures.
	await page.goto(quoteUrl);
	await page.locator('summary', { hasText: 'Add a line' }).click();
	await page.getByLabel('Description').fill('Anamorphic lens set, hired in');
	await page.getByLabel('Days', { exact: true }).fill('2');
	await page.getByLabel('Price', { exact: true }).fill('1250');
	await page.getByRole('button', { name: 'Add the line' }).click();
	const lens = page.getByRole('row').filter({ hasText: 'Anamorphic lens set' });
	await expect(lens).toContainText('$1,250.00');
	await expect(page.getByRole('rowheader', { name: 'Other', exact: true })).toBeVisible();
	for (const width of [320, 360]) {
		await page.setViewportSize({ width, height: 640 });
		const covered = await page.locator('.blk-figures tbody tr:has(.blk-actions-cell)').evaluateAll((rows) =>
			rows.flatMap((r) => {
				const b = r.querySelector('.blk-actions-cell .btn')!.getBoundingClientRect();
				return [...r.querySelectorAll('td:not(.blk-actions-cell)')].filter((td) => {
					const range = document.createRange();
					range.selectNodeContents(td);
					return [...range.getClientRects()].some((t) => t.width > 0 && t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top);
				}).map((td) => td.textContent!.trim());
			})
		);
		expect(covered, `under the button at ${width} px`).toEqual([]);
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await lens.getByRole('button', { name: /^Remove/ }).click();
	await expect(lens).toHaveCount(0);
	await page.goto(quoteUrl);
	await page.getByRole('button', { name: /^Send/ }).click();
	await expect(page.getByText(/Sent as Q-\d{4}-\d{4}/)).toBeVisible();
	const number = (await page.getByRole('heading', { level: 1 }).textContent())!.match(/Q-\d{4}-\d{4}/)![0];
	const copy = await page.getByRole('link', { name: /Open the (borrower|student)’s copy/ }).getAttribute('href');
	expect(copy).toMatch(/^\/pub\/pricing\/quote\/[0-9a-f]{48}$/);
	const staffPdf = await page.request.get(`/admin/p/pricing/files/quote.pdf?id=${/id=(\d+)/.exec(quoteUrl)![1]}`);
	expect(staffPdf.headers()['content-type']).toBe('application/pdf');
	const quoteText = (await pdfText(await staffPdf.body())).flat().join(' ');
	expect(quoteText).toContain(number);
	expect(quoteText).toContain('$35.00');
	await looks(page, quoteUrl, 'quote sent');
	await looks(page, '/admin/p/pricing/quotes', 'quotes list');

	// The borrower, signed out: their copy, its PDF, and Accept.
	const ctx = await browser.newContext();
	const them = await ctx.newPage();
	await looks(them, copy!, 'quote (borrower)');
	const theirPdf = await them.request.get(copy!.replace('/pub/pricing/quote/', '/pub/pricing/files/quote/'));
	expect(theirPdf.status()).toBe(200);
	expect((await them.request.get(`/pub/pricing/quote/${'0'.repeat(48)}`)).status()).toBe(404);
	await them.goto(copy!);
	await expect(them.getByText('Deposit on acceptance').first()).toBeVisible();
	await them.getByRole('button', { name: 'Accept this quote' }).click();
	await expect(them.getByText(/Accepted\. Thank you/)).toBeVisible();
	await them.goto(copy!);
	await expect(them.getByRole('button', { name: 'Accept this quote' })).toHaveCount(0);
	await expect(them.getByText(/You accepted this quote/)).toBeVisible();
	await looks(them, copy!, 'quote accepted (borrower)');

	// Staff: the quote booked the tripod; the invoice made from it has the same total and deposit.
	await page.goto(quoteUrl);
	await expect(page.getByText('Accepted', { exact: true }).first()).toBeVisible();
	const bookingLink = page.getByRole('link', { name: /^Open (checkout|booking) #\d+$/ });
	await expect(bookingLink).toBeVisible();
	await bookingLink.click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await expect(page.getByText('Plugin tripod').first()).toBeVisible();
	await expect(page.getByRole('link', { name: `Quote ${number}: accepted` })).toBeVisible();
	// Make an invoice on the rental follows the accepted quote, and says so before it is made.
	await page.getByRole('link', { name: 'Make an invoice' }).click();
	await expect(page.getByText(`Quote ${number} was accepted at $35.00`)).toBeVisible();
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	await expect(page.getByText('From quote').first()).toBeVisible();
	const invoiceUrl = page.url();
	await expect(page.getByText(number)).toBeVisible();
	await expect(page.getByText('$35.00').first()).toBeVisible();
	await expect(page.getByText('$8.75').first()).toBeVisible();
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByText(/Issued as INV-/)).toBeVisible();
	const invCopy = await page.getByRole('link', { name: /Open the (borrower|student)’s copy/ }).getAttribute('href');
	// The borrower's invoice says the deposit is due first.
	const ctx2 = await browser.newContext();
	const them2 = await ctx2.newPage();
	await them2.goto(invCopy!);
	await expect(them2.getByText('Deposit due now').first()).toBeVisible();
	// What it is for comes before who it is from, and on paper there is nothing to press.
	const top = async (what: string) => (await them2.getByText(what, { exact: true }).first().boundingBox())!.y;
	expect(await top('Plugin tripod')).toBeLessThan(await top('From'));
	await them2.emulateMedia({ media: 'print' });
	await expect(them2.getByRole('link', { name: 'Download the invoice (PDF)' })).toBeHidden();
	await them2.emulateMedia({ media: 'screen' });
	await expect(them2.getByText('$8.75').first()).toBeVisible();
	await ctx2.close();

	// A payment taken at the counter, then a partial refund through a credit note.
	// An open invoice leads with what is still to pay and a Take a payment button, which opens the payment form (with
	// or without JavaScript). Invoices is under Finances in the left bar; the list's other pages are two short
	// labeled lists.
	await page.goto(invoiceUrl);
	await expect(page.locator('.tile').filter({ hasText: 'Still to pay' })).toContainText('$35.00');
	await expect(page.getByRole('list', { name: 'Finances' }).getByRole('link', { name: 'Invoices' })).toBeVisible();
	await page.getByRole('link', { name: 'Take a payment' }).click();
	await expect(page).toHaveURL(/[?&]pay=1#record$/);
	await expect(page.getByRole('button', { name: 'Record the payment' })).toBeVisible();
	await page.getByLabel('Amount', { exact: true }).fill('35.00');
	// How starts at Choose… (never Cash by default) and is asked for: no "(optional)".
	await expect(page.getByLabel('How', { exact: true })).toHaveValue('');
	await expect(page.getByLabel('How', { exact: true })).toHaveAttribute('required', '');
	await page.getByLabel('How', { exact: true }).selectOption({ label: 'Cash' });
	await page.getByRole('button', { name: 'Record the payment' }).click();
	await expect(page.getByText('Payment recorded.')).toBeVisible();
	await page.locator('summary', { hasText: 'Refund: issue a credit note' }).click();
	await expect(page.getByText('This records a refund; it doesn’t send one')).toBeVisible();
	await page.getByLabel('Amount refunded').fill('40.00');
	await page.getByLabel('Refunded by').selectOption('cash');
	await page.getByLabel('Reason').fill('Delivery was not needed');
	await page.getByRole('button', { name: 'Issue the credit note' }).click();
	await expect(page.getByLabel('Amount refunded')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByText(/more than can be refunded: \$35\.00/).first()).toBeVisible();
	await page.getByLabel('Amount refunded').fill('10.00');
	await page.getByLabel('Reason').fill('Delivery was not needed');
	await page.getByRole('button', { name: 'Issue the credit note' }).click();
	await expect(page.getByText(/Credit note CN-\d{4}-\d{4} issued for \$10\.00/)).toBeVisible();
	await page.goto(invoiceUrl);
	await expect(page.getByText('Paid • Partly refunded')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Refund (credit note)', exact: true })).toBeVisible();
	await expect(page.getByRole('cell', { name: '-$10.00', exact: true })).toBeVisible();
	const cnLink = page.getByRole('link', { name: /^Download CN-\d{4}-\d{4}$/ });
	const cn = (await cnLink.textContent())!.replace('Download ', '');
	const cnPdf = await page.request.get((await cnLink.getAttribute('href'))!);
	expect(cnPdf.headers()['content-type']).toBe('application/pdf');
	const cnText = (await pdfText(await cnPdf.body())).flat().join(' ');
	expect(cnText).toContain(cn);
	expect(cnText).toContain('$10.00');
	expect(cnText).toContain('$25.00');
	expect(cnText).toContain('Delivery was not needed');
	await looks(page, invoiceUrl, 'invoice with a credit note');
	// The payments spreadsheet leaves out the reference the app made up for the cash payment (the screen shows a dash).
	const payCsv = await (await page.request.get('/admin/p/pricing/files/payments.csv')).text();
	expect(payCsv).not.toMatch(/,cash-[0-9a-f]{12},/);
	// Ada's page says what she owes or that nothing is, with a link to her invoices.
	await page.goto('/admin/borrowers?q=Ada%20Park');
	await page.getByRole('link', { name: 'Ada Park', exact: true }).click();
	await expect(page.getByText(/^(Owes \$[\d,.]+ on \d+ open invoices?|Nothing owed)$/).first()).toBeVisible();
	// The borrower's copy says so and links the credit note.
	const ctx3 = await browser.newContext();
	const them3 = await ctx3.newPage();
	await looks(them3, invCopy!, 'invoice refunded (borrower)');
	await expect(them3.getByText('Partly refunded').first()).toBeVisible();
	const theirCn = await them3.request.get((await them3.getByRole('link', { name: `Download credit note ${cn} (PDF)` }).getAttribute('href'))!);
	expect(theirCn.status()).toBe(200);
	await ctx3.close();
	await ctx.close();
});
