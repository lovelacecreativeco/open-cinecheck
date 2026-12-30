import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import { ADMIN, axe, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

let firstCode = '';

test('the moment: template, import, labels, first scan out, in under 10 minutes', async ({ page }) => {
	const started = Date.now();
	const errors: string[] = [];
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

	// Empty database: the wizard.
	await page.goto('/admin');
	await expect(page).toHaveURL(/\/setup$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Set up your program');
	await axe(page, 'setup');
	await page.getByLabel('Program name').fill('Northside High Media');
	await page.getByLabel(/High school media program/).check();
	await page.getByLabel('Your name').fill('Sam Rivera');
	await page.getByLabel('Email').fill(ADMIN.email);
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: 'Create my program' }).click();
	await expect(page).toHaveURL(/\/admin\?welcome=1/);
	await expect(page.getByText('Your program is set up.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Add a student' })).toBeVisible(); // the template's words
	await axe(page, 'today');

	// Import the spreadsheet: preview first, then write.
	await page.getByRole('link', { name: 'Import your gear from a spreadsheet' }).click();
	await expect(page.getByRole('heading', { name: 'Bring in items' })).toBeVisible();
	await page.getByLabel('CSV file').setInputFiles('tests/fixtures/high-school-gear.csv');
	await page.getByRole('button', { name: 'Check it' }).click();
	await expect(page.getByRole('heading', { name: 'Ready to apply' })).toBeVisible();
	await expect(page.getByText(/^Adds \d+ items/)).toBeVisible();
	await axe(page, 'import preview');
	await page.getByRole('button', { name: 'Apply', exact: true }).click();

	// Labels PDF.
	await page.getByRole('link', { name: 'Print their labels' }).click();
	await axe(page, 'labels');
	const res = await page.request.get('/admin/labels.pdf?format=sheet30');
	expect(res.status()).toBe(200);
	expect(res.headers()['content-type']).toBe('application/pdf');
	const pdf = await res.body();
	expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
	const roll = await page.request.get('/admin/labels.pdf?format=roll2x1');
	expect((await roll.body()).subarray(0, 5).toString()).toBe('%PDF-');

	// A borrower.
	await page.goto('/admin/borrowers/new');
	await axe(page, 'new borrower');
	await page.getByLabel('Name').fill('Ada Park');
	await page.getByLabel('Class or group').fill('Video 1');
	await page.getByRole('button', { name: 'Add and make a checkout' }).click();
	await expect(page).toHaveURL(/\/bookings\/new\?borrower=\d+/);

	// Find a loose camcorder's code (as if read off its label).
	const newBooking = page.url();
	await page.goto('/admin/items?q=Camcorder');
	const row = page.locator('tbody tr').filter({ hasNotText: 'Camera kit' }).first();
	firstCode = (await row.locator('td.code, a.code').first().innerText()).trim();
	expect(firstCode).toMatch(/^[0-9A-Z]{6}$/);
	await page.goto(newBooking);

	// A booking: one camcorder.
	await expect(page.getByLabel('Student')).toHaveValue(/\d+/);
	await page.getByLabel('Camcorder').fill('1');
	await axe(page, 'new booking');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);

	// Scan it out straight from Book it, no click and no reload: a keyboard-wedge scanner types the code and presses Enter.
	const box = page.getByLabel('Scan an item or kit label');
	await expect(box).toBeFocused();
	await page.keyboard.type(firstCode.toLowerCase());
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-result="ok"] .verdict')).toHaveText(`Camcorder (${firstCode}) is out`);
	await expect(box).toHaveValue('');
	await expect(box).toBeFocused();
	// The answer leads with the item, then whose it is now and when it comes back; the new row is marked, words not color alone.
	await expect(page.locator('[data-result="ok"] .due')).toContainText('to Ada Park • due back');
	await expect(page.locator('tbody tr').first()).toContainText(firstCode);
	await expect(page.locator('tr.fresh')).toContainText(firstCode);
	await expect(page.locator('tr.fresh')).toContainText('Just now');
	await axe(page, 'booking');

	const minutes = (Date.now() - started) / 60000;
	expect(minutes).toBeLessThan(10);
	console.log(`moment took ${(minutes * 60).toFixed(1)} s`);

	// Refusals in plain words.
	await box.fill(firstCode);
	await box.press('Enter');
	await expect(page.locator('[data-result="refused"]')).toContainText('already out on this checkout');
	await expect(page.locator('[data-result="refused"] .verdict')).toHaveText('Not checked out');
	await box.fill('ZZZZZZ');
	await box.press('Enter');
	await expect(page.locator('[data-result="refused"]')).toContainText(/doesn’t look like one of our codes|No item or kit/);

	// Who has what.
	await page.getByRole('link', { name: 'Who has what' }).click();
	await expect(page).toHaveURL(/\/who$/);
	await expect(page.getByRole('heading', { name: /Ada Park/ })).toBeVisible();
	await expect(page.getByText(firstCode)).toBeVisible();
	await axe(page, 'who');

	// Check in, from the Scan page (any booking, no booking chosen first).
	await page.getByRole('link', { name: 'Scan', exact: true }).first().click();
	await expect(page).toHaveURL(/\/scan$/);
	const inBox = page.getByLabel('Scan a label');
	await inBox.fill(firstCode);
	await inBox.press('Enter');
	await expect(page.locator('[data-result="ok"] .verdict')).toHaveText(`Camcorder (${firstCode}) is back`);
	await expect(page.locator('[data-result="ok"]')).toContainText('Everything on checkout');
	await inBox.fill(firstCode);
	await inBox.press('Enter');
	await expect(page.locator('[data-result="refused"]')).toContainText('isn’t out');
	await expect(page.getByRole('link', { name: `Open ${firstCode}` })).toBeVisible();
	await page.goto('/admin/who');
	await expect(page.getByText('Everything is in.')).toBeVisible();
	expect(errors.filter((e) => !/favicon/.test(e))).toEqual([]);
});

