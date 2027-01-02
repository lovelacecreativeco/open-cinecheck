// A demo server (DEMO=on, opencinecheck.com/docs/hosting/demo): two visitors at once, each with a program of their own.
import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { createServer } from 'node:net';
import { axe } from './helpers';

const freePort = () => new Promise<number>((done) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); }); });
let base = '', child: ChildProcess;
test.beforeAll(async () => {
	const port = await freePort(), env: NodeJS.ProcessEnv = { ...process.env, DEMO: 'on', DEMO_VISITORS: '3', DEMO_NOTE: 'A small free server, so it can be slow.', PORT: String(port), ORIGIN: `http://localhost:${port}` };
	delete env.DATABASE_URL; delete env.SECRET_KEY;
	base = env.ORIGIN!;
	child = spawn(process.execPath, ['build'], { env, stdio: 'ignore' });
	await expect.poll(async () => (await fetch(`${base}/healthz`).catch(() => null))?.ok ?? false, { timeout: 30_000 }).toBe(true);
});
test.afterAll(() => { child.kill(); });

const start = async (page: Page, what: string) => {
	await page.goto(`${base}/`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Try Open CineCheck');
	await page.getByRole('button', { name: what }).click();
	await expect(page).toHaveURL(`${base}/admin`, { timeout: 30_000 }); // a whole program is filled while they wait
};

test('a rental house and a school at the same time, and neither sees what the other did', async ({ browser }) => {
	const [a, b] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
	await a.goto(base);
	await expect(a.getByText('A small free server, so it can be slow.')).toBeVisible();
	await axe(a, 'choosing a demo');
	await start(a, 'Try a rental house');
	await start(b, 'Try a school');
	await expect(a.getByText('Rental house. Only you see it.')).toBeVisible();
	await expect(b.getByText('School. Only you see it.')).toBeVisible();
	await expect(a.getByText('A small free server, so it can be slow.')).toBeVisible(); // on every page, for whoever waits
	await axe(a, 'a page with the demo’s bar');

	// The bar goes between the two sides, by the words this place uses, and is the only line on top of the shop.
	for (const [v, others] of [[a, 'Customers'], [b, 'Students']] as const) {
		const sides = v.getByRole('navigation', { name: 'See it as' });
		await expect(sides.getByRole('link', { name: 'Staff' })).toHaveAttribute('aria-current', 'true');
		await sides.getByRole('link', { name: others }).click();
		await expect(v).toHaveURL(`${base}/`);
		await expect(sides.getByRole('link', { name: others })).toHaveAttribute('aria-current', 'true');
		await expect(v.locator('.staff-strip')).toHaveCount(0);
		await expect(v.getByText('A small free server, so it can be slow.')).toBeVisible();
		await v.goto(`${base}/demo`); // its own pages know the other side's name too
		await expect(sides.getByRole('link', { name: others })).toBeVisible();
		await expect(v.getByText('Only you see it.')).toHaveCount(1);
		await expect(v.getByText('A small free server, so it can be slow.')).toHaveCount(1);
		await sides.getByRole('link', { name: 'Staff' }).click();
		await expect(v).toHaveURL(`${base}/admin`);
	}

	await a.goto(`${base}/admin/borrowers/new`);
	await a.getByLabel('Name', { exact: true }).fill('Zelda Quill');
	// The owner's note can be hidden, and what was typed stays. It stays away on the next page; the first page still says it.
	await a.getByRole('button', { name: 'Hide this note' }).click();
	await expect(a.getByText('A small free server, so it can be slow.')).toHaveCount(0);
	await expect(a.getByLabel('Name', { exact: true })).toHaveValue('Zelda Quill');
	await a.getByRole('button', { name: /^(Add|Save)/ }).first().click();
	await a.goto(`${base}/admin/borrowers?q=Zelda`);
	await expect(a.getByRole('link', { name: /Zelda Quill/ }).first()).toBeVisible();
	await expect(a.getByText('A small free server, so it can be slow.')).toHaveCount(0);
	await expect(b.getByText('A small free server, so it can be slow.')).toBeVisible();
	await a.goto(`${base}/demo`);
	await expect(a.getByText('A small free server, so it can be slow.')).toBeVisible();
	await b.goto(`${base}/admin/borrowers?q=Zelda`);
	await expect(b.getByText('Zelda Quill')).toHaveCount(0);
	// One's cookie for the program itself opens nothing in the other's.
	const his = (await a.context().cookies()).find((c) => c.name === 'cc_session')!;
	const third = await browser.newContext();
	await third.addCookies([his]);
	const res = await third.request.get(`${base}/admin/borrowers`, { maxRedirects: 0 });
	expect([res.status(), res.headers().location]).toEqual([303, '/demo?next=%2Fadmin%2Fborrowers']);
});

test('as somebody at the counter, on a phone, without scripts; then the last place, and a place given back', async ({ browser }) => {
	const at = await browser.newContext({ viewport: { width: 320, height: 640 }, javaScriptEnabled: false }), page = await at.newPage();
	await start(page, 'Try a rental house');
	await page.goto(`${base}/demo`);
	await page.getByRole('button', { name: 'Sign in as Luis Ortega, Counter' }).click();
	await expect(page).toHaveURL(/\/admin/);
	await expect(page).toHaveURL(`${base}/admin`);
	// Without scripts the note goes too, and the visitor is back on the page they were on.
	await page.goto(`${base}/admin/bookings?status=out`);
	await page.getByRole('button', { name: 'Hide this note' }).click();
	await expect(page).toHaveURL(`${base}/admin/bookings?status=out`);
	await expect(page.getByText('A small free server, so it can be slow.')).toHaveCount(0);
	// The bar on the narrowest phone: one line, with every link big enough for a thumb and nothing past the edge.
	const bar = page.getByRole('region', { name: 'Demo' }), box = (await bar.boundingBox())!;
	expect([box.width, box.height < 60]).toEqual([320, true]);
	for (const l of await bar.getByRole('link').all()) { const r = (await l.boundingBox())!; expect(r.x >= 0 && r.x + r.width <= 320 && r.height >= 38, await l.innerText()).toBe(true); }
	await bar.getByRole('link', { name: 'Customers' }).click();
	await expect(page).toHaveURL(`${base}/`);
	await bar.getByRole('link', { name: 'Switch or start over' }).click();
	await expect(page).toHaveURL(`${base}/demo`);
	const settings = await page.goto(`${base}/admin/settings/roles`);
	expect(settings!.status()).toBe(403);

	const late = await (await browser.newContext()).newPage();
	await late.goto(base);
	await late.getByRole('button', { name: 'Try a school' }).click();
	await expect(late.getByText(/Every place in this demo is taken/)).toBeVisible();
	await page.goto(`${base}/demo`);
	await page.getByRole('button', { name: 'I’m done, delete it' }).click();
	await expect(page.getByRole('button', { name: 'Try a school' })).toBeVisible();
	await late.getByRole('button', { name: 'Try a school' }).click();
	await expect(late).toHaveURL(`${base}/admin`);
	await late.goto(`${base}/demo`);
	await axe(late, 'a visitor’s own page');
	await late.getByRole('button', { name: 'I’m done, delete it' }).click();
	await expect(late.getByRole('button', { name: 'Try a school' })).toBeVisible();
});

test('what the hostile visitor found: a broken address, a big spreadsheet, and pages somebody may not open', async ({ browser }) => {
	const c = await browser.newContext(), page = await c.newPage();
	await start(page, 'Try a rental house');
	expect((await page.request.get(`${base}/%zz`)).status()).toBe(400);
	const sheet = (rows: number) => page.request.post(`${base}/admin/sheets?/check`, {
		headers: { origin: base, accept: 'text/html' }, multipart: { sheet: 'items', file: { name: 'gear.csv', mimeType: 'text/csv', buffer: Buffer.from(['code,model', ...Array.from({ length: rows }, (_, i) => `X${i},Lamp`)].join('\n')) } }
	});
	expect(await (await sheet(501)).text()).toContain('more than 500 rows');
	expect((await page.request.post(`${base}/admin/sheets?/check`, { headers: { origin: base }, form: { csv: 'x'.repeat(1_100_000) } })).status()).toBe(413);
	// The older gear import, and the demo's own pages before anybody has a copy, hold to the same.
	const paste = (csv: string) => page.request.post(`${base}/admin/import?/apply`, { headers: { origin: base, accept: 'text/html' }, form: { csv } });
	expect(await (await paste(`name,quantity\n${Array.from({ length: 50 }, (_, i) => `Lamp ${i},200`).join('\n')}`)).text()).toContain('one file adds at most 500');
	expect((await paste(`name\n${'\n'.repeat(5000)}`)).status()).toBe(413);
	const other = await browser.newContext();
	expect((await other.request.post(`${base}/demo?/start`, { headers: { origin: base }, form: { a: 'x'.repeat(20_000) } })).status()).toBe(413);
	const size = await new Promise((done, no) => { const r = http.request(`${base}/demo?/start`, { method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded', 'transfer-encoding': 'chunked' } }, (a) => { a.resume(); done(a.statusCode); }); r.on('error', no); r.end('kind=school'); });
	expect(size).toBe(411);
	await other.close();
	expect((await page.request.get(`${base}/healthz?jobs`)).status()).toBe(200);

	// Who may open a page is offered it; nobody else is.
	await page.goto(`${base}/demo`);
	const list = page.getByRole('region', { name: /^Your demo/ }).or(page.locator('section', { hasText: 'Your demo: Rental house' })).first();
	await expect(list.getByRole('link', { name: 'What each rental earns' })).toBeVisible();
	await page.getByRole('button', { name: 'Sign in as Luis Ortega, Counter' }).click();
	await expect(page).toHaveURL(/\/admin/);
	await page.goto(`${base}/demo`);
	await expect(page.getByText('This is you now')).toHaveCount(1);
	await expect(page.getByRole('link', { name: 'What each rental earns' })).toHaveCount(0);
	for (const href of await page.locator('.things a').evaluateAll((l) => l.map((a) => (a as HTMLAnchorElement).href))) expect((await page.request.get(href)).status(), href).toBe(200);
	await page.getByRole('button', { name: 'I’m done, delete it' }).click();
	await expect(page.getByRole('button', { name: 'Try a school' })).toBeVisible();

	// A school's empty list of emails says what to press, and pressing it fills the list.
	await start(page, 'Try a school');
	await page.goto(`${base}/demo/emails`);
	await expect(page.getByText(/press “Write to them now”/)).toBeVisible();
	await page.goto(`${base}/admin`);
	await page.getByRole('link', { name: 'Write to them now' }).click();
	// One is late all day, and a second from six in the evening, New York time.
	await expect(page.getByText(/It would send (1 email|2 emails)/)).toBeVisible();
	await page.getByRole('button', { name: 'Run it now' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Run it now' }).click();
	await expect.poll(async () => (await page.request.get(`${base}/demo/emails`)).text()).toContain('Your gear was due back');
	await page.goto(`${base}/admin`);
	await expect(page.getByRole('region', { name: 'Demo' }).getByRole('link', { name: /^Emails \d+$/ })).toBeVisible();
	await page.goto(`${base}/admin/p/workflows/runs`);
	await expect(page.getByRole('row', { name: /Write to everybody who is late/ }).getByText('Completed')).toBeVisible();
	await page.goto(`${base}/demo`);
	await page.getByRole('button', { name: 'I’m done, delete it' }).click();
});

test('anywhere else there is no demo', async ({ request, baseURL }) => {
	for (const p of ['/demo', '/demo/emails', '/demo/join/abc']) expect((await request.get(p)).status()).toBe(404);
	expect((await request.post('/demo?/start', { form: { kind: 'rental' }, headers: { origin: baseURL! } })).status()).toBe(404);
});
