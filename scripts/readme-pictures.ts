// Takes the README's own pictures, docs/assets/readme/. Not a test.
// Usage: npm run build, then: GEAR_PHOTOS=some/folder node scripts/readme-pictures.ts
//   ONLY=hero,shop          just those
//   SHOTS_DIR=some/folder   somewhere else than docs/assets/readme
//   SAMPLES=some/folder     keeps the filled samples there, or starts from the ones it has: quick, to try one picture again
// It starts a made-up school and a made-up rental house with three months of rentals (showcase.ts), photographs their pages
// and lays each picture out on a plain backdrop. Four of each, as for the guides: light and dark (-dark), and one for a phone
// (-phone, -phone-dark). GEAR_PHOTOS holds a JPEG for each model (canon-eos-r5.jpg); a model without one shows the plain
// camera every model without a picture has. Needs ImageMagick (magick).
import Database from 'better-sqlite3';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { drawPdf } from './draw-pdf.ts';
import { databaseOf, runScript, seed, serve, stop, ZONE } from './sample-servers.ts';
import { fillBook, gearList, nameGear } from './showcase.ts';
import { addPastCheckouts, keep, wearPhotos } from './window-shot.ts';

process.env.TZ = ZONE;
const OUT = resolve(process.env.SHOTS_DIR || 'docs/assets/readme');
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const want = (name: string) => !ONLY || ONLY.has(name);
mkdirSync(OUT, { recursive: true });

/** The windows the pages are photographed in. */
const DESK = { width: 1068, height: 700 }, WIDE = { width: 1280, height: 800 }, TEL = { width: 390, height: 760 };
type Scheme = 'light' | 'dark';
/** A page photographed in both themes, as data addresses. */
type Shot = Record<Scheme, string>;
/** The backdrops: the app's own colors for its parts, pale in light and deep in dark. */
const BACK: Record<string, [light: string, dark: string]> = {
	blue: ['#1d5bd6', '#163a86'], sky: ['#dde8fb', '#15233f'], teal: ['#d9efec', '#10302d'], gold: ['#f8ecc9', '#332a10'], violet: ['#e7e2fa', '#251f47'], orange: ['#fbe5d6', '#3a1e10'], pink: ['#fbe0ec', '#3b152a'], green: ['#dcf1e6', '#10301f']
};

const browser = await chromium.launch();
const uri = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

/** Signed in, in a window this size. */
async function signIn(base: string, email: string, size: { width: number; height: number }): Promise<Page> {
	const page = await open(base, size);
	await page.goto('/admin/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password').fill('correct horse battery');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await page.waitForURL((u) => !u.pathname.startsWith('/admin/signin'));
	return page;
}
async function open(base: string, size: { width: number; height: number }): Promise<Page> {
	const c: BrowserContext = await browser.newContext({ baseURL: base, viewport: size, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: ZONE });
	const page = await c.newPage();
	page.setDefaultTimeout(15_000);
	return page;
}
/** Goes there (or stays), waits for its charts and pictures, and photographs it in both themes. `scroll`: how far down, or what to put at the top. */
async function shoot(page: Page, to: string | null, { ready, scroll = 0, height }: { ready?: (p: Page) => Promise<unknown>; scroll?: number | Locator; height?: number } = {}): Promise<Shot> {
	if (to) await page.goto(to);
	const size = page.viewportSize()!;
	if (height) await page.setViewportSize({ ...size, height });
	await ready?.(page);
	const shot = {} as Shot;
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		await page.waitForLoadState('networkidle').catch(() => {});
		await page.waitForTimeout(700);
		await page.mouse.move(0, 0);
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		// Last, and measured anew for each theme: a page may move by itself while it loads.
		if (typeof scroll === 'number') await page.evaluate((y) => window.scrollTo(0, y), scroll);
		else await scroll.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 14));
		await page.waitForTimeout(150);
		shot[colorScheme] = uri(await page.screenshot());
	}
	await page.emulateMedia({ colorScheme: 'light' });
	if (height) await page.setViewportSize(size);
	return shot;
}

