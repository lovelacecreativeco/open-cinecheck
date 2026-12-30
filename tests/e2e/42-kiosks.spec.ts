// Kiosks in a browser: staff install Pricing, the Storefront and Kiosks, price and list a lens, make a kiosk with two
// choices (Rent gear and Find my booking) and lock the screen to it. A walk-in customer then rents at the start screen:
// dates, gear, the invoice, their details, booked, "Pay at the counter", Done back to the start; finds the booking by
// number and email. Every kiosk page is checked with axe, light and dark, at 320 px. Staff unlock with the password,
// see the order marked Kiosk, and uninstall what this file installed.
import { test, expect, type Page } from '@playwright/test';
import { ADMIN, axe, install, opened, ready, signIn, uninstall } from './helpers';

const GEAR = 'Kiosk lens';
test.use({ actionTimeout: 15_000 });

async function looks(page: Page, label: string) {
	const url = page.url();
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(url);
		await axe(page, `${label} ${scheme}`);
		const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > 322).slice(-6).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
		expect(await page.evaluate(() => document.documentElement.scrollWidth), `${label}: ${wide.join(', ')}`).toBeLessThanOrEqual(321);
		if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/kiosk-${label.replace(/\W+/g, '-')}-320-${scheme}.png`, fullPage: true });
	}
	await page.emulateMedia({ colorScheme: 'light' });
	if (process.env.SHOTS_DIR) {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(url);
		await page.screenshot({ path: `${process.env.SHOTS_DIR}/kiosk-${label.replace(/\W+/g, '-')}-390.png` });
		await page.screenshot({ path: `${process.env.SHOTS_DIR}/kiosk-${label.replace(/\W+/g, '-')}-390-full.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto(url);
}

