// Takes the README's own pictures, .github/readme/. Not a test.
// Usage: npm run build, then: GEAR_PHOTOS=some/folder node scripts/readme-pictures.ts
//   ONLY=hero,shop          just those
//   SHOTS_DIR=some/folder   somewhere else than .github/readme
//   BARE=some/folder        also keeps each window and phone there by itself, as a PNG, and a few more the main website shows
//   SAMPLES=some/folder     keeps the filled samples there, or starts from the ones it has: quick, to try one picture again
// It starts a made-up school and a made-up rental house with three months of rentals (showcase.ts), photographs their pages
// and lays each picture out on a plain backdrop. Four of each, as for the guides: light and dark (-dark), and one for a phone
// (-phone, -phone-dark). GEAR_PHOTOS holds a JPEG for each model (canon-eos-r5.jpg); a model without one shows the plain
// camera every model without a picture has. Needs ImageMagick (magick).
import Database from 'better-sqlite3';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { drawPdf } from './draw-pdf.ts';
import { databaseOf, runScript, seed, serve, stop, ZONE } from './sample-servers.ts';
import { fillBook, gearList, nameGear } from './showcase.ts';
import { addPastCheckouts, keep, wearPhotos } from './window-shot.ts';

process.env.TZ = ZONE;
const OUT = resolve(process.env.SHOTS_DIR || '.github/readme');
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const want = (name: string) => !ONLY || ONLY.has(name);
mkdirSync(OUT, { recursive: true });
const BARE = process.env.BARE ? resolve(process.env.BARE) : null;
if (BARE) mkdirSync(BARE, { recursive: true });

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
/** Keeps a picture by itself, with nothing around it, for whoever asked for that. */
function bare(name: string, shot: Shot | string): void {
	if (!BARE) return;
	const save = (file: string, s: string) => writeFileSync(join(BARE, `${file}.png`), Buffer.from(s.split(',')[1], 'base64'));
	if (typeof shot === 'string') save(name, shot);
	else for (const scheme of ['light', 'dark'] as const) save(`${name}${scheme === 'dark' ? '.dark' : ''}`, shot[scheme]);
}
/** One window, with room around it; and a phone on its own, for a phone. */
async function oneWindow(name: string, back: keyof typeof BACK, desk: Shot, phone: Shot): Promise<void> {
	bare(name, desk);
	bare(`${name}.phone`, phone);
	await compose(name, back, 1180, (s) => `<div style="padding:48px 56px">${win(desk[s], '')}</div>`);
	await compose(`${name}-phone`, back, 440, (s) => `<div style="padding:28px 36px">${tel(phone[s], '')}</div>`);
}
/** A window with a phone standing in front of it. */
async function windowAndPhone(name: string, back: keyof typeof BACK, desk: Shot, phone: Shot): Promise<void> {
	bare(name, desk);
	bare(`${name}.phone`, phone);
	await compose(name, back, 1180, (s) => `<div style="padding:48px 190px 76px 44px">${win(desk[s], '')}</div>${tel(phone[s], 'position:absolute;right:40px;bottom:36px;width:290px')}`);
	await compose(`${name}-phone`, back, 440, (s) => `<div style="padding:28px 36px">${tel(phone[s], '')}</div>`);
}

async function installs(page: Page, plugins: string[]): Promise<void> {
	for (const plugin of plugins) {
		await page.goto('/admin/settings/plugins');
		const button = page.getByRole('button', { name: `Install ${plugin}`, exact: true });
		if (!(await button.count())) continue;
		await button.click();
		await page.getByText(`${plugin} is installed.`).first().waitFor();
	}
}
/** A list without some of its columns, so the whole of it is in the picture: chosen as anybody would. */
async function without(page: Page, to: string, columns: string[]): Promise<Page> {
	await page.goto(to);
	await page.locator('.list-tools summary', { hasText: 'Columns' }).click();
	const box = page.locator('.list-tools details[open]');
	for (const c of columns) if (await box.getByLabel(c, { exact: true }).count()) await box.getByLabel(c, { exact: true }).uncheck();
	await box.getByRole('button', { name: 'Show these' }).click();
	await page.waitForLoadState('load');
	return page;
}

