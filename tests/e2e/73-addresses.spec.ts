// Everything staff use is under /admin (0.26). Old addresses go on to their new place with what followed them, a form
// from a page still open from before lands, no link in the app leaves /admin for a page that isn't there, and an address
// with its letters written as %xx needs the same sign-in and the same permission as the plain one.
import http from 'node:http';
import { expect, test } from '@playwright/test';
import { ready, WORKER, workerPage } from './helpers';

test.describe.configure({ mode: 'serial' });

const OLD = ['/bookings', '/bookings/new?borrower=1', '/borrowers', '/checkin', '/import', '/items?q=tripod', '/kits', '/labels', '/models', '/p/rooms', '/paper?day=2026-12-24', '/scan', '/settings/plugins#x', '/sheets', '/signin?next=/bookings/1', '/who', '/setup', '/kiosk'];

test('old addresses go on to /admin with what followed them; an old form lands', async ({ page, request }) => {
	await ready(page);
	for (const at of OLD) {
		const res = await request.get(at, { maxRedirects: 0 });
		expect(res.status(), at).toBe(307);
		expect(res.headers().location, at).toBe(`/admin${at.replace(/#.*/, '')}`);
	}
	// A bookmark, signed in: the page itself, its search kept.
	await page.goto('/items?q=tripod');
	await expect(page).toHaveURL(/\/admin\/items\?q=tripod$/);
	await expect(page.getByRole('searchbox').first()).toHaveValue('tripod');
	// A form on a page open since before the update: what was typed arrives.
	await page.goto('/admin/borrowers/new');
	await page.getByLabel('Name').fill('Old Page Borrower');
	await page.locator('form:has(#name)').evaluate((f: HTMLFormElement) => (f.action = new URL(f.action).pathname.replace(/^\/admin/, '') + new URL(f.action).search));
	const [sent] = await Promise.all([page.waitForRequest((r) => r.method() === 'POST'), page.locator('form:has(#name)').evaluate((f: HTMLFormElement) => f.submit())]);
	expect(new URL(sent.url()).pathname).toBe('/borrowers/new');
	await expect(page).toHaveURL(/\/admin\//);
	await page.goto('/admin/borrowers?q=Old+Page');
	await expect(page.getByRole('link', { name: 'Old Page Borrower' })).toBeVisible();
});

test('no link or form in the app points outside /admin at a page that isn’t there', async ({ page }) => {
	test.setTimeout(600_000);
	await ready(page);
	const PUBLIC = /^\/(admin([/?#]|$)|gear|packages|cart|about|locations|account|pub\/|api\/|pictures\/|logo|theme\.css|scheme|favicon|app-icon|manifest\.webmanifest|_app\/|$)/;
	const seen = new Set<string>();
	const kinds = new Map<string, number>();
	const todo = ['/admin'];
	const stray: string[] = [], dead: string[] = [];
	while (todo.length && seen.size < 260) {
		const at = todo.shift()!;
		if (seen.has(at)) continue;
		seen.add(at);
		const res = await page.request.get(at);
		if (res.status() >= 400) { dead.push(`${at} ${res.status()}`); continue; }
		if (!(res.headers()['content-type'] ?? '').includes('text/html')) continue;
		const html = await res.text();
		for (const [, , raw] of html.matchAll(/\s(href|action|formaction)="(\/[^"]*)"/g)) {
			const to = raw.replace(/&amp;/g, '&');
			if (!PUBLIC.test(to)) stray.push(`${at} → ${to}`);
			const path = to.replace(/[?#].*/, '');
			// Two of each kind of page (every number the same kind); files and downloads are left alone.
			const kind = path.replace(/\d+/g, 'n');
			if (!/^\/admin(\/|$)/.test(path) || /\?\/|\/(files|export|download|template)|\.(csv|pdf|ics|json|db|zip|sqlite)/.test(to) || (kinds.get(kind) ?? 0) >= 2) continue;
			kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
			// This one is about the piece its address names, so it goes with it.
			todo.push(path === '/admin/checkin/problem' ? to : path);
		}
	}
	console.log(`crawled ${seen.size} pages of ${kinds.size} kinds`);
	expect(stray).toEqual([]);
	expect(dead).toEqual([]);
	expect(kinds.size).toBeGreaterThan(40);
});

test('an address that can’t be read is refused and the server stays up', async ({ request }) => {
	const base = test.info().project.use.baseURL!;
	const raw = (path: string, method: string) => new Promise<number>((done, fail) => {
		const r = http.request({ host: new URL(base).hostname, port: new URL(base).port, path, method, headers: method === 'POST' ? { origin: base, 'content-type': 'application/x-www-form-urlencoded' } : {} }, (res) => { res.resume(); done(res.statusCode!); });
		r.on('error', fail); r.end(method === 'POST' ? 'x=1' : undefined);
	});
	for (const path of ['/admin/%zz', '/bookings/%zz', '/admin/%', '/admin/settings/%c3%28', '/admin/%zz/__data.json', '/%zz', '/gear/%zz', '//example.org', '//example.org/gear'])
		for (const method of ['GET', 'HEAD', 'POST']) expect(await raw(path, method), `${method} ${path}`).toBe(400);
	expect((await request.get('/healthz')).status()).toBe(200);
});

test('an address with letters written as %xx needs the same sign-in and the same permission', async ({ page, browser, request }) => {
	await ready(page);
	const HIDDEN = ['/admin/%73ettings', '/admin/settings/%65mail', '/%61dmin/borrowers', '/admin/%62ookings/new', '/%73ettings/people', '/admin/settings/%50eople'];
	for (const at of HIDDEN.slice(0, 4)) {
		const res = await request.get(at, { maxRedirects: 0 });
		expect(res.status(), at).toBe(303);
		expect(res.headers().location, at).toMatch(/^\/admin\/signin\?next=/);
	}
	// Someone whose role only checks gear out.
	await page.goto('/admin/settings/roles');
	await page.getByLabel('Name', { exact: true }).fill('Door only');
	await page.getByLabel('Check gear out', { exact: true }).check();
	await page.getByRole('button', { name: 'Make this role' }).click();
	await expect(page).toHaveURL(/saved=\d+/);
	const worker = await workerPage(browser, page);
	const row = () => page.locator('ul.staff-list > li').filter({ hasText: WORKER.email });
	const give = async (role: { label: string } | { value: string }) => {
		await page.goto('/admin/settings/people');
		await row().locator('summary').click();
		await row().getByLabel('Role', { exact: true }).selectOption(role);
		await row().getByRole('button', { name: 'Change role' }).click();
	};
	await give({ label: 'Door only' });
	await expect(row()).toContainText('• Door only');
	for (const at of ['/admin/settings', '/admin/settings/email', '/admin/borrowers', ...HIDDEN]) {
		const res = await worker.request.get(at);
		expect([403, 404], `${at} ${res.status()}`).toContain(res.status());
	}
	await worker.context().close();
	await give({ value: 'staff' });
	await expect(row()).not.toContainText('• Door only');
	await page.goto('/admin/settings/roles');
	const card = page.locator('ul.roles > li').filter({ hasText: 'Door only' });
	await card.getByLabel('Yes, remove this role').check();
	await card.getByRole('button', { name: 'Remove Door only' }).click();
	await expect(page.getByRole('button', { name: 'Remove Door only' })).toHaveCount(0);
});