/** A Monday to Wednesday at least `ahead` days out (inside default opening hours, if those are on). */
function weekday(ahead: number): string {
	for (let i = ahead; i < ahead + 7; i++) {
		const d = new Date(Date.now() + i * 86_400_000);
		if (d.getUTCDay() >= 1 && d.getUTCDay() <= 3) return d.toISOString().slice(0, 10);
	}
	throw new Error('no weekday');
}
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test('a locked kiosk: a start screen of two choices, a rental to “Pay at the counter”, and Find my booking', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await ready(page);
	await page.goto('/admin/import');
	await page.locator('#csv').fill(`name,category,quantity\n${GEAR},Lenses,2\n`);
	await page.getByRole('button', { name: 'Check it' }).click();
	await page.getByRole('button', { name: /^Import \d+ items?$/ }).click();
	await expect(page.getByText('Imported.', { exact: true })).toBeVisible();
	await install(page, 'Pricing and invoices');
	await install(page, 'Storefront');
	await install(page, 'Kiosks');
	// With a way to pay online on, the kiosk offers that instead of the counter.
	await uninstall(page, 'Stripe payments');

	// A day rate, and the lens on the shop. (Rent gear waiting while nothing has a day rate is in the unit tests:
	// earlier files here leave priced gear on the shop.)
	await page.goto(`/admin/models?q=${encodeURIComponent(GEAR)}`);
	await page.getByRole('link', { name: GEAR }).first().click();
	await page.getByLabel('Day rate (USD)').fill('20');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('$20.00').first()).toBeVisible();
	await page.goto('/admin/p/storefront');
	await (await opened(page, 'add')).getByLabel('Gear', { exact: true }).selectOption({ label: GEAR });
	await page.locator('form#add').getByRole('button', { name: 'Put it on the shop' }).click();
	await expect(page.getByText('It’s on the shop.')).toBeVisible();

	// A kiosk with two choices.
	await page.goto('/admin/p/kiosks');
	await page.locator('form#add').getByLabel('Name').fill('Front counter');
	await page.getByRole('button', { name: 'Add the kiosk' }).click();
	await expect(page).toHaveURL(/\/p\/kiosks\/setup\?k=\d+/);
	const k = new URL(page.url()).searchParams.get('k');
	await expect(page.getByText('This kiosk offers nothing yet')).toBeVisible();
	await expect(page.getByRole('table', { name: 'Not available yet' })).toBeVisible();
	await page.getByRole('group', { name: /^Rent gear/ }).getByLabel('Show on this kiosk').check();
	await page.getByRole('group', { name: /^Find my booking/ }).getByLabel('Show on this kiosk').check();
	await page.getByRole('button', { name: 'Save the choices' }).click();
	await expect(page.getByText('Saved. The start screen shows 2 choices.')).toBeVisible();
	await axe(page, 'kiosk setup');

	// Open it on the device and lock it.
	await page.goto(`/admin/p/kiosks/open?k=${k}`);
	// Asked of the customer, the kiosk's name small; each button with a short line to the customer.
	await expect(page.getByRole('heading', { name: 'What would you like to do?' })).toBeVisible();
	await expect(page.getByText('Front counter', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Rent gear/ })).toHaveAccessibleDescription('Pick your dates, choose gear, see the price and book.');
	await expect(page.getByText('Customers pick their dates')).toHaveCount(0);
	await page.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/p/kiosks/open\\?k=${k}`));
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	// No links out on a locked screen; the unlock link is a whole 44 px target.
	await expect(page.locator('.site-footer a[href^="http"]')).toHaveCount(0);
	expect((await page.getByRole('link', { name: 'Staff: unlock this screen' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
	// One top row on every kiosk page, the name on the left: the signed-out page's centered logo row is gone.
	await expect(page.locator('.kiosk-top')).toHaveCount(1);
	await expect(page.locator('.shell > .side')).toBeHidden();
	// On a tablet the choices sit in the middle of the screen in big cards, not in its top third.
	await page.setViewportSize({ width: 768, height: 1024 });
	const choice = (await page.getByRole('button', { name: /^Rent gear/ }).boundingBox())!;
	expect(choice.y).toBeGreaterThan(1024 * 0.3);
	expect(choice.height).toBeGreaterThanOrEqual(150);
	await page.setViewportSize({ width: 1280, height: 800 });
	await looks(page, 'start screen');
	// Staff pages lead back to the start screen while it is locked.
	for (const away of ['/admin/settings', '/admin/p/storefront', `/admin/p/kiosks/setup?k=${k}`]) {
		await page.goto(away);
		await expect(page).toHaveURL(new RegExp(`/admin/p/kiosks/open\\?k=${k}$`));
	}
	// A locked screen can't move its own lock to another kiosk page: only unlocking frees it.
	const relock = await page.evaluate(async () => (await fetch('/admin/kiosk?/lock', { method: 'POST', headers: { 'x-sveltekit-action': 'true' }, body: new URLSearchParams({ page: '/admin/p/storefront/kiosk' }) })).json());
	expect(relock).toMatchObject({ type: 'failure', status: 403 });
	await page.goto('/admin/settings');
	await expect(page).toHaveURL(new RegExp(`/admin/p/kiosks/open\\?k=${k}$`));

	// ---- A walk-in customer rents. ----
	await page.getByRole('button', { name: /^Rent gear/ }).click();
	await expect(page.getByRole('heading', { name: /^Rent gear from/ })).toBeVisible();
	// One top row: the shop's name and Start over, nothing else above the steps.
	await expect(page.getByRole('button', { name: 'Start over' })).toHaveCount(1);
	await expect(page.getByRole('link', { name: 'Start over' })).toHaveCount(0);
	await expect(page.locator('.kiosk-top').getByRole('button', { name: 'Start over' })).toBeVisible();
	await expect(page.locator('.shell > .side')).toBeHidden();
	await looks(page, 'rent dates');
	const from = weekday(4), to = plus(from, 1);
	await page.getByLabel('Pick-up date').fill(from);
	await page.getByLabel('Return date').fill(to);
	await page.getByRole('button', { name: 'Next: choose your gear' }).click();
	await expect(page.getByRole('heading', { name: 'Choose your gear' })).toBeVisible();
	await expect(page.getByText('$20.00 a day')).toBeVisible();
	await looks(page, 'rent gear');
	// A link on a touch screen is a whole finger's target.
	expect((await page.getByRole('link', { name: 'Change dates' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
	// More than is free: the form posts and the page answers in its own words, not the browser's.
	await page.getByLabel(`How many of ${GEAR}`).fill('9');
	// The kiosk's answer is a fresh page: hold its script back, type before it runs, and what was typed stays when it
	// does (a slow screen never puts the refused number back).
	await page.route('**/_app/immutable/**', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue().catch(() => {}); });
	await page.getByRole('button', { name: `Add ${GEAR} to my list` }).click();
	await expect(page.getByText(/^Enter \d+ or fewer\.$/)).toBeVisible();
	await page.getByLabel(`How many of ${GEAR}`).fill('1');
	await page.waitForFunction(() => document.documentElement.classList.contains('js'), null, { timeout: 20_000 });
	await page.waitForTimeout(500);
	await page.unroute('**/_app/immutable/**');
	await expect(page.getByLabel(`How many of ${GEAR}`)).toHaveValue('1');
	await expect(page.getByRole('alert').filter({ hasText: new RegExp(`Only \\d+ (of )?${GEAR} (is|are) free for these dates\\.`) })).toBeVisible();
	await expect(page.getByText(/^Enter \d+ or fewer\.$/)).toBeVisible();
	await page.getByLabel(`How many of ${GEAR}`).fill('1');
	await page.getByRole('button', { name: `Add ${GEAR} to my list` }).click();
	// Back on that card, with a bar stuck to the bottom: the list's count and Next.
	await expect(page).toHaveURL(/#item-m\d+$/);
	await expect(page.getByText(`Added ${GEAR} to your list.`)).toBeVisible();
	await expect(page.getByRole('link', { name: 'Your list (1)' })).toBeVisible();
	await looks(page, 'rent gear added');
	await page.setViewportSize({ width: 390, height: 700 });
	await page.evaluate(() => window.scrollTo(0, 0));
	const bar = await page.getByRole('link', { name: 'Next: see your invoice' }).boundingBox();
	expect(bar!.y + bar!.height).toBeLessThanOrEqual(700);
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.getByRole('link', { name: 'Next: see your invoice' }).click();
	await expect(page.getByRole('heading', { name: 'Your invoice' })).toBeVisible();
	await expect(page.getByRole('row', { name: /^Total/ })).toBeVisible();
	// On a phone no money figure breaks across lines.
	await page.setViewportSize({ width: 320, height: 800 });
	for (const cell of await page.locator('.line-amount, .money td').all()) {
		const lines = await cell.evaluate((e) => {
			const r = document.createRange();
			r.selectNodeContents(e);
			return new Set([...r.getClientRects()].filter((x) => x.width > 2 && x.height > 2).map((x) => Math.round(x.bottom))).size;
		});
		expect(lines, await cell.innerText()).toBeLessThanOrEqual(1);
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	await looks(page, 'rent invoice');
	await page.getByRole('link', { name: 'Next: your details' }).click();
	await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
	await looks(page, 'rent details');
	// The email box promises the invoice by email only when email is set up.
	const emailOn = (await page.getByText('Your booking and the invoice go here.').count()) > 0;
	if (!emailOn) await expect(page.getByText('With your booking number, it finds your booking here later.')).toBeVisible();
	// Missing details: an error summary first.
	await page.getByRole('button', { name: 'Book now' }).click();
	await expect(page.getByRole('heading', { name: /things? to fix/ })).toBeVisible();
	await page.getByLabel('Your name').fill('Walk In');
	await page.getByLabel('Email address').fill('walk.in@example.com');
	await page.getByLabel(/^Phone/).fill('555 010 0177');
	await page.getByLabel(/damage waiver/i).check();
	await page.getByRole('button', { name: 'Book now' }).click();
	await expect(page.getByRole('heading', { name: 'Thanks: you’re booked' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Pay at the counter' })).toBeVisible();
	const number = (await page.locator('.number strong').innerText()).trim();
	const doneAt = page.url();
	await looks(page, 'rent done');
	await page.getByRole('button', { name: 'Done' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/p/kiosks/open\\?k=${k}$`));
	// Done ended that screen: Back (or its address) never shows this customer's booking to the next person.
	await page.goBack();
	await expect(page.getByRole('heading', { name: /^Rent gear from/ })).toBeVisible();
	await expect(page.getByText(number, { exact: true })).toHaveCount(0);
	await page.goto(doneAt);
	await expect(page.getByRole('heading', { name: 'Thanks: you’re booked' })).toHaveCount(0);
	await page.goto(`/admin/p/kiosks/open?k=${k}`);

	// ---- Find my booking. ----
	await page.getByRole('button', { name: /^Find my booking/ }).click();
	await expect(page.getByRole('heading', { name: 'Find my booking' })).toBeVisible();
	// The same top row: the name on the left, Start over on the right edge of it.
	const top = (await page.locator('.kiosk-top').boundingBox())!;
	const over = (await page.locator('.kiosk-top').getByRole('link', { name: 'Start over' }).boundingBox())!;
	expect(Math.abs(top.x + top.width - (over.x + over.width))).toBeLessThanOrEqual(2);
	await expect(page.locator('.shell > .side')).toBeHidden();
	await looks(page, 'find my booking');
	await page.getByLabel('Booking number').fill(number);
	await page.getByLabel('Email address').fill('someone.else@example.com');
	await page.getByRole('button', { name: 'Find my booking' }).click();
	await expect(page.getByText('We couldn’t find a booking with that number and email.')).toBeVisible();
	await page.getByLabel('Booking number').fill(number);
	await page.getByLabel('Email address').fill('walk.in@example.com');
	await page.getByRole('button', { name: 'Find my booking' }).click();
	await expect(page.getByText(`Booking ${number} is booked`)).toBeVisible();
	// The same money words as the done page: the deposit now and the rest at pick-up.
	await expect(page.getByText(/Deposit to pay now: \$[\d.]+\. The rest, \$[\d.]+, when you pick up\./)).toBeVisible();
	// With email off nothing was emailed, so the answer says only the counter (as the thanks page does).
	if (!emailOn) await expect(page.getByText(/invoice we emailed you/)).toHaveCount(0);
	await page.getByRole('link', { name: 'Start over' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/p/kiosks/open\\?k=${k}$`));

	// ---- Staff unlock, see the order, tidy up. ----
	await page.goto('/admin/kiosk');
	// The public unlock page names nobody.
	await expect(page.getByText('Staff: type your password to unlock it.')).toBeVisible();
	await expect(page.getByText(/password of/)).toHaveCount(0);
	await page.getByLabel('Password').fill(ADMIN.password);
	await page.getByRole('button', { name: /Unlock/ }).click();
	await page.goto('/admin/p/storefront');
	await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
	await expect(page.locator('tr', { hasText: 'Walk In' })).toContainText('Kiosk');
	await page.goto(`/admin/bookings/${number}`);
	page.once('dialog', (d) => d.accept());
	const cancel = page.getByRole('button', { name: /^Cancel (the )?(booking|checkout|reservation)/i }).first();
	if (await cancel.count()) {
		await cancel.click();
		const sure = page.getByRole('button', { name: /^(Yes, )?cancel/i });
		if (await sure.count()) await sure.first().click();
	}
	// A second screen locked to the kiosk is signed out when Kiosks is uninstalled: never left in a staff session.
	const other = await (await browser.newContext()).newPage();
	await signIn(other);
	await other.goto(`/admin/p/kiosks/open?k=${k}`);
	await other.getByRole('button', { name: 'Lock this screen as a kiosk' }).click();
	await expect(other.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
	await uninstall(page, 'Kiosks');
	await other.goto('/admin/settings');
	await expect(other).toHaveURL(/\/signin/);
	await other.context().close();
	if (process.env.SHOTS_DIR) {
		const shop = await (await browser.newContext()).newPage();
		for (const width of [1440, 320]) {
			await shop.setViewportSize({ width, height: 900 });
			await shop.goto('/gear');
			await shop.screenshot({ path: `${process.env.SHOTS_DIR}/shop-${width}.png`, fullPage: true });
		}
		await shop.context().close();
	}
	await uninstall(page, 'Storefront');
	await uninstall(page, 'Pricing and invoices');
	expect((await page.goto(`/admin/p/kiosks/open?k=${k}`))?.status()).toBe(404);
});

test('two counter screens after the last lenses: the one that loses changes its list in place and keeps what it typed', async ({ page, browser }) => {
	test.setTimeout(600_000);
	await signIn(page);
	// Installed again, the shop keeps its listing and Pricing its day rate.
	await install(page, 'Pricing and invoices');
	await install(page, 'Storefront');
	const from = weekday(11), to = plus(from, 1);
	const start = async (p: Page, qty: number) => {
		await p.goto('/admin/p/storefront/kiosk');
		await p.getByLabel('Pick-up date').fill(from);
		await p.getByLabel('Return date').fill(to);
		await p.getByRole('button', { name: 'Next: choose your gear' }).click();
		await p.getByLabel(`How many of ${GEAR}`).fill(String(qty));
		await p.getByRole('button', { name: `Add ${GEAR} to my list` }).click();
		await expect(p.getByText(`Added ${GEAR} to your list.`)).toBeVisible();
	};
	const details = async (p: Page, name: string, email: string) => {
		await p.getByRole('link', { name: 'Next: see your invoice' }).click();
		await p.getByRole('link', { name: 'Next: your details' }).click();
		await p.getByLabel('Your name').fill(name);
		await p.getByLabel('Email address').fill(email);
	};
	await start(page, 2);
	// Both lenses on the list: said plainly, not in red as if none could be had.
	const card = page.locator('li.product', { hasText: GEAR });
	await expect(card.getByText('All 2 are on your list')).toBeVisible();
	await expect(card.locator('.free.none')).toHaveCount(0);
	await details(page, 'Second Screen', 'second.screen@example.com');

	// The other screen books one lens first.
	const other = await (await browser.newContext()).newPage();
	await signIn(other);
	await start(other, 1);
	await details(other, 'First Screen', 'first.screen@example.com');
	await other.getByRole('button', { name: 'Book now' }).click();
	await expect(other.getByRole('heading', { name: 'Thanks: you’re booked' })).toBeVisible();
	const first = (await other.locator('.number strong').innerText()).trim();
	await other.context().close();

	// This one is told what went, changes the number right there, and its name and email are still filled in.
	await page.getByRole('button', { name: 'Book now' }).click();
	await expect(page.getByText('Someone just booked some of this gear.')).toBeVisible();
	await expect(page.getByText(`Only 1 of ${GEAR} is free now.`)).toBeVisible();
	await expect(page.getByLabel('Your name')).toHaveValue('Second Screen');
	await axe(page, 'kiosk details after losing a race');
	await page.getByLabel(`How many ${GEAR}`).fill('1');
	await page.getByRole('button', { name: 'Change my list' }).click();
	await expect(page.getByText('Your list is changed. Check the new total, then press Book now.')).toBeVisible();
	await expect(page.getByLabel('Email address')).toHaveValue('second.screen@example.com');
	await page.getByRole('button', { name: 'Book now' }).click();
	await expect(page.getByRole('heading', { name: 'Thanks: you’re booked' })).toBeVisible();
	const second = (await page.locator('.number strong').innerText()).trim();
	await page.getByRole('button', { name: 'Done' }).click();

	// Tidy up: both bookings cancelled, the plugins off again.
	for (const n of [first, second]) {
		await page.goto(`/admin/bookings/${n}`);
		page.once('dialog', (d) => d.accept());
		const cancel = page.getByRole('button', { name: /^Cancel (the )?(booking|checkout|reservation|rental)/i }).first();
		if (await cancel.count()) {
			await cancel.click();
			const sure = page.getByRole('button', { name: /^(Yes, )?cancel/i });
			if (await sure.count()) await sure.first().click();
		}
	}
	await uninstall(page, 'Storefront');
	await uninstall(page, 'Pricing and invoices');
});
