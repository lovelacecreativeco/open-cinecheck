// Consignments and the cash drawer in a browser. A supplier consigns a camera at 40%; it is booked, scanned out and
// invoiced; the invoice is paid; the owner's statement shows 40% of the camera's line owed; a payout brings the balance
// to zero; ending the consignment is refused while the camera is out and works once it is back. Then the counter's
// cash drawer: opened with a float, a cash payment counts in it, a short count shows the difference. Every new page is
// checked with axe, light and dark, at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, ready, uninstall } from './helpers';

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

const cents = (s: string) => Math.round(Number(s.replace(/[^0-9.]/g, '')) * 100);
const dollars = (n: number) => `$${(n / 100).toFixed(2)}`;

async function camera(page: Page, name: string) {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	const code = (await page.locator('tbody tr .code').first().innerText()).trim();
	await page.getByLabel('Day rate (USD)').fill('25.00');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	return code;
}

async function bookAndScan(page: Page, borrower: string, model: string, code: string) {
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill(borrower);
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await page.getByLabel(model, { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/[?#].*$/, '');
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.getByText(/Everything booked is out|is out/).first()).toBeVisible();
	return booking;
}

/** Make the booking's invoice and issue it; answers the invoice's address and its total. */
async function invoiceFor(page: Page, booking: string) {
	await page.goto(`/admin/p/pricing/invoice?booking=${/\/bookings\/(\d+)/.exec(booking)![1]}`);
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	const url = page.url();
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByText(/Issued as INV-/)).toBeVisible();
	return url;
}

async function pay(page: Page, invoiceUrl: string, amount: string, how?: string) {
	await page.goto(invoiceUrl);
	await page.locator('summary', { hasText: 'Record a payment taken here' }).click();
	await page.getByLabel('Amount', { exact: true }).fill(amount);
	await page.locator('form', { has: page.getByRole('button', { name: 'Record the payment' }) }).locator('select[name="how"]').selectOption({ label: how ?? 'Cash' });
	await page.getByRole('button', { name: 'Record the payment' }).click();
	await expect(page.getByText('Payment recorded.')).toBeVisible();
}

test('consign a camera at 40%, book it, invoice paid, 40% owed, payout to zero, end it', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Pricing and invoices');
	await install(page, 'Suppliers and subrentals');
	const code = await camera(page, 'Consigned cinema camera');

	await page.goto('/admin/p/supply/suppliers');
	await page.getByLabel('Name', { exact: true }).fill('Lens Owner Co');
	await page.getByRole('button', { name: 'Add the supplier' }).click();
	await expect(page.getByText(/Lens Owner Co/).first()).toBeVisible();

	// Consign it: a refusal first (no percent), then 40%.
	await page.goto('/admin/p/supply/consignments');
	await expect(page.getByRole('link', { name: 'Consignments', exact: true })).toBeVisible();
	const form = page.locator('form', { has: page.getByRole('button', { name: 'Consign it' }) });
	await form.getByLabel('Owner', { exact: true }).selectOption({ label: 'Lens Owner Co (supplier)' });
	await form.getByLabel('Gear', { exact: true }).selectOption({ label: 'Consigned cinema camera' });
	await form.getByLabel('Label codes of their items').fill(code);
	await form.getByRole('button', { name: 'Consign it' }).click();
	await expect(page.getByLabel('Percent')).toHaveAttribute('aria-invalid', 'true');
	await page.getByLabel('Percent').fill('40');
	await page.getByRole('button', { name: 'Consign it' }).click();
	await expect(page).toHaveURL(/\/p\/supply\/consignment\?id=\d+&made=1/);
	await expect(page.getByText(/CS-\d+ is made\./)).toBeVisible();
	const consignmentUrl = page.url().replace('&made=1', '');
	await expect(page.getByText('40% of rental income')).toBeVisible();
	await looks(page, '/admin/p/supply/consignments', 'consignments');

	// Booked, out, invoiced and paid in full.
	const booking = await bookAndScan(page, 'Consign Tester One', 'Consigned cinema camera', code);
	const invoiceUrl = await invoiceFor(page, booking);
	const lineRow = page.getByRole('row', { name: /Consigned cinema camera/ }).first();
	const lineCents = cents((await lineRow.getByRole('cell').filter({ hasText: /^\$[\d,.]+$/ }).last().innerText()));
	expect(lineCents).toBeGreaterThan(0);
	const owed = Math.floor((lineCents * 4000) / 10000);
	const total = (await page.locator('main').innerText()).match(/(?:Total|Still to pay)[\s\S]*?\$([\d,.]+)/)![1];
	await pay(page, invoiceUrl, total.replace(/,/g, ''), 'Card at the counter');
	await expect(page.getByText(/^Paid$/).first()).toBeVisible();

	// The consignment and the statement say 40% of the line is owed.
	await page.goto(consignmentUrl);
	const earned = page.getByRole('table', { name: /What it earned them/ });
	await expect(earned.getByRole('cell', { name: dollars(lineCents), exact: true })).toBeVisible();
	await expect(earned.getByRole('cell', { name: dollars(owed), exact: true })).toBeVisible();
	await looks(page, consignmentUrl, 'consignment');
	await page.goto(consignmentUrl);
	await page.getByRole('link', { name: /statement$/ }).first().click();
	await expect(page).toHaveURL(/\/p\/supply\/consignor\?owner=s\d+/);
	const statementUrl = page.url();
	await expect(page.getByText('Owed at the end').locator('..')).toContainText(dollars(owed));
	const pdf = await page.request.get(await page.getByRole('link', { name: 'Download the statement (PDF)' }).getAttribute('href') as string);
	expect(pdf.headers()['content-type']).toBe('application/pdf');
	await looks(page, statementUrl, 'consignor statement');

	// A payout over what is owed is refused; the whole of it brings the balance to zero.
	await page.goto(statementUrl);
	await page.getByLabel(/^Amount/).fill(((owed + 100) / 100).toFixed(2));
	await page.getByRole('button', { name: 'Record the payout' }).click();
	await expect(page.getByLabel(/^Amount/)).toHaveAttribute('aria-invalid', 'true');
	await page.getByLabel(/^Amount/).fill((owed / 100).toFixed(2));
	await page.getByLabel('Reference').fill('Check 1001');
	await page.getByRole('button', { name: 'Record the payout' }).click();
	await expect(page.getByText(`Payout of ${dollars(owed)} recorded. Owed now: $0.00.`)).toBeVisible();
	await page.goto(statementUrl);
	await expect(page.getByText('Owed at the end').locator('..')).toContainText('$0.00');

	// Ending it is refused while the camera is out, naming the booking; once it is back it ends.
	await page.goto(consignmentUrl);
	await page.getByLabel('Yes, end this consignment').check();
	await page.getByRole('button', { name: 'End it' }).click();
	await expect(page.getByText(/Not ended:/).first()).toBeVisible();
	await page.goto('/admin/checkin');
	await page.getByLabel('Scan an item coming back').fill(code);
	await page.getByLabel('Scan an item coming back').press('Enter');
	await expect(page.getByText(/is back/).first()).toBeVisible();
	await page.goto(consignmentUrl);
	await page.getByLabel('Yes, end this consignment').check();
	await page.getByRole('button', { name: 'End it' }).click();
	await expect(page.getByText(/has ended: 1 piece back with Lens Owner Co/)).toBeVisible();

	await uninstall(page, 'Suppliers and subrentals');
});

