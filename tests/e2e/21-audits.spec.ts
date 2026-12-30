// Inventory audits in a browser: scan three of five sandbags, close, put every one not scanned on the print list, print it as
// one PDF (read back: exactly the two codes), empty it.
import { expect, test } from '@playwright/test';
import { axe, install, signIn } from './helpers';
import { pdfText } from '../helpers/pdf-text';

test('an audit with two items not scanned: queued and printed', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nAU Sandbag,Grip,5\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto('/admin/items?q=AU%20Sandbag');
	const codes = (await page.locator('tbody a.code').allInnerTexts()).map((t) => t.trim());
	expect(codes).toHaveLength(5);

	// Their first labels are printed: new gear waits on the print list until then.
	expect((await page.request.get('/admin/labels.pdf?format=sheet30&what=waiting')).status()).toBe(200);

	await install(page, 'Inventory audits');
	await page.goto('/admin/p/audits');
	await axe(page, 'audits');
	await page.locator('select[name="scope"]').selectOption({ label: 'Model: AU Sandbag' });
	await page.getByRole('button', { name: 'Start scanning' }).click();
	await expect(page.getByRole('heading', { name: 'Audit: Model: AU Sandbag' })).toBeVisible();
	for (const c of codes.slice(0, 3)) {
		await page.getByLabel('Scan a label').fill(c);
		await page.getByRole('button', { name: 'Record' }).click();
		await expect(page.getByText(`Found: AU Sandbag (${c}).`)).toBeVisible();
	}
	await page.getByLabel('Scan a label').fill(codes[0]);
	await page.getByRole('button', { name: 'Record' }).click();
	await expect(page.getByText(`AU Sandbag (${codes[0]}) was already scanned.`)).toBeVisible();
	await axe(page, 'audit run');
	await page.getByRole('button', { name: 'Close the audit' }).click();
	await expect(page.getByText('Closed. What wasn’t scanned is listed as missing.')).toBeVisible();

	await page.getByLabel('Every item not scanned (2)').check();
	await page.getByRole('button', { name: 'Put on the print list' }).click();
	await expect(page.getByText('2 labels put on the print list.')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'On the print list' })).toHaveCount(2);

	// The old address says where the list is now.
	await page.goto('/admin/p/audits/queue');
	await page.getByRole('link', { name: /^See the print list/ }).click();
	await expect(page.getByRole('heading', { name: 'On the print list' })).toBeVisible();
	await axe(page, 'print list');
	for (const c of codes.slice(3)) await expect(page.locator('ul.waiting li').filter({ hasText: c })).toContainText('print again');
	const pdf = await page.request.get('/admin/p/audits/files/queue.pdf');
	expect(pdf.headers()['content-type']).toBe('application/pdf');
	const words = (await pdfText(await pdf.body())).flat().join(' ');
	for (const c of codes.slice(3)) expect(words).toContain(c);
	for (const c of codes.slice(0, 3)) expect(words).not.toContain(c);
	// Printing took them off; the sheet jammed, so they go back.
	await page.reload();
	for (const c of codes.slice(3)) await expect(page.locator('ul.waiting li').filter({ hasText: c })).toHaveCount(0);
	await page.getByRole('button', { name: /^Print them again/ }).first().click();
	await expect(page.getByText(/on the print list again/)).toBeVisible();
	for (const c of codes.slice(3)) await expect(page.locator('ul.waiting li').filter({ hasText: c })).toBeVisible();
});
