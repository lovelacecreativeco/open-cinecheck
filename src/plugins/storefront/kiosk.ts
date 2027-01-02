// The Storefront at a counter kiosk (/p/storefront/kiosk): the rental flow of the public shop on a staff device locked
// as a kiosk, for a rental house's walk-in customers. Dates, then the gear list with what is free, then the invoice
// (lines, tax, the damage waiver, total, deposit), then name, email and phone, the Terms plugin's terms ticked when it
// is installed, and Book. The cart, prices, checkout, booking and invoice are the shop's own (index.ts: `cartView`,
// `addToCart`, `checkoutCart`, `placeOrder`), so a kiosk order is the same booking and invoice a website order is.
//
// What differs from the website: no site header or links out (the page is locked); the cart's random token rides in
// this page's address instead of a cookie (a staff session has no plugin cookies), and a cart nobody touches for
// KIOSK_CART_MINUTES goes; own insurance is shown at the counter, not uploaded on a shared screen; and the deposit is
// paid on the customer's phone (a code to scan, Pricing's pay page with Stripe or PayPal) or at the counter. Nothing
// about a person goes in an address.
import type { PageData } from '../../lib/types/page-data.ts';
import QRCode from 'qrcode';
import type { PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { intOf, str, toDay } from '../kit.ts';
import { clockWords, dayWords, freeWords, money, shownFree, snippet, toldFree, type Dates } from './shop.ts';
import type * as Shop from './index.ts';

export const KIOSK_CART_MINUTES = 20;
const BASE = '/p/storefront/kiosk';
type Deps = Pick<typeof Shop, 'shopFor'
	| 'offers'
	| 'insideOf'
	| 'ratesFor'
	| 'rateOf'
	| 'roomFor'
	| 'cartByToken'
	| 'newKioskCart'
	| 'cartKeyOf'
	| 'cartLines'
	| 'cartView'
	| 'priceWords'
	| 'addToCart'
	| 'updateLine'
	| 'checkoutCart'
	| 'termsShown'
	| 'openDates'
	| 'orderView'
	| 'placedToken'
	| 'dropKioskCart'
	| 'kioskOrderOpen'
	| 'closeKioskOrder'>;

const tokOf = (url: URL) => {
	const t = url.searchParams.get('cart') ?? '';
	return /^[a-f0-9]{48}$/.test(t) ? t : null;
};
const at = (tok: string, step: string, extra = '') => `${BASE}?cart=${tok}&step=${step}${extra}`;
/** Where Start over and Done go: the kiosk's start screen that led here (posted by the page, checked to be one of
 *  this app's plugin pages; the core also refuses any the lock doesn't open), else a fresh rental. */
const homeOf = (form: FormData) => {
	const h = String(form.get('home') ?? '');
	return /^\/p\/[a-z][a-z0-9-]{0,39}\/[a-z0-9-]{1,40}(\?[\w=&%.-]{0,200})?$/.test(h) ? h : BASE;
};

const shopHere = (d: Deps, ctx: PageContext) => d.shopFor(ctx, ctx.program ?? 'Our shop');
/** What the kiosk page draws: its dates, the gear, the list, the details or the booking just made. */
async function loadRent(d: Deps, ctx: PageContext) {
	const shop = await shopHere(d, ctx);
	const today = toDay(ctx.now, ctx.zone);
	const installed = await ctx.core.installed();
	// kioskHeader: this page draws its own top row (the shop's name and Start over), so a locked screen shows no other.
	const base = {
		kioskHeader: true, title: `Rent from ${shop.name}`, shop: { name: shop.name, contact: shop.contact },
		times: { pickup: clockWords(shop.pickup), ret: clockWords(shop.ret) }, maxDays: shop.maxDays, today, base: BASE
	};
	if (!installed.includes('pricing')) return { ...base, view: 'closed' as const };

	// A done screen shows only until Done or Start over (or a quiet while): Back then finds the start, never the last
	// customer's booking.
	const done = ctx.url.searchParams.get('done');
	if (done && (await d.kioskOrderOpen(ctx.db, done, ctx.now))) {
		const o = await d.orderView(ctx, shop, done);
		if (o) {
			const ways = (await ctx.core.payWays()).filter((w) => !w.problem);
			// The deposit is paid on the customer's own phone: a code for Pricing's pay page (an address of this app,
			// so ORIGIN must be set). The kiosk itself never leaves the app for a payment page.
			const url = o.pay && ways.length && /^https?:\/\//.test(o.pay.url) ? o.pay.url : null;
			const qr = url ? await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) : null;
			return {
				...base, view: 'done' as const, order: o, payPhone: qr ? { svg: qr, text: o.pay!.text } : null,
				emailed: await ctx.core.autoEmailReady(`storefront.${shop.approval ? 'requested' : 'confirmed'}`), approval: shop.approval
			};
		}
	}
	if (ctx.url.searchParams.get('held') === '1') return { ...base, view: 'held' as const };

	const tok = tokOf(ctx.url);
	const cart = tok ? await d.cartByToken(ctx.db, tok, true) : null;
	const raw: Dates | null = cart?.from_day && cart.to_day ? { from: cart.from_day, to: cart.to_day } : null;
	const check = raw ? await d.openDates(ctx, shop, raw.from, raw.to) : null;
	const dates = check?.ok ? check.dates : null;
	const step = ctx.url.searchParams.get('step') ?? '';
	const lines = cart ? await d.cartLines(ctx.db, cart.id) : [];
	const count = lines.reduce((n, l) => n + l.qty, 0);
	if (!cart || !dates || step === 'dates')
		return {
			...base, view: 'dates' as const, cart: cart ? tok : null, gone: !!tok && !cart, dates: { from: raw?.from ?? '', to: raw?.to ?? '' },
			dateErrors: check && !check.ok ? check.errors : null, count
		};
	const chosen = { from: dayWords(dates.from), to: dayWords(dates.to) };

	if (step === 'invoice' || step === 'details') {
		const v = await d.cartView(ctx, shop, cart);
		const view = {
			...base, view: step as 'invoice' | 'details', counts: shop.counts, cart: tok, chosen, count,
			lines: v.lines.map((l) => ({ key: l.key, name: l.name, inside: l.inside, qty: l.qty, short: l.short, free: l.free, freeText: l.freeText, dayText: l.dayText, amountText: l.amountText })),
			price: v.price ? d.priceWords(v.price) : null,
			priceWaiver: v.priceWaiver ? d.priceWords(v.priceWaiver) : null,
			pricing: v.pricing,
			canCheckout: v.canCheckout,
			waiver: { label: shop.waiverLabel, pct: shop.waiverPct },
			depositPct: shop.depositPct,
			approval: shop.approval
		};
		if (step === 'invoice') return { ...view, view: 'invoice' as const };
		const terms = await d.termsShown(ctx);
		return {
			...view, view: 'details' as const,
			terms: terms && terms.docs.length ? { docs: terms.docs.map((x) => ({ heading: x.heading, paras: x.text.split(/\n+/).map((t) => t.trim()).filter(Boolean) })), print: terms.print } : null,
			signLater: installed.includes('checkout-agreement'),
			emailed: await ctx.core.autoEmailReady(`storefront.${shop.approval ? 'requested' : 'confirmed'}`)
		};
	}

	// The gear list: each listed product with its day rate and how many are free for the dates, less what is in the list.
	const list = await d.offers(ctx);
	const room = d.roomFor(ctx, dates, shop, list, lines);
	const rates = await d.ratesFor(ctx, list);
	const inCart = new Map(lines.map((l) => [l.target, l.qty]));
	const items = [];
	for (const p of list) {
		const dayCents = d.rateOf(rates, p.target);
		const free = shownFree(await room(p), inCart.get(p.key) ?? 0);
		items.push({
			key: p.key, name: p.name, blurb: snippet(p.blurb, 120), inside: d.insideOf(p), category: p.category, photo: p.photo,
			photos: p.photos, dayText: dayCents === null ? null : `${money(dayCents, rates!.currency)} a day`, free: toldFree(free, shop.counts), freeText: freeWords(free, shop.counts),
			inCart: inCart.get(p.key) ?? 0
		});
	}
	const names = new Map(list.map((p) => [p.key, p.name]));
	const added = ctx.url.searchParams.get('added');
	return {
		...base, view: 'gear' as const, counts: shop.counts, cart: tok, chosen, dates, count, items,
		list: lines.filter((l) => names.has(l.target)).map((l) => ({ key: l.target, name: names.get(l.target)!, qty: l.qty })),
		added: added && names.has(added) ? `Added ${names.get(added)} to your list.` : null,
		addedKey: added && names.has(added) ? added : null
	};
}/** What it draws, by its `view`. */
export type RentData = PageData<typeof loadRent>;

