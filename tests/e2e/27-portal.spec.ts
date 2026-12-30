// The customer portal in a browser. A customer orders on the shop, signs in from the link emailed to them (caught by a
// local SMTP stand-in), sees the rental and its invoice, pays the deposit through Stripe (a stand-in), uploads a
// certificate and books the same gear again, which books at once because they are signed in. Another customer can't
// open the first's records by changing an id. An order typed with a known customer's email is held until that address
// confirms it. Staff see that the customer used the portal and sign them out. Every customer page: axe, light and
// dark, 320 px with no sideways scroll; a keyboard-only pass from sign-in to the Pay button. Uninstalls what it installs.
import { test, expect, type Page, type Browser } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { mailCatcher } from './mail-catcher';
import { axe, install, looseCodes, opened, pluginGear, ready, uninstall } from './helpers';

const PORT = Number(process.env.E2E_STUB_PORT);
const sessions = new Map<string, Record<string, unknown>>();
let srv: Server;
let post: Awaited<ReturnType<typeof mailCatcher>>;

test.beforeAll(async () => {
	// Stripe's checkout sessions, as the business file stands them in.
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			const u = new URL(req.url!, 'http://x');
			const json = (code: number, o: unknown) => {
				res.writeHead(code, { 'content-type': 'application/json' });
				res.end(JSON.stringify(o));
			};
			if (u.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
				const p = new URLSearchParams(b);
				const id = `cs_test_portal${sessions.size + 1}x`;
				sessions.set(id, { id, payment_status: 'unpaid', amount_total: Number(p.get('line_items[0][price_data][unit_amount]')), currency: p.get('line_items[0][price_data][currency]'), metadata: Object.fromEntries([...p].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v])), success: p.get('success_url') });
				return json(200, { id, url: `https://checkout.stripe.test/${id}` });
			}
			const sm = /^\/v1\/checkout\/sessions\/(cs_\w+)$/.exec(u.pathname);
			if (sm) return sessions.has(sm[1]) ? json(200, sessions.get(sm[1])) : json(404, {});
			json(404, {});
		});
	});
	await new Promise<void>((ok) => srv.listen(PORT, '127.0.0.1', () => ok()));
	post = await mailCatcher();
});
test.afterAll(async () => {
	await new Promise<void>((ok) => srv.close(() => ok()));
	await post.close();
});

