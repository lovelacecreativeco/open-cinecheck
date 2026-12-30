// Suppliers and subrentals in a browser: a booking is short by 2 (gear overdue on another booking), staff subrent 2
// from a supplier straight from the booking's notice, the cost shows on the booking, the pieces arrive with labels,
// can't go back to the supplier while the booking relies on them, and go back once the overdue gear is in (retired,
// never counted as ours again). A purchase order received adds two items to the catalog. Each new page passes axe,
// light and dark, at 320 px.
import { test, expect, type Page } from '@playwright/test';
import { axe, borrowerNamed, install, ready, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

const GEAR = 'SU Light';
const SUPPLIER = 'Harbor Grip Rentals';
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const pages: string[] = [];

async function scanOut(page: Page, code: string) {
	await page.getByLabel('Scan an item or kit label').fill(code);
	await page.getByLabel('Scan an item or kit label').press('Enter');
	await expect(page.locator('[data-result="ok"]').first()).toBeVisible();
}

test('a booking short by 2 is filled by a subrental, its cost shows, and it goes back to the supplier', async ({ page }) => {
	test.skip(!!process.env.E2E_PG, 'Makes a booking overdue by writing to the SQLite test database.');
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Suppliers and subrentals');

	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${GEAR},Lights,3\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it
	await page.goto(`/admin/items?q=${encodeURIComponent(GEAR)}`);
	const codes = (await page.locator('tbody a.code').allInnerTexts()).map((c) => c.trim());
	expect(codes).toHaveLength(3);

	// Booking A takes 2 now; booking B wants all 3 the day after tomorrow.
	await borrowerNamed(page, 'Supply Tester One');
	await borrowerNamed(page, 'Supply Tester Two');
	await page.goto('/admin/bookings/new');
	await page.locator('#borrower').selectOption({ label: 'Supply Tester One (Video 1)' });
	await page.getByLabel('Return').fill(`${day(1)}T18:00`);
	await page.getByLabel(GEAR, { exact: true }).fill('2');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const a = page.url().replace(/\?.*$/, '');
	const aId = Number(a.split('/').pop());
	await scanOut(page, codes[0]);
	await scanOut(page, codes[1]);

	await page.goto('/admin/bookings/new');
	await page.locator('#borrower').selectOption({ label: 'Supply Tester Two (Video 1)' });
	await page.getByLabel('Pickup').fill(`${day(2)}T10:00`);
	await page.getByLabel('Return').fill(`${day(3)}T10:00`);
	await page.waitForURL(/\?/); // the free numbers follow the dates by themselves
	await expect(page.getByRole('row', { name: `${GEAR} 3` })).toBeVisible();
	await page.getByLabel(GEAR, { exact: true }).fill('3');
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const b = page.url().replace(/\?.*$/, '');
	const bId = Number(b.split('/').pop());

	// A is now overdue (its return time passed with the gear still out), so B is short by 2.
	const { default: Database } = await import('better-sqlite3');
	const db = new Database(process.env.E2E_DB ?? 'test-data/e2e.db');
	const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
	db.prepare('UPDATE bookings SET pickup_at = ?, return_at = ? WHERE id = ?').run(ago(3), ago(1), aId);
	db.prepare('UPDATE assignments SET out_at = ? WHERE booking_id = ?').run(ago(2), aId);
	db.close();

	// A supplier first.
	await page.goto('/admin/p/supply/suppliers');
	pages.push('/admin/p/supply/suppliers');
	const add = page.getByRole('region', { name: 'Add a supplier' });
	await add.getByLabel('Name', { exact: true }).fill(SUPPLIER);
	await add.getByLabel('Contact person').fill('Pat Lee');
	await add.getByLabel('Email').fill('rentals@example.org');
	await add.getByLabel('Pay within (days)').fill('15');
	await add.getByRole('button', { name: 'Add the supplier' }).click();
	await expect(page).toHaveURL(/\/p\/supply\/supplier\?id=\d+/);
	await expect(page.getByText('Pay within 15 days')).toBeVisible();
	pages.push(page.url().replace(/^https?:\/\/[^/]+/, ''));

	await page.goto(b);
	await expect(page.locator('#short')).toContainText(`${GEAR}: 3 booked, 1 free`);
	await page.getByRole('link', { name: `Subrent 2 × ${GEAR} from a supplier` }).click();
	await expect(page).toHaveURL(/\/p\/supply\?booking=\d+/);
	const form = page.getByRole('region', { name: 'Subrent gear' });
	await form.getByLabel('Supplier', { exact: true }).selectOption({ label: SUPPLIER });
	await expect(form.getByLabel('How many')).toHaveValue('2');
	// In the site's words: a school says checkout.
	await expect(form.getByLabel(`Also add them to checkout #${bId}`)).not.toBeChecked();
	await form.getByLabel('Cost (USD)').fill('150.00');
	await form.getByRole('button', { name: 'Subrent it' }).click();
	await expect(page).toHaveURL(/\/p\/supply\/subrental\?id=\d+/);
	const sub = page.url().replace(/^https?:\/\/[^/]+/, '').replace(/&made=1$/, '');
	pages.push(sub, '/admin/p/supply');
	await expect(page.getByText('On its way').first()).toBeVisible();

	// The booking is covered and says what it costs.
	await page.goto(b);
	await expect(page.locator('#short')).toHaveCount(0);
	await expect(page.getByText(/Subrented for this (booking|checkout): \$150\.00/)).toBeVisible();

	// It arrives: two items with their own labels.
	await page.goto(sub);
	await page.getByLabel('Serial numbers').fill('HG-1\nHG-2');
	await page.getByRole('button', { name: 'Add 2 items with labels' }).click();
	await expect(page.getByText('2 items added with labels.')).toBeVisible();
	await expect(page.locator('table', { hasText: 'Serial number' }).locator('tbody tr')).toHaveCount(2);
	const labels = await page.request.get(`/admin/p/supply/files/labels.pdf?id=${sub.split('=').pop()}`);
	expect(labels.headers()['content-type']).toBe('application/pdf');

	// B relies on them while A is overdue: they can't go back yet, and the answer names B.
	await page.getByRole('button', { name: 'It went back to the supplier' }).click();
	await expect(page.getByText(/Not sent back/)).toBeVisible();
	await expect(page.getByText(/Not sent back/)).toContainText(`#${bId}`);

	// A's gear comes in, so B is covered by our own: the subrental goes back and its items are retired.
	await page.goto('/admin/checkin');
	for (const c of codes.slice(0, 2)) {
		await page.getByLabel('Scan an item coming back').fill(c);
		await page.getByLabel('Scan an item coming back').press('Enter');
		await expect(page.locator('[data-result="ok"] .verdict')).toContainText('is back');
	}
	await page.goto(sub);
	await page.getByRole('button', { name: 'It went back to the supplier' }).click();
	await expect(page.getByText(`is back with ${SUPPLIER}`)).toBeVisible();
	await expect(page.getByText('Back with the supplier').first()).toBeVisible();
	await page.goto(b);
	await expect(page.locator('#short')).toHaveCount(0);
	await page.goto(`/admin/items?q=${encodeURIComponent(GEAR)}`);
	await expect(page.locator('tbody tr').filter({ hasText: /in service/i })).toHaveCount(3);
});

test('a purchase order received adds its gear to the catalog', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	await install(page, 'Suppliers and subrentals');
	await page.goto('/admin/import');
	await page.locator('#csv').fill('name,category,quantity\nSU Stand,Grip,1\n');
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible(); // saved before the next page reads it

	await page.goto('/admin/p/supply/suppliers');
	if (!(await page.getByRole('link', { name: SUPPLIER }).count())) {
		await page.getByRole('region', { name: 'Add a supplier' }).getByLabel('Name', { exact: true }).fill(SUPPLIER);
		await page.getByRole('region', { name: 'Add a supplier' }).getByRole('button', { name: 'Add the supplier' }).click();
	}
	await page.goto('/admin/p/supply/orders');
	await page.getByRole('region', { name: 'New purchase order' }).getByLabel('Supplier', { exact: true }).selectOption({ label: SUPPLIER });
	await page.getByRole('region', { name: 'New purchase order' }).getByLabel('Note on the order').fill('Deliver to the gear room.');
	await page.getByRole('button', { name: 'Start the order' }).click();
	await expect(page).toHaveURL(/\/p\/supply\/order\?id=\d+/);
	const order = page.url().replace(/^https?:\/\/[^/]+/, '');
	pages.push('/admin/p/supply/orders', order);
	const line = page.getByRole('region', { name: 'Add a line' });
	await line.getByRole('combobox', { name: 'Gear (optional)' }).selectOption({ label: 'SU Stand' });
	await line.getByLabel('How many').fill('2');
	await line.getByLabel('Price of one (USD)').fill('89.50');
	await line.getByRole('button', { name: 'Add the line' }).click();
	await expect(page.getByText('Line added.')).toBeVisible();
	await expect(page.getByRole('cell', { name: '$179.00' }).first()).toBeVisible();
	const pdf = await page.request.get(`/admin/p/supply/files/po.pdf?id=${order.split('=').pop()}`);
	expect(pdf.headers()['content-type']).toBe('application/pdf');

	await page.getByRole('button', { name: 'It arrived: add the gear to the catalog' }).click();
	await expect(page.getByText('2 items with labels added to the catalog')).toBeVisible();
	await expect(page.getByText('Received').first()).toBeVisible();
	await page.goto('/admin/items?q=SU%20Stand');
	await expect(page.locator('tbody tr').filter({ hasText: /in service/i })).toHaveCount(3);
});

test('the new pages pass axe, light and dark, at 320 px; then uninstall', async ({ browser }) => {
	for (const scheme of ['light', 'dark'] as const) {
		const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 320, height: 800 } });
		const page = await ctx.newPage();
		await ready(page);
		for (const p of [...new Set(pages)]) {
			await page.goto(p);
			await axe(page, `${p} (${scheme})`);
		}
		await ctx.close();
	}
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	await ready(page);
	await uninstall(page, 'Suppliers and subrentals');
	await ctx.close();
});
