// Storefront: a small public rental website for a company that rents gear. Home and catalog with a pick-up and return
// date picker and how many are free (core.available, never who has the rest), a page per product, an about page
// (founders and staff), locations with LocalBusiness data, a cart kept on the server behind a random token in a
// cookie, and a checkout: name, email, phone and company, a damage waiver or the customer's own certificate (through
// the Insurance plugin), a booking through core.createBooking (its refusals in words), and an invoice with a deposit
// through Pricing, whose pay page takes the deposit. The shop's pages are indexable (src/lib/plugin-api.md, "Pages people
// find"): titles, descriptions, canonical links and schema.org data, and a sitemap.
//
// What it never does: put anything about a person in an address, a cookie or the audit log (the cart and the order
// are random tokens kept as hashes), show another booking's people, or show a refusal that might be about an existing
// borrower (a hold) to someone who only typed their email address.
import { sha256 as sha } from '../../lib/server/sha256.ts';
import type { Plugin, PublicContext } from '../../lib/plugin-api.ts';
import { kioskPage, KIOSK_CART_MINUTES } from './kiosk.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { apiSchemas, shopRoutes } from './api.ts';
import { visitorRoutes, visitorSchemas } from './visitor.ts';
import { guardMigration, HELD, O, paidLate, paying, settle, tidy, type Settled } from './guard.ts';
import { forgetMissed, missedMigration } from './missed.ts';
import { dimensions, figures, reports } from './figures.ts';
import { mig, when } from '../kit.ts';
import { readProductRest, plainPicture } from './shop.ts';
import {
	ID, P, PX, F, CART, CL, HOME, PACKAGES, CART_PATH, CART_DAYS, shopFor, ONLINE, shopOpen, CLOSED, publicShop, whileOpen, offers, type Ctx,
	ratesFor, roomFor, cartByToken, cartOf, newKioskCart, cartOrNew, newCart, cartLines, placesOf, peopleOf, priceWords
} from './carts.ts';
import {
	openDates, insideOf, placedToken, cartView, mailsLink, paysOnline, type CartPlace, addToCart, setDates, updateLine, checkout,
	checkoutCart, termsShown, confirmHeld, confirmByToken, fillCart, tellCustomer, autoEmails, orderView, kioskOrderOpen, closeKioskOrder,
	dropKioskCart
} from './checkout.ts';
import {
	ABOUT, PLACES, filtersOf, rateOf, loadList, homePart, aboutMore, shopMenu, loadProduct, loadAbout, loadLocations, loadCart, added, loadConfirm,
	loadOrder, orderPdf
} from './pages.ts';
import { picturePart } from './admin.ts';
import { setOnline, setWords, staffPage } from './staff-page.ts';
import { migration, onRecords, onUntilOff } from './migrations.ts';

export {
	ID, shopOf, shopFor, timesOf, shopOpen, products, offers, ratesFor, roomFor, cartByToken, newKioskCart, newCart, cartLines, placesOf,
	priceWords, type Shop, type Ctx, type ShopRates, type Cart
} from './carts.ts';
export {
	dateRule, openDates, insideOf, placedToken, cartDates, cartView, mailsLink, paysOnline, addToCart, setDates, updateLine, checkoutCart,
	termsShown, confirmByToken, fillCart, tellCustomer, orderView, KIOSK_DONE_MINUTES, kioskOrderOpen, closeKioskOrder, dropKioskCart,
	type CartPlace, type CheckedOut, type KioskCheckout
} from './checkout.ts';
export { filtersOf, rateOf, mailsOrder, type ShopData } from './pages.ts';
export const cartKeyOf = (t: string) => sha(t);
const cookieCart = (ctx: PublicContext & { form?: FormData }): CartPlace => ({ get: () => cartOf(ctx), make: () => cartOrNew(ctx), added: (key) => added(ctx, key) });