test('scan out with JavaScript off', async ({ browser }) => {
	const ctx = await browser.newContext({ javaScriptEnabled: false });
	const page = await ctx.newPage();
	await signIn(page);
	await page.goto('/admin/items?q=Tripod');
	const code = (await page.locator('tbody tr').filter({ hasNotText: 'kit' }).first().locator('a.code').innerText()).trim();
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	// Straight from Book it, no reload: the scan box has the focus and the scanner types into it.
	const box = page.getByLabel('Scan an item or kit label');
	await expect(box).toBeFocused();
	await page.keyboard.type(code + '\n');
	await expect(page.locator('[data-result="ok"] .verdict')).toHaveText(`Tripod (${code}) is out`);
	// Everything booked is out: the card says so and offers the next step.
	await expect(page.locator('[data-result="ok"] .next')).toContainText('Everything booked is out.');
	await expect(page.locator('[data-result="ok"] .next a')).toHaveAttribute('href', '/admin');
	await page.goto('/admin/checkin');
	await page.getByLabel('Scan an item coming back').fill(code);
	await page.getByLabel('Scan an item coming back').press('Enter');
	await expect(page.locator('[data-result="ok"] .verdict')).toHaveText(`Tripod (${code}) is back`);
	await expect(page.locator('[data-result="ok"] .due')).toHaveText('from Ada Park');
	await ctx.close();
});

test('every main page passes axe, light and dark, at 320 px', async ({ browser }) => {
	test.setTimeout(600_000); // every main page twice, on a busy computer too
	for (const scheme of ['light', 'dark'] as const) {
		const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 320, height: 800 } });
		const page = await ctx.newPage();
		await signIn(page);
		for (const path of ['/admin', '/admin/models', '/admin/items', '/admin/kits', '/admin/borrowers', '/admin/borrowers/new', '/admin/bookings', '/admin/bookings/new', '/admin/checkin', '/admin/who', '/admin/import', '/admin/labels', '/admin/settings', '/admin/settings/general', '/admin/settings/colors']) {
			await page.goto(path);
			await axe(page, `${scheme} ${path}`);
			const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
			expect(wide, `${scheme} ${path} scrolls sideways at 320 px`).toBe(false);
		}
		await ctx.close();
	}
});

