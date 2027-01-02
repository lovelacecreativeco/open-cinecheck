// A first day on a server nobody configured (no SECRET_KEY, no other setting), for a school and for a rental house:
// each on its own fresh server and database, so nothing here leans on the shared one. What the walkthrough in
// opencinecheck.com/docs/developers/notes/walkthroughs found in the way, done the way a person does it.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { axe } from './helpers';

const freePort = () => new Promise<number>((done) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); }); });

/** The built app on an empty database in a folder of its own, with none of the settings the shared server has. */
async function freshServer(name: string): Promise<{ base: string; dir: string; stop: () => Promise<void> }> {
	const dir = `test-data/first-day-${name}`;
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const port = await freePort();
	const base = `http://localhost:${port}`;
	const { SECRET_KEY: _k, DATABASE_URL: _d, ...env } = process.env;
	const child: ChildProcess = spawn(process.execPath, ['build'], { env: { ...env, DATABASE_PATH: `${dir}/app.db`, PORT: String(port), ORIGIN: base }, stdio: 'ignore' });
	await expect.poll(async () => (await fetch(`${base}/healthz`).catch(() => null))?.ok ?? false, { timeout: 30_000 }).toBe(true);
	return { base, dir, stop: () => new Promise((done) => { child.once('exit', () => done()); child.kill(); }) };
}

async function finishSetup(page: Page, name: string) {
	await page.getByLabel(/^(Shop|Program) name$/).fill(name);
	await page.getByLabel('Your name').fill('Sam Rivera');
	await page.getByLabel('Email').fill('owner@example.org');
	await page.getByLabel('Password').fill('correct horse battery');
	await page.getByRole('button', { name: /^Create my/ }).click();
	await expect(page).toHaveURL(/\/admin\?welcome=1/);
}
const fits = async (page: Page, what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(1);
const cents = (t: string | null) => Math.round(Number((/\$([\d,]+\.\d\d)/.exec(t ?? '')?.[1] ?? 'NaN').replace(/,/g, '')) * 100);

test('a school: its own choices, a roster and a saved password with no server setting, and one gear list', async ({ page }) => {
	const s = await freshServer('school');
	try {
		await page.goto(`${s.base}/admin/setup`);
		// A school's goals are out; a rental house's wait in the fold, and swap places when the kind changes.
		const more = page.locator('#more-goals');
		await expect(page.locator('#goal-classes')).toBeVisible();
		await expect(more.locator('#goal-website')).toBeHidden();
		await page.locator('#template-rental').check();
		await expect(page.locator('#goal-website')).toBeVisible();
		await expect(more.locator('#goal-classes')).toBeHidden();
		await page.locator('#template-high_school').check();
		await page.locator('#set-school').check();
		await expect(page.locator('#goal-classes')).toBeChecked();
		await expect(page.locator('#goal-classes')).toBeDisabled();
		await page.locator('#sample_gear').check();
		await axe(page, 'setup, a school');
		await finishSetup(page, 'Northside High Media');
		await expect(page.getByText('a few labeled items and a checkout going out today')).toBeVisible();
		// The sample's gear doesn't tick off bringing in theirs.
		await expect(page.getByRole('link', { name: 'Import your gear from a spreadsheet' })).toBeVisible();

		await page.goto(`${s.base}/admin/p/rosters`);
		await page.locator('input[type=file]').first().setInputFiles('tests/fixtures/class-roster.csv');
		await page.getByRole('button', { name: 'Check the roster' }).click();
		await page.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
		await expect(page.getByRole('link', { name: 'Video Production 1' }).first()).toBeVisible();
		await page.goto(`${s.base}/admin/borrowers`);
		await page.getByLabel('Find by student ID').fill('100231');
		await page.getByRole('button', { name: 'Open', exact: true }).click();
		await expect(page).toHaveURL(/\/borrowers\/\d+/);
		await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada Park');

		await page.goto(`${s.base}/admin/settings/email`);
		await page.locator('input[name="via"][value="smtp"]').check();
		await page.getByLabel(/^From/).fill('Media Center <gear@example.org>');
		await page.locator('#smtp_host').fill('smtp.example.org');
		await page.locator('#smtp_user').fill('gear');
		await page.locator('#smtp_pass').fill('mail password for a test');
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await page.goto(`${s.base}/admin/settings/email`);
		await expect(page.getByLabel('Remove the saved password')).toBeVisible();
		expect(existsSync(`${s.dir}/secret.key`)).toBe(true);

		// The room's own list, name and how many: eight tripods to label, and the cards only counted.
		await page.goto(`${s.base}/admin/sheets?sheet=items`);
		await page.locator('input[type=file]').first().setInputFiles({ name: 'gear.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Category,Quantity\nField tripod,Support,8\nMemory card,Media,30\n') });
		await page.getByRole('button', { name: 'Check it' }).click();
		await page.getByRole('checkbox', { name: /^Memory card/ }).check();
		await page.getByRole('checkbox', { name: /^Field tripod/ }).uncheck();
		await page.getByRole('button', { name: 'See the numbers with these ticks' }).click();
		await axe(page, 'items sheet, what to count');
		await page.getByRole('button', { name: 'Apply', exact: true }).click();
		await expect(page.getByRole('link', { name: 'Print their labels' })).toBeVisible();
		await page.goto(`${s.base}/admin/items?q=Field%20tripod`);
		await expect(page.locator('tbody tr')).toHaveCount(8);
		await page.goto(`${s.base}/admin/bookings/new`);
		await expect(page.locator('tr', { has: page.getByLabel('Memory card (counted)', { exact: true }) })).toContainText('30');
	} finally {
		await s.stop();
	}
});

