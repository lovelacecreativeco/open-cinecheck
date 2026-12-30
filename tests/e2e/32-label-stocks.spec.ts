// Label stocks in a browser: define a 3 × 10 sheet stock, see it offered on the Labels page beside the two built-in
// formats, print two items' labels on it (the PDF read back: both codes, a Letter page), print its test page, refuse
// a stock whose labels run off the page, add a roll with two labels side by side and print on a row that was partly
// used, and leave only the two built-ins once the plugin is uninstalled.
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { axe, install, ready, uninstall } from './helpers';
import { pdfText } from '../helpers/pdf-text';

const MODEL = 'LS Label tester';

async function axeBoth(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

async function fillStock(page: Page, v: Record<string, string>, button = 'Add the sheet') {
	const form = page.locator('form').filter({ has: page.getByRole('button', { name: button }) });
	for (const [label, value] of Object.entries(v)) await form.getByLabel(label, { exact: true }).fill(value);
	return form;
}

test('a 3 × 10 label stock: defined, offered, printed on, and gone once uninstalled', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${MODEL},Grip,2\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto(`/admin/items?q=${encodeURIComponent(MODEL)}`);
	const codes = (await page.locator('tbody a.code').allInnerTexts()).map((t) => t.trim());
	expect(codes).toHaveLength(2);

	// Before the plugin: the two built-ins only.
	const stocks = page.getByRole('navigation', { name: 'Label stock' }).getByRole('link');
	await page.goto('/admin/labels');
	await expect(stocks).toHaveCount(2);
	await expect(page.getByRole('link', { name: 'Another roll or sheet? Turn on Label stocks' })).toHaveAttribute('href', '/admin/settings/plugins#plugin-label-stocks');

	await install(page, 'Label stocks');
	// Opened from its Open button (no menu entry).
	await page.goto('/admin/settings/plugins');
	await page.locator('a[href="/admin/p/label-stocks"]', { hasText: 'Open' }).click();
	await expect(page.getByRole('heading', { name: 'Label stocks', level: 1 })).toBeVisible();
	await expect(page.getByText(/None yet/)).toBeVisible();
	await axeBoth(page, 'label stocks');

	// A stock whose labels don't fit is refused, field by field, in words.
	let form = await fillStock(page, { Name: 'Too wide', 'Page width (inches)': '8.5', 'Page height (inches)': '11', 'Labels across (columns)': '4', 'Labels down (rows)': '10', 'Label width (inches)': '2.625', 'Label height (inches)': '1', 'Top margin (inches)': '0.5', 'Left margin (inches)': '0.1875', 'Gap between columns (inches)': '0.125', 'Gap between rows (inches)': '0', 'QR code size (inches)': '0.85' });
	await form.getByRole('button', { name: 'Add the sheet' }).click();
	await expect(page.getByText('4 across don’t fit: the left margin, labels and gaps come to 11.063 in on a 8.5 in page.').first()).toBeVisible();
	await expect(page.getByLabel('Labels across (columns)', { exact: true })).toHaveAttribute('aria-invalid', 'true');
	// The other form keeps its own numbers.
	await expect(page.locator('form').filter({ has: page.getByRole('button', { name: 'Add the roll' }) }).getByLabel('Label width (inches)', { exact: true })).toHaveValue('2');
	await axeBoth(page, 'label stocks, refused');

	// The same with 3 across fits: Letter, 3 × 10, 2.625 × 1 in.
	form = await fillStock(page, { Name: 'Our 30-up sheet', 'Labels across (columns)': '3' });
	await form.getByRole('button', { name: 'Add the sheet' }).click();
	await expect(page.getByText('Added Our 30-up sheet.')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Sheet of 30 (3 across × 10 down), 2.625 × 1 in on 8.5 × 11 in' })).toBeVisible();

	// Its test page: one Letter page of 30 sample labels.
	const testHref = await page.getByRole('link', { name: 'Test page for Our 30-up sheet' }).getAttribute('href');
	const test = await page.request.get(testHref!);
	expect(test.headers()['content-type']).toBe('application/pdf');
	const testBytes = await test.body();
	expect((await PDFDocument.load(testBytes)).getPage(0).getSize()).toEqual({ width: 612, height: 792 });
	expect((await pdfText(testBytes)).flat().filter((w) => /^TEST-\d+$/.test(w))).toHaveLength(30);

	// The edit page.
	await page.getByRole('link', { name: 'Our 30-up sheet', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Change Our 30-up sheet' })).toBeVisible();
	await axeBoth(page, 'change a label stock');
	await page.getByLabel('The serial number').uncheck();
	await page.getByRole('button', { name: 'Save the changes' }).click();
	await expect(page.getByText('Saved Our 30-up sheet.')).toBeVisible();

	// Offered on the Labels page beside the built-ins, with the way to manage them.
	await page.goto('/admin/labels');
	await page.locator('select#model').selectOption({ label: MODEL });
	await page.getByRole('button', { name: 'Show these labels' }).click();
	await expect(page.getByRole('heading', { name: `2 labels: every ${MODEL}` })).toBeVisible();
	await expect(stocks).toHaveCount(3);
	const choice = stocks.filter({ hasText: /^Our 30-up sheet: Sheet of 30/ });
	await expect(choice).toBeVisible();
	await expect(page.getByRole('link', { name: 'Add or change label stocks' })).toHaveAttribute('href', '/admin/p/label-stocks');
	await axeBoth(page, 'labels with a stock');
	await choice.click();
	await expect(choice).toHaveAttribute('aria-current', 'true');
	const format = new URL(page.url()).searchParams.get('format');
	expect(format).toMatch(/^label-stocks:\d+$/);
	const model = new URL(page.url()).searchParams.get('model');
	const pdf = await page.request.get(`/admin/labels.pdf?model=${model}&format=${encodeURIComponent(format!)}&skip=0`);
	expect(pdf.headers()['content-type']).toBe('application/pdf');
	const bytes = await pdf.body();
	const doc = await PDFDocument.load(bytes);
	expect(doc.getPageCount()).toBe(1);
	expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
	const words = (await pdfText(bytes)).flat().join(' ');
	for (const c of codes) expect(words).toContain(c);

	// A roll for a label printer, two labels side by side. Three don't fit, and it says so beside the box.
	await page.goto('/admin/p/label-stocks');
	const roll = { Name: 'Two across', 'Label width (inches)': '1.5', 'Label height (inches)': '0.75', 'Roll width (inches)': '3.25', 'Labels side by side': '3', 'Gap between labels side by side (inches)': '0.125', 'Left margin (inches)': '0.0625', 'QR code size (inches)': '0.55' };
	form = await fillStock(page, roll, 'Add the roll');
	await form.getByRole('button', { name: 'Add the roll' }).click();
	await expect(page.getByText('3 side by side don’t fit', { exact: false }).first()).toBeVisible();
	form = await fillStock(page, { 'Labels side by side': '2' }, 'Add the roll');
	await form.getByLabel('Printer’s dots per inch').selectOption('300');
	await form.getByRole('button', { name: 'Add the roll' }).click();
	await expect(page.getByText('make the label 3.25 in wide and 0.75 in high', { exact: false })).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Roll, 2 side by side, 1.5 × 0.75 in on a 3.25 in roll, 300 dpi' })).toBeVisible();
	await page.goto(`/admin/labels?model=${model}`);
	await stocks.filter({ hasText: /^Two across/ }).click();
	await page.getByLabel('Labels already used in the first row').fill('1');
	const [rollPdf] = await Promise.all([page.context().waitForEvent('response', (r) => r.url().includes('/admin/labels.pdf')), page.getByRole('button', { name: 'Print the usual way' }).click()]);
	expect(new URL(rollPdf.url()).searchParams.get('skip')).toBe('1');
	const rows = await page.request.get(rollPdf.url()), rowsDoc = await PDFDocument.load(await rows.body());
	expect([rowsDoc.getPageCount(), rowsDoc.getPage(0).getSize()]).toEqual([2, { width: 234, height: 54 }]);

	// A format that isn't offered is refused in words, never printed on another stock.
	const gone = await page.request.get(`/admin/labels.pdf?model=${model}&format=label-stocks:999999`);
	expect(gone.status()).toBe(400);
	expect(await gone.text()).toMatch(/isn’t offered any more/);

	// Uninstalled: only the two built-ins, and the stock's format is refused.
	await uninstall(page, 'Label stocks');
	await page.goto('/admin/labels');
	await expect(stocks).toHaveCount(2);
	await expect(page.getByRole('link', { name: 'Add or change label stocks' })).toHaveCount(0);
	expect((await page.request.get(`/admin/labels.pdf?model=${model}&format=${encodeURIComponent(format!)}`)).status()).toBe(400);
});