/** Lays pictures out on a backdrop. `inside` makes the HTML for a theme; sizes are in the picture's own points. */
async function compose(name: string, back: keyof typeof BACK, width: number, inside: (s: Scheme) => string): Promise<void> {
	const desk = await (await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 })).newPage();
	for (const scheme of ['light', 'dark'] as const) {
		await desk.setContent(`<style>
			body { margin: 0; background: transparent } * { box-sizing: border-box }
			main { position: relative; overflow: hidden; background: ${BACK[back][scheme === 'light' ? 0 : 1]} }
			img { display: block; width: 100% }
			.win { border-radius: 12px; overflow: hidden; box-shadow: 0 0 0 1px rgb(0 0 0 / ${scheme === 'light' ? 0.1 : 0.5}), 0 24px 60px -12px rgb(0 0 0 / ${scheme === 'light' ? 0.28 : 0.6}) }
			.tel { border-radius: 40px; overflow: hidden; border: 9px solid #0b0c0f; background: #0b0c0f; box-shadow: 0 0 0 1px rgb(255 255 255 / .16), 0 30px 60px -10px rgb(0 0 0 / .45) }
			.tel img { border-radius: 31px }
			.paper { box-shadow: 0 1px 3px rgb(0 0 0 / .25), 0 22px 50px -12px rgb(0 0 0 / .4) }
			.grid { display: grid; gap: 24px; padding: 24px }
		</style><main>${inside(scheme)}</main>`);
		await desk.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
		await keep(join(OUT, `${name}${scheme === 'dark' ? '-dark' : ''}.webp`), await desk.locator('main').screenshot(), 32);
		console.log('made', name, scheme);
	}
	await desk.context().close();
}
const win = (s: string, style: string) => `<div class="win" style="${style}"><img src="${s}"></div>`;
const tel = (s: string, style: string) => `<div class="tel" style="${style}"><img src="${s}"></div>`;
/** One window, with room around it; and a phone on its own, for a phone. */
async function oneWindow(name: string, back: keyof typeof BACK, desk: Shot, phone: Shot): Promise<void> {
	await compose(name, back, 1180, (s) => `<div style="padding:48px 56px">${win(desk[s], '')}</div>`);
	await compose(`${name}-phone`, back, 440, (s) => `<div style="padding:28px 36px">${tel(phone[s], '')}</div>`);
}
/** A window with a phone standing in front of it. */
async function windowAndPhone(name: string, back: keyof typeof BACK, desk: Shot, phone: Shot): Promise<void> {
	await compose(name, back, 1180, (s) => `<div style="padding:48px 190px 76px 44px">${win(desk[s], '')}</div>${tel(phone[s], 'position:absolute;right:40px;bottom:36px;width:290px')}`);
	await compose(`${name}-phone`, back, 440, (s) => `<div style="padding:28px 36px">${tel(phone[s], '')}</div>`);
}

/** Fills both servers; the rental house's owner, signed in. */
async function prepare(shop: string, class_: string): Promise<Page> {
	await Promise.all([seed(shop, 'seed-rental.mjs'), seed(class_, 'seed-demo.mjs', 'seed-plugins.mjs')]);
	// A little of everything, as the gallery has it.
	await runScript('gallery-shots.mjs', [shop, class_, '', join(OUT, 'none')], { ONLY: 'nothing' });
	const data = databaseOf('rental');
	const staff = await signIn(shop, 'owner@example.org', DESK);
	for (const plugin of ['Reports and dashboards', 'Notifications', 'Packages']) {
		await staff.goto('/admin/settings/plugins');
		const button = staff.getByRole('button', { name: `Install ${plugin}`, exact: true });
		if (await button.count()) {
			await button.click();
			await staff.getByText(`${plugin} is installed.`).waitFor();
		}
	}
	await staff.goto('/admin/import');
	await staff.getByLabel('CSV file').setInputFiles({ name: 'gear.csv', mimeType: 'text/csv', buffer: Buffer.from(gearList()) });
	await staff.getByRole('button', { name: 'Check it' }).click();
	await staff.getByRole('button', { name: /^Import \d+ items$/ }).click();
	await staff.getByText('Imported.').waitFor();
	nameGear(data);
	fillBook(data);
	addPastCheckouts(databaseOf('school'));
	// A school that is open every day, so a checkout can be made whatever day this runs.
	const school = new Database(databaseOf('school'));
	for (let day = 1; day <= 7; day++) school.prepare("INSERT INTO p_hours_week (weekday, opens, closes) VALUES (?, '07:00', '22:00') ON CONFLICT (weekday) DO UPDATE SET opens = '07:00', closes = '22:00'").run(day);
	school.close();
	for (const n of ['rental', 'school']) wearPhotos(databaseOf(n));
	console.log('the samples are ready');
	return staff;
}