test('a cash drawer: open with a float, a cash payment counts, a short count shows the difference', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Pricing and invoices');
	await looks(page, '/admin/p/pricing/methods', 'payment methods');
	await page.goto('/admin/p/pricing/methods');
	await page.getByLabel('Name', { exact: true }).fill('Gift card');
	await page.getByRole('button', { name: 'Add the method' }).click();
	await expect(page.getByText(/Gift card/).first()).toBeVisible();

	await page.goto('/admin/p/pricing/cash');
	// A drawer left open by an earlier run is closed first.
	if (await page.getByRole('button', { name: 'Close the drawer' }).count()) {
		await page.getByLabel(/^What you counted/).fill('0');
		await page.getByRole('button', { name: 'Close the drawer' }).click();
	}
	await page.getByLabel(/^Float/).fill('100.00');
	await page.getByRole('button', { name: 'Open the drawer' }).click();
	await expect(page.getByText(/drawer is open/i).first()).toBeVisible();

	const code = await camera(page, 'Drawer test light');
	const booking = await bookAndScan(page, 'Drawer Tester One', 'Drawer test light', code);
	const invoiceUrl = await invoiceFor(page, booking);
	await pay(page, invoiceUrl, '20.00', 'Cash');
	await expect(page.getByText('It counts in the open cash drawer.')).toBeVisible();

	await page.goto('/admin/p/pricing/cash');
	await expect(page.getByText('Should be in the drawer').locator('..')).toContainText('$120.00');
	await looks(page, '/admin/p/pricing/cash', 'cash drawer open');
	await page.goto('/admin/p/pricing/cash');
	await page.getByLabel(/^What you counted/).fill('115.00');
	await page.getByRole('button', { name: 'Close the drawer' }).click();
	await expect(page.getByText(/Expected \$120\.00, counted \$115\.00: Short by \$5\.00/)).toBeVisible();
	// The history (folded) has it, the difference in words.
	await expect(page.getByRole('table', { name: 'The latest 50 closed drawers', includeHidden: true }).locator('td', { hasText: 'Short by $5.00' }).first()).toBeAttached();
	await looks(page, '/admin/p/pricing/cash', 'cash drawer closed');

	// The CSV of payments by method.
	const csv = await page.request.get('/admin/p/pricing/files/payments-by-method.csv');
	expect(csv.status()).toBe(200);
	expect(await csv.text()).toContain('Cash');

	await page.goto('/admin/checkin');
	await page.getByLabel('Scan an item coming back').fill(code);
	await page.getByLabel('Scan an item coming back').press('Enter');
	await expect(page.getByText(/is back/).first()).toBeVisible();
});
