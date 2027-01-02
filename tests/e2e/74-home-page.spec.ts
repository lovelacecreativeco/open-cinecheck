// The home page at the main address (opencinecheck.com/docs/settings/home-page): open to anyone, for a school and for a rental house. An
// administrator writes it on Settings → Home page and sees the result; what is wrong is said on its box with nothing
// lost; off, the address opens the staff sign-in. With the Storefront and the Customer portal on, visitors pick dates
// there and reach the gear, the cart and their account at short addresses, without JavaScript too, and the old long
// addresses go on to the short ones.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { axe, install, pluginGear, noEmail, emptyShop, onShop, ready, uninstall } from './helpers';
import { BASE } from '../../playwright.config';

test.describe.configure({ mode: 'serial' });

async function fits(p: Page, url: string, label: string) {
	for (const scheme of ['light', 'dark'] as const) {
		await p.emulateMedia({ colorScheme: scheme });
		await p.setViewportSize({ width: 320, height: 800 });
		await p.goto(url);
		await axe(p, `${label} ${scheme}`);
		expect(await p.evaluate(() => document.documentElement.scrollWidth), label).toBeLessThanOrEqual(320);
	}
	await p.setViewportSize({ width: 1280, height: 800 });
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** The same picture with a note about where it was taken, after its first chunk. */
const NOTE = Buffer.from('tEXtComment\0GPS 33.77N 118.19W');
const TAGGED = Buffer.concat([PNG.subarray(0, 33), Buffer.from([0, 0, 0, NOTE.length - 4]), NOTE, Buffer.from('00000000', 'hex'), PNG.subarray(33)]);

test('anyone sees the home page; an administrator writes it; off, the address opens the staff sign-in', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	// A program without a shop: an earlier file leaves one.
	for (const p of ['Packages', 'Storefront', 'Customer portal']) await uninstall(page, p);
	const out = await (await browser.newContext()).newPage();
	const res = await out.goto('/');
	expect(res?.status()).toBe(200);
	expect(res?.headers()['x-robots-tag']).toBeUndefined();
	await expect(out.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/`);
	await expect(out.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(out.getByRole('heading', { name: 'How it works' })).toBeVisible();
	await expect(out.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await fits(out, '/', 'home page');
	// Staff's way in is at the foot, never where a visitor looks first.
	await expect(out.getByRole('banner').getByRole('link', { name: 'Staff sign-in' })).toHaveCount(0);
	await out.getByRole('contentinfo').getByRole('link', { name: 'Staff sign-in' }).click();
	await expect(out).toHaveURL(/\/admin\/signin/);

	// Today says once, to whoever may change it, that the main address is a home page now.
	await page.goto('/admin');
	await expect(page.getByRole('heading', { name: 'Your main address is a home page' })).toBeVisible();
	await page.getByRole('button', { name: 'Keep it as it is' }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await expect(page.getByRole('heading', { name: 'Your main address is a home page' })).toHaveCount(0);

	// Something wrong: said on its box, and nothing typed is lost.
	await page.goto('/admin/settings');
	await page.getByRole('main').getByRole('link', { name: /^Home page/ }).click();
	await page.getByLabel('Headline').fill('Borrow a camera today');
	await page.getByLabel('Phone').fill('call us');
	const save = page.getByRole('button', { name: 'Save the home page' });
	await save.click();
	await expect(page.getByRole('alert').getByRole('link', { name: /^Phone: / })).toBeVisible();
	await expect(page.getByLabel('Phone')).toHaveAttribute('aria-invalid', 'true');
	await expect(page.getByLabel('Headline')).toHaveValue('Borrow a camera today');
	await expect(page.getByLabel('Phone')).toHaveValue('call us');
	await page.getByLabel('Phone').fill('(555) 010-0199');
	await page.getByRole('textbox', { name: 'Address' }).fill('Room 12\nNorth building');
	await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'counter.png', mimeType: 'image/png', buffer: TAGGED });
	await page.getByLabel('What the photo shows').fill('The counter with the day’s gear');
	await save.click();
	await expect(page.getByText('Saved. See the home page')).toBeVisible();
	await axe(page, 'home page settings');

	// The result, as a visitor and as staff.
	await out.goto('/');
	await expect(out.getByRole('heading', { level: 1, name: 'Borrow a camera today' })).toBeVisible();
	const img = out.getByRole('img', { name: 'The counter with the day’s gear' });
	const pic = await out.request.get((await img.getAttribute('src'))!);
	expect(pic.headers()['content-type']).toBe('image/png');
	// What the camera wrote in it stays here, and it still draws.
	expect((await pic.body()).includes('GPS')).toBe(false);
	await expect.poll(() => img.evaluate((x: HTMLImageElement) => x.naturalWidth)).toBe(1);
	await expect(out.getByText('North building')).toBeVisible();
	await expect(out.getByRole('link', { name: '(555) 010-0199', exact: true })).toHaveAttribute('href', 'tel:5550100199');
	// No email given: the one thing to press at the top is a call.
	await expect(out.getByRole('link', { name: 'Call (555) 010-0199' })).toHaveAttribute('href', 'tel:5550100199');
	await fits(out, '/', 'home page with a photo');
	await page.goto('/');
	await expect(page.getByText(/Visitors don’t see this line/)).toBeVisible();

	// Off, and on again.
	await page.goto('/admin/settings/home');
	await page.getByRole('checkbox', { name: /^Show the home page/ }).uncheck();
	await save.click();
	await expect(page.getByText(/^Saved\. The home page is off/)).toBeVisible();
	await out.goto('/');
	await expect(out).toHaveURL(/\/admin\/signin/);
	expect(await (await out.request.get('/robots.txt')).text()).not.toContain('Allow: /$');
	await page.getByRole('checkbox', { name: /^Show the home page/ }).check();
	await page.getByLabel('Headline').fill('');
	await page.getByRole('textbox', { name: 'Address' }).fill('');
	await page.getByLabel('Phone').fill('');
	await page.getByRole('checkbox', { name: 'Remove this photo' }).check();
	await save.click();
	await expect(page.getByText('Saved. See the home page')).toBeVisible();
	await expect(page.locator('main img')).toHaveCount(0);
	await out.context().close();
});

/** With a photo on the page, both date boxes and their button are on the first screen of an ordinary laptop. */
async function firstScreen(page: Page, browser: Browser) {
	const notice = async (words: string) => {
		await page.goto('/admin/settings/home');
		await page.getByLabel('Notice').fill(words);
		await page.getByRole('button', { name: 'Save the home page' }).click();
		await expect(page.getByText('Saved. See the home page')).toBeVisible();
	};
	const photo = async (set: boolean) => {
		await page.goto('/admin/settings/home');
		if (set) await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'counter.png', mimeType: 'image/png', buffer: PNG });
		else await page.getByRole('checkbox', { name: 'Remove this photo' }).check();
		await page.getByRole('button', { name: 'Save the home page' }).click();
		await expect(page.getByText('Saved. See the home page')).toBeVisible();
		// The box is empty again: nothing looks as if it would upload once more.
		if (set) await expect(page.locator('input[type="file"]')).toHaveValue('');
	};
	await photo(true);
	const p = await (await browser.newContext()).newPage();
	for (const [width, height] of [[1366, 768], [1280, 720], [1440, 900], [1024, 600]]) {
		await p.setViewportSize({ width, height });
		await p.goto('/');
		await expect(p.locator('img.cover')).toBeVisible();
		for (const box of [p.getByLabel('Pick-up date'), p.getByLabel('Return date')]) {
			const b = (await box.boundingBox())!;
			expect(b.y + b.height, `${width}x${height}`).toBeLessThanOrEqual(height);
		}
	}
	// With a notice above everything too, and on the smallest screens: the first box is there, whole.
	await notice('Closed for winter break until January 6. Gear due back that week is due on January 7.');
	for (const [width, height] of [[1024, 600], [390, 844], [320, 568], [640, 360]]) {
		await p.setViewportSize({ width, height });
		await p.goto('/');
		await expect(p.getByText('Closed for winter break')).toBeVisible();
		const b = (await p.getByLabel('Pick-up date').boundingBox())!;
		expect.soft(b.y + b.height, `a notice at ${width}x${height}`).toBeLessThanOrEqual(height);
	}
	await notice('');
	await p.goto('/');
	// A phone: the first box at least.
	await p.setViewportSize({ width: 390, height: 844 });
	const b = (await p.getByLabel('Pick-up date').boundingBox())!;
	expect(b.y + b.height, 'phone').toBeLessThanOrEqual(844);
	// Nothing chosen: the browser says which box, and stays.
	await p.getByRole('button', { name: 'Show what’s free' }).click();
	await expect(p).toHaveURL(`${BASE}/`);
	// With scripts, a return before the pick-up can't be picked.
	await p.getByLabel('Pick-up date').fill('2099-03-04');
	await p.getByLabel('Pick-up date').blur();
	await expect(p.getByLabel('Return date')).toHaveAttribute('min', '2099-03-04');
	// Without them it is said once at the top as a way to the box, and once under the box; the pair stays level.
	await p.goto('/gear?from=2099-03-04&to=2099-03-02');
	const [one, two] = [(await p.getByLabel('Pick-up date').boundingBox())!, (await p.getByLabel('Return date').boundingBox())!];
	expect(one.y === two.y || one.x === two.x).toBe(true);
	await p.context().close();
	await photo(false);
}

/** The first Tuesday at least this many days from now, and the day after it. */
const tuesday = (days: number): [string, string] => {
	const d = new Date(Date.now() + days * 86_400_000);
	while (d.getUTCDay() !== 2) d.setTime(d.getTime() + 86_400_000);
	return [d.toISOString().slice(0, 10), new Date(d.getTime() + 86_400_000).toISOString().slice(0, 10)];
};

/** Dates chosen stay chosen: with scripts, on the first try, and when they were typed before the scripts were there. */
async function datesStay(browser: Browser) {
	const [from, to] = tuesday(40);
	const p = await (await browser.newContext()).newPage();
	for (const path of ['/', '/gear']) {
		await p.goto(path, { waitUntil: 'networkidle' });
		await p.getByLabel('Pick-up date').fill(from);
		await p.getByLabel('Return date').fill(to);
		await expect(p.getByLabel('Return date'), path).toHaveAttribute('min', from);
		await expect(p.getByLabel('Pick-up date'), path).toHaveValue(from);
		await expect(p.getByLabel('Return date'), path).toHaveValue(to);
	}
	await p.route('**/_app/**/*.js', async (route) => { await new Promise((ok) => setTimeout(ok, 1200)); await route.continue(); });
	await p.goto('/', { waitUntil: 'commit' });
	await p.getByLabel('Pick-up date').fill(from);
	await p.getByLabel('Return date').fill(to);
	await expect(p.locator('html')).not.toHaveClass(/\bjs\b/);
	await expect(p.locator('html')).toHaveClass(/\bjs\b/, { timeout: 30_000 });
	await expect(p.getByLabel('Pick-up date')).toHaveValue(from);
	await expect(p.getByLabel('Return date')).toHaveValue(to);
	await p.getByRole('button', { name: 'Show what’s free' }).click();
	await expect(p).toHaveURL(new RegExp(`/gear\\?from=${from}&to=${to}`));
	await p.context().close();
}

/** More than is free: said beside the box, with the dates, the search and the number still there. Added from the list:
 *  still on the list, at that card. */
async function cartAnswers(browser: Browser) {
	const [from, to] = tuesday(40);
	for (const javaScriptEnabled of [true, false]) {
		const p = await (await browser.newContext({ javaScriptEnabled, viewport: { width: 390, height: 844 } })).newPage();
		await p.goto(`/gear?from=${from}&to=${to}&q=tripod`);
		const own = new URL((await p.locator('li.product', { hasText: 'Plugin tripod' }).getByRole('link', { name: 'Plugin tripod' }).getAttribute('href'))!, BASE).pathname;
		for (const path of [`/gear?from=${from}&to=${to}&q=tripod`, `${own}?from=${from}&to=${to}`]) {
			await p.goto(path);
			await p.getByLabel('How many of Plugin tripod').fill('99');
			await p.getByRole('button', { name: 'Add to cart: Plugin tripod' }).click();
			const said = p.getByRole('alert').filter({ hasText: /Only (\d+ of Plugin tripod are|1 Plugin tripod is) free for these dates\./ });
			await expect(said, path).toBeVisible();
			await expect(said, path).toBeInViewport();
			await expect(p.getByLabel('How many of Plugin tripod'), path).toHaveValue('99');
			expect(new URL(p.url()).searchParams.get('from'), path).toBe(from);
			await expect(p.getByLabel('Pick-up date')).toHaveValue(from);
		}
		await p.goto(`/gear?from=${from}&to=${to}&q=tripod`);
		await p.getByRole('button', { name: 'Add to cart: Plugin tripod' }).click();
		const card = p.locator('li.product', { hasText: 'Plugin tripod' });
		const drawer = p.getByRole('dialog', { name: 'Cart' });
		if (javaScriptEnabled) {
			await expect(drawer.getByText('Added Plugin tripod to your cart.')).toBeFocused();
			await expect(drawer.getByRole('heading', { name: 'Plugin tripod' })).toBeVisible();
			await drawer.getByRole('button', { name: 'Keep browsing' }).click();
			await expect(drawer).toHaveCount(0);
		} else await expect(card.getByText('Added. You have 1 in your cart.')).toBeInViewport();
		expect(Object.fromEntries(new URL(p.url()).searchParams)).toMatchObject({ from, to, q: 'tripod' });
		expect(new URL(p.url()).pathname).toBe('/gear');
		await expect(p.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: /^Cart/ })).toContainText('1');
		if (javaScriptEnabled) await p.goto('/cart');
		else await card.getByRole('link', { name: 'See your cart' }).click();
		await expect(p).toHaveURL(/\/cart$/);
		await expect(p.getByRole('heading', { name: 'Plugin tripod' })).toBeVisible();
		await p.context().close();
	}
}

test('with the shop and customer accounts on, a visitor without JavaScript goes from dates to the cart', async ({ page, browser }) => {
	await ready(page);
	await pluginGear(page);
	await noEmail(page);
	for (const p of ['Pricing and invoices', 'Storefront', 'Customer portal']) await install(page, p);
	await emptyShop(page);
	// A day rate: gear without one says to ask, and has no button.
	await page.goto('/admin/models?q=Plugin%20tripod');
	await page.getByRole('link', { name: 'Plugin tripod' }).first().click();
	await page.waitForURL(/\/models\/\d+/);
	await page.getByLabel('Day rate (USD)').fill('12.50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$12.50').first()).toBeVisible();
	await onShop(page, 'Plugin tripod');
	await datesStay(browser);
	await cartAnswers(browser);
	await firstScreen(page, browser);
	const v = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
	await v.goto('/');
	const menu = v.getByRole('navigation', { name: 'Site' });
	for (const name of ['Gear', 'Cart']) await expect(menu.getByRole('link', { name, exact: true })).toBeVisible();
	// Customers sign in by an emailed link: with no email set up nothing offers it (27-portal.spec.ts has it on).
	await expect(menu.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0);
	await expect(menu.getByRole('link', { name: 'Staff sign-in' })).toHaveCount(0);
	await expect(v.getByRole('contentinfo').getByRole('link', { name: 'Staff sign-in' })).toBeVisible();
	const [from, to] = tuesday(40);
	await v.getByLabel('Pick-up date').fill(from);
	await v.getByLabel('Return date').fill(to);
	await v.getByRole('button', { name: 'Show what’s free' }).click();
	await expect(v).toHaveURL(new RegExp(`/gear\\?from=${from}&to=${to}`));
	// The dates go along, whichever way round.
	await expect(menu.getByRole('link', { name: 'Gear', exact: true })).toHaveAttribute('href', `/gear?from=${from}&to=${to}`);
	await v.locator('a.brand').click();
	await expect(v.getByLabel('Pick-up date')).toHaveValue(from);
	await expect(v.getByLabel('Return date')).toHaveValue(to);
	await v.getByRole('button', { name: 'Show what’s free' }).click();
	const card = v.locator('li.product', { hasText: 'Plugin tripod' });
	await card.getByRole('button', { name: /^Add to cart/ }).click();
	await card.getByRole('link', { name: 'See your cart' }).click();
	await expect(v).toHaveURL(/\/cart/);
	await expect(menu.getByRole('link', { name: /^Cart/ })).toContainText('1');
	await expect(menu.getByRole('link', { name: /^Cart/ })).toHaveAttribute('aria-current', 'page');
	// The cart is still counted on the home page, and the name on top leads there.
	await v.locator('a.brand').click();
	await expect(v).toHaveURL(`${BASE}/`);
	await expect(menu.getByRole('link', { name: /^Cart/ })).toContainText('1');
	// Addresses from before go on to the short ones, with their question.
	for (const [old, now] of [['/pub/storefront/shop?q=tripod', '/gear?q=tripod'], ['/pub/storefront/shop/about', '/about'], ['/pub/storefront/cart', '/cart'], ['/pub/portal/signin', '/account/signin'], ['/pub/portal/me/invoices', '/account/invoices']]) {
		const r = await v.request.get(old, { maxRedirects: 0 });
		expect([301, 303], old).toContain(r.status());
		expect(r.headers().location, old).toBe(now);
	}
	// A page about one customer is never kept or indexed at its short address either.
	const private_ = await v.request.get('/account/signin');
	expect(private_.headers()['cache-control']).toBe('no-store');
	expect(private_.headers()['x-robots-tag']).toBe('noindex');
	await v.context().close();
	const seen = await (await browser.newContext()).newPage();
	await fits(seen, '/', 'home page with the shop');
	await fits(seen, '/gear', 'gear list');
	await seen.context().close();
	for (const p of ['Customer portal', 'Storefront', 'Pricing and invoices']) await uninstall(page, p);
	// Off, its address says so and the home page drops its part.
	expect((await page.request.get('/gear')).status()).toBe(503);
	expect(await (await page.request.get('/')).text()).not.toContain('When do you need it?');
});
