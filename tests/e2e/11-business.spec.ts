// The business batch in a browser: the AI helper drafts a booking from a typed request (a stand-in model), a person
// books it, Pricing makes its invoice, the borrower opens their copy signed out and pays it through Stripe (a
// stand-in), and it shows Paid. Then staff sign in with Google (a stand-in). Light and dark, 320 px, axe.
import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { createServer as tcp, type Server as TcpServer } from 'node:net';
import { createHmac } from 'node:crypto';
import { createHash } from 'node:crypto';
import { axe, borrowerNamed, install, pluginGear, ready, ADMIN } from './helpers';
import { pdfText } from '../helpers/pdf-text';

const PORT = Number(process.env.E2E_STUB_PORT);
const sessions = new Map<string, Record<string, unknown>>();
const codes = new Map<string, { nonce: string; challenge: string }>();
const hooks: Array<{ body: string; sig: string }> = [];
const mails: string[] = [];
let srv: Server;
let smtp: TcpServer;
let smtpPort = 0;


test.beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			const u = new URL(req.url!, 'http://x');
			const json = (code: number, o: unknown) => {
				res.writeHead(code, { 'content-type': 'application/json' });
				res.end(JSON.stringify(o));
			};
			// A stand-in that answers the way llama3.2:3b answered the moment's sentence: a first name, no days or times,
			// the person listed as missing gear and a "null" note. CineCheck has to fill the rest from the words.
			if (u.pathname === '/v1/chat/completions') {
				const sys = JSON.parse(b).messages[0].content as string;
				const id = /(m\d+): Plugin tripod/.exec(sys)?.[1];
				return json(200, { choices: [{ message: { content: JSON.stringify({ borrower_name: 'Ada', borrower_email: null, pickup_day: null, pickup_time: null, return_day: null, return_time: null, items: [{ id, qty: 1 }, { id: 'm99999', qty: 1 }], not_in_catalog: ['a drone', 'Ada'], note: 'null', questions: [] }) } }] });
			}
			// Stripe
			if (u.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
				const p = new URLSearchParams(b);
				const id = `cs_test_e2e${sessions.size + 1}x`;
				sessions.set(id, { id, payment_status: 'unpaid', amount_total: Number(p.get('line_items[0][price_data][unit_amount]')), currency: p.get('line_items[0][price_data][currency]'), metadata: Object.fromEntries([...p].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v])), success: p.get('success_url') });
				return json(200, { id, url: `https://checkout.stripe.test/${id}` });
			}
			const sm = /^\/v1\/checkout\/sessions\/(cs_\w+)$/.exec(u.pathname);
			if (sm) return sessions.has(sm[1]) ? json(200, sessions.get(sm[1])) : json(404, {});
			// Google: the consent page says yes at once and sends the browser back.
			if (u.pathname === '/google/auth') {
				const code = `c${codes.size + 1}${Date.now()}`;
				codes.set(code, { nonce: u.searchParams.get('nonce')!, challenge: u.searchParams.get('code_challenge')! });
				res.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(u.searchParams.get('state')!)}` });
				return res.end();
			}
			if (u.pathname === '/google/token') {
				const p = new URLSearchParams(b);
				const c = codes.get(p.get('code') ?? '');
				if (!c || createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') !== c.challenge) return json(400, {});
				const claims = { iss: 'https://accounts.google.com', aud: 'e2e-client.apps.googleusercontent.com', exp: Math.floor(Date.now() / 1000) + 300, nonce: c.nonce, email: ADMIN.email, email_verified: true };
				return json(200, { access_token: 'a', id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig` });
			}
			// A webhook receiver.
			if (u.pathname === '/hook') {
				hooks.push({ body: b, sig: String(req.headers['x-cinecheck-signature'] ?? '') });
				res.writeHead(200);
				return res.end('ok');
			}
			json(404, {});
		});
	});
	await new Promise<void>((ok) => srv.listen(PORT, '127.0.0.1', () => ok()));
	// A tiny SMTP server that says yes to everything and keeps each message.
	smtp = tcp((c) => {
		let data = false;
		let msg = '';
		c.write('220 stand-in ESMTP\r\n');
		c.on('data', (d) => {
			for (const line of d.toString('utf8').split('\r\n')) {
				if (data) {
					if (line === '.') {
						data = false;
						mails.push(msg);
						msg = '';
						c.write('250 queued\r\n');
					} else msg += `${line}\n`;
					continue;
				}
				const cmd = line.slice(0, 4).toUpperCase();
				if (!line) continue;
				if (cmd === 'EHLO' || cmd === 'HELO') c.write('250-stand-in\r\n250 OK\r\n');
				else if (cmd === 'DATA') {
					data = true;
					c.write('354 go\r\n');
				} else if (cmd === 'QUIT') c.end('221 bye\r\n');
				else c.write('250 OK\r\n');
			}
		});
	});
	await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', () => ok()));
	smtpPort = (smtp.address() as { port: number }).port;
});
test.afterAll(async () => {
	await new Promise<void>((ok) => srv.close(() => ok()));
	await new Promise<void>((ok) => smtp.close(() => ok()));
});