test('two tabs cannot double-book the last kit', async ({ browser }) => {
	const ctx = await browser.newContext();
	const a = await ctx.newPage();
	await signIn(a);
	const b = await ctx.newPage();
	for (const p of [a, b]) {
		await p.goto('/admin/bookings/new?pickup=2031-03-02T09:00&return=2031-03-04T15:00');
		await p.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
		await p.getByLabel('Interview audio kit').fill('1');
	}
	await a.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(a).toHaveURL(/created=1/);
	await b.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(b.getByRole('alert')).toContainText(/None free/);
	await ctx.close();
});

test('the maintenance plugin is switched on in Settings and stops a flagged item going out', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Install Maintenance flags' }).click();
	await expect(page.getByText('Maintenance flags is installed.')).toBeVisible();
	await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Maintenance/ }).click();
	await expect(page).toHaveURL(/\/p\/maintenance$/);
	await axe(page, 'maintenance plugin');
	await page.goto('/admin/items?q=Tripod');
	const code = (await page.locator('tbody tr').filter({ hasNotText: 'kit' }).nth(1).locator('a.code').innerText()).trim();
	await page.goto('/admin/p/maintenance');
	await page.getByLabel('Scan or type its code').fill(code);
	await page.getByLabel('What’s wrong').fill('leg clamp broken');
	await page.getByRole('button', { name: 'Flag it' }).click();
	await expect(page.getByText(`Flagged ${code}.`)).toBeVisible();

	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/created=1/);
	const box = page.getByLabel('Scan an item or kit label');
	await box.fill(code);
	await box.press('Enter');
	await expect(page.locator('[data-result="refused"]')).toContainText('flagged for maintenance (leg clamp broken)');

	// Off again: the menu entry and the page go, and the item can go out.
	await page.goto('/admin/settings/plugins');
	await page.getByRole('button', { name: 'Uninstall Maintenance flags' }).click();
	await expect(page.getByText('Maintenance flags is uninstalled.')).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Maintenance' })).toHaveCount(0);
	expect((await page.request.get('/admin/p/maintenance')).status()).toBe(404);
});

test('the ledger is right after everything above', () => {
	const out = execSync('node scripts/verify-ledger.ts test-data/e2e.db').toString();
	expect(out).toContain('Ledger OK');
});

test('appearance: dark on this device, then back to the device setting', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/me');
	await page.locator('#theme-pick').selectOption('dark');
	await expect(page.locator('html')).toHaveAttribute('data-scheme', 'dark');
	await page.goto('/admin/who');
	await expect(page.locator('html')).toHaveAttribute('data-scheme', 'dark');
	await axe(page, 'who, dark by choice');
	await page.goto('/admin/me');
	await page.locator('#theme-pick').selectOption('device');
	await expect(page.locator('html')).not.toHaveAttribute('data-scheme', /./);
});

test('the footer links to the source code, and Backup fits the database', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/settings');
	const foot = page.locator('footer.site-footer');
	await expect(foot.getByRole('link', { name: 'CineCheck' })).toHaveAttribute('href', 'https://github.com/lovelacecreativeco/open-cinecheck');
	await expect(foot.getByRole('link', { name: 'AGPL' })).toHaveAttribute('href', 'https://www.gnu.org/licenses/agpl-3.0.html');
	// Backup has its own page in the Settings menu.
	await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Backup' }).first().click();
	await expect(page).toHaveURL(/\/settings\/backups$/);
	const backup = page.getByRole('main');
	if (process.env.E2E_PG) {
		// Postgres: no download that would only answer an error; the pg_dump line and the docs instead.
		await expect(backup.getByRole('link', { name: 'Download a backup' })).toHaveCount(0);
		await expect(backup.getByText('pg_dump -Fc "$DATABASE_URL" > cinecheck.dump')).toBeVisible();
		await expect(backup.getByRole('link', { name: /How to back up and restore Postgres/ })).toBeVisible();
	} else {
		await expect(backup.getByRole('link', { name: 'Download a backup' })).toBeVisible();
		expect((await page.request.get('/admin/settings/backup')).status()).toBe(200);
	}
});
