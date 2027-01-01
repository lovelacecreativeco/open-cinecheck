// Signing in from a phone (opencinecheck.com/docs/developers/api): an administrator turns it on, a student worker makes a code and a made-up app
// (plain requests, as a phone would send them) uses it, works as them, and is refused once they sign it out. The page
// works without JavaScript, at 320 px, in light and dark.
import { expect, test, type Page } from '@playwright/test';
import { axe, install, ready, uninstall, workerPage } from './helpers';

test.describe.configure({ mode: 'serial' });

async function everyLook(page: Page, label: string) {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await axe(page, `${label} (${scheme}, 320 px)`);
	}
	expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label}: no sideways scroll`).toBeLessThanOrEqual(320);
	await page.emulateMedia({ colorScheme: null });
	await page.setViewportSize({ width: 1280, height: 800 });
}

test('off to begin with; turned on, a worker connects a phone, and it works as them until signed out', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'API');
	const phone = await browser.newContext();
	expect((await (await phone.request.get('/api/v1')).json()).sign_in.app).toBe(false);
	await page.goto('/admin');
	await expect(page.getByRole('link', { name: 'Phones and apps' })).toHaveCount(0);
	await page.goto('/admin/p/api/connect');
	await expect(page.getByRole('link', { name: 'Open its settings' })).toHaveAttribute('href', '/admin/settings/plugins/api');
	await everyLook(page, 'Phones and apps, off');

	await page.goto('/admin/settings/plugins/api');
	await page.getByLabel('People can sign in from an app').check();
	await page.getByRole('button', { name: 'Save API settings' }).click();
	await expect(page.getByText('API: settings saved.')).toBeVisible();
	const about = await (await phone.request.get('/api/v1')).json();
	expect(about.sign_in.app).toBe(true);
	expect(about.program.name).toBeTruthy();

	const w = await workerPage(browser, page);
	await w.goto('/admin/p/api/connect');
	await expect(w.getByRole('heading', { level: 1, name: 'Phones and apps' })).toBeVisible();
	await w.getByRole('button', { name: 'Make a code' }).click();
	const code = await w.locator('#reveal-value').inputValue();
	expect(code).toMatch(/^[2-9A-Z]{5}-[2-9A-Z]{5}$/);
	await expect(w.locator('.blk-qr')).toBeVisible();
	await everyLook(w, 'Phones and apps, code shown');

	const sent = await phone.request.post('/api/v1/connect', { data: { code: code.toLowerCase(), device: 'Jo’s phone' } });
	expect(sent.status()).toBe(201);
	const { token, person } = await sent.json();
	expect(person.name).toBe('Jo Worker');
	expect((await phone.request.post('/api/v1/connect', { data: { code, device: 'Someone else’s' } })).status()).toBe(400);
	const headers = { authorization: `Bearer ${token}` };
	const day = await phone.request.get('/api/v1/today', { headers });
	expect(day.status()).toBe(200);
	expect(Object.keys(await day.json())).toEqual(expect.arrayContaining(['pickups', 'due_back', 'overdue']));
	// It opens the API and nothing else: no page, by header or as a cookie.
	expect((await phone.request.get('/admin/bookings', { headers, maxRedirects: 0 })).status()).toBe(303);

	await w.goto('/admin/p/api/connect');
	const row = w.getByRole('row', { name: /Jo’s phone/ });
	await expect(row).toBeVisible();
	await everyLook(w, 'Phones and apps, one connected');
	// An administrator sees it too, under the person's name.
	await page.goto('/admin/p/api/connect');
	await expect(page.getByRole('row', { name: /Jo Worker.*Jo’s phone/ })).toBeVisible();

	await row.getByText('Sign out Jo’s phone').first().click();
	await w.getByRole('button', { name: /Sign out Jo’s phone|Yes/ }).last().click();
	await expect(w.getByText('Signed out. It is refused from its next request.')).toBeVisible();
	expect((await phone.request.get('/api/v1/today', { headers })).status()).toBe(401);
	await w.context().close();
	await phone.close();
});

test('without JavaScript: a code is made, shown with its picture, and works', async ({ page, browser }) => {
	await ready(page);
	const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
	const plain = await ctx.newPage();
	await plain.goto('/admin/p/api/connect');
	await plain.getByRole('button', { name: 'Make a code' }).click();
	await expect(plain.locator('.blk-qr')).toBeVisible();
	const code = await plain.locator('#reveal-value').inputValue();
	const r = await ctx.request.post('/api/v1/connect', { data: { code, device: 'Counter tablet' } });
	expect(r.status()).toBe(201);
	expect((await r.json()).person.name).toBe('Sam Rivera');
	await ctx.close();
	await uninstall(page, 'API');
});