async function settings(page: Page, id: string, name: string, fill: Record<string, string>) {
	await page.goto(`/admin/settings/plugins/${id}`);
	const form = page.getByRole('form', { name: `${name} settings` });
	for (const [label, v] of Object.entries(fill)) await form.getByLabel(label, { exact: true }).fill(v);
	await page.getByRole('button', { name: `Save ${name} settings` }).click();
	await expect(page.getByText(`${name}: settings saved.`)).toBeVisible();
}

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(321);
		// SHOTS_DIR=…: keep a picture of each page, phone and desktop, for a look by eye.
		if (process.env.SHOTS_DIR) {
			const name = label.replace(/\W+/g, '-');
			await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-320-${scheme}.png`, fullPage: true });
			// A phone on its side, a laptop and a wide screen; each checked for sideways scroll too.
			for (const [w, h] of [[844, 390], [1280, 800], [1920, 1080]]) {
				await page.setViewportSize({ width: w, height: h });
				expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label} ${w}`).toBeLessThanOrEqual(w + 1);
				await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${w}-${scheme}.png`, fullPage: true });
			}
		}
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.emulateMedia({ colorScheme: 'light' });
}

test('the AI helper drafts, a person books, the invoice is paid through Stripe', async ({ page, browser }) => {
	test.setTimeout(600_000); // many pages, each checked with axe light and dark at three widths
	await ready(page);
	await pluginGear(page);
	await borrowerNamed(page, 'Ada Park');
	for (const n of ['AI booking helper', 'Pricing and invoices', 'Stripe payments']) await install(page, n);
	await settings(page, 'assistant', 'AI booking helper', { 'Model address (OpenAI-style)': `http://127.0.0.1:${PORT}/v1`, 'Model name': 'stand-in' });
	await settings(page, 'stripe', 'Stripe payments', { 'Secret key': 'sk_test_e2estandin123' });

	// Typed request → a draft, nothing booked yet.
	await page.goto('/admin/p/assistant');
	// Two and four days ahead, by name, so the pickup is never today (a pickup today at 10 AM moves to now once that hour is gone).
	const ahead = (n: number, style: 'long' | 'short') => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-US', { weekday: style });
	const [from, to] = [ahead(2, 'long'), ahead(4, 'long')];
	await page.getByLabel('What do they need?').fill(`Ada needs a tripod and a drone ${from} to ${to}`);
	await page.getByRole('button', { name: 'Draft a checkout' }).click();
	await expect(page).toHaveURL(/\/p\/assistant\/draft\?id=\d+/);
	await expect(page.getByText(/^A draft, not a checkout/)).toBeVisible();
	const check = page.locator('.notice', { hasText: 'Check it against what was asked' }).first();
	await expect(check.getByText(`“Ada needs a tripod and a drone ${from} to ${to}”`)).toBeVisible();
	await expect(check.getByText('Student: “Ada” is Ada Park.')).toBeVisible();
	await expect(check.getByText(new RegExp(`^When: ${ahead(2, 'short')}, .*, 10 AM to ${ahead(4, 'short')}, .*, 4 PM\\.$`))).toBeVisible();
	await expect(check.getByText('No pickup time was said, so it’s set at 10 AM.')).toBeVisible();
	await expect(check.getByText(/Not in the catalog: a drone\./)).toBeVisible();
	await expect(page.getByLabel('Student', { exact: true })).toHaveValue(/\d+/);
	await expect(page.getByLabel('Note on the checkout')).toHaveValue('');
	await expect(page.getByLabel('Plugin tripod')).toHaveValue('1');
	await looks(page, page.url(), 'assistant draft');
	await page.getByRole('button', { name: 'Make this checkout' }).click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	const booking = /\/bookings\/(\d+)/.exec(page.url())![1];

	// Prices live on each model: its own page, and the Models list's bulk bar.
	await looks(page, '/admin/p/assistant', 'assistant home');
	await page.goto('/admin/models?q=Plugin%20tripod');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await expect(page).toHaveURL(/\/models\/\d+/);
	const tripodPage = page.url();
	// A refused save says where, links to the box, and marks it.
	await page.getByLabel('Day rate (USD)').fill('abc');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('link', { name: /^Day rate \(USD\): Write/ })).toBeVisible();
	await expect(page.getByLabel('Day rate (USD)')).toHaveAttribute('aria-invalid', 'true');
	if (process.env.SHOTS_DIR) for (const w of [320, 1280]) {
		await page.setViewportSize({ width: w, height: 800 });
		await page.getByRole('link', { name: /^Day rate \(USD\): Write/ }).click();
		await page.screenshot({ path: `${process.env.SHOTS_DIR}/prices-refused-${w}.png` });
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();
	// Several at once: tick, fill only what changes, and a blank box leaves the rest alone.
	await page.goto('/admin/models');
	await page.getByRole('checkbox', { name: 'Tick Plugin tripod' }).check();
	const bar = page.locator('form#bulk');
	// The value is the core's own field now (opencinecheck.com/docs/developers/core-and-plugins), shown without Pricing's currency.
	await page.getByRole('button', { name: 'Change them' }).click();
	await bar.getByLabel('Value', { exact: true }).fill('300');
	await bar.getByRole('button', { name: /^Change/ }).click();
	await expect(page.locator('.notice').filter({ hasText: /Changed 1 model/ })).toBeVisible();
	await looks(page, '/admin/models', 'models with prices');
	await looks(page, tripodPage, 'model page with prices');
	await looks(page, '/admin/kits/models', 'kit models');
	await looks(page, '/admin/items', 'items with bulk');
	await looks(page, '/admin/borrowers', 'borrowers with bulk');
	await page.goto(tripodPage);
	await expect(page.getByText('$12.50').first()).toBeVisible();
	await expect(page.getByText('300.00').first()).toBeVisible();
	await page.goto(`/admin/bookings/${booking}`);
	await page.getByRole('link', { name: 'Make an invoice' }).click();
	await page.getByRole('button', { name: 'Make an invoice' }).click();
	await expect(page.getByText('Plugin tripod', { exact: false }).first()).toBeVisible();
	await looks(page, page.url(), 'invoice draft (staff)');
	await page.getByRole('button', { name: /^Issue it/ }).click();
	const copy = await page.getByRole('link', { name: /Open the (borrower|student)’s copy/ }).getAttribute('href');
	expect(copy).toMatch(/^\/pub\/pricing\/invoice\/[0-9a-f]{48}$/);
	// The PDF: staff download it from the invoice, and it carries the number, the gear and the total the page shows.
	const number = (await page.getByRole('heading', { level: 1 }).textContent())!.match(/INV-\d{4}-\d{4}/)![0];
	const pdfHref = await page.getByRole('link', { name: /^Download the (invoice|quote) \(PDF\)/ }).getAttribute('href');
	const staffPdf = await page.request.get(pdfHref!);
	expect(staffPdf.headers()['content-type']).toBe('application/pdf');
	expect(staffPdf.headers()['content-disposition']).toContain(`${number}.pdf`);
	const staffText = (await pdfText(await staffPdf.body())).flat().join(' ');
	expect(staffText).toContain(number);
	expect(staffText).toContain('Plugin tripod');
	expect(staffText).toMatch(/Page 1 of \d/);

	// The borrower, signed out, opens it and pays.
	const ctx = await browser.newContext();
	const them = await ctx.newPage();
	await looks(them, copy!, 'invoice (borrower)');
	// The borrower's own PDF, signed out, by the same secret link; a made-up token gets nothing.
	const theirPdf = await them.request.get(copy!.replace('/pub/pricing/invoice/', '/pub/pricing/files/invoice/'));
	expect(theirPdf.status()).toBe(200);
	expect((await pdfText(await theirPdf.body())).flat().join(' ')).toContain(number);
	expect((await them.request.get(`/pub/pricing/files/invoice/${'0'.repeat(48)}`)).status()).toBe(404);
	expect((await them.request.get(pdfHref!, { maxRedirects: 0 })).status()).not.toBe(200);
	// The browser is sent on to Stripe's page (a made-up address here, so it only gets as far as asking for it).
	const toStripe = them.waitForRequest(/^https:\/\/checkout\.stripe\.test\/cs_test_e2e/);
	await them.getByRole('button', { name: /^Pay .+ with card \(Stripe\)$/ }).click();
	const id = (await toStripe).url().split('/').pop()!;
	await them.waitForURL(/chrome-error|checkout\.stripe\.test/).catch(() => {});
	await them.waitForLoadState().catch(() => {});
	// Coming back before paying changes nothing; once Stripe says paid, it is.
	const back = (sessions.get(id)!.success as string).replace('{CHECKOUT_SESSION_ID}', id);
	await them.goto(back);
	await expect(them.getByText('Payment sent: waiting for the confirmation')).toBeVisible();
	await expect(them.getByRole('button', { name: /^Pay / })).toHaveCount(0);
	sessions.get(id)!.payment_status = 'paid';
	await them.goto(back);
	await expect(them).toHaveURL(new RegExp(`${copy}\\?paid=1$`));
	await expect(them.getByText('Paid in full on')).toBeVisible();
	await ctx.close();
	await page.goto(`/admin/bookings/${booking}`);
	await expect(page.getByRole('link', { name: /Invoice INV-\d{4}-\d{4}: paid/ })).toBeVisible();
	await looks(page, '/admin/p/pricing', 'invoices list');
	await looks(page, `/admin/bookings/${booking}`, 'booking with invoice');
});