/** What the minute's job found about an order that waited for its deposit: written down, and the customer told. */
async function settled(ctx: Ctx & { settings: Record<string, unknown>; program?: string }, x: Settled) {
	if (x.did === 'kept') return;
	if (x.did === 'paid') await ctx.core.audit('storefront_paid', 'booking', x.bookingId, {});
	await tellCustomer(ctx, await shopFor(ctx, ctx.program ?? 'Your shop'), x.bookingId, x.did === 'paid' ? 'confirmed' : 'let_go', null);
}
export const storefront: Plugin = withPageApi({
	id: ID,
	name: 'Storefront',
	description: 'A public rental website: your gear with pictures and day rates, and what is free for the dates a customer picks. A cart and checkout with a damage waiver or their own insurance, and a deposit paid online. About and locations pages, made for search engines.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [
		{ id: 'pricing', line: 'prices, tax, the damage waiver and invoices for website orders' },
		{ id: 'packages', line: 'packages at one price, first on the shop' }, { id: 'hours', line: 'only times you are open are offered' },
		{ id: 'portal', line: 'a signed-in customer orders without typing their details again' }
	],
	icon: 'box',
	gearColumns: [{ table: PX, column: 'target', as: 'target' }, { table: CL, column: 'target', as: 'target', add: { column: 'qty' } }, { table: HELD, column: 'lines', as: 'json' }],
	adds: [
		'A public catalog of all your gear, with dates, free counts and day rates. Untick On the shop on anything you don’t want there',
		'Cart and checkout: booking, waiver or own certificate, invoice with a deposit',
		'About (founders and staff) and locations pages, with search-engine data and a sitemap'
	],
	autoEmails,
	events: [
		{ type: 'ordered', label: 'An order comes in from the shop (Storefront plugin)', actions: ['storefront_order'], about: 'booking' },
		{ type: 'confirmed', label: 'A shop order is confirmed (Storefront plugin)', actions: ['storefront_order_confirmed'], about: 'booking' },
		{ type: 'declined', label: 'A shop order is declined (Storefront plugin)', actions: ['storefront_order_declined'], about: 'booking' },
		{ type: 'asked', label: 'A shop order waits for a yes, with nothing booked (Storefront plugin)', actions: ['storefront_asked'] },
		{ type: 'paid', label: 'The deposit of a shop order is paid (Storefront plugin)', actions: ['storefront_paid'], about: 'booking' },
		{ type: 'let_go', label: 'A shop order is let go: its deposit wasn’t paid in time (Storefront plugin)', actions: ['storefront_let_go'], about: 'booking' },
		{ type: 'paid_late', label: 'A shop order is paid after it was let go (Storefront plugin)', actions: ['storefront_paid_late'], about: 'booking' },
		{ type: 'turned_away', label: 'Somebody is turned away by the shop (Storefront plugin)', actions: ['storefront_turned_away'], about: 'borrower' },
		{ type: 'listed', label: 'Gear is put in the shop (Storefront plugin)', actions: ['storefront_listed'] },
		{ type: 'listing_changed', label: 'What the shop says about gear changes (Storefront plugin)', actions: ['storefront_listing_changed'] },
		{ type: 'unlisted', label: 'Gear is taken out of the shop (Storefront plugin)', actions: ['storefront_unlisted'] }
	],
	migrations: [
		mig('001_storefront', migration),
		// Orders held until the address on file confirms them, and a cart linked to a customer portal session.
		mig(
			'002_held_orders',
			`ALTER TABLE ${CART} ADD COLUMN portal_session INTEGER;
			 CREATE TABLE ${HELD} (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, borrower_id INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
			   from_day TEXT NOT NULL, to_day TEXT NOT NULL, lines TEXT NOT NULL, insurance TEXT NOT NULL, cert TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
			 CREATE INDEX ${HELD}_expires ON ${HELD}(expires_at);`
		),
		// Carts made at a counter kiosk (their token in the kiosk page's address), and where an order came from.
		mig(
			'003_kiosk',
			`ALTER TABLE ${CART} ADD COLUMN kiosk INTEGER NOT NULL DEFAULT 0;
			 ALTER TABLE ${O} ADD COLUMN source TEXT NOT NULL DEFAULT 'online';
			 ALTER TABLE ${O} ADD COLUMN terms_print TEXT;`
		),
		// When a kiosk's done screen was closed (Done, Start over): its address shows the start after that.
		mig('004_kiosk_closed', `ALTER TABLE ${O} ADD COLUMN kiosk_closed_at TEXT;`),
		// What is on the shop is the On the shop field now (opencinecheck.com/docs/developers/core-and-plugins): everything listed gets it.
		mig(
			'005_online_field',
			`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
			   SELECT '${ID}', 'online', 'model', m.id, m.created_at, '1' FROM ${P} p JOIN models m ON p.target = 'm' || CAST(m.id AS TEXT);
			 INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
			   SELECT '${ID}', 'online', 'kit_model', k.id, k.created_at, '1' FROM ${P} p JOIN kit_models k ON p.target = 'k' || CAST(k.id AS TEXT);`
		),
		// A time to pay by, orders from people who aren't on file yet, and counts per network (guard.ts).
		mig('006_guard', guardMigration),
		mig('007_missed', missedMigration),
		// What the shop says of each thing is on the thing too.
		mig('008_on_records', onRecords),
		// All gear is on the shop until somebody takes it off. Where the shop was here before that, what wasn't on it stays off.
		mig('009_on_until_off', onUntilOff)
	],
	// On each model's and kit model's page, its list's bulk bar and its sheet: what is on the shop, and its words there.
	fields: [
		{ key: 'online', on: ['model', 'kit_model'], label: 'On the shop', type: 'yesno', default: true, hint: 'Customers see it on your website while there is some to rent. Untick to keep it off.', admin: true },
		{
			key: 'shop_description', on: ['model', 'kit_model'], label: 'Shop description', type: 'text', long: true, max: 4000, admin: true,
			hint: 'What it is and what comes with it, for customers. The first sentence is what search engines show.'
		}
	],
	settings: [
		{ key: 'company', label: 'Company name on the shop', type: 'text', default: '', hint: 'Leave empty for the program’s name.' },
		{ key: 'tagline', label: 'Tagline', type: 'text', default: '', maxLength: 120, hint: 'One line under the name, like “Camera and lighting rentals in Harbor City”.' },
		{ key: 'about', label: 'About the company', type: 'textarea', default: '', maxLength: 4000, hint: 'Shown on the home and about pages. A blank line starts a new paragraph.' },
		{ key: 'contact', label: 'How customers reach you', type: 'text', default: '', hint: 'An email address or phone number, shown on every shop page and in emails.' },
		{
			key: 'pickup_time', label: 'Pick-up time', type: 'text', default: '10:00',
			shape: { pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', message: 'Write it as HH:MM, like 10:00.' },
			hint: 'On the first day of a rental, 24-hour clock.'
		},
		{
			key: 'return_time', label: 'Return time', type: 'text', default: '16:00',
			shape: { pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', message: 'Write it as HH:MM, like 16:00.' },
			hint: 'On the last day. Later than the pick-up time allows a same-day rental.'
		},
		{
			key: 'show_counts', label: 'Show how many are free', type: 'boolean', default: true,
			hint: 'Off: the shop says only whether a thing is free for the dates. Somebody who asks for more than there are is told that there aren’t enough, not how many there are.'
		},
		{
			key: 'filters', label: 'Customers can also filter by', type: 'fields', on: ['model', 'kit_model'], default: '',
			hint: 'Kind and price are always there. Anything else is a field of your own, like Brand or Mount: add it under Settings → Custom fields, fill it in on your gear, then tick it here. Customers see what it says.'
		},
		{ key: 'max_days', label: 'Longest rental online (days)', type: 'number', default: 30, min: 1, max: 90 },
		{
			key: 'deposit_pct', label: 'Deposit: percent of the total, paid online', type: 'number', decimals: 2, default: 25, min: 0, max: 100,
			hint: '0 asks for no deposit: the invoice is paid in full. The damage waiver the shop offers is the one in Pricing’s settings.'
		},
		{
			key: 'approval', label: 'Staff confirm each order before it is paid', type: 'boolean', default: false,
			hint: 'On: the booking holds the gear, and the customer gets the link to pay once you confirm it here.'
		},
		{
			key: 'hold_minutes', label: 'Keep the gear while the deposit is paid (minutes)', type: 'number', default: 30, min: 0, max: 1440,
			hint: 'For orders from the website with a deposit to pay online. Not paid by then: the booking and its invoice are canceled and the gear is free again. Pressing Pay keeps it at least 35 minutes more, for the payment page. 0 keeps every order until you cancel it.'
		},
		{
			key: 'new_customers', label: 'Somebody new', type: 'text', default: 'pay',
			options: [{ value: 'pay', label: 'Pays the deposit first' }, { value: 'email', label: 'Opens a link we email them first' }],
			hint: 'What stands behind an order from somebody who isn’t on your list yet. With no deposit to pay online they always open a link, and with no email set up the order waits for you. Somebody already on your list always opens a link, unless they are signed in to their account.'
		}
	],
	menu: [{ label: 'Storefront', href: `/p/${ID}`, group: 'program', place: 'first', icon: 'box' }],
	indexFiles: ['photo'],
	publicFiles: {
		order: orderPdf,
		async photo(ctx) {
			const m = /^(\d{1,9})-([a-f0-9]{16})\.(jpg|png|webp)$/.exec(ctx.rest);
			if (!m) return { missing: 'No such picture.' };
			const r = await ctx.db.get<{ type: string; b64: string; hash: string }>(`SELECT type, b64, hash FROM ${F} WHERE id = ?`, Number(m[1]));
			if (!r || !r.hash.startsWith(m[2])) return { missing: 'No such picture.' };
			return { filename: `photo-${m[1]}.${m[3]}`, type: r.type, body: plainPicture(new Uint8Array(Buffer.from(r.b64, 'base64'))), cache: 'long' };
		}
	},
	addresses: { [HOME]: 'shop', [PACKAGES]: 'shop/packages', [ABOUT]: 'shop/about', [PLACES]: 'shop/locations', [CART_PATH]: 'cart' },
	home: homePart,
	siteMenu: shopMenu,
	async sitemap(ctx) {
		if (!(await shopOpen(ctx))) return [];
		const shop = await shopFor(ctx, ctx.program);
		const all = await offers(ctx);
		const out = [...(all.some((p) => !p.box) ? [{ path: HOME }] : []), ...(all.some((p) => p.box) ? [{ path: PACKAGES }] : [])];
		// Only while it has a page of its own: with nothing more to say it goes to the home page (loadAbout).
		if (aboutMore(shop) || (await peopleOf(ctx.db)).length) out.push({ path: ABOUT });
		if ((await placesOf(ctx.db)).length) out.push({ path: PLACES });
		for (const p of all) out.push({ path: p.href });
		return out;
	},
	public: {
		shop: {
			index: true,
			async load(ctx) {
				const shop = await publicShop(ctx);
				if (!shop.open) return { missing: CLOSED };
				if (ctx.rest === '') return loadList(ctx, shop, 'gear');
				if (ctx.rest === 'packages') return loadList(ctx, shop, 'packages');
				if (ctx.rest === 'about') return loadAbout(ctx, shop);
				if (ctx.rest === 'locations') return loadLocations(ctx, shop);
				const t = readProductRest(ctx.rest);
				if (t) return loadProduct(ctx, shop, t);
				return { missing: 'There is no such page in the shop.' };
			},
			actions: { add: whileOpen((ctx, shop) => addToCart(ctx, shop, cookieCart(ctx))) }
		},
		cart: {
			async load(ctx) {
				const shop = await publicShop(ctx);
				return shop.open ? loadCart(ctx, shop) : { missing: CLOSED };
			},
			actions: {
				dates: whileOpen((ctx, shop) => setDates(ctx, shop, cookieCart(ctx))),
				update: whileOpen((ctx) => updateLine(ctx, cookieCart(ctx))),
				checkout: whileOpen(checkout)
			}
		},
		order: { load: async (ctx) => loadOrder(ctx, await publicShop(ctx)) },
		// The emailed link that confirms an order held because its email was already on file.
		confirm: { load: async (ctx) => loadConfirm(ctx, await publicShop(ctx)), actions: { confirm: async (ctx) => confirmHeld(ctx, await publicShop(ctx)) } }
	},
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${O} WHERE status = 'requested'`))?.n ?? 0);
		const h = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${O} WHERE pay_by IS NOT NULL`))?.n ?? 0);
		return `The shop's pages close at once${h ? `, and ${h} ${h === 1 ? 'order waits for its deposit and is' : 'orders wait for their deposit and are'} no longer let go when it doesn’t come` : ''}${n ? `, and ${n} ${n === 1 ? 'order waits' : 'orders wait'} for you to confirm (their bookings stay)` : ''}. Every listing, person and location is kept for when it is installed again.`;
	},
	// For the core's rental sample (src/lib/server/sample.ts), through useService: the sample's gear on the shop, and
	// off it again with the sample while nobody has changed the listing.
	provides: {
		/** Is anything on the shop? The customer portal offers it only then. */
		open: async (ctx) => ({ open: await shopOpen(ctx) }),
		/** What is on the shop, 'm12' a model and 'k3' a kit model: all of its gear a customer may see. Null while it is empty. */
		targets: async (ctx) => ((await shopOpen(ctx)) ? (await ctx.db.all<{ target: string }>(ONLINE)).map((t) => t.target) : null),
		/** List each model (`{ id, blurb }`, at most 20) the shop says nothing of yet, with its words; answers what it listed. */
		listSample: async (ctx, args) => {
			const models = Array.isArray((args as { models?: unknown })?.models) ? ((args as { models: unknown[] }).models).slice(0, 20) : [];
			const listed: Array<{ target: string; blurb: string }> = [];
			for (const m of models as Array<{ id?: unknown; blurb?: unknown }>) {
				const id = Number(m?.id);
				if (!Number.isInteger(id) || id < 1 || !(await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', id))) continue;
				const target = `m${id}`, blurb = String(m.blurb ?? '').slice(0, 4000);
				if (await ctx.db.get(`SELECT 1 AS x FROM ${P} WHERE target = ?`, target)) continue;
				await setWords(ctx.db, { kind: 'm', id }, blurb);
				await setOnline(ctx.db, { kind: 'm', id }, true);
				listed.push({ target, blurb });
			}
			return { listed };
		},
		/** Take these sample listings off the shop, each only while it is as the sample left it (same words, no
		 *  picture); carts holding it lose it, as Take off the shop does. Answers how many went. */
		unlistSample: async (ctx, args) => {
			const list = Array.isArray((args as { listed?: unknown })?.listed) ? ((args as { listed: unknown[] }).listed).slice(0, 20) : [];
			let n = 0;
			for (const l of list as Array<{ target?: unknown; blurb?: unknown }>) {
				const target = String(l?.target ?? '');
				if (!/^m\d{1,10}$/.test(target)) continue;
				if (await ctx.db.get(`SELECT 1 AS x FROM ${P} WHERE target = ? AND blurb = ? AND photo_id IS NULL`, target, String(l.blurb ?? ''))) {
					await setWords(ctx.db, { kind: 'm', id: Number(target.slice(1)) }, '');
					await setOnline(ctx.db, { kind: 'm', id: Number(target.slice(1)) }, null);
					await ctx.db.run(`DELETE FROM ${CL} WHERE target = ?`, target);
					n++;
				}
			}
			return { n };
		}
	},
	dimensions, figures, reports,
	hooks: {
		recordParts: (ctx, e) => picturePart(ctx, e),
		// A tick on or off, and new words for something on the shop, are written down as the shop's own page writes them.
		async fieldChanging(ctx, e) {
			if (e.field === 'online') await ctx.core.audit(e.to === '0' ? 'storefront_unlisted' : 'storefront_listed', e.kind, e.id, {});
			else if (e.field === 'shop_description' && (await ctx.db.get(`SELECT 1 AS x FROM (${ONLINE}) o WHERE o.target = ?`, `${e.kind === 'model' ? 'm' : 'k'}${e.id}`)))
				await ctx.core.audit('storefront_listing_changed', e.kind, e.id, {});
		},
		async tick(ctx) {
			// Carts nobody touched for a month go (their lines with them).
			const old = new Date(ctx.now.getTime() - CART_DAYS * 86_400_000).toISOString();
			await ctx.db.run(`DELETE FROM ${CL} WHERE cart_id IN (SELECT id FROM ${CART} WHERE updated_at < ?)`, old);
			await ctx.db.run(`DELETE FROM ${CART} WHERE updated_at < ?`, old);
			// A kiosk's cart goes once nobody has touched it for a while: the next person starts with an empty one.
			const quiet = new Date(ctx.now.getTime() - KIOSK_CART_MINUTES * 60_000).toISOString();
			await ctx.db.run(`DELETE FROM ${CL} WHERE cart_id IN (SELECT id FROM ${CART} WHERE kiosk = 1 AND updated_at < ?)`, quiet);
			await ctx.db.run(`DELETE FROM ${CART} WHERE kiosk = 1 AND updated_at < ?`, quiet);
			// Held orders go a day after their link stops working (a certificate's file with them).
			await ctx.db.run(`DELETE FROM ${HELD} WHERE expires_at < ?`, new Date(ctx.now.getTime() - 86_400_000).toISOString());
			await tidy(ctx.db, ctx.now);
			await forgetMissed(ctx.db, ctx.now);
			await settle(ctx, async (x) => settled(ctx, x));
			await paidLate(ctx);
		},
		mayPay: (ctx, e) => paying(ctx, e.invoiceId),
		async waiting(ctx) {
			const count = async (sql: string, ...p: unknown[]) => Number((await ctx.db.get<{ n: number }>(sql, ...p))?.n ?? 0);
			const n = (await count(`SELECT count(*) AS n FROM ${O} o JOIN bookings b ON b.id = o.booking_id WHERE o.status = 'requested' AND b.status <> 'cancelled'`))
				+ (await count(`SELECT count(*) AS n FROM ${HELD} WHERE way = 'ask' AND used_at IS NULL AND expires_at > ?`, ctx.now.toISOString()));
			const late = await count(`SELECT count(*) AS n FROM ${O} WHERE status = 'paid_late'`);
			const label = late && !n
				? (late === 1 ? 'late payment for an online order' : 'late payments for online orders')
				: n + late === 1 ? 'online order to confirm' : late ? 'online orders to look at' : 'online orders to confirm';
			return n + late ? { count: n + late, label, href: `/p/${ID}` } : null;
		},
		async bookingNotices(ctx, e) {
			const o = await ctx.db.get<{ status: string; pay_by: string | null }>(`SELECT status, pay_by FROM ${O} WHERE booking_id = ? ORDER BY id DESC LIMIT 1`, e.bookingId);
			if (o?.status === 'paid_late') return [{
				tone: 'warn' as const, title: 'Paid after it was let go',
				text: 'The deposit came after its time, when the gear was free again. Give the money back, or book the gear again.',
				action: { label: 'Open the Storefront', href: `/p/${ID}` }
			}];
			if (!o?.pay_by) return [];
			return [{
				tone: 'info' as const, title: 'Waiting for the deposit',
				text: `Ordered on the website. If the deposit isn’t paid by ${when(o.pay_by, ctx.zone)}, it is canceled by itself.`,
				action: { label: 'Keep it without', href: `/p/${ID}` }
			}];
		}
	},
	apiSchemas: { ...apiSchemas, ...visitorSchemas },
	apiRoutes: [
		...shopRoutes({ filtersOf, shopFor, offers, insideOf, ratesFor, rateOf, roomFor, openDates }),
		...visitorRoutes({
			shopFor, shopOpen, cartByToken, newCart, cartView, cartKeyOf, placedToken, checkoutCart, addToCart, setDates, updateLine, orderView,
			confirmByToken, placesOf, fillCart, mailsLink, paysOnline
		})
	],
	// The rental counter on a kiosk (kiosk.ts): offered by the Kiosks plugin, or locked on its own.
	kioskModes: [
		{
			key: 'rent', label: 'Rent gear', prompt: 'Pick your dates, choose gear, see the price and book.', path: `/p/${ID}/kiosk`, icon: 'box', needs: ['pricing'],
			description: 'Customers pick their dates, add gear to a list with what is free shown, see the invoice with tax, the damage waiver and the deposit, and book. They pay the deposit on their phone or at the counter.',
			// Nothing to rent until some gear on the shop has a day rate: off the start screen, and the setup page says why.
			async unavailable(ctx) {
				const list = await offers(ctx);
				if (!list.length) return 'Nothing is on the shop: there is no gear to rent yet, or “On the shop” is off on all of it.';
				const rates = await ratesFor(ctx, list);
				return list.some((p) => rateOf(rates, p.target) !== null) ? null : 'No gear on the shop has a day rate yet. Set day rates in Pricing.';
			}
		}
	],
	pages: {
		kiosk: kioskPage({
			shopFor, offers, insideOf, ratesFor, rateOf, roomFor, cartByToken, newKioskCart, cartKeyOf, cartLines, cartView, priceWords,
			addToCart, updateLine, checkoutCart, termsShown, openDates, orderView, placedToken, dropKioskCart, kioskOrderOpen, closeKioskOrder
		}),
		'': staffPage
	}
}, pageApi);
