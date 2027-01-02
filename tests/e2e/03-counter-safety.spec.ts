// Counter safety: a wrong address, a double click or a reload, and a fast burst of scans.
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';
import { BASE } from '../../playwright.config';

test('six labels scanned with no gap all go out, in order, and a refusal stays on screen', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	const free = page.locator('tr', { has: page.getByLabel('SD card 64 GB', { exact: true }) }).locator('td.num');
	const n = Math.min(6, Number((await free.innerText()).trim()) || 0);
	expect(n).toBeGreaterThanOrEqual(3);
	await page.getByLabel('SD card 64 GB', { exact: true }).fill(String(n));
	await page.getByRole('button', { name: 'Book it', exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	const bookingUrl = page.url().replace(/\?.*$/, '');
	await page.goto('/admin/items?q=SD+card');
	const codes = (await page.locator('tbody tr a.code').allInnerTexts()).map((c) => c.trim()).slice(0, n);
	await page.goto(bookingUrl);
	const box = page.getByLabel('Scan an item or kit label');
	await expect(box).toBeFocused();
	// A scanner types each label and Enter with no gap; one bad read in the middle.
	for (const [i, c] of codes.entries()) {
		await page.keyboard.type(c + '\n', { delay: 0 });
		if (i === 1) await page.keyboard.type('QQQQQQ\n', { delay: 0 });
	}
	await expect(page.locator('[data-result="ok"] .detail')).toContainText(`${n} of ${n} out`);
	await expect(page.locator('[data-earlier="refused"]')).toContainText('QQQQQQ');
	await expect(box).toHaveValue('');
	await page.reload();
	for (const c of codes) await expect(page.getByText(c).first()).toBeVisible();
});

test('a double click on Book it makes one checkout', async ({ page }) => {
	await signIn(page);
	await page.goto('/admin/bookings?show=all');
	const before = await page.locator('tbody tr').count();
	await page.goto('/admin/bookings/new');
	await page.getByLabel('Student').selectOption({ label: 'Ada Park (Video 1)' });
	await page.getByLabel('Tripod', { exact: true }).fill('1');
	await page.getByRole('button', { name: 'Book it', exact: true }).dblclick();
	await expect(page).toHaveURL(/\/bookings\/\d+\?created=1/);
	await page.goto('/admin/bookings?show=all');
	await expect(page.locator('tbody tr')).toHaveCount(before + 1);
});

test('a form posted from another address gets a page that says so', async ({ request }) => {
	const res = await request.post(`${BASE}/admin/signin`, { headers: { origin: 'http://127.0.0.1:9', 'content-type': 'application/x-www-form-urlencoded' }, data: 'email=a&password=b' });
	expect(res.status()).toBe(403);
	const html = await res.text();
	expect(html).toContain('isn’t the address Open CineCheck was started with');
	expect(html).toContain('ORIGIN=http://127.0.0.1:9');
});

test('an administrator downloads one consistent backup file', async ({ page }) => {
	await signIn(page);
	const res = await page.request.get('/admin/settings/backup');
	// On Postgres the database is backed up with pg_dump, and the page says so instead.
	if (process.env.E2E_PG) {
		expect(res.status()).toBe(400);
		expect(await res.text()).toContain('pg_dump');
		return;
	}
	expect(res.status()).toBe(200);
	expect(res.headers()['content-disposition']).toContain('attachment');
	expect((await res.body()).subarray(0, 15).toString()).toBe('SQLite format 3');
});

test('add someone, they change their password, an administrator removes them and they are signed out', async ({ page, browser }) => {
	await signIn(page);
	await page.goto('/admin/settings/people');
	await page.getByText('Add someone').click();
	await page.getByLabel('Name', { exact: true }).last().fill('Aide Kim');
	await page.getByLabel('Email', { exact: true }).last().fill('aide@example.org');
	await page.getByLabel(/^Password/).fill('first password 1');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByText('Added. Give them their password in person.')).toBeVisible();

	const ctx = await browser.newContext();
	const aide = await ctx.newPage();
	await aide.goto('/admin/signin');
	await aide.getByLabel('Email').fill('aide@example.org');
	await aide.getByLabel('Password').fill('first password 1');
	await aide.getByRole('button', { name: 'Sign in' }).click();
	await expect(aide).not.toHaveURL(/signin/);
	await aide.goto('/admin/settings/people');
	await aide.getByText('Your password and devices').click();
	await aide.getByLabel('Current password').fill('first password 1');
	await aide.getByLabel('New password').fill('second password 2');
	await aide.getByRole('button', { name: 'Change password' }).click();
	await expect(aide.getByText('Password changed.')).toBeVisible();

	await page.reload();
	await page.getByText('Change Aide Kim’s password, role or devices, or remove them').click();
	await page.getByRole('link', { name: 'Remove Aide Kim' }).click();
	await expect(page.getByText('Nothing is waiting on Aide Kim.')).toBeVisible();
	await page.getByLabel('Yes, remove Aide Kim').check();
	await page.getByRole('button', { name: 'Remove Aide Kim' }).click();
	await expect(page.getByText('Aide Kim is removed and signed out everywhere.')).toBeVisible();
	await aide.goto('/admin');
	await expect(aide).toHaveURL(/signin/);
	await ctx.close();
});