test('staff sign in with Google; someone without an account is told so', async ({ page, browser }) => {
	await ready(page);
	await install(page, 'Google Workspace sign-in');
	await settings(page, 'google', 'Google Workspace sign-in', { 'OAuth client ID': 'e2e-client.apps.googleusercontent.com', 'OAuth client secret': 'g-secret' });
	const ctx = await browser.newContext();
	const out = await ctx.newPage();
	await looks(out, '/admin/signin', 'signin with Google');
	await out.getByRole('link', { name: 'Sign in with Google' }).click();
	await expect(out).not.toHaveURL(/signin/);
	await expect(out.getByRole('link', { name: /Today|Home/ }).first()).toBeVisible();
	await ctx.close();
	// A forged return with no matching cookie signs nobody in.
	const ctx2 = await browser.newContext();
	const p2 = await ctx2.newPage();
	await p2.goto('/signin/with/google/back?code=c1&state=forged');
	await expect(p2).toHaveURL(/\/signin\?sso=expired/);
	await expect(p2.getByText('That sign-in had expired or started in another browser.')).toBeVisible();
	await ctx2.close();
});

test('email through SMTP with Send a test; a signed webhook; a forwarded email drafted from the inbox', async ({ page, request }) => {
	await ready(page);
	// Email: an SMTP server, saved, then Send a test.
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill(String(smtpPort));
	await page.getByLabel('Security').selectOption('none');
	await page.getByLabel('From').fill('Media Center <gear@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.getByRole('button', { name: 'Send a test' }).click();
	await expect(page.getByText(/^Sent to teacher@example\.org\./)).toBeVisible();
	await expect.poll(() => mails.length).toBe(1);
	expect(mails[0]).toContain('To: teacher@example.org');
	await looks(page, '/admin/settings/email', 'settings email');

	// Webhooks: an endpoint on the stand-in, an event, sent now, signed with the secret shown once.
	await install(page, 'Webhooks');
	await page.goto('/admin/p/webhooks');
	await page.getByLabel('Address to post to').fill(`http://127.0.0.1:${PORT}/hook`);
	await page.getByRole('button', { name: 'Add the endpoint' }).click();
	const secret = await page.getByLabel('The endpoint’s secret').inputValue();
	expect(secret).toMatch(/^whsec_[0-9a-f]+$/);
	await page.setViewportSize({ width: 320, height: 700 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	await page.setViewportSize({ width: 1280, height: 720 });
	await borrowerNamed(page, 'Webhook Example');
	await page.goto('/admin/p/webhooks');
	await page.getByRole('button', { name: 'Send what’s waiting now' }).click();
	await expect.poll(() => hooks.length).toBeGreaterThan(0);
	const h = hooks.find((x) => x.body.includes('borrower.saved'))!;
	const t = /t=(\d+)/.exec(h.sig)![1];
	expect(h.sig).toBe(`t=${t},v1=${createHmac('sha256', secret).update(`${t}.${h.body}`).digest('hex')}`);
	expect(h.body).not.toContain('Webhook Example');
	await looks(page, '/admin/p/webhooks', 'webhooks');

	// Postmark forwards an email; it waits in the inbox; one press drafts from it.
	await settings(page, 'assistant', 'AI booking helper', { 'Postmark inbound password (optional)': 'an-inbound-password-for-e2e' });
	const auth = (p: string) => ({ authorization: `Basic ${Buffer.from(`postmark:${p}`).toString('base64')}`, 'content-type': 'application/json' });
	const mail = { MessageID: 'e2e-1', From: 'ada@example.org', FromName: 'Ada Park', Subject: 'A tripod please', TextBody: 'Could I borrow a tripod Thursday to Saturday?' };
	expect((await request.post('/in/assistant/postmark', { headers: auth('wrong-password-here'), data: mail })).status()).toBe(401);
	expect((await request.post('/in/assistant/postmark', { headers: auth('an-inbound-password-for-e2e'), data: mail })).status()).toBe(200);
	await page.goto('/admin/p/assistant/inbox');
	await page.locator('summary', { hasText: 'A tripod please' }).click();
	await expect(page.getByText('Could I borrow a tripod Thursday to Saturday?')).toBeVisible();
	await looks(page, '/admin/p/assistant/inbox', 'assistant inbox');
	await page.locator('summary', { hasText: 'A tripod please' }).click();
	await page.getByRole('button', { name: 'Draft a checkout from this' }).click();
	await expect(page).toHaveURL(/\/p\/assistant\/draft\?id=\d+/);
	await expect(page.locator('summary', { hasText: 'The email' })).toBeVisible();
	await expect(page.getByLabel('Plugin tripod')).toHaveValue('1');
});