test('a rental house: the price while booking is the invoice’s, a company typed in is the CRM’s, and damage is one press from the check-in', async ({ page }) => {
	const s = await freshServer('rental');
	try {
		await page.goto(`${s.base}/admin/setup`);
		await page.locator('#template-rental').check();
		await page.locator('#sample').check();
		await finishSetup(page, 'Harbor Rentals');

		// A new customer from the sample's company, picked by name on their own page: linked, and priced with its list.
		await page.goto(`${s.base}/admin/p/pricing/price-lists`);
		const make = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Make a price list' }) }).first();
		if ((await make.getAttribute('open')) === null) await make.locator('summary').first().click();
		await page.getByLabel('Name', { exact: true }).fill('House rate');
		await page.getByLabel('Percent off the day rates').fill('20');
		await page.getByRole('button', { name: 'Make the price list' }).click();
		await expect(page).toHaveURL(/price-lists\?id=\d+/);
		await page.goto(`${s.base}/admin/p/crm/company?id=1`);
		await page.getByRole('link', { name: 'Give it a price list' }).click();
		const forCompany = page.locator('form:has(input[name="holder"][value="company"])');
		await forCompany.getByLabel('Price list (optional)', { exact: true }).selectOption({ label: 'House rate' });
		await forCompany.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByText('Saved. New invoices and quotes for them are priced with it.')).toBeVisible();
		await page.goto(`${s.base}/admin/borrowers/new`);
		await page.getByLabel('Name', { exact: true }).fill('Maya Chen');
		await page.getByLabel(/^Company/).fill('Bright Lane Films (sample)');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByText('In the CRM: Maya Chen at Bright Lane Films (sample)')).toBeVisible();

		await page.goto(`${s.base}/admin/bookings/new`);
		const who = page.locator('select[name="borrower"]');
		await who.selectOption({ label: (await who.locator('option').allTextContents()).find((o) => o.startsWith('Maya Chen'))! });
		const panel = page.getByLabel('LED panel kit', { exact: true });
		await panel.fill('3');
		const total = page.locator('.book-bar .total');
		await expect(total).toBeVisible();
		await expect(page.locator('tr', { has: panel })).toContainText('$48.00 a day (full rate $60.00)');
		// Changing the dates updates what is free and the total by itself, and keeps what was typed.
		const before = await total.textContent();
		const now = (await page.getByLabel('Return').inputValue()).slice(0, 10);
		await page.getByLabel('Return').fill(new Date(Date.parse(`${now}T12:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10) + 'T17:00');
		await expect(page).toHaveURL(/\?/);
		await expect(total).not.toHaveText(before!);
		await expect(panel).toHaveValue('3');
		await expect(who.locator('option:checked')).toHaveText(/^Maya Chen/);
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await axe(page, `new rental with a total (${scheme})`);
		}
		await page.setViewportSize({ width: 375, height: 800 });
		await fits(page, 'new rental on a phone');
		// A name is read across, never a letter to a line.
		expect((await page.locator('tr', { has: panel }).locator('.named span').boundingBox())!.width).toBeGreaterThan(90);
		await page.setViewportSize({ width: 1280, height: 800 });
		const said = cents(await total.textContent());
		expect(said).toBeGreaterThan(0);
		await page.getByRole('button', { name: 'Book it', exact: true }).click();
		await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
		const booking = page.url().replace(/\?.*$/, '');
		expect(cents(await page.getByText(/^Price: \$/).textContent())).toBe(said);
		// The strip of facts reads across too.
		expect((await page.locator('.fact-grid dd').first().boundingBox())!.width).toBeGreaterThan(90);
		await page.getByRole('link', { name: 'Make an invoice' }).click();
		await page.getByRole('button', { name: 'Make an invoice' }).click();
		await expect(page).toHaveURL(/\/p\/pricing\/invoice\?id=\d+/);
		await expect(page.locator('main')).toContainText('Bright Lane Films (sample)');
		expect((await page.locator('main').innerText()).match(/\$[\d,]+\.\d\d/g)!.map(cents)).toContain(said);

		// Two out, one still to go: one scan box, checking in waits in a fold.
		const html = await (await page.request.get(`${s.base}/admin/items?q=LED%20panel%20kit`)).text();
		const codes = [...new Set([...html.matchAll(/class="code[^"]*"[^>]*>([0-9A-Z]{6})</g)].map((m) => m[1]))];
		await page.goto(booking);
		const out = page.getByLabel('Scan an item or kit label');
		for (const code of codes.slice(0, 2)) {
			await out.fill(code);
			await out.press('Enter');
			await expect(page.locator('[data-result]')).toContainText(code);
		}
		await page.goto(booking);
		await expect(page.getByLabel('Scan an item coming back')).toBeHidden();
		await out.fill(codes[2]);
		await out.press('Enter');
		await expect(page.locator('[data-result]').first()).toContainText(codes[2]);
		await page.goto(booking);
		await axe(page, 'rental, all of it out');

		// One back damaged, said from its check-in; one that never came back, from the list. The rental closes on the last.
		const back = page.getByLabel('Scan an item coming back');
		await back.fill(codes[0]);
		await back.press('Enter');
		await page.getByRole('link', { name: 'Came back damaged?' }).click();
		await expect(page.getByRole('radio', { name: /It’s back, damaged/ })).toBeChecked();
		await page.getByLabel(/^What’s wrong/).fill('Cracked corner');
		await axe(page, 'came back damaged');
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByText(`LED panel kit (${codes[0]}) is marked in maintenance`)).toBeVisible();
		await page.getByRole('link', { name: /^Back to rental #/ }).click();
		await page.getByRole('checkbox', { name: new RegExp(codes[1]) }).check();
		await page.getByRole('button', { name: 'Missing or damaged?' }).click();
		await page.getByRole('radio', { name: /It didn’t come back/ }).check();
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByText(`LED panel kit (${codes[1]}) is marked lost`)).toBeVisible();
		await page.goto(booking);
		await back.fill(codes[2]);
		await back.press('Enter');
		// The last piece closes the rental: its scan box goes, and the page says so.
		await expect(page.getByRole('status').filter({ hasText: /Everything on rental #\d+ is back/ })).toBeVisible();

		// The shop's page is in the left bar, under Settings.
		await page.getByRole('navigation', { name: 'Areas' }).getByRole('link', { name: 'Settings' }).click();
		await expect(page.getByRole('navigation', { name: 'Main' }).locator('a[href="/admin/p/storefront"]')).toBeVisible();
	} finally {
		await s.stop();
	}
});