/** A message's text with quoted-printable soft breaks and escapes undone. */
const plain = (m: string) => m.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
/** The newest link of this kind in an email to `to`, waiting for it to arrive. */
async function linkFor(to: string, re: RegExp, after: number): Promise<string> {
	let found = '';
	await expect.poll(() => {
		const m = post.mails.slice(after).map(plain).reverse().find((x) => new RegExp(`^To: .*${to.replace('.', '\\.')}`, 'mi').test(x) && re.test(x));
		found = m ? re.exec(m)![0] : '';
		return found;
	}, { timeout: 15_000 }).not.toBe('');
	return new URL(found).pathname;
}

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > 322).slice(-4).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
		expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label}: ${wide.join(', ')}`).toBeLessThanOrEqual(321);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/portal-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto(url);
}

/** Tab until the focused element matches: a keyboard user's way there. */
async function tabTo(page: Page, test: (el: { id: string; text: string; tag: string }) => boolean, what: string) {
	for (let i = 0; i < 80; i++) {
		await page.keyboard.press('Tab');
		const el = await page.evaluate(() => ({ id: document.activeElement?.id ?? '', text: ((document.activeElement as HTMLElement | null)?.innerText ?? '').trim(), tag: document.activeElement?.tagName ?? '' }));
		if (test(el)) return;
	}
	throw new Error(`Never reached ${what} with Tab`);
}

function weekday(ahead: number): string {
	for (let i = ahead; i < ahead + 7; i++) {
		const d = new Date(Date.now() + i * 86_400_000);
		if (d.getUTCDay() >= 1 && d.getUTCDay() <= 3) return d.toISOString().slice(0, 10);
	}
	throw new Error('no weekday');
}
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A shopper in a fresh browser orders one tripod for these dates. */
async function order(browser: Browser, who: { name: string; email: string }, from: string) {
	const p = await (await browser.newContext()).newPage();
	await p.goto(`/gear?from=${from}&to=${plus(from, 1)}`);
	await p.locator('li.product', { hasText: 'Plugin tripod' }).getByRole('button', { name: 'Add to cart: Plugin tripod' }).click();
	await p.goto('/cart/checkout');
	await p.getByLabel('Your name').fill(who.name);
	await p.getByLabel('Email address').fill(who.email);
	await p.getByRole('button', { name: /^Book now$/ }).click();
	return p;
}

test('a customer signs in by email, pays, books again; others see nothing of theirs', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	// Email through the catcher.
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill(String(post.port));
	await page.getByLabel('Security').selectOption('none');
	await page.getByLabel('From').fill('Harbor Rentals <desk@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	for (const n of ['Pricing and invoices', 'Storefront', 'Insurance certificates', 'Stripe payments', 'Customer portal']) await install(page, n);
	await page.goto('/admin/settings/plugins/stripe');
	await page.locator('#plugin-stripe').getByLabel('Secret key', { exact: true }).fill('sk_test_portalstandin1');
	await page.getByRole('button', { name: 'Save Stripe payments settings' }).click();
	await expect(page.getByText('Stripe payments: settings saved.')).toBeVisible();
	// A day rate, and the tripod on the shop.
	await page.goto('/admin/models?q=Plugin%20tripod');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();
	await page.goto('/admin/p/storefront');
	await opened(page, 'add');
	if (!(await page.locator('main').getByText('Plugin tripod').count()) || (await page.locator('form#add').getByLabel('Gear', { exact: true }).locator('option', { hasText: 'Plugin tripod' }).count())) {
		await page.locator('form#add').getByLabel('Gear', { exact: true }).selectOption({ label: 'Plugin tripod' });
		await page.locator('form#add').getByLabel('Description for customers').fill('A sturdy fluid-head tripod.');
		await page.locator('form#add').getByRole('button', { name: 'Put it on the shop' }).click();
		await expect(page.getByText(/It’s on the shop\.|Saved\./)).toBeVisible();
	}

	// ---- Mira orders on the shop. ----
	const day1 = weekday(30);
	const mira = await order(browser, { name: 'Mira Sol', email: 'mira@example.com' }, day1);
	await expect(mira).toHaveURL(/\/pub\/storefront\/order\/[a-f0-9]{48}$/);
	await expect(mira.getByRole('heading', { level: 1, name: /^Thanks: (booking \d+ is held for you|your booking is confirmed)$/ })).toBeVisible();

	// ---- Signing in, keyboard only, from the sign-in page to the Pay button. ----
	await looks(mira, '/account/signin', 'sign in');
	const res = await mira.request.get('/account/signin');
	expect(res.headers()['x-robots-tag']).toBe('noindex');
	expect(res.headers()['cache-control']).toBe('no-store');
	// An address that isn't a customer gets the same answer, and no email.
	const before = post.mails.length;
	await mira.getByLabel('Email address').fill('stranger@example.com');
	await mira.getByRole('button', { name: 'Email me a sign-in link' }).click();
	const same = (await mira.getByRole('status').innerText()).trim();
	await mira.goto('/account/signin');
	// An empty box: the summary takes focus and links to the field.
	await mira.locator('body').focus();
	await tabTo(mira, (e) => e.id === 'email', 'the email box');
	await mira.keyboard.press('Enter');
	await expect(mira.getByRole('alert').filter({ hasText: 'to fix' })).toBeFocused();
	await expect(mira.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true');
	await axe(mira, 'sign in with errors');
	await tabTo(mira, (e) => e.id === 'email', 'the email box again');
	await mira.keyboard.type('mira@example.com');
	await mira.keyboard.press('Enter');
	await expect(mira.getByRole('status')).toBeFocused();
	expect((await mira.getByRole('status').innerText()).trim()).toBe(same);
	await looks(mira, mira.url(), 'link sent');
	const signLink = await linkFor('mira@example.com', /https?:\/\/[^\s]+\/pub\/portal\/link\/[a-f0-9]{48}/, before);
	expect(post.mails.slice(before).map(plain).filter((m) => /stranger@example\.com/.test(m))).toEqual([]);
	// Opening the link signs nobody in (a mail scanner may open it): its button does, once.
	await looks(mira, signLink, 'link');
	await mira.locator('body').focus();
	await tabTo(mira, (e) => e.tag === 'BUTTON' && e.text === 'Sign in', 'the Sign in button');
	await mira.keyboard.press('Enter');
	await expect(mira).toHaveURL(/\/account$/);
	await mira.goto(signLink);
	await expect(mira.getByRole('heading', { level: 1, name: 'This link doesn’t work' })).toBeVisible();
	await mira.goto('/account');
	await expect(mira.getByRole('heading', { level: 1, name: 'Your rentals' })).toBeVisible();
	const rental = mira.locator('li.rental').first();
	await expect(rental).toContainText('Plugin tripod');
	await expect(rental).toContainText('Booked');
	await looks(mira, '/account', 'rentals');
	// Signed in, the menu on every page of the front says so.
	await expect(mira.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'My account' })).toBeVisible();
	await mira.locator('body').focus();
	await tabTo(mira, (e) => e.tag === 'A' && e.text === 'Invoices and quotes', 'the Invoices tab');
	await mira.keyboard.press('Enter');
	await expect(mira).toHaveURL(/\/account\/invoices$/);
	const invoice = mira.locator('li.invoice').first();
	await expect(invoice).toContainText('Deposit due');
	await expect(invoice.locator('table.money')).toContainText('Balance');
	await looks(mira, '/account/invoices', 'invoices');
	await mira.locator('body').focus();
	await tabTo(mira, (e) => e.tag === 'A' && /^Pay the \$[\d.,]+ deposit/.test(e.text), 'the Pay button');
	await mira.keyboard.press('Enter');
	await expect(mira).toHaveURL(/\/pub\/pricing\/invoice\/[a-f0-9]{48}$/);
	const payPage = mira.url();

	// Paying the deposit through Stripe's stand-in.
	const toStripe = mira.waitForRequest(/^https:\/\/checkout\.stripe\.test\/cs_test_portal/);
	await mira.getByRole('button', { name: /^Pay the \$[\d.,]+ deposit with card \(Stripe\)$/ }).click();
	const sid = (await toStripe).url().split('/').pop()!;
	await mira.waitForURL(/chrome-error|checkout\.stripe\.test/).catch(() => {});
	sessions.get(sid)!.payment_status = 'paid';
	await mira.goto((sessions.get(sid)!.success as string).replace('{CHECKOUT_SESSION_ID}', sid));
	await expect(mira).toHaveURL(new RegExp(`${payPage}\\?paid=1$`));
	await mira.goto('/account/invoices');
	await expect(mira.locator('li.invoice').first()).toContainText('Partly paid');

	// Insurance: upload a renewed certificate; its file is theirs to open.
	await looks(mira, '/account/insurance', 'insurance');
	await mira.getByRole('button', { name: 'Upload the certificate' }).click();
	await expect(mira.getByRole('alert').filter({ hasText: 'to fix' })).toBeFocused();
	await mira.getByLabel('Insurance company').fill('Bay Mutual');
	await mira.getByLabel('Policy number').fill('BM-1001');
	await mira.getByLabel('Equipment coverage').fill('50,000.00');
	await mira.getByLabel('Expires on').fill(plus(day1, 200));
	await mira.getByLabel('The certificate').setInputFiles({ name: 'cert.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%portal test\n') });
	await mira.getByRole('button', { name: 'Upload the certificate' }).click();
	await expect(mira.getByRole('status')).toBeFocused();
	await expect(mira.locator('li', { hasText: 'Bay Mutual' })).toContainText('Valid');
	const certHref = (await mira.getByRole('link', { name: /See the certificate/ }).getAttribute('href'))!;
	expect((await mira.request.get(certHref)).status()).toBe(200);

	// Details and records.
	await looks(mira, '/account/details', 'details');
	await mira.getByRole('textbox', { name: /^Phone/ }).fill('555 010 0177');
	await mira.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(mira.getByRole('status')).toContainText('Saved.');
	const records = await mira.request.get('/pub/portal/files/records/all');
	expect(records.status()).toBe(200);
	const rec = await records.json();
	expect(rec.about).toMatchObject({ name: 'Mira Sol', email: 'mira@example.com', phone: '555 010 0177' });
	expect(rec.rentals).toHaveLength(1);

	// Book again: the same tripod in the cart, new dates, and it books at once (signed in).
	await mira.goto('/account');
	await mira.getByRole('button', { name: /^Book again ?: the gear of rental \d+$/ }).click();
	await expect(mira).toHaveURL(/\/cart\?again=1$/);
	await expect(mira.getByText(/We put the same gear in your cart/)).toBeFocused();
	await expect(mira.locator('main')).toContainText('Plugin tripod');
	const day2 = weekday(40);
	await mira.getByLabel('Pick-up date').fill(day2);
	await mira.getByLabel('Return date').fill(plus(day2, 1));
	await mira.getByRole('button', { name: 'Change dates' }).click();
	await mira.getByRole('link', { name: 'Continue to checkout' }).click();
	await expect(mira.getByText(/You are signed in to your account as Mira Sol/)).toBeVisible();
	await expect(mira.getByLabel('Email address')).toHaveValue('mira@example.com');
	await mira.getByRole('button', { name: /^Book now$/ }).click();
	await expect(mira.getByRole('heading', { level: 1, name: /^Thanks: (booking \d+ is held for you|your booking is confirmed)$/ })).toBeVisible();
	await mira.goto('/account');
	await expect(mira.locator('li.rental')).toHaveCount(2);

	// ---- Asking for more time: not there until staff switch it on, and nothing changes until they say yes. ----
	await expect(mira.getByText('Ask for more time')).toHaveCount(0);
	await page.goto('/admin/settings/plugins/portal');
	await page.getByRole('checkbox', { name: /^Let them ask for more time/ }).check();
	await page.getByRole('button', { name: 'Save Customer portal settings' }).click();
	await expect(page.getByText('Customer portal: settings saved.')).toBeVisible();
	await mira.goto('/account');
	const longer = mira.locator('li.rental').first();
	const wasDue = /Back by: (.+?)\n/.exec(`${await longer.locator('.dates').innerText()}\n`)![1];
	await longer.getByText('Ask for more time').click();
	const until = longer.getByLabel('Keep it until'), suggested = await until.inputValue();
	await until.fill('');
	await longer.getByRole('button', { name: /^Ask/ }).click();
	await expect(mira.getByRole('alert')).toBeFocused();
	await expect(until).toHaveAttribute('aria-invalid', 'true');
	await axe(mira, 'asking with an error');
	await until.fill(suggested);
	await longer.getByLabel(/^Anything we should know/).fill('The shoot runs over');
	await longer.getByRole('button', { name: /^Ask/ }).click();
	await expect(longer).toContainText('You asked to keep it until');
	await expect(longer.locator('.dates')).toContainText(wasDue);
	await looks(mira, '/account', 'asked for more time');
	const mark1 = post.mails.length;
	await page.goto('/admin');
	await page.getByRole('link', { name: /1 person asks for more time/ }).first().click();
	await expect(page.getByText('The gear is free until then')).toBeVisible();
	// The way back says the site's own word for them.
	await expect(page.locator('main').getByRole('link', { name: /^← (Student|Customer|Borrower) portal$/ })).toBeVisible();
	await expect(page.locator('main')).toContainText('The shoot runs over');
	await looks(page, page.url(), 'answering');
	await page.getByRole('button', { name: 'Yes, until then' }).click();
	await expect(page.getByRole('status').filter({ hasText: /#\d+ is due back .+ now\./ })).toBeVisible();
	await expect.poll(() => post.mails.slice(mark1).map(plain).some((m) => /^To: .*mira@example\.com/mi.test(m) && /You have it until/.test(m)), { timeout: 90_000 }).toBe(true);
	await mira.goto('/account');
	await expect(longer).toContainText('We gave you more time');
	await expect(longer.locator('.dates')).not.toContainText(wasDue);

	// Every customer here is on one network, and the pages open to anyone are limited per network and minute.
	await page.waitForTimeout(61_000);

	// ---- What she needs before she can book, and a problem reported while the gear is with her. ----
	await install(page, 'Borrowing limits');
	await install(page, 'Incidents and repairs');
	await page.goto('/admin/bookings/new');
	await page.locator('select[name="borrower"]').selectOption({ label: 'Mira Sol' });
	await page.getByLabel(/^Plugin tripod/).first().fill('1');
	await page.getByRole('button', { name: 'Book it' }).click();
	await expect(page).toHaveURL(/\/admin\/bookings\/\d+/);
	const herNow = new URL(page.url()).pathname, rentalNo = /\d+$/.exec(herNow)![0];
	const [tripod] = await looseCodes(page, 'Plugin tripod', 1);
	await page.goto(herNow);
	await page.locator('input[name="code"]').first().fill(tripod);
	await page.keyboard.press('Enter');
	await expect(page.locator('main')).toContainText('Still out');
	await mira.goto('/account');
	await expect(mira.getByRole('heading', { name: /^(Can I book\?|Before you book)$/ })).toBeVisible();
	await expect(mira.getByText('Report a problem')).toHaveCount(0);
	await page.goto('/admin/settings/plugins/incidents');
	await page.getByRole('checkbox', { name: /^Let people report a problem/ }).check();
	await page.getByRole('button', { name: 'Save Incidents and repairs settings' }).click();
	await expect(page.getByText('Incidents and repairs: settings saved.')).toBeVisible();
	await mira.goto('/account');
	await mira.getByText('Report a problem').first().click();
	const tell = mira.getByRole('button', { name: `Send the problem, rental ${rentalNo}` });
	await tell.click();
	await expect(mira.getByRole('alert')).toBeFocused();
	await axe(mira, 'a problem with an error');
	await mira.getByLabel('Which piece').selectOption({ index: 1 });
	await mira.getByLabel('What is wrong').selectOption('damage');
	await mira.getByLabel('What happened').fill('One leg no longer locks');
	await mira.setViewportSize({ width: 320, height: 800 });
	if (process.env.SHOTS_DIR) await mira.screenshot({ path: `${process.env.SHOTS_DIR}/portal-problem-form.png`, fullPage: true });
	await mira.setViewportSize({ width: 1280, height: 800 });
	await tell.click();
	await expect(mira.getByRole('status').filter({ hasText: 'Thank you, we have it.' })).toBeFocused();
	await expect(mira.locator('main')).toContainText('You told us:');
	await looks(mira, '/account', 'told us a problem');
	await page.goto('/admin/p/incidents');
	await page.locator('main table a').first().click();
	await expect(page.locator('main')).toContainText('by Mira Sol, from their account');
	// Back in, it goes out of service; staff put it right again.
	await page.goto('/admin/scan');
	await page.locator('input[name="code"]').first().fill(tripod);
	await page.keyboard.press('Enter');
	await expect(page.locator('main')).toContainText('from Mira Sol');
	await page.goto(`/admin/items?q=${tripod}`);
	await expect(page.locator('main')).toContainText(/In repair|Maintenance/i);
	await page.goto('/admin/p/incidents');
	await page.locator('main table a').first().click();
	await page.getByLabel('New status').selectOption('resolved');
	await page.getByRole('button', { name: 'Change the status' }).click();
	await expect(page.locator('main')).toContainText('Resolved');
	await uninstall(page, 'Incidents and repairs');
	await uninstall(page, 'Borrowing limits');
	await page.waitForTimeout(61_000);

	// ---- Waiting for gear: from a cart that asks for more than is free, once staff let people join by themselves. ----
	await install(page, 'Waitlist');
	await mira.goto('/account');
	await expect(mira.getByRole('link', { name: 'Waiting for gear' })).toHaveCount(0);
	await page.goto('/admin/settings/plugins/waitlist');
	await page.getByRole('checkbox', { name: /^Let people join by themselves/ }).check();
	await page.getByRole('button', { name: 'Save Waitlist settings' }).click();
	const day3 = weekday(60);
	await mira.goto(`/gear?from=${day3}&to=${plus(day3, 1)}`);
	await mira.locator('li.product', { hasText: 'Plugin tripod' }).getByRole('button', { name: 'Add to cart: Plugin tripod' }).click();
	await mira.goto('/cart');
	await mira.getByLabel(/^How many/).first().fill('90');
	await mira.getByRole('button', { name: 'Update Plugin tripod' }).click();
	await expect(mira.getByRole('status').filter({ hasText: 'now 90 in your cart' })).toBeVisible();
	await axe(mira, 'a cart with a way to wait');
	await mira.getByRole('link', { name: /^Tell me when it is free/ }).click();
	await expect(mira.getByRole('heading', { level: 1, name: 'Waiting for gear' })).toBeVisible();
	const waitAt = mira.url();
	await expect(mira.getByLabel('How many')).toHaveValue('90');
	await expect(mira.getByLabel('Pick up')).toHaveValue(new RegExp(`^${day3}T`));
	await mira.getByLabel('Bring back').fill('');
	await mira.getByRole('button', { name: 'Tell me when it is free' }).click();
	await expect(mira.getByRole('alert')).toBeFocused();
	await axe(mira, 'waiting with an error');
	await mira.goto(waitAt);
	await mira.getByRole('button', { name: 'Tell me when it is free' }).click();
	await expect(mira.getByRole('status').filter({ hasText: 'You are on the waitlist. We email you if it frees up.' })).toBeFocused();
	await expect(mira.locator('main li.card')).toContainText('90 × Plugin tripod');
	await looks(mira, waitAt, 'waiting');
	await page.goto('/admin/p/waitlist');
	await expect(page.getByRole('row', { name: /Mira Sol/ })).toContainText('by themselves');
	await mira.getByRole('button', { name: /^Stop waiting/ }).click();
	await expect(mira.getByRole('status').filter({ hasText: 'You are no longer waiting for that.' })).toBeFocused();
	await expect(mira.locator('main li.card')).toHaveCount(0);
	await mira.goto('/account');
	await page.waitForTimeout(61_000);

	// ---- Theo: another customer. Nothing of Mira's, whatever id he tries. ----
	const theo = await order(browser, { name: 'Theo Vance', email: 'theo@example.com' }, weekday(50));
	const miraBooking = Number(/Rental (\d+)/.exec(await mira.locator('li.rental').first().innerText())![1]);
	// Signed out: the account sends him to sign in; a file isn't there.
	// What he came to wait for is still filled in once he has signed in.
	await theo.goto(waitAt);
	await expect(theo).toHaveURL(/\/account\/signin/);
	expect((await theo.request.get(certHref)).status()).toBe(404);
	const mark = post.mails.length;
	await theo.getByLabel('Email address').fill('theo@example.com');
	await theo.getByRole('button', { name: 'Email me a sign-in link' }).click();
	await theo.goto(await linkFor('theo@example.com', /https?:\/\/[^\s]+\/pub\/portal\/link\/[a-f0-9]{48}/, mark));
	await theo.getByRole('button', { name: 'Sign in' }).click();
	await expect(theo).toHaveURL(/\/account\/waiting\?/);
	await expect(theo.getByLabel('How many')).toHaveValue('90');
	await theo.goto('/account');
	await expect(theo.locator('li.rental')).toHaveCount(1);
	await expect(theo.locator('main')).not.toContainText(`Rental ${miraBooking}`);
	expect((await theo.request.get(certHref)).status()).toBe(404);
	expect((await theo.request.get(`/pub/portal/files/agreement/${miraBooking}`)).status()).toBe(404);
	await theo.goto('/account/invoices');
	await expect(theo.locator('li.invoice')).toHaveCount(1);
	const theoRec = await (await theo.request.get('/pub/portal/files/records/all')).json();
	expect(JSON.stringify(theoRec)).not.toMatch(/Mira|mira@/);
	// Book again with Mira's rental number: refused.
	const forged = await theo.request.post('/account?/act', { form: { _action: 'again', _form: `again-${miraBooking}`, booking: String(miraBooking) }, headers: { origin: new URL(theo.url()).origin }, maxRedirects: 0 });
	// Not a browser asking for HTML, so SvelteKit answers the action as JSON: a failure, and nothing handed to the shop.
	const forgedBody = await forged.json();
	expect(forgedBody.type).toBe('failure');
	expect(forgedBody.status).toBe(400);
	expect(forgedBody.data).toContain('That rental isn’t one of yours.');

	// ---- An order with Mira's email from someone else's browser: held until Mira confirms. ----
	const mark2 = post.mails.length;
	const imposter = await order(browser, { name: 'Not Mira', email: 'MIRA@example.com' }, weekday(60));
	await expect(imposter).toHaveURL(/\/pub\/storefront\/confirm\/sent$/);
	await expect(imposter.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible();
	await looks(imposter, imposter.url(), 'order held');
	await mira.goto('/account');
	await expect(mira.locator('li.rental')).toHaveCount(3);
	const confirm = await linkFor('mira@example.com', /https?:\/\/[^\s]+\/pub\/storefront\/confirm\/[a-f0-9]{48}/, mark2);
	await looks(mira, confirm, 'confirm held order');
	await mira.getByRole('button', { name: 'Confirm my booking' }).click();
	await expect(mira.getByRole('heading', { level: 1, name: /^Thanks: (booking \d+ is held for you|your booking is confirmed)$/ })).toBeVisible();
	await mira.goto('/account');
	await expect(mira.locator('li.rental')).toHaveCount(4);

	// ---- Staff: the borrower's page says Mira used it; they sign her out everywhere. ----
	await page.goto('/admin/borrowers?q=Mira%20Sol');
	await page.getByRole('link', { name: 'Mira Sol', exact: true }).click();
	await expect(page.getByText('Has used the portal')).toBeVisible();
	await page.getByRole('link', { name: 'Sign them out' }).click();
	await page.getByRole('button', { name: 'Sign them out everywhere' }).click();
	await expect(page.getByText(/Signed out of \d+ devices?\./)).toBeVisible();
	await mira.goto('/account');
	await expect(mira).toHaveURL(/\/account\/signin\?again=1$/);
	await expect(mira.getByText('Please sign in again: your session has ended.')).toBeVisible();
	// Theo signs himself out everywhere.
	await theo.goto('/account/details');
	await theo.getByRole('button', { name: 'Sign out everywhere' }).click();
	await expect(theo).toHaveURL(/\/account\/signin\?ended=1$/);

	// Cancel the bookings so later files find the tripods free, then uninstall what this file installed.
	for (const who of ['Mira Sol', 'Theo Vance']) {
		await page.goto(`/admin/borrowers?q=${encodeURIComponent(who)}`);
		await page.getByRole('link', { name: who, exact: true }).click();
		const links = page.locator('main a[href^="/admin/bookings/"]');
		const hrefs = await links.evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')!))]);
		for (const h of hrefs) {
			await page.goto(h);
			page.once('dialog', (d) => d.accept());
			const cancel = page.getByRole('button', { name: /^Cancel (the )?(booking|checkout|reservation)/i }).first();
			if (await cancel.count()) {
				await cancel.click();
				const sure = page.getByRole('button', { name: /^(Yes, )?cancel/i });
				if (await sure.count()) await sure.first().click();
			}
		}
	}
	for (const n of ['Customer portal', 'Stripe payments', 'Insurance certificates', 'Storefront', 'Pricing and invoices']) await uninstall(page, n);
	expect((await mira.goto('/account/signin'))?.status()).toBe(503);
});
