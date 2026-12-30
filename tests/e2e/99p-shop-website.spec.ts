// The shop inside somebody's own website (docs/shop-api.md), with the small example in examples/shop-website served from
// another address: staff make a website key for that site; a visitor there picks days, fills a cart, orders and reaches
// the page to pay; a customer on file confirms from an emailed link and signs in to see their rentals; a site the key
// isn't for gets nothing. What it installed is uninstalled at the end.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mailCatcher } from './mail-catcher';
import { join } from 'node:path';
import { axe, install, opened, pluginGear, ready, uninstall } from './helpers';
import { BASE } from '../../playwright.config';

const FILES = join(import.meta.dirname, '../../examples/shop-website');
const KINDS: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
let key = '', post: Awaited<ReturnType<typeof mailCatcher>>, site: Server, stranger: Server;

/** The example website, with this test's key and address in its config.js. */
const serve = () => createServer((req, res) => {
	const name = new URL(req.url!, 'http://x').pathname.slice(1) || 'index.html';
	if (!/^(index\.html|shop\.css|shop\.js|config\.js)$/.test(name)) return void res.writeHead(404).end();
	res.writeHead(200, { 'content-type': KINDS[name.split('.').pop()!], 'cache-control': 'no-store' });
	res.end(name === 'config.js' ? `window.SHOP = ${JSON.stringify({ api: `${BASE}/api/v1`, key })};` : readFileSync(join(FILES, name)));
});
const listening = (s: Server) => new Promise<Server>((ok) => s.listen(0, () => ok(s)));
const at = (s: Server) => `http://localhost:${(s.address() as AddressInfo).port}`;

test.beforeAll(async () => {
	[site, stranger] = await Promise.all([listening(serve()), listening(serve())]);
	post = await mailCatcher();
});
test.afterAll(async () => { [site, stranger].forEach((s) => s.close()); await post.close(); });

