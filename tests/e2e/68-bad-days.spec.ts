// The counter's bad day: a return typed in after it happened, a whole kit back without scanning it, the day on paper,
// what runs by itself, who did what, signing out a lost phone, and one person on file twice. Axe light and dark, 320 px.
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { ADMIN, axe, borrowerNamed, ready, workerPage } from './helpers';

const local = (h: number) => { const d = new Date(Date.now() + h * 3600_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
async function fits(page: Page, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
	}
	await page.emulateMedia({ colorScheme: 'light' });
	await page.setViewportSize({ width: 1280, height: 800 });
}
async function oneItem(page: Page, name: string) {
	await page.goto('/admin/models');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.locator('#category').fill('Bad day');
	await page.getByLabel('How many').fill('1');
	await page.getByRole('button', { name: 'Add model' }).click();
	await expect(page).toHaveURL(/\/models\/\d+\?created=1/);
	return (await page.locator('main a.code').first().textContent())!.trim();
}
async function scan(page: Page, code: string) {
	await page.getByLabel('Scan a label').fill(code);
	await page.keyboard.press('Enter');
}

test('a return at its real time, and a kit back without scanning it', async ({ page }) => {
	await ready(page);
	await borrowerNamed(page, 'Ada Park');
	const cam = await oneItem(page, 'Badday camera');
	const mic = await oneItem(page, 'Badday mic'), cable = await oneItem(page, 'Badday cable');
	await page.goto('/admin/kits');
	await page.getByLabel('Name', { exact: true }).fill('Badday kit 1');
	await page.getByRole('button', { name: 'Add kit' }).click();
	await expect(page).toHaveURL(/\/kits\/\d+\?created=1/);
	const kitCode = /Label code\s+(\S+)/.exec(await page.locator('main').innerText())![1];
	for (const piece of [mic, cable]) {
		await page.getByLabel('Scan or type the item’s code').fill(piece);
		await page.getByRole('button', { name: 'Put in' }).click();
		await expect(page.getByText(new RegExp(`Added .*\\(${piece}\\)`))).toBeVisible();
	}

	await page.goto(`/admin/bookings/new?return=${local(30)}`);
	await page.locator('#borrower').selectOption((await page.locator('#borrower option', { hasText: 'Ada Park' }).first().getAttribute('value'))!);
	await page.getByRole('spinbutton', { name: /^Badday camera/ }).fill('1');
	await page.getByRole('spinbutton', { name: /^Badday kit/ }).fill('1');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = page.url().replace(/\?.*/, '');
	for (const c of [cam, kitCode]) {
		await page.locator('#code').fill(c);
		await page.keyboard.press('Enter');
		await expect(page.locator('main')).toContainText(new RegExp(`${c}`));
	}
	const wentOut = Date.now();

	// The kit's own label, scanned back: refused, with the way to check it in whole.
	await page.goto('/admin/scan');
	await scan(page, kitCode);
	await expect(page.getByRole('link', { name: 'Check the whole kit in' })).toBeVisible();
	await page.getByRole('link', { name: 'Check the whole kit in' }).click();
	await expect(page).toHaveURL(/#whole-kit$/);
	await expect(page.getByLabel('Why it isn’t scanned')).toBeVisible();
	await fits(page, 'whole kit');
	await page.getByLabel('Why it isn’t scanned').selectOption('looked');
	await page.getByRole('button', { name: 'Check the whole kit in' }).click();
	await expect(page.getByText(/The kit Badday kit 1 .* is back: 2 items, not scanned/)).toBeVisible();

	// Before it went out: refused in words, and it is still out.
	await page.goto('/admin/scan');
	await page.getByText('It came back earlier?').click();
	await fits(page, 'came back earlier');
	await page.getByLabel('When it came back').fill(local(-2));
	await page.getByLabel('Why it wasn’t recorded then').selectOption('app_down');
	await page.getByRole('button', { name: 'Use this time' }).click();
	await expect(page.getByText(/Recording returns as of/)).toBeVisible();
	await fits(page, 'recording an earlier time');
	await scan(page, cam);
	await expect(page.getByText(/It went out .*, after the time you gave/)).toBeVisible();

	// At the minute after it went out: checked in at that time, with the reason beside it on the booking.
	await page.waitForTimeout(Math.max(0, Math.ceil((wentOut + 1) / 60_000) * 60_000 - Date.now() + 500));
	await page.goto(`/admin/scan?came=${local(0)}&why=app_down`);
	await scan(page, cam);
	await expect(page.getByText(/Recorded as back/)).toBeVisible();
	await page.goto(booking);
	await expect(page.locator('main')).toContainText('The app was down');
	await expect(page.locator('main')).toContainText('typed in');
	await page.goto('/admin/scan');
	await expect(page.getByText(/Recording returns as of/)).toHaveCount(0);

	// Sounds: off until turned on, and kept on this device.
	const sounds = page.getByRole('button', { name: /^Scan sounds/ });
	await expect(sounds).toHaveAttribute('aria-pressed', 'false');
	await page.evaluate(() => { (window as unknown as { AudioContext: unknown }).AudioContext = class { constructor() { throw new Error('silent in tests'); } }; });
	await sounds.click();
	await expect(sounds).toHaveAttribute('aria-pressed', 'true');
	await page.reload();
	await expect(page.getByRole('button', { name: 'Scan sounds on' })).toBeVisible();
	await page.evaluate(() => localStorage.clear());
});

test('someone without the permission is never offered an earlier time, nor obeyed', async ({ page, browser }) => {
	await ready(page);
	const w = await workerPage(browser, page);
	await w.goto(`/admin/scan?came=${local(-1)}&why=app_down`);
	await expect(w.getByText('It came back earlier?')).toHaveCount(0);
	await expect(w.getByText(/Recording returns/)).toHaveCount(0);
	const r = await w.request.post(`/admin/scan?/scan&came=${local(-1)}&why=app_down`, { form: { code: 'X' }, headers: { origin: new URL(w.url()).origin, accept: 'application/json', 'x-sveltekit-action': 'true' } });
	expect(await r.text()).toContain('Your role can’t record a return at an earlier time');
	for (const p of ['/admin/settings/status', '/admin/settings/activity', '/admin/borrowers/1/merge']) expect((await w.goto(p))!.status(), p).toBe(403);
	expect((await w.goto('/admin/paper'))!.status()).toBe(200);
	await w.context().close();
});

test('the day on paper', async ({ page }) => {
	await ready(page);
	await page.goto('/admin');
	await page.getByRole('link', { name: 'Print today on paper' }).click();
	await expect(page.getByRole('heading', { name: 'Going out, by hand' })).toBeVisible();
	await fits(page, 'paper');
	await expect(page.getByRole('heading', { name: 'Coming back, by hand' })).toBeVisible();
	// What goes to the printer is a file: the list and both forms, each on sheets of its own. Each can be had alone.
	const file = async (link: RegExp) => {
		const href = (await page.getByRole('link', { name: link }).first().getAttribute('href'))!, r = await page.request.get(href);
		expect([r.status(), r.headers()['content-type']], href).toEqual([200, 'application/pdf']);
		return (await PDFDocument.load(await r.body())).getPageCount();
	};
	expect(await file(/^Print the day/)).toBeGreaterThanOrEqual(3);
	for (const form of [/^Print this form.*going out/, /^Print this form.*coming back/]) expect(await file(form)).toBe(1);
	// Any other page still prints whole from the browser's own menu.
	const sheets = async () => ((await page.pdf({ format: 'Letter' })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
	await page.goto('/admin/settings/activity?kind=all');
	await page.waitForLoadState('networkidle');
	expect(await page.locator('tbody tr').count()).toBeGreaterThan(30);
	expect(await sheets(), 'a long list prints whole').toBeGreaterThan(1);
	await page.goto('/admin/paper?day=nonsense');
	await expect(page.getByRole('heading', { name: 'On paper' })).toBeVisible();
	// On a phone every value stays beside its label, however much a cell holds.
	const was = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 700 });
	for (const at of ['/admin/paper', '/admin/borrowers', '/admin/bookings']) {
		await page.goto(at);
		const cells = await page.locator('table.stack td[data-label]:visible').evaluateAll((all) => all.filter((td) => getComputedStyle(td, '::before').float === 'left').map((td) => {
			const r = document.createRange();
			r.selectNodeContents(td);
			return { label: td.getAttribute('data-label'), left: Math.min(...[...r.getClientRects()].filter((x) => x.width > 1).map((x) => x.left - td.getBoundingClientRect().left)) };
		}));
		if (at === '/admin/paper') expect(cells.length, at).toBeGreaterThan(0);
		expect(cells.filter((c) => c.left < 88), at).toEqual([]);
	}
	await page.setViewportSize(was);
});

test('system status, and activity in words', async ({ page }) => {
	await ready(page);
	await page.goto('/admin/settings');
	await page.locator('main').getByRole('link', { name: 'System status' }).click();
	await expect(page.getByText('Background jobs', { exact: true })).toBeVisible();
	await expect(page.getByText(/^Version \d/)).toBeVisible();
	await fits(page, 'status');
	expect((await page.request.get('/healthz')).status()).toBe(200);
	expect(await (await page.request.get('/healthz?jobs')).text()).toBe('ok');
	await page.goto('/admin/settings/activity?kind=scans');
	await expect(page.locator('tbody tr').first()).toContainText('Scanned an item back');
	await expect(page.locator('tbody')).toContainText('Checked a whole kit in without scanning it');
	await fits(page, 'activity');
	await page.getByLabel('About').selectOption('people');
	await page.getByRole('button', { name: 'Show', exact: true }).click();
	await expect(page.locator('tbody')).toContainText('Signed in');
});

test('sign out my other devices', async ({ page, browser }) => {
	await ready(page);
	const ctx = await browser.newContext();
	const phone = await ctx.newPage();
	await phone.goto('/admin/signin');
	await phone.getByLabel('Email').fill(ADMIN.email);
	await phone.getByLabel('Password').fill(ADMIN.password);
	await phone.getByRole('button', { name: 'Sign in' }).click();
	await expect(phone).not.toHaveURL(/signin/);
	await page.goto('/admin/settings/people');
	await page.locator('summary', { hasText: 'Your password and devices' }).click();
	await axe(page, 'people');
	await page.getByRole('button', { name: 'Sign out my other devices' }).click();
	await expect(page.getByText(/Signed out of \d+ devices?\./)).toBeVisible();
	await phone.goto('/admin');
	await expect(phone).toHaveURL(/signin/);
	await page.goto('/admin');
	await expect(page).not.toHaveURL(/signin/);
	await ctx.close();
});

test('one person on file twice becomes one', async ({ page }) => {
	await ready(page);
	await borrowerNamed(page, 'Twice Tan');
	await borrowerNamed(page, 'Twice Tan Old');
	await page.goto('/admin/borrowers?q=Twice%20Tan');
	await page.getByRole('link', { name: 'Twice Tan', exact: true }).click();
	await page.getByRole('link', { name: 'Is this person here twice? Merge the two' }).click();
	await page.getByRole('button', { name: 'Find', exact: true }).click();
	await page.getByRole('link', { name: 'Twice Tan Old' }).click();
	await expect(page.getByRole('heading', { name: /^Make Twice Tan Old \(#\d+\) part of Twice Tan/ })).toBeVisible();
	await fits(page, 'merge');
	await page.getByLabel(/Yes, make them one/).check();
	await page.getByRole('button', { name: 'Merge them' }).click();
	await expect(page.getByText('Merged. Everything of both records is here now.')).toBeVisible();
	await page.goto('/admin/borrowers?q=Twice');
	await expect(page.getByRole('link', { name: 'Twice Tan Old' })).toHaveCount(0);
});
