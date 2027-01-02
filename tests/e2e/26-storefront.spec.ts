// The Storefront in a browser: staff install Pricing and the Storefront, set a day rate, list a model with a picture,
// add a founder and a location. Then a customer, signed out: the shop is indexable (no noindex, a canonical link,
// structured data that parses), they pick dates, see how many are free, add to the cart, check out with the damage
// waiver using the keyboard only (Tab through, Enter to send, an error summary first), land on the confirmation with
// the total and the deposit, and reach the Pay button and Pricing's pay page by keyboard. Staff see the booking.
// Every customer page is checked with axe, light and dark, at 320 px. What it installed is uninstalled at the end.
import { test, expect, type Page } from '@playwright/test';
import { axe, install, pluginGear, emptyShop, onShop, opened, ready, unfolded, uninstall } from './helpers';
import { BASE } from '../../playwright.config';

async function looks(page: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > 322 || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0)).slice(-6).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
		expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label}: ${wide.join(', ')}`).toBeLessThanOrEqual(321);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/shop-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto(url);
}

/** A weekday at least `ahead` days out (so the default 9 to 5 hours, if Opening hours is on, take it). */
function weekday(ahead: number): string {
	for (let i = ahead; i < ahead + 7; i++) {
		const d = new Date(Date.now() + i * 86_400_000);
		if (d.getUTCDay() >= 1 && d.getUTCDay() <= 3) return d.toISOString().slice(0, 10);
	}
	throw new Error('no weekday');
}
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// A real 1 × 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Tab (forward) until the focused element matches, at most 80 presses: a keyboard user's way there. */
async function tabTo(page: Page, test: (el: { id: string; text: string; tag: string }) => boolean, what: string) {
	for (let i = 0; i < 80; i++) {
		await page.keyboard.press('Tab');
		const el = await page.evaluate(() => ({ id: document.activeElement?.id ?? '', text: (document.activeElement as HTMLElement | null)?.innerText ?? '', tag: document.activeElement?.tagName ?? '' }));
		if (test(el)) return;
	}
	throw new Error(`Never reached ${what} with Tab`);
}

/** Pricing's damage waiver percent (the one the shop charges), typed in its settings. */
async function waiverPct(page: Page, pct: string) {
	await page.goto('/admin/settings/plugins/pricing');
	const box = page.locator('#ps-pricing-waiver_pct');
	await box.fill(pct);
	const save = page.getByRole('button', { name: 'Save Pricing and invoices settings' });
	await save.click();
	await expect(save).toBeEnabled();
}

test('a customer finds the shop, books with a deposit and reaches the pay page, by keyboard', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await pluginGear(page);
	await install(page, 'Pricing and invoices');
	await install(page, 'Storefront');
	// A way to pay online: without one, or email, staff say yes to each order before anything is held.
	await install(page, 'Stripe payments');
	await page.goto('/admin/settings/plugins/stripe');
	await page.locator('#plugin-stripe').getByLabel('Secret key', { exact: true }).fill('sk_test_shopstandin1');
	await page.getByRole('button', { name: 'Save Stripe payments settings' }).click();
	await expect(page.getByText('Stripe payments: settings saved.')).toBeVisible();
	// One damage waiver: the Storefront has no box of its own; it charges Pricing's.
	await page.goto('/admin/settings/plugins/storefront');
	await expect(page.locator('#ps-storefront-waiver_pct')).toHaveCount(0);
	await waiverPct(page, '10');

	// A day rate on the tripod.
	await page.goto('/admin/models?q=Plugin%20tripod');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();

	// The shop's settings.
	await page.goto('/admin/settings/plugins/storefront');
	const card = page.locator('#plugin-storefront');
	await card.getByLabel('Company name on the shop').fill('Harbor Light Rentals');
	await card.getByLabel('Tagline').fill('Camera support rentals in Bayview');
	await card.getByLabel('About the company').fill('We rent tripods and camera support to local crews.\n\nFounded by two camera assistants.');
	await card.getByLabel('How customers reach you').fill('hello@harborlight.example');
	await card.getByRole('button', { name: 'Save Storefront settings' }).click();
	await expect(page.getByText('Storefront: settings saved.')).toBeVisible();

	// Gear is on the shop by itself. With all of it taken off nobody outside sees the shop, and the staff page says so.
	await page.goto('/gear');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await emptyShop(page);
	const early = await (await browser.newContext()).newPage();
	for (const u of ['/gear', '/about', '/cart']) {
		expect((await early.goto(u))?.status(), u).toBe(404);
		await expect(early.getByText('This shop isn’t open yet.')).toBeVisible();
		await expect(early.getByText('Harbor Light Rentals')).toHaveCount(0);
	}
	expect(await (await early.request.get('/sitemap.xml')).text()).not.toContain('/gear');
	await early.context().close();
	await page.goto('/admin/p/storefront');
	await expect(page.getByText('The shop isn’t public yet')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Open the shop' })).toHaveCount(0);

	// List the tripod with a picture, add a founder and a location.
	await page.goto('/admin/p/storefront');
	await onShop(page, 'Plugin tripod', 'A sturdy fluid-head tripod for cameras up to 8 kg. Comes with a quick-release plate.');
	const picture = await unfolded(page, 'Use another one on the shop');
	await picture.getByLabel(/^Picture/).setInputFiles({ name: 'tripod.png', mimeType: 'image/png', buffer: PNG });
	// A picture with no description is refused, on its box.
	await picture.getByRole('button', { name: 'Save' }).click();
	await expect(picture.getByLabel('What the picture shows')).toHaveAttribute('aria-invalid', 'true');
	await picture.getByLabel(/^Picture/).setInputFiles({ name: 'tripod.png', mimeType: 'image/png', buffer: PNG });
	await picture.getByLabel('What the picture shows').fill('Black tripod with a fluid head, legs spread');
	await picture.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('img', { name: 'Black tripod with a fluid head, legs spread' }).first()).toBeVisible();
	await page.goto('/admin/p/storefront');
	await expect(page.getByText('The shop isn’t public yet')).toHaveCount(0);
	const person = await opened(page, 'person');
	await person.getByLabel('Name', { exact: true }).fill('Jordan Avery');
	await person.getByLabel('Role').fill('Co-founder');
	await person.getByLabel('Shown as').selectOption('founder');
	await person.getByLabel('A few words about them').fill('Ten years on set as a camera assistant.');
	await person.getByRole('button', { name: 'Add them' }).click();
	await expect(page.getByText('Added Jordan Avery.')).toBeVisible();
	const place = await opened(page, 'place');
	await place.getByLabel(/^Name/).fill('Harbor');
	await place.getByLabel('Street address').fill('12 Pier Road');
	await place.getByLabel('City').fill('Bayview');
	await place.getByLabel('State or region').fill('CA');
	await place.getByLabel('ZIP or postal code').fill('90000');
	await place.getByLabel('Phone').fill('555 010 0142');
	await place.getByLabel('Latitude').fill('33.7701');
	await place.getByLabel('Longitude').fill('-118.1937');
	await place.getByRole('button', { name: 'Add the location' }).click();
	await expect(page.getByText('Location added.')).toBeVisible();

	// ---- Signed out: a customer. ----
	const shopper = await (await browser.newContext()).newPage();
	const res = await shopper.goto('/gear');
	expect(res?.status()).toBe(200);
	expect(res?.headers()['x-robots-tag']).toBeUndefined();
	await expect(shopper.locator('meta[name="robots"]')).toHaveCount(0);
	await expect(shopper.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/gear`);
	await expect(shopper.locator('meta[name="description"]')).toHaveAttribute('content', /tripod/);
	await expect(shopper.getByRole('heading', { level: 1, name: 'Gear', exact: true })).toBeVisible();
	const homeLd = await shopper.locator('script[type="application/ld+json"]').allTextContents();
	expect(homeLd.map((t) => JSON.parse(t)['@type'])).toEqual(['Organization', 'ItemList']);
	expect(JSON.parse(homeLd[0]).founder[0].name).toBe('Jordan Avery');
	await looks(shopper, '/gear', 'shop home');

	// Dates: the browser stops a return before the pick-up; sent anyway (no scripts), it is said in words on the boxes,
	// with a summary linking to them.
	const from = weekday(20), to = plus(from, 2);
	await shopper.getByLabel('Pick-up date').fill(to);
	await shopper.getByLabel('Return date').fill(from);
	await shopper.getByRole('button', { name: 'Show what’s free' }).click();
	expect(await shopper.getByLabel('Return date').evaluate((x: HTMLInputElement) => x.validity.rangeUnderflow)).toBe(true);
	expect(shopper.url()).not.toContain('from=');
	await shopper.goto(`/gear?from=${to}&to=${from}`);
	await expect(shopper.getByRole('alert').getByRole('link', { name: 'Return date: see the note under it' })).toBeVisible();
	await expect(shopper.getByText(/^The return date is before/)).toHaveCount(1);
	await expect(shopper.getByLabel('Return date')).toHaveAttribute('aria-invalid', 'true');
	await shopper.getByLabel('Pick-up date').fill(from);
	await shopper.getByLabel('Return date').fill(to);
	await shopper.getByRole('button', { name: 'Show what’s free' }).click();
	await expect(shopper.getByText(/Showing what’s free from/)).toBeFocused();
	await expect(shopper.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/gear`);
	const tripod = shopper.locator('li.product', { hasText: 'Plugin tripod' });
	await expect(tripod.getByText(/^\s*✓?\s*\d+ free for these dates/)).toBeVisible();
	await expect(tripod.getByText('$12.50 a day')).toBeVisible();
	await looks(shopper, shopper.url(), 'shop with dates');

	// The product page: its own structured data, with the day rate as the offer.
	await tripod.getByRole('link', { name: 'Plugin tripod' }).click();
	await expect(shopper).toHaveURL(/\/gear\/m\d+-plugin-tripod/);
	const productLd = JSON.parse((await shopper.locator('script[type="application/ld+json"]').first().textContent())!);
	expect(productLd).toMatchObject({ '@type': 'Product', name: 'Plugin tripod', offers: { price: '12.50', priceCurrency: 'USD' } });
	await expect(shopper.getByRole('img', { name: 'Black tripod with a fluid head, legs spread' })).toBeVisible();
	const img = await shopper.request.get((await shopper.getByRole('img', { name: /Black tripod/ }).getAttribute('src'))!);
	expect(img.headers()['content-type']).toBe('image/png');
	expect(img.headers()['cache-control']).toContain('immutable');
	await looks(shopper, shopper.url(), 'product');
	await shopper.getByLabel(/^How many/).fill('1');
	await shopper.getByRole('button', { name: 'Add to cart: Plugin tripod' }).click();
	// The cart slides in over the page somebody is on, and Esc puts it away.
	const drawer = shopper.getByRole('dialog', { name: 'Cart' });
	await expect(drawer.getByText('Added Plugin tripod to your cart.')).toBeFocused();
	await expect(shopper).toHaveURL(/\/gear\/m\d+-plugin-tripod/);
	await axe(shopper, 'cart drawer');
	await shopper.keyboard.press('Escape');
	await expect(drawer).toHaveCount(0);

	// About and locations.
	await looks(shopper, '/about', 'about');
	await expect(shopper.getByRole('heading', { name: 'Jordan Avery' })).toBeVisible();
	await looks(shopper, '/locations', 'locations');
	const lb = (await shopper.locator('script[type="application/ld+json"]').allTextContents()).map((t) => JSON.parse(t));
	expect(lb[0]).toMatchObject({ '@type': 'LocalBusiness', name: 'Harbor Light Rentals, Harbor', telephone: '555 010 0142', address: { streetAddress: '12 Pier Road', addressLocality: 'Bayview' }, geo: { latitude: 33.7701 } });
	await expect(shopper.getByRole('link', { name: '555 010 0142' })).toHaveAttribute('href', 'tel:5550100142');

	// The cart: what is free, the total broken down.
	await looks(shopper, '/cart', 'cart');
	await expect(shopper.locator('main table.money')).toContainText('Total');
	await expect(shopper.locator('main table.money')).toContainText('Deposit due when you book (25%)');
	await shopper.getByRole('link', { name: 'Continue to checkout' }).click();
	await expect(shopper).toHaveURL(/\/cart\/checkout$/);
	await looks(shopper, shopper.url(), 'checkout');
	const compare = shopper.locator('table.compare');
	await expect(compare).toContainText('Damage waiver');
	await expect(compare).toContainText('Deposit due now (25%)');
	await expect(compare).toContainText('Balance later');
	const totalWithWaiver = (await compare.locator('tr', { hasText: /^Total/ }).locator('td').first().innerText()).trim();
	const depositWithWaiver = (await compare.locator('tr', { hasText: 'Deposit due now' }).locator('td').first().innerText()).trim();

	// Keyboard only: Tab to the name, type, Enter sends it with the email missing: the summary takes focus and links it.
	await shopper.locator('body').focus();
	await tabTo(shopper, (e) => e.id === 'name', 'the name box');
	await shopper.keyboard.type('Rena Cole');
	await shopper.keyboard.press('Enter');
	await expect(shopper.getByRole('alert').filter({ hasText: 'to fix' })).toBeFocused();
	await expect(shopper.getByRole('link', { name: /^Email address: Enter your email/ })).toBeVisible();
	await expect(shopper.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true');
	await expect(shopper.getByLabel('Your name')).toHaveValue('Rena Cole');
	await axe(shopper, 'checkout with errors');
	// From the summary, Tab to the email box, type, and on through the optional boxes to the waiver; Enter sends.
	await tabTo(shopper, (e) => e.id === 'email', 'the email box');
	await shopper.keyboard.type('rena@example.com');
	await tabTo(shopper, (e) => e.id === 'company', 'the company box');
	await shopper.keyboard.type('Tideline Films');
	await tabTo(shopper, (e) => e.id === 'ins-waiver', 'the waiver choice');
	await expect(shopper.locator('#ins-waiver')).toBeChecked();
	await expect(shopper.locator('#ins-waiver')).toBeFocused();
	await shopper.keyboard.press('Shift+Tab');
	await expect(shopper.locator('#company')).toBeFocused();
	await shopper.keyboard.press('Enter');

	// The confirmation: the total and the deposit as the checkout said, then the Pay button by keyboard.
	await expect(shopper).toHaveURL(/\/pub\/storefront\/order\/[a-f0-9]{48}$/);
	await expect(shopper.getByRole('heading', { level: 1, name: /^Thanks: booking \d+ is held for you$/ })).toBeVisible();
	await expect(shopper.getByRole('status')).toBeFocused();
	const money = shopper.locator('table.money');
	await expect(money.locator('tr', { hasText: /^Total/ })).toContainText(totalWithWaiver);
	await expect(money.locator('tr', { hasText: 'Deposit due now' })).toContainText(depositWithWaiver);
	await expect(money).toContainText('Damage waiver');
	const orderUrl = shopper.url();
	const order = await shopper.request.get(orderUrl);
	expect(order.headers()['x-robots-tag']).toBe('noindex');
	expect(orderUrl).not.toMatch(/rena|cole|example/i);
	await looks(shopper, orderUrl, 'confirmation');
	await shopper.locator('body').focus();
	await tabTo(shopper, (e) => e.tag === 'A' && /^Pay the \$[\d.,]+ deposit$/.test(e.text.trim()), 'the Pay button');
	await shopper.keyboard.press('Enter');
	await expect(shopper).toHaveURL(/\/pub\/pricing\/invoice\/[a-f0-9]+$/);
	await expect(shopper.getByText(depositWithWaiver).first()).toBeVisible();
	await looks(shopper, shopper.url(), 'invoice pay page');

	// Search engines: the sitemap lists the pages and the product; robots lets them in and nothing else.
	const sitemap = await (await shopper.request.get('/sitemap.xml')).text();
	for (const p of ['/<', '/gear<', '/about<', '/locations<', '/gear/m']) expect(sitemap).toContain(`${BASE}${p}`);
	const robots = await (await shopper.request.get('/robots.txt')).text();
	expect(robots).toContain('Allow: /gear\n');
	expect(robots).toContain('Disallow: /');
	expect(robots).toContain(`Sitemap: ${BASE}/sitemap.xml`);

	// Staff see the order and its booking.
	await page.goto('/admin/p/storefront');
	const row = page.locator('tr', { hasText: 'Rena Cole' });
	await expect(row).toContainText('Waiting for the deposit until');
	await row.getByRole('button', { name: /^Keep it without/ }).click();
	await expect(page.getByText(/Booking \d+ stays, paid or not\./)).toBeVisible();
	await expect(row).toContainText('Confirmed');
	await row.getByRole('link').first().click();
	await expect(page).toHaveURL(/\/bookings\/\d+/);
	await expect(page.getByText('Rena Cole').first()).toBeVisible();
	await expect(page.getByText('Plugin tripod').first()).toBeVisible();

	// Cancel it so later files find the tripod free, then uninstall what this file installed.
	page.once('dialog', (d) => d.accept());
	const cancel = page.getByRole('button', { name: /^Cancel (the )?(booking|checkout|reservation)/i }).first();
	if (await cancel.count()) {
		await cancel.click();
		const sure = page.getByRole('button', { name: /^(Yes, )?cancel/i });
		if (await sure.count()) await sure.first().click();
	}
	// With opening hours, days the shop is closed are refused at the dates, with the next day to use, and nothing is offered.
	await install(page, 'Opening hours and closures');
	const sat = plus(weekday(20), (6 - new Date(`${weekday(20)}T12:00:00Z`).getUTCDay() + 7) % 7);
	await shopper.goto(`/gear?from=${sat}&to=${plus(sat, 1)}`);
	await expect(shopper.locator('#from-error')).toHaveText(/^We’re closed on Saturdays, so the pick-up can’t be then\. The next day you can pick up is Mon, /);
	await expect(shopper.locator('#to-error')).toHaveText(/^We’re closed on Sundays, so the return can’t be then\. Use Mon, /);
	await expect(shopper.getByText(/free for these dates/)).toHaveCount(0);
	await axe(shopper, 'shop closed those days');
	await uninstall(page, 'Opening hours and closures');
	// The nearest dates, where the calendar is fullest, answer too, and so does the server after them.
	const soon = plus(new Date().toISOString().slice(0, 10), 1);
	for (const path of ['/gear', '/packages', '/gear']) expect((await shopper.request.get(`${path}?from=${soon}&to=${plus(soon, 1)}`, { timeout: 10_000 })).ok()).toBe(true);
	expect((await shopper.request.get('/healthz', { timeout: 5_000 })).status()).toBe(200);

	await waiverPct(page, '0');
	await uninstall(page, 'Storefront');
	await uninstall(page, 'Stripe payments');
	await uninstall(page, 'Pricing and invoices');
	expect((await shopper.goto('/gear'))?.status()).toBe(503);
});
