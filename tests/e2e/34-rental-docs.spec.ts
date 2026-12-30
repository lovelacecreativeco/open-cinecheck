// Documents for rental houses in a browser: a quote with two versions (B adds delivery); the customer, signed out,
// sees them side by side and chooses B (A is then not chosen); staff make a contract from it, the customer signs it on
// its link (a drawn signature), staff countersign it and its PDF carries the fingerprint; the booking is billed 50%
// now and the rest later, the parts adding up to the whole; the delivery note PDF lists the gear (read back from the
// PDF). Every new page is checked with axe, light and dark, at 320 px. Pricing is uninstalled at the end.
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
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
}
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const text = async (page: Page, url: string) => {
	const r = await page.request.get(url);
	expect(r.headers()['content-type'], url).toBe('application/pdf');
	return (await pdfText(await r.body())).flat().join(' ');
};

test('two quote versions, B chosen, a contract signed by both sides, billed 50% then the rest, a delivery note', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Ada Park');
	await install(page, 'Pricing and invoices');

	// Version A: the tripod for 2 days at 12.50.
	await page.goto('/admin/p/pricing/quote?new=1');
	await page.getByLabel('Student', { exact: true }).selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel(/^Pickup/).fill(`${day(71)}T10:00`);
	await page.getByLabel(/^Return/).fill(`${day(73)}T10:00`);
	await page.getByLabel('Valid until', { exact: true }).fill(day(10));
	await page.getByRole('button', { name: 'Make the quote' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/quote\?id=\d+/);
	await page.getByLabel(/^Catalog gear/).selectOption({ label: 'Plugin tripod' });
	await page.getByLabel('Price', { exact: true }).fill('12.50');
	await page.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByText('Line added.')).toBeVisible();

	// Version B: a copy of A, plus delivery.
	await page.locator('summary', { hasText: 'Versions' }).click();
	await page.getByRole('button', { name: 'Add another version' }).click();
	await expect(page).toHaveURL(/added=B/);
	await expect(page.getByText('Version B added')).toBeVisible();
	const bUrl = page.url().replace(/&added=B/, '');
	// B starts as a copy of A, so its Add a line fold is closed.
	await page.locator('summary', { hasText: 'Add a line' }).click();
	await page.getByLabel('Description').fill('Delivery to the set');
	await page.getByLabel('Charged').selectOption('once');
	await page.getByLabel('Price', { exact: true }).fill('10');
	await page.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByRole('cell', { name: 'Delivery to the set', exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: /^Version A: \$25\.00/ })).toBeVisible();
	await looks(page, bUrl, 'quote with versions');
	await page.goto(bUrl);
	await page.getByRole('button', { name: /^Send/ }).click();
	await expect(page.getByText(/Sent as Q-\d{4}-\d{4} \(2 versions\)/)).toBeVisible();
	const copy = await page.getByRole('link', { name: /Open the (borrower|student)’s copy/ }).getAttribute('href');

	// The customer, signed out: both versions side by side; choosing B accepts B only.
	const ctx = await browser.newContext();
	const them = await ctx.newPage();
	await looks(them, copy!, 'quote versions (customer)');
	await them.goto(copy!);
	await expect(them.getByRole('table', { name: 'The versions side by side' })).toBeVisible();
	await expect(them.getByRole('cell', { name: 'Not included' })).toBeVisible();
	await them.getByRole('button', { name: 'Choose version B ($35.00)' }).click();
	await expect(them.getByText(/You chose version B/).first()).toBeVisible();
	await them.goto(copy!);
	await expect(them.getByRole('button', { name: /^Choose version/ })).toHaveCount(0);
	await expect(them.getByText('Not chosen').first()).toBeVisible();

	// Staff: B is accepted and booked; a contract from it.
	await page.goto(bUrl);
	await expect(page.getByText('Accepted', { exact: true }).first()).toBeVisible();
	const bookingHref = await page.getByRole('link', { name: /^Open (checkout|booking) #\d+$/ }).getAttribute('href');
	const booking = Number(/\/bookings\/(\d+)/.exec(bookingHref!)![1]);
	await page.getByRole('link', { name: 'Make a contract' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/contract\?quote=\d+/);
	await looks(page, page.url(), 'new contract');
	await page.getByRole('button', { name: 'Make the contract' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/contract\?id=\d+/);
	const contractUrl = page.url();
	const contractNo = (await page.getByRole('heading', { level: 1 }).textContent())!.match(/CT-\d{4}-\d{4}/)![0];
	const signLink = /\/pub\/pricing\/contract\/[0-9a-f]{48}/.exec(await page.getByLabel('The customer’s link to sign it').inputValue())![0];
	await looks(page, contractUrl, 'contract waiting');

	// The customer signs: their name, the tick, a drawing.
	await looks(them, signLink, 'contract to sign (customer)');
	await them.goto(signLink);
	await expect(them.getByRole('cell', { name: 'Delivery to the set' })).toBeVisible();
	await them.getByLabel('Your full name').fill('Ada Park');
	await them.getByLabel(/I have read this contract/).check();
	const pad = them.locator('canvas#drawing');
	await pad.scrollIntoViewIfNeeded();
	const box = (await pad.boundingBox())!;
	await them.mouse.move(box.x + 20, box.y + box.height / 2);
	await them.mouse.down();
	for (let i = 1; i <= 10; i++) await them.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? 15 : -15));
	await them.mouse.up();
	await them.getByRole('button', { name: 'Sign the contract' }).click();
	await expect(them.getByText(/Signed\. Thank you/)).toBeVisible();
	await looks(them, signLink, 'contract signed (customer)');
	await expect(them.getByRole('button', { name: 'Sign the contract' })).toHaveCount(0);

	// Staff countersign; the signed PDF carries the fingerprint.
	await page.goto(contractUrl);
	await page.getByLabel('Your full name').fill('Teacher Example');
	await page.getByRole('checkbox', { name: /I countersign this contract for/ }).check();
	await page.getByRole('button', { name: 'Countersign the contract' }).click();
	await expect(page.getByText(/Countersigned\./)).toBeVisible();
	const contractPdf = await text(page, (await page.getByRole('link', { name: 'Download the contract (PDF)' }).getAttribute('href'))!);
	expect(contractPdf).toContain(contractNo);
	expect(contractPdf).toContain('Ada Park');
	expect(contractPdf).toContain('Teacher Example');
	// The first party is the program by name, never the bare words "the program".
	expect(contractPdf).toMatch(/Between/);
	expect(contractPdf).not.toContain('the program');
	expect(contractPdf).toMatch(/Fingerprint: [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}/);
	expect((await them.request.get(signLink.replace('/pub/pricing/contract/', '/pub/pricing/files/contract/'))).status()).toBe(200);
	await ctx.close();

	// Billed in parts: 50% now, then the rest; the parts add up to the whole.
	const partsUrl = `/admin/p/pricing/parts?booking=${booking}`;
	await looks(page, partsUrl, 'bill in parts');
	await page.goto(partsUrl);
	await page.getByLabel('Bill', { exact: true }).selectOption('percent');
	await page.getByLabel('Share (percent)').fill('50');
	await page.getByRole('button', { name: 'Make the part as a draft invoice' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	await expect(page.getByText(/Part 1 of (checkout|booking) #\d+/).first()).toBeVisible();
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByText(/Issued as INV-/)).toBeVisible();
	await page.goto(partsUrl);
	await page.getByLabel('Bill', { exact: true }).selectOption('rest');
	await page.getByRole('button', { name: 'Make the part as a draft invoice' }).click();
	await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
	await page.getByRole('button', { name: /^Issue (and email )?it/ }).click();
	await expect(page.getByText(/Issued as INV-/)).toBeVisible();
	await page.goto(partsUrl);
	await expect(page.getByText('Everything is billed')).toBeVisible();
	const parts = page.getByRole('table', { name: 'The parts' });
	await expect(parts.getByRole('row')).toHaveCount(4);
	await expect(parts.locator('tfoot')).toContainText('$35.00');
	await looks(page, partsUrl, 'billed in parts');

	// The delivery note: the gear, its number, signature lines.
	const note = await text(page, `/admin/p/pricing/files/delivery.pdf?booking=${booking}`);
	expect(note).toContain('Delivery note');
	expect(note).toMatch(/DN-\d{4}-\d{4}/);
	expect(note).toContain('Plugin tripod');
	expect(note).toContain('Received by');

	// Numbering: each kind's next number, for administrators.
	await looks(page, '/admin/p/pricing/numbering', 'document numbers');
	await page.goto('/admin/p/pricing/numbering');
	await expect(page.getByRole('cell', { name: /^PF-\d{4}-0001$/ })).toBeVisible();

	await uninstall(page, 'Pricing and invoices');
});