/** Fills both servers; the rental house's owner, signed in. */
async function prepare(shop: string, class_: string): Promise<Page> {
	await Promise.all([seed(shop, 'seed-rental.mjs'), seed(class_, 'seed-demo.mjs', 'seed-plugins.mjs')]);
	// A little of everything, as the gallery has it.
	await runScript('gallery-shots.mjs', [shop, class_, '', join(OUT, 'none')], { ONLY: 'nothing' });
	const data = databaseOf('rental');
	const staff = await signIn(shop, 'owner@example.org', DESK);
	await installs(staff, ['Reports and dashboards', 'Notifications', 'Packages']);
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
		await windowAndPhone('hero', 'blue', await shoot(await without(staff, '/admin/who', ['Category', 'Phone', 'Email', 'Days late']), null, { height: 720 }), out);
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
	if (want('bookings')) await oneWindow('bookings', 'sky', await shoot(await without(wide, '/admin/bookings', ['Still owed', 'Project', 'Company']), null), await shoot(phone, '/admin/bookings'));
	if (want('labels')) await oneWindow('labels', 'teal', await shoot(wide, '/admin/labels/design'), await shoot(phone, '/admin/labels/design', { scroll: 462 }));
	if (want('papers')) {
		const pdf = async (to: string) => uri(await drawPdf(Buffer.from(await (await staff.request.get(to)).body()), 1300));
		const db = new Database(data, { readonly: true });
		const { booking } = db.prepare("SELECT b.id AS booking FROM bookings b JOIN booking_lines l ON l.booking_id = b.id WHERE b.status = 'reserved' GROUP BY b.id ORDER BY count(*) DESC, b.id LIMIT 1").get() as { booking: number };
		db.close();
		const [invoice, pull, list] = await Promise.all([pdf('/admin/p/pricing/files/invoice.pdf?id=1'), pdf(`/admin/bookings/${booking}/list.pdf?kind=pull`), pdf('/admin/bookings/1/list.pdf?kind=out')]);
		bare('invoice', invoice);
		await compose('papers', 'gold', 1180, () => `<div style="height:640px">${[[pull, 'left:60px;top:84px;width:470px;transform:rotate(-3deg)'], [list, 'right:60px;top:84px;width:470px;transform:rotate(3deg)'], [invoice, 'left:330px;top:44px;width:520px']].map(([s, at]) => `<div class="paper" style="position:absolute;${at}"><img src="${s}"></div>`).join('')}</div>`);
		await compose('papers-phone', 'gold', 440, () => `<div style="padding:22px"><div class="paper"><img src="${invoice}"></div></div>`);
	}
	if (want('crew')) await oneWindow('crew', 'green', await shoot(wide, '/admin/p/crew'), await shoot(phone, '/admin/p/crew'));
	if (want('deals')) await oneWindow('deals', 'pink', await shoot(wide, '/admin/p/crm/deals?view=board'), await shoot(phone, '/admin/p/crm/deals?view=board'));
	if (want('school')) {
		const desk = await signIn(class_, 'teacher@example.org', { width: 1240, height: 800 }), hand = await signIn(class_, 'teacher@example.org', TEL);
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
		await windowAndPhone('school', 'green', await shoot(desk, null), await shoot(hand, null, { scroll: card }));
	}
	if (BARE && want('site')) {
		// What the main website shows and the README doesn't.
		const list = ['CAMERAS', '4 x Canon C70', '2 x Sony FX6', 'LENSES', '1 x Sigma 24-70, serial 88121', '1 x Sigma 24-70, serial 88122', 'GRIP', '12 C-stands', '40 sandbags'].join('\n');
		for (const [end, size] of [['', WIDE], ['.phone', TEL]] as const) {
			const p = await signIn(shop, 'owner@example.org', size);
			await p.goto('/admin/sheets');
			await p.getByRole('link', { name: 'Items', exact: true }).last().click();
			await p.getByLabel('Paste your gear list').fill(list);
			await p.getByRole('button', { name: 'Check it' }).click();
			await p.getByText('Ready to apply').waitFor();
			bare(`check${end}`, await shoot(p, null));
			bare(`vehicles${end}`, await shoot(p, '/admin/p/vehicles'));
			bare(`who${end}`, await shoot(size === TEL ? p : await without(p, '/admin/who', ['Code', 'Phone', 'Email']), size === TEL ? '/admin/who' : null));
		}
	}
	if (BARE && want('brands')) {
		// The same program as three places run it, by their front pages on a computer: each with its own name, logo, color and words, as its settings pages would set them.
		/** A logo that is a mark alone: the page writes the name beside it. */
		const logo = (mark: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56">${mark}</svg>`;
		const wave = (d: string) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`;
		const brands = [
			{ id: 'harbor', from: 'rental', name: 'Harbor Rentals', accent: '#1d5bd6', buttons: 'dark', words: null, svg: null, shop: null },
			{
				id: 'tide', from: 'rental', name: 'Tidewater Grip & Electric', accent: '#d9480f', buttons: 'brand',
				words: { borrower: 'Crew', borrowers: 'Crews', staff: 'Staff', room: 'Warehouse', booking: 'Order', bookings: 'Orders', gear: 'Equipment' },
				shop: { headline: 'Lights and grip, loaded and ready', words: 'Tell us your shoot days. We load the truck.', kinds: ['Lighting', 'Grip', 'Monitors'] },
				svg: logo(`<circle cx="27" cy="28" r="25" fill="#d9480f"/>${wave('M9 33c6-8 12-8 18 0s12 8 18 0')}${wave('M15 21c4-5 8-5 12 0s8 5 12 0')}`)
			},
			{
				id: 'north', from: 'school', name: 'Northgate Film School', accent: '#7c3aed', buttons: 'brand',
				words: { borrower: 'Student', borrowers: 'Students', staff: 'Teacher', room: 'Camera cage', booking: 'Checkout', bookings: 'Checkouts', gear: 'Equipment' },
				shop: null,
				svg: logo('<path d="M4 54V4h12l22 30V4h12v50H38L16 24v30z" fill="#7c3aed"/>')
			}
		];
		for (const from of ['rental', 'school']) {
			const db = new Database(databaseOf(from), { readonly: true });
			await db.backup(`${databaseOf(from)}.copy`);
			db.close();
		}
		await Promise.all(brands.map(async (b) => {
			const db = new Database(`${databaseOf(b.from)}.copy`), to = `${databaseOf(b.from)}.${b.id}`;
			await db.backup(to);
			db.close();
			const at = await serve(b.id, {}, to), mine = new Database(databaseOf(b.id));
			mine.pragma('busy_timeout = 5000');
			const set = mine.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
			for (const [k, v] of Object.entries({ name: b.name, accent: b.accent, palette_buttons: b.buttons, palette_tint: '0', palette_harmony: 'lively', ...(b.words && { terms: JSON.stringify(b.words) }) })) set.run(k, v);
			if (b.svg) {
				const page = await (await browser.newContext({ deviceScaleFactor: 4 })).newPage();
				await page.setContent(`<body style="margin:0;background:none">${b.svg}</body>`);
				const png = await page.locator('svg').screenshot({ omitBackground: true });
				for (const [k, v] of Object.entries({ logo: uri(png), logo_alt: b.name, logo_v: '7' })) set.run(k, v);
				await page.context().close();
			}
			if (b.shop) {
				// A shop of its own: its words, and only what it rents.
				const { settings } = mine.prepare("SELECT settings FROM plugin_state WHERE id = 'storefront'").get() as { settings: string };
				mine.prepare("UPDATE plugin_state SET settings = ? WHERE id = 'storefront'").run(JSON.stringify({ ...JSON.parse(settings), company: b.name, tagline: b.shop.headline, about: b.shop.words }));
				mine.prepare(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', m.id, m.created_at, '0' FROM models m LEFT JOIN categories c ON c.id = m.category_id WHERE coalesce(c.name, '') NOT IN (${b.shop.kinds.map(() => '?').join(', ')}) ON CONFLICT (plugin, field, entity, entity_id) DO UPDATE SET value = '0'`).run(...b.shop.kinds);
			}
			mine.close();
			bare(`brand-${b.id}`, await shoot(await open(at, { width: 820, height: 640 }), '/'));
		}));
	}
	if (process.env.STAY) { console.log('rental', shop, 'school', class_); await new Promise(() => {}); }
} finally {
	await (browser as Browser).close();
	await stop();
}
