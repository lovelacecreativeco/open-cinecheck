// The moment of the business batch: a sheet with its template, a file from elsewhere checked with row numbers,
// applied, exported back as no changes, then undone. Light and dark, 320 px, axe.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { axe, ready, workerPage } from './helpers';

/** SHOTS_DIR=…: keep this state of the page at a phone, a phone on its side and a wide desktop, for a look by eye. */
async function shoot(page: import('@playwright/test').Page, name: string) {
	if (!process.env.SHOTS_DIR) return;
	for (const [w, h] of [[320, 568], [844, 390], [1280, 800], [1920, 1080]]) {
		await page.setViewportSize({ width: w, height: h });
		await page.screenshot({ path: `${process.env.SHOTS_DIR}/sheets-${name}-${w}x${h}.png`, fullPage: true });
		// The first screen as someone sees it (Apply was 35,000 px down).
		await page.screenshot({ path: `${process.env.SHOTS_DIR}/sheets-${name}-${w}x${h}-fold.png` });
	}
	await page.setViewportSize({ width: 1280, height: 720 });
}

test('Spreadsheets: template, check with row numbers, apply, export back as no changes, undo', async ({ page, request, browser }) => {
	await ready(page);
	await page.goto('/admin');
	// From Home: the left bar's Resources, then Spreadsheets in its menu.
	await page.getByRole('navigation', { name: 'Areas' }).getByRole('link', { name: 'Resources' }).click();
	await page.getByRole('link', { name: 'Spreadsheets' }).first().click();
	await expect(page.getByRole('heading', { name: 'Spreadsheets', level: 1 })).toBeVisible();
	await page.getByRole('link', { name: 'Items', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Bring in items' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Check it' })).toBeInViewport();
	// The template downloads, with a made-up row and every column of the spec.
	const tpl = await page.request.get('/admin/sheets/items/template.csv');
	expect(tpl.headers()['content-type']).toContain('text/csv');
	const text = await tpl.text();
	expect(text.split('\r\n')[0]).toBe('﻿code,model,category,quantity,kept,serial,status,option,kit,kit_main,location,other_codes,notes,picture_link,value,purchased,purchase_price,purchase_ref');
	expect(text).toContain('Mirrorless camera body');
	await page.getByText('Every column').click();
	await expect(page.locator('.cols code', { hasText: /^serial$/ })).toBeVisible();

	await shoot(page, 'start');
	// A file from another system: its own headings, a blank row, a bad status, a code twice.
	await page.getByLabel('CSV file').setInputFiles('tests/fixtures/sheets/items-moving-in.csv');
	await page.getByRole('button', { name: 'Check it' }).click();
	// The heading takes focus, so the page lands on "Ready to apply", not the card's middle.
	await expect(page.locator('#prev-h')).toBeFocused();
	await expect(page.getByText(/^Row 5: Status “broken” must be in service, maintenance, retired or lost\.$/)).toBeVisible();
	await expect(page.getByText(/^Row 8: Code OLD-003 is already on row 4 of this file\.$/)).toBeVisible();
	const before = await page.request.get('/admin/sheets/items/export.csv').then((r) => r.text());
	expect(before).not.toContain('OLD-001');
	await shoot(page, 'check');
	const check = await page.locator('form[action$="/apply"] input[name=check]').inputValue();
	await expect(page.getByText(/^Adds 5 items, changes 0/)).toBeVisible();
	await page.getByRole('button', { name: 'Apply', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Imported.' })).toBeVisible();
	await expect(page.getByText(/5 items added and 0 [a-z]* changed\. Left out: rows 5 and 8\./)).toBeVisible();
	await expect(page.getByRole('link', { name: 'See the items' })).toBeVisible();
	await shoot(page, 'imported');
	// The same check posted again (a second tab, a resent post) imports nothing.
	const again = await page.request.post('/admin/sheets?/apply', { form: { check, sheet: 'items' }, headers: { origin: new URL(page.url()).origin, 'x-sveltekit-action': 'true' } });
	expect(await again.text()).toContain('This check was imported already');
	expect((await page.request.get('/admin/sheets/items/export.csv').then((r) => r.text())).match(/OLD-001/g)).toHaveLength(1);

	// Export, then import that very file: nothing to do.
	const out = await page.request.get('/admin/sheets/items/export.csv').then((r) => r.text());
	expect(out).toContain('OLD-005,LED panel,,LP-2201,maintenance,,,,,,Fan noisy');
	// Its Purchase Price column came in as the core's purchase price.
	expect(out).toMatch(/OLD-001,Shotgun microphone,[^,]*,SM-7781,in_service,,,,,,,,,129\.00,/);
	expect(out).toMatch(/OLD-003,Boom pole,Audio,,in_service,,[A-Z0-9]{6},/);
	await page.goto('/admin/sheets?sheet=items');
	await page.locator('#csv').fill(out.replace(/^\ufeff/, ''));
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'No changes: this file matches what is here' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Apply/ })).toHaveCount(0);

	// Undo takes the five off again (and the kit the sheet made on the way).
	await page.goto('/admin/sheets?sheet=items');
	const recent = page.locator('.recent li').first();
	await recent.getByLabel('Yes, undo it').check();
	await recent.getByRole('button', { name: /^Undo/ }).click();
	await expect(page.getByRole('heading', { name: 'Import undone.' })).toBeVisible();
	expect(await page.request.get('/admin/sheets/items/export.csv').then((r) => r.text())).not.toContain('OLD-001');

	// A big sheet (about 1 MB, past the server's 512 KB default) is checked by the built server.
	const big = ['code,model,serial,status,kit,notes', ...Array.from({ length: 3000 }, (_, i) => `,Big sheet model,BIG-${i},,,${'n'.repeat(300)}`)].join('\r\n');
	expect(big.length).toBeGreaterThan(900_000);
	await page.goto('/admin/sheets?sheet=items');
	await page.getByLabel('CSV file').setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from(big) });
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByText(/^Adds 3,000 items, changes 0/)).toBeVisible({ timeout: 180_000 });
	await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeVisible();

	// Staff who aren't administrators export the catalog but don't import, undo, or export people.
	const worker = await workerPage(browser, page);
	await worker.goto('/admin/sheets?sheet=borrowers');
	await expect(worker.getByText(/Only an administrator can import a spreadsheet or export [a-z ]+\. Ask one/)).toBeVisible();
	await expect(worker.getByRole('button', { name: 'Check it' })).toHaveCount(0);
	expect((await worker.request.get('/admin/sheets/borrowers/export.csv')).status()).toBe(403);
	expect((await worker.request.get('/admin/sheets/items/export.csv')).status()).toBe(200);
	const refused = await worker.request.post('/admin/sheets?/check', { multipart: { sheet: 'items', csv: 'model\nTripod\n' }, headers: { origin: new URL(page.url()).origin, 'x-sveltekit-action': 'true' } });
	expect(refused.status()).toBe(403);
	await worker.context().close();

	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto('/admin/sheets?sheet=bookings');
		await axe(page, `sheets ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
	expect(readFileSync('docs/spreadsheets.md', 'utf8')).toContain('## Bookings (`bookings`)');
	void request;
});