/** The kiosk page, made with the shop's own parts (handed in, so this file never imports the shop's code back). */
export function kioskPage(d: Deps): PluginPage {
	const shopFor = (ctx: PageContext) => shopHere(d, ctx);
	const place = (ctx: PageContext, tok: string): Shop.CartPlace => ({
		get: () => d.cartByToken(ctx.db, tok, true),
		make: async () => {
			const c = await d.cartByToken(ctx.db, tok, true);
			if (!c) throw new Error('kiosk cart gone');
			return c;
		},
		// Back on the card that was added (its anchor), not the top of a long list.
		added: (key) => at(tok, 'gear', `&added=${key}#item-${key}`)
	});

	return {
		kiosk: true,
		load: (ctx) => loadRent(d, ctx),
		actions: {
			/** The dates: a new cart for this kiosk (its token in the address), or the dates of the one in use. */
			async start(ctx) {
				const shop = await shopFor(ctx);
				const from = str(ctx.form, 'from', 10), to = str(ctx.form, 'to', 10);
				const r = await d.openDates(ctx, shop, from, to);
				if (!r || !r.ok) return {
					ok: false, message: 'Check the dates.',
					errors: r ? r.errors : { from: 'Choose the day you will pick the gear up.', to: 'Choose the day you will bring the gear back.' },
					values: { from, to }
				};
				let tok = tokOf(ctx.url);
				let cart = tok ? await d.cartByToken(ctx.db, tok, true) : null;
				if (!cart || !tok) ({ cart, tok } = await d.newKioskCart(ctx));
				await ctx.db.run(`UPDATE p_storefront_carts SET from_day = ?, to_day = ?, updated_at = ? WHERE id = ?`, r.dates.from, r.dates.to, ctx.now.toISOString(), cart.id);
				return { ok: true, redirect: at(tok, 'gear') };
			},
			async add(ctx) {
				const tok = tokOf(ctx.url);
				if (!tok || !(await d.cartByToken(ctx.db, tok, true))) return { ok: false, message: 'This list was cleared after a quiet while. Press Start over and choose your dates again.' };
				return d.addToCart(ctx, await shopFor(ctx), place(ctx, tok));
			},
			async update(ctx) {
				const tok = tokOf(ctx.url);
				if (!tok) return { ok: false, message: 'Your list is empty.' };
				return d.updateLine(ctx, place(ctx, tok));
			},
			async checkout(ctx) {
				const tok = tokOf(ctx.url);
				const key = tok ? d.cartKeyOf(tok) : null;
				const already = d.placedToken(key);
				if (already) return { ok: true, redirect: `${BASE}?done=${already}` };
				const cart = tok ? await d.cartByToken(ctx.db, tok, true) : null;
				if (!cart || !tok) return { ok: false, message: 'This list was cleared after a quiet while. Press Start over and choose your gear again.' };
				// Gear that went while they typed, changed in the same form: the list changes, nothing is booked yet, and
				// what they typed comes back so they see the new total and press Book now.
				const fixes = [...new Set(ctx.form.keys())].filter((k) => /^fix_[a-z0-9:_-]{1,60}$/i.test(k)).slice(0, 50);
				if (fixes.length) {
					const values = Object.fromEntries(['name', 'email', 'phone', 'company', 'insurance'].map((k) => [k, str(ctx.form, k, 200)]));
					for (const k of fixes) {
						const one = new FormData();
						one.set('target', k.slice(4));
						one.set('qty', String(ctx.form.get(k) ?? ''));
						const r = await d.updateLine({ ...ctx, form: one }, place(ctx, tok));
						if (!r.ok) return { ok: false, message: r.message, values };
					}
					return { ok: true, message: 'Your list is changed. Check the new total, then press Book now.', values };
				}
				const r = await d.checkoutCart(ctx, await shopFor(ctx), cart, key, ctx.form, { kioskId: intOf(ctx.form, 'kiosk'), termsPrint: str(ctx.form, 'terms_print', 100) || null });
				if (r.kind === 'answer') return r.answer;
				return { ok: true, redirect: r.kind === 'held' ? `${BASE}?held=1` : `${BASE}?done=${r.tok}` };
			},
			/** Start over, and Done: the list goes, a done screen is closed, back to the start. */
			async over(ctx) {
				await d.dropKioskCart(ctx.db, tokOf(ctx.url));
				await d.closeKioskOrder(ctx.db, ctx.url.searchParams.get('done'), ctx.now);
				return { ok: true, redirect: homeOf(ctx.form) };
			}
		}
	};
}