/** The newest link to the website in an email to this address. */
async function linkFor(to: string, what: string) {
	let found = '';
	await expect.poll(() => {
		const m = post.mails.map((x) => x.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))).reverse().find((x) => new RegExp(`^To: .*${to}`, 'mi').test(x) && x.includes(`${what}=`));
		return (found = m?.match(new RegExp(`${at(site)}/\\?${what}=[a-f0-9]{48}`))?.[0] ?? '');
	}, { timeout: 75_000 }).not.toBe('');
	return found;
}
const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); while (![2, 3].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Picks days on the website and puts a tripod in the cart. */
async function fill(p: Page, from: string) {
	await p.getByLabel('Pick up').fill(from);
	await p.getByLabel('Return').fill(plus(from, 1));
	await p.getByRole('button', { name: 'Show what is free' }).click();
	await expect(p.locator('#products li', { hasText: 'Plugin tripod' })).toContainText('free');
	await p.getByRole('button', { name: 'Add Plugin tripod' }).click();
	await expect(p.locator('#cart li')).toContainText('1 × Plugin tripod');
	await expect(p.locator('#total')).toContainText('with tax');
}
async function order(p: Page, name: string, email: string) {
	await p.getByLabel('Name', { exact: true }).fill(name);
	await p.getByLabel('Email', { exact: true }).fill(email);
	await p.getByLabel('Phone', { exact: true }).fill('555 010 0100');
	await p.getByRole('button', { name: 'Place the order' }).click();
}

test('a visitor orders on somebody’s own website and pays here; a customer signs in there', async ({ page, browser }) => {
	test.setTimeout(600_000);
	const errors: string[] = [];
	await ready(page);
	await pluginGear(page);
	await page.goto('/admin/settings/email');
	await page.getByLabel('SMTP', { exact: true }).check();
	await page.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1');
	await page.getByRole('textbox', { name: /^Port/ }).fill(String(post.port));
	await page.getByLabel('Security').selectOption('none');
	await page.getByLabel('From').fill('Harbor Rentals <desk@example.org>');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	for (const n of ['API', 'Pricing and invoices', 'Storefront', 'Stripe payments', 'Customer portal']) await install(page, n);
	await page.goto('/admin/settings/plugins/stripe');
	await page.locator('#plugin-stripe').getByLabel('Secret key', { exact: true }).fill('sk_test_websitestandin1');
	await page.getByRole('button', { name: 'Save Stripe payments settings' }).click();
	await expect(page.getByText('Stripe payments: settings saved.')).toBeVisible();
	await page.goto('/admin/models?q=Plugin%20tripod');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();
	// Orders earlier tests left unpaid no longer count against this computer: only four may wait from one network.
	const waits = page.getByRole('button', { name: /^Keep it without: / });
	for (await page.goto('/admin/p/storefront'); await waits.count(); await page.goto('/admin/p/storefront')) {
		const n = await waits.count();
		await waits.first().evaluate((b: HTMLButtonElement) => b.click());
		await expect(waits).toHaveCount(n - 1);
	}
	const add = await opened(page, 'add');
	if (await add.getByLabel('Gear', { exact: true }).locator('option', { hasText: 'Plugin tripod' }).count()) {
		await add.getByLabel('Gear', { exact: true }).selectOption({ label: 'Plugin tripod' });
		await add.getByRole('button', { name: 'Put it on the shop' }).click();
		await expect(page.getByText(/It’s on the shop\.|Saved\./)).toBeVisible();
	}

	// ---- A website key: a site without https is refused, on its box; then the real one, shown again later. ----
	await page.goto('/admin/p/api/websites');
	const make = page.locator('form#make-site');
	await make.getByLabel('Name').fill('Our website');
	await make.getByLabel('Sites it works on').fill('http://www.example.com');
	await make.getByRole('button', { name: 'Make the website key' }).click();
	await expect(page.locator('form#make-site').getByLabel('Sites it works on')).toHaveAttribute('aria-invalid', 'true');
	await page.locator('form#make-site').getByLabel('Sites it works on').fill(at(site));
	await page.locator('form#make-site').getByRole('button', { name: 'Make the website key' }).click();
	await expect(page.getByText('Made. It may stand in your website’s pages')).toBeVisible();
	await page.goto('/admin/p/api/websites');
	key = /ccs_[a-f0-9]{32}/.exec(await page.locator('main').innerText())![0];

	// ---- Somebody new, on the other site. ----
	const them = await (await browser.newContext()).newPage();
	them.on('pageerror', (e) => errors.push(e.message));
	await them.goto(at(site));
	await expect(them.getByRole('button', { name: 'Add Plugin tripod' })).toBeVisible();
	for (const scheme of ['light', 'dark'] as const) {
		await them.emulateMedia({ colorScheme: scheme });
		await them.setViewportSize({ width: 320, height: 800 });
		await axe(them, `the example website ${scheme}`);
		expect(await them.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
	}
	await them.setViewportSize({ width: 1280, height: 800 });
	const from = day(40);
	await fill(them, from);
	// The cart is still there after a reload.
	await them.reload();
	await expect(them.locator('#cart li')).toContainText('1 × Plugin tripod');
	await order(them, 'Wren Hale', 'wren@example.com');
	await expect(them.locator('#order-words')).toContainText(/^Order \d+\. .*Pay the deposit before/);
	if (process.env.SHOTS_DIR) await them.screenshot({ path: `${process.env.SHOTS_DIR}/shop-website.png`, fullPage: true });
	await them.getByRole('link', { name: 'Pay the deposit' }).click();
	await expect(them).toHaveURL(new RegExp(`^${BASE}/pub/pricing/invoice/[a-f0-9]+$`));
	await expect(them.getByRole('button', { name: /Pay/ }).first()).toBeVisible();

	// ---- The same address again, from another browser: nothing is booked until the emailed link's button is pressed. ----
	const other = await (await browser.newContext()).newPage();
	other.on('pageerror', (e) => errors.push(e.message));
	// The list from before the days were picked comes in after the one for those days: it isn't shown as well.
	const first = /\/shop\/products\?(?!.*from=)/, asked = other.waitForRequest(first), late = other.waitForResponse(first), newer = other.waitForResponse(/\/shop\/products\?.*from=/);
	await other.route(first, async (r) => { await newer; await r.continue(); });
	await other.goto(at(site));
	await asked;
	await other.getByLabel('Pick up').fill(plus(from, 7));
	await other.getByLabel('Return').fill(plus(from, 8));
	await other.getByRole('button', { name: 'Show what is free' }).click();
	await (await late).finished();
	await expect(other.locator('#sign-in')).toBeVisible(); // shown once that list was dealt with
	await expect(other.locator('#products li', { hasText: 'Plugin tripod' })).toHaveCount(1);
	await fill(other, plus(from, 7));
	await order(other, 'Wren Hale', 'wren@example.com');
	await expect(other.locator('#say')).toContainText('We emailed you a link');
	await expect(other.locator('#order')).toBeHidden();
	await other.goto(await linkFor('wren@example.com', 'confirm'));
	await expect(other).toHaveURL(`${at(site)}/`);
	await other.getByRole('button', { name: 'Book it' }).click();
	await expect(other.locator('#say')).not.toHaveText('');
	await expect(other.locator('#order-words'), (await other.locator('#say').textContent()) ?? '').toContainText(/^Order \d+\./);

	// ---- Signed in there: their own rentals. ----
	await other.locator('#sign-in').getByLabel('Your email').fill('wren@example.com');
	await other.getByRole('button', { name: 'Email me a link' }).click();
	await expect(other.locator('#say')).not.toBeEmpty();
	await other.goto(await linkFor('wren@example.com', 'code'));
	await expect(other.locator('#who')).toHaveText('Signed in as Wren Hale');
	await expect(other.locator('#rentals li')).toHaveCount(2);
	await axe(other, 'the example website, signed in');
	await other.getByRole('button', { name: 'Sign out' }).click();
	await expect(other.locator('#rentals li')).toHaveCount(0);
	expect(errors).toEqual([]);

	// ---- A site the key isn't for: the browser lets it read nothing. ----
	await other.goto(at(stranger));
	await expect(other.locator('#say')).toHaveText('We can’t reach the shop right now. Try again in a minute.');
	await expect(other.locator('#products li')).toHaveCount(0);

	// ---- Turned off: the site stops at once. ----
	await page.reload();
	await page.getByRole('button', { name: 'Turn off: Our website' }).or(page.getByRole('button', { name: /Turn off.*Our website/ })).first().click();
	const sure = page.getByRole('dialog').getByRole('button', { name: /Turn off/ });
	if (await sure.count()) await sure.click();
	await expect(page.getByText('Turned off. The website using it is refused from now on.')).toBeVisible();
	await them.goto(at(site));
	await expect(them.locator('#products li')).toHaveCount(0);

	for (const n of ['Customer portal', 'Stripe payments', 'Storefront', 'Pricing and invoices', 'API']) await uninstall(page, n);
});
