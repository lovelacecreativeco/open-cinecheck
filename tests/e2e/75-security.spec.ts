// Attacks tried in the December 2026 security audit, against the running app: an address that starts with // goes
// nowhere, downloads need a sign-in, another site's form is refused, and a locked kiosk's unlock can't be guessed by
// sending many passwords side by side. The rest are in tests/unit/security.test.ts and portal.test.ts.
import { expect, test } from '@playwright/test';
import { BASE } from '../../playwright.config';
import { ADMIN, install, ready, signIn, uninstall } from './helpers';

test.describe.configure({ mode: 'serial' });

test('an address written to look like another site opens nothing and sends nobody there', async ({ request }) => {
	const at = new URL(BASE).origin;
	for (const p of ['//evil.example', '//evil.example/signin', '//evil.example/bookings', '//evil.example/admin/signin', '/pub//evil.example', '/signin//evil.example']) {
		const res = await request.get(at + p, { maxRedirects: 0 });
		const to = res.headers().location;
		if (to) expect(new URL(to, at).origin, p).toBe(at);
		else expect(res.status(), p).toBe(p.startsWith('//') ? 400 : 404);
	}
	const next = await request.get('/admin/signin?next=//evil.example/x');
	expect(await next.text()).not.toMatch(/(href|value|action)="(https?:)?\/\/evil\.example/);
});

test('without a sign-in no download opens, and another site’s form is refused', async ({ request }) => {
	for (const p of ['/admin/settings/backup', '/admin/sheets/borrowers/export.csv', '/admin/labels.pdf', '/admin/settings/people']) {
		const res = await request.get(p, { maxRedirects: 0 });
		expect(res.status(), p).toBe(303);
		expect(res.headers().location, p).toMatch(/^\/admin\/signin\?next=/);
	}
	for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'https://evil.example', 'content-type': 'text/plain' }, { origin: 'https://evil.example', 'content-type': 'application/json' }, { origin: 'https://evil.example', 'content-type': 'application/x-sveltekit-formdata' }] as Array<Record<string, string>>)
		expect((await request.post('/admin/signin?/signin', { headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, data: 'email=a@b.co&password=x' })).status(), headers.origin).toBe(403);
	const page = await request.get('/admin/signin');
	const h = page.headers();
	expect(h['content-security-policy']).toMatch(/script-src 'self' 'nonce-/);
	expect(h['content-security-policy']).not.toMatch(/unsafe-inline|unsafe-eval/);
	expect(h['x-frame-options']).toBe('DENY');
	expect(h['x-content-type-options']).toBe('nosniff');
});

test('a locked kiosk’s password can’t be guessed side by side, and the right one still opens it', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'Counter screen');
	const own = await browser.newContext({ baseURL: BASE });
	const kiosk = await own.newPage();
	await signIn(kiosk);
	const post = (action: string, form: Record<string, string>) => own.request.post(`/admin/kiosk?/${action}`, { form, headers: { origin: new URL(BASE).origin, 'x-sveltekit-action': 'true', accept: 'application/json' } }).then((r) => r.json() as Promise<{ status: number }>);
	expect((await post('lock', { page: '/admin/p/counter-screen/screen' })).status).toBe(303);
	const said = await Promise.all(Array.from({ length: 30 }, (_, i) => post('unlock', { password: `guess number ${i}` })));
	expect(said.filter((r) => r.status === 400).length).toBeLessThanOrEqual(8);
	expect(said.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(22);
	await expect.poll(async () => (await post('unlock', { password: ADMIN.password })).status, { timeout: 45_000, intervals: [1000] }).toBe(303);
	await kiosk.goto('/admin/bookings');
	await expect(kiosk).toHaveURL(/\/admin\/bookings$/);
	await own.close();
	await uninstall(page, 'Counter screen');
});