try {
	const kept = (n: string) => (process.env.SAMPLES ? join(resolve(process.env.SAMPLES), `${n}.db`) : ''), again = !!kept('rental') && existsSync(kept('school'));
	const [shop, class_] = await Promise.all(['rental', 'school'].map((n) => serve(n, {}, again ? kept(n) : undefined)));
	const data = databaseOf('rental'), staff = again ? await signIn(shop, 'owner@example.org', DESK) : await prepare(shop, class_);
	if (!again && process.env.SAMPLES) for (const n of ['rental', 'school']) {
		const db = new Database(databaseOf(n));
		await db.backup(kept(n));
		db.close();
	}

	// The menu's icons alone: more room for what is on the page.
	await staff.goto('/admin/who');
	await staff.getByRole('button', { name: /^(Hide|Close|Fold)/ }).last().click().catch(() => {});
	const phone = await signIn(shop, 'owner@example.org', TEL), visitor = await open(shop, DESK), pocket = await open(shop, TEL);
	const codes = (model: string) => {
		const db = new Database(data, { readonly: true });
		const all = db.prepare("SELECT i.code FROM items i JOIN models m ON m.id = i.model_id WHERE m.name = ? AND i.status = 'in_service' AND i.kit_id IS NULL AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL)").all(model) as Array<{ code: string }>;
		db.close();
		return all.map((r) => r.code);
	};
	/** Books the first of these that is free now and scans it out, on the phone. */
	const scanned = async (who: string, models: string[]) => {
		await phone.goto('/admin/bookings/new');
		const person = phone.getByLabel('Customer', { exact: true });
		await person.selectOption(await person.locator('option', { hasText: who }).first().getAttribute('value'));
		let model = '';
		for (const m of models) if (!model && await phone.getByLabel(m, { exact: true }).isEnabled()) model = m;
		await phone.getByLabel(model, { exact: true }).fill('1');
		await phone.getByRole('button', { name: 'Book it' }).click();
		await phone.waitForURL(/\/bookings\/\d+/);
		await phone.getByLabel('Scan an item or kit label').fill(codes(model)[0]);
		await phone.getByLabel('Scan an item or kit label').press('Enter');
		await phone.locator('[data-result="ok"]').waitFor();
		const card = phone.locator('.card', { has: phone.getByLabel('Scan an item or kit label') });
		return shoot(phone, null, { scroll: card });
	};

	if (want('hero')) {
		const out = await scanned('Priya Shah', ['Canon EOS R', 'Canon EOS R5', 'Canon XA45', 'DJI RS 2 Pro', 'Zoom F4', 'Atomos Ninja V', 'SmallHD 1303 monitor']);
		await windowAndPhone('hero', 'blue', await shoot(staff, '/admin/who', { height: 720 }), out);
	}
	if (want('gear')) {
		const db = new Database(data, { readonly: true }), at = `/admin/models/${(db.prepare("SELECT id FROM models WHERE name = 'Canon EOS R5'").get() as { id: number }).id}`;
		db.close();
		await oneWindow('gear', 'teal', await shoot(staff, at, { height: 720 }), await shoot(phone, at));
	}
	if (want('shop')) {
		const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); };
		await visitor.goto('/gear');
		await visitor.getByLabel('Pick-up date').fill(day(11));
		await visitor.getByLabel('Return date').fill(day(13));
		await visitor.getByRole('button', { name: 'Show what’s free' }).click();
		await visitor.waitForURL(/from=|start=|\?/);
		await windowAndPhone('shop', 'sky', await shoot(visitor, null, { height: 760 }), await shoot(pocket, '/'));
	}
	const wide = ['reports', 'workflows', 'bookings', 'labels', 'crew', 'deals'].some(want) ? await signIn(shop, 'owner@example.org', WIDE) : staff;
	if (want('reports')) await oneWindow('reports', 'violet', await shoot(wide, '/admin/p/dashboards?board=overview', { height: 860, ready: (p) => p.waitForTimeout(1500) }), await shoot(phone, '/admin/p/dashboards?board=overview', { scroll: 330, ready: (p) => p.waitForTimeout(1500) }));
	if (want('workflows')) await oneWindow('workflows', 'orange', await shoot(wide, '/admin/p/workflows/edit?id=1'), await shoot(phone, '/admin/p/workflows/edit?id=1'));
	if (want('bookings')) await oneWindow('bookings', 'sky', await shoot(wide, '/admin/bookings'), await shoot(phone, '/admin/bookings'));
	if (want('labels')) await oneWindow('labels', 'teal', await shoot(wide, '/admin/labels/design'), await shoot(phone, '/admin/labels/design', { scroll: 462 }));
	if (want('papers')) {
		const pdf = async (to: string) => uri(await drawPdf(Buffer.from(await (await staff.request.get(to)).body()), 1300));
		const db = new Database(data, { readonly: true });
		const { booking } = db.prepare("SELECT b.id AS booking FROM bookings b JOIN booking_lines l ON l.booking_id = b.id WHERE b.status = 'reserved' GROUP BY b.id ORDER BY count(*) DESC, b.id LIMIT 1").get() as { booking: number };
		db.close();
		const [invoice, pull, list] = await Promise.all([pdf('/admin/p/pricing/files/invoice.pdf?id=1'), pdf(`/admin/bookings/${booking}/list.pdf?kind=pull`), pdf('/admin/bookings/1/list.pdf?kind=out')]);
		await compose('papers', 'gold', 1180, () => `<div style="height:640px">${[[pull, 'left:60px;top:84px;width:470px;transform:rotate(-3deg)'], [list, 'right:60px;top:84px;width:470px;transform:rotate(3deg)'], [invoice, 'left:330px;top:44px;width:520px']].map(([s, at]) => `<div class="paper" style="position:absolute;${at}"><img src="${s}"></div>`).join('')}</div>`);
		await compose('papers-phone', 'gold', 440, () => `<div style="padding:22px"><div class="paper"><img src="${invoice}"></div></div>`);
	}
	if (want('crew')) await oneWindow('crew', 'green', await shoot(wide, '/admin/p/crew'), await shoot(phone, '/admin/p/crew'));
	if (want('deals')) await oneWindow('deals', 'pink', await shoot(wide, '/admin/p/crm/deals'), await shoot(phone, '/admin/p/crm/deals'));
	if (want('school')) {
		const desk = await signIn(class_, 'teacher@example.org', DESK), hand = await signIn(class_, 'teacher@example.org', TEL);
		await desk.goto('/admin/bookings/new');
		const person = desk.getByLabel('Student', { exact: true });
		await person.selectOption(await person.locator('option', { hasText: 'Ben Ortiz' }).first().getAttribute('value'));
		await desk.getByLabel('Mirrorless camera', { exact: true }).fill('1');
		await desk.getByRole('button', { name: 'Book it' }).click();
		await desk.waitForURL(/\/bookings\/\d+/);
		const at = new URL(desk.url()).pathname, db = new Database(databaseOf('school'), { readonly: true });
		const { code } = db.prepare("SELECT i.code FROM items i JOIN models m ON m.id = i.model_id WHERE m.name = 'Mirrorless camera' AND i.status = 'in_service' AND i.kit_id IS NULL ORDER BY i.id DESC LIMIT 1").get() as { code: string };
		db.close();
		await desk.getByLabel('Scan an item or kit label').fill(code);
		await desk.getByLabel('Scan an item or kit label').press('Enter');
		await desk.locator('[data-result="refused"]').waitFor();
		await hand.goto(at);
		await hand.getByLabel('Scan an item or kit label').fill(code);
		await hand.getByLabel('Scan an item or kit label').press('Enter');
		await hand.locator('[data-result="refused"]').waitFor();
		const card = hand.locator('.card', { has: hand.getByLabel('Scan an item or kit label') });
		await windowAndPhone('school', 'green', await shoot(desk, null, { height: 740 }), await shoot(hand, null, { scroll: card }));
	}
	if (process.env.STAY) { console.log('rental', shop, 'school', class_); await new Promise(() => {}); }
} finally {
	await (browser as Browser).close();
	await stop();
}
