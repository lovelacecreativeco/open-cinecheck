// From a cart to an order: what goes in, the checkout with its limits, an order that waits for its emailed link, and its emails.
import { sha256 as sha } from '../../lib/server/sha256.ts';
import type { AutoEmail, PluginDb, PublicContext } from '../../lib/plugin-api.ts';
import {
	ASKS_PER_NETWORK, CHECKOUTS_PER_NETWORK, HELD, LINKS_PER_ADDRESS, LINKS_PER_NETWORK, O, take, tooManyUnpaid, wayFor
} from './guard.ts';
import { day, intOf, toDay, toWall, when } from '../kit.ts';
import type { CartPrice, InvoiceSummary, MadeInvoice } from '../pricing/services.ts';
import { apart, partKey, partWords, type BookedPackage } from '../package-kit.ts';
import { perPlace } from '../../lib/per-place.ts';
import {
	checkCustomer, clockWords, dayWords, freeWords, money, readDates, readTarget, shownFree, targetKey, toldFree, HELD_HOURS, type Dates, type Target
} from './shop.ts';
import {
	ID, CART, CL, HOME, CART_PATH, token, type Shop, timesOf, type Product, offers, type Ctx, roomFor, type Cart, cartByToken, cartOf,
	cartOrNew, cartLines
} from './carts.ts';

const CHECKOUT_TRIES = 10;
/** How long a request waits for staff at most, when it isn't for a day before that. */
const ASK_DAYS = 14;
const MAX_LINES = 30;
export const isToken = (t: string) => /^[a-f0-9]{48}$/.test(t);
export const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? '').trim().slice(0, max);
export const dateRule = (shop: Shop) => ({ maxDays: shop.maxDays, sameDay: shop.ret > shop.pickup });
/** The dates typed, when the shop can rent for them: real days, in order, not too long (readDates), and open for the pick-up
 *  and the return (Opening hours, when installed). Asked wherever dates are, so nobody fills a cart for a closed day. */
export async function openDates(ctx: Pick<Ctx, 'core' | 'zone' | 'now'>, shop: Shop, from: string, to: string): Promise<ReturnType<typeof readDates>> {
	const r = readDates(from, to, toDay(ctx.now, ctx.zone), dateRule(shop));
	if (!r?.ok) return r;
	const { pickupAt, returnAt } = timesOf(r.dates, shop, ctx.zone);
	const h = await ctx.core.use<{ pickup: string | null; return: string | null }>('hours', 'checkTimes', { pickupAt: pickupAt.toISOString(), returnAt: returnAt.toISOString() });
	if (!h?.pickup && !h?.return) return r;
	return { ok: false, errors: { ...(h.pickup ? { from: h.pickup } : {}), ...(h.return ? { to: h.return } : {}) } };
}
/** A package's gear for the page ("4 × C-stand"), or null for one thing. */
export const insideOf = (p: Product, times = 1) => (p.box ? partWords(p.box.parts, times) : null);
/** Carts just booked, by their cookie's hash, for ten minutes: a second press of Book now (or a reload) goes to the
 *  order the first press made, never to a failure. One process, so in memory. */
const placed = perPlace(() => new Map<string, { tok: string; until: number }>());
/** Carts just put aside (nothing booked yet), the same way: a second press sends no second link and no second request. */
const aside = perPlace(() => new Map<string, { way: 'link' | 'ask'; until: number }>());
/** Keeps what became of a cart for ten minutes, and lets go of what is older. */
function keep<T extends { until: number }>(m: Map<string, T>, key: string | null, v: Omit<T, 'until'>) {
	if (key) m.set(key, { ...v, until: Date.now() + 10 * 60_000 } as T);
	if (m.size > 1000) for (const [k, x] of m) if (x.until <= Date.now()) m.delete(k);
}
const cartKey = (ctx: PublicContext) => {
	const t = ctx.cookies?.get('cart');
	return t && /^[a-f0-9]{48}$/.test(t) ? sha(t) : null;
};
/** The order a cart just made, by the cart's hash, for ten minutes (a second press of Book now finds it). */
export const placedToken = (key: string | null) => {
	const p = key ? placed.get(key) : undefined;
	return p && p.until > Date.now() ? p.tok : null;
};
/** What an earlier press of Book now made of this cart: an order, or one put aside. Null when nothing yet. */
async function earlier(ctx: Pick<Ctx, 'db'>, key: string | null): Promise<Exclude<CheckedOut, { kind: 'answer' }> | null> {
	const tok = placedToken(key), a = key ? aside.get(key) : undefined;
	if (tok) return { kind: 'placed', tok, bookingId: Number((await ctx.db.get<{ booking_id: number }>(`SELECT booking_id FROM ${O} WHERE token_hash = ?`, sha(tok)))?.booking_id ?? 0) };
	return a && a.until > Date.now() ? { kind: 'held', way: a.way } : null;
}
export const cartDates = (c: Cart | null): Dates | null => (c?.from_day && c.to_day ? { from: c.from_day, to: c.to_day } : null);

/** Where a customer says they want gear that isn't free (Customer portal and Waitlist), filled in. Null when they can't, or for a package. */
export async function waitFor(ctx: Pick<Ctx, 'core' | 'zone'>, shop: Shop, dates: Parameters<typeof timesOf>[0], t: Target, qty: number): Promise<string | null> {
	if (t.kind === 'p') return null;
	const { pickupAt, returnAt } = timesOf(dates, shop, ctx.zone);
	return (await ctx.core.use<{ href: string }>('portal', 'waitFor', { key: targetKey(t), qty, from: toWall(pickupAt, ctx.zone), to: toWall(returnAt, ctx.zone) }))?.href ?? null;
}

/** The cart's lines with names, how many are free, and the price for the dates. */
export async function cartView(ctx: Ctx, shop: Shop, cart: Cart | null) {
	const today = toDay(ctx.now, ctx.zone);
	const rows = cart ? await cartLines(ctx.db, cart.id) : [];
	const list = await offers(ctx);
	const all = new Map(list.map((p) => [p.key, p]));
	const raw = cartDates(cart);
	const check = raw ? await openDates(ctx, shop, raw.from, raw.to) : null;
	const dates = check?.ok ? check.dates : null;
	const lines = [];
	const room = dates ? roomFor(ctx, dates, shop, list, rows) : null;
	for (const r of rows) {
		const p = all.get(r.target);
		if (!p) continue;
		const left = room ? shownFree(await room(p)) : null, short = left !== null && left < r.qty;
		const free = left === null ? null : toldFree(left, shop.counts);
		lines.push({
			key: p.key, target: p.target, name: p.name, inside: insideOf(p, r.qty), href: p.href, photo: p.photo, photos: p.photos, qty: r.qty,
			free, short, freeText: left === null ? null : short && left ? (shop.counts ? `Only ${left} free for these dates` : `Not enough of these are free for your dates`) : freeWords(left, shop.counts)
		});
	}
	const gone = rows.length - lines.length;
	let price: CartPrice | null = null;
	let priceWaiver: CartPrice | null = null;
	let pricing = true;
	if (dates && lines.length) {
		const { pickupAt, returnAt } = timesOf(dates, shop, ctx.zone);
		const args = {
			lines: lines.map((l) => ({ ...(l.target.kind === 'm' ? { modelId: l.target.id } : l.target.kind === 'k' ? { kitModelId: l.target.id } : { packageId: l.target.id }), qty: l.qty })),
			pickupAt: pickupAt.toISOString(), returnAt: returnAt.toISOString(), depositBp: Math.round(shop.depositPct * 100)
		};
		const a = await ctx.core.use<CartPrice | { error: string }>('pricing', 'priceCart', { ...args, waiverBp: 0 });
		const b = await ctx.core.use<CartPrice | { error: string }>('pricing', 'priceCart', { ...args, waiverBp: Math.round(shop.waiverPct * 100) });
		pricing = a !== null;
		price = a && !('error' in a) ? a : null;
		priceWaiver = b && !('error' in b) ? b : null;
	}
	// Not enough free: with the customer portal and a waitlist people may join, a way to wait for it.
	const waits = new Map<string, string>();
	for (const l of dates ? lines.filter((l) => l.short) : []) {
		const href = await waitFor(ctx, shop, dates!, l.target, l.qty);
		if (href) waits.set(l.key, href);
	}
	const amounts = new Map((priceWaiver?.lines ?? []).map((l) => [l.modelId ? `m${l.modelId}` : l.kitModelId ? `k${l.kitModelId}` : `p${l.packageId}`, l]));
	return {
		dates, dateErrors: check && !check.ok ? check.errors : null, rawDates: raw, today, gone,
		lines: lines.map((l) => {
			const a = amounts.get(l.key);
			return {
				...l, target: undefined, waitHref: waits.get(l.key) ?? null,
				dayText: a?.dayCents != null ? `${money(a.dayCents, priceWaiver!.currency)} a day` : null,
				amountText: a && a.dayCents != null ? money(a.amountCents, priceWaiver!.currency) : null
			};
		}),
		price, priceWaiver, pricing,
		canCheckout: !!dates && lines.length > 0 && lines.every((l) => !l.short) && !!price && price.unpriced === 0
	};
}

/** Can a link be emailed to confirm an order? */
export const mailsLink = async (ctx: Pick<Ctx, 'core'>) => !!ctx.core.origin() && (await ctx.core.autoEmailReady(`${ID}.held`));
/** Is there a deposit, and a way to pay it online now? */
export const paysOnline = async (ctx: Pick<Ctx, 'core'>, depositCents: number) => depositCents > 0 && (await ctx.core.payWays()).some((w) => !w.problem);

// ---- Public actions. ----
/** Where a cart lives: the public shop's cookie, or a kiosk's address (kiosk.ts). */
export interface CartPlace { get(): Promise<Cart | null>; make(): Promise<Cart>; added(key: string): string }

export async function addToCart(ctx: Ctx & { form: FormData }, shop: Shop, place: CartPlace) {
	const t = readTarget(ctx.form.get('target'));
	const qty = intOf(ctx.form, 'qty');
	const all = t ? await offers(ctx) : [];
	const p = t ? all.find((x) => x.key === targetKey(t)) : undefined;
	if (!p) return { ok: false, message: 'That isn’t in the shop any more.' };
	const d = await openDates(ctx, shop, str(ctx.form, 'from', 10), str(ctx.form, 'to', 10));
	if (!d) return {
		ok: false, message: 'Choose your pick-up and return dates first.',
		errors: { from: 'Choose the day you will pick the gear up.', to: 'Choose the day you will bring the gear back.' }
	};
	if (!d.ok) return { ok: false, message: 'Check the dates.', errors: d.errors };
	if (!qty || qty < 1) return { ok: false, message: 'Check how many.', errors: { qty: 'Enter how many you need: 1 or more.' }, values: { qty: str(ctx.form, 'qty', 4) } };
	const cart = await place.make();
	const held = await cartLines(ctx.db, cart.id);
	const had = Number(held.find((l) => l.target === p.key)?.qty ?? 0);
	const free = shownFree(await roomFor(ctx, d.dates, shop, all, held)(p));
	if (had + qty > free && !shop.counts) return {
		ok: false, message: had ? `There aren’t that many more of ${p.name} free for these dates (you have ${had} already).` : free ? `There aren’t that many of ${p.name} free for these dates.` : `${p.name} isn’t free for these dates.`,
		errors: { qty: had >= free ? 'Try other dates.' : 'Ask for fewer, or try other dates.' }, values: { qty: String(qty) }
	};
	if (had + qty > free) {
		const left = Math.max(0, free - had);
		// The app's own words, named, beside the box (the box has no browser limit, so the browser never answers first).
		const more = had ? 'more ' : '';
		const already = had ? ` (you have ${had} already)` : '';
		const message = left === 0
			? `No ${more}${p.name} free for these dates${already}.`
			: left === 1 ? `Only 1 ${more}${p.name} is free for these dates${already}.` : `Only ${left} ${more}of ${p.name} are free for these dates${already}.`;
		return { ok: false, message, errors: { qty: left === 0 ? 'Try other dates.' : `Enter ${left} or fewer.` }, values: { qty: String(qty) } };
	}
	const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${CL} WHERE cart_id = ?`, cart.id))?.n ?? 0);
	if (!had && n >= MAX_LINES) return { ok: false, message: `A cart holds at most ${MAX_LINES} different things. Check out these first.` };
	const now = ctx.now.toISOString();
	await ctx.db.run(`UPDATE ${CART} SET from_day = ?, to_day = ?, updated_at = ? WHERE id = ?`, d.dates.from, d.dates.to, now, cart.id);
	if (had) await ctx.db.run(`UPDATE ${CL} SET qty = ? WHERE cart_id = ? AND target = ?`, had + qty, cart.id, p.key);
	else await ctx.db.run(`INSERT INTO ${CL} (cart_id, target, qty, added_at) VALUES (?, ?, ?, ?)`, cart.id, p.key, qty, now);
	return { ok: true, redirect: place.added(p.key) };
}

export async function setDates(ctx: Ctx & { form: FormData }, shop: Shop, place: CartPlace) {
	const d = await openDates(ctx, shop, str(ctx.form, 'from', 10), str(ctx.form, 'to', 10));
	if (!d || !d.ok) return {
		ok: false, message: 'Check the dates.',
		errors: d ? d.errors : { from: 'Choose the day you will pick the gear up.', to: 'Choose the day you will bring the gear back.' },
		values: { from: str(ctx.form, 'from', 10), to: str(ctx.form, 'to', 10) }
	};
	const cart = await place.make();
	await ctx.db.run(`UPDATE ${CART} SET from_day = ?, to_day = ?, updated_at = ? WHERE id = ?`, d.dates.from, d.dates.to, ctx.now.toISOString(), cart.id);
	return { ok: true, message: `Dates changed to ${dayWords(d.dates.from)} to ${dayWords(d.dates.to)}. The prices and what is free below are for these dates.` };
}

export async function updateLine(ctx: Ctx & { form: FormData }, place: CartPlace) {
	const cart = await place.get();
	const t = readTarget(ctx.form.get('target'));
	if (!cart || !t) return { ok: false, message: 'Your cart is empty.' };
	const remove = ctx.form.get('remove') === '1';
	const qty = remove ? 0 : intOf(ctx.form, 'qty');
	const name = (await offers(ctx, t))[0]?.name ?? 'That';
	if (qty === null || qty > 999) return { ok: false, message: 'Check how many.', errors: { [`qty-${targetKey(t)}`]: 'Enter a whole number: 0 takes it out of the cart.' } };
	if (qty === 0) {
		await ctx.db.run(`DELETE FROM ${CL} WHERE cart_id = ? AND target = ?`, cart.id, targetKey(t));
		return { ok: true, message: `Took ${name} out of your cart.` };
	}
	await ctx.db.run(`UPDATE ${CL} SET qty = ? WHERE cart_id = ? AND target = ?`, qty, cart.id, targetKey(t));
	await ctx.db.run(`UPDATE ${CART} SET updated_at = ? WHERE id = ?`, ctx.now.toISOString(), cart.id);
	return { ok: true, message: `${name}: now ${qty} in your cart.` };
}

class Stop extends Error {
	constructor(public answer: Record<string, unknown>) {
		super('stop');
	}
}

/** What a press is told when its cart is gone and nobody here remembers what became of it (`earlier` does for ten minutes). */
const GONE = { ok: false, message: 'This order was just placed. We emailed you its link.' };
const CHECKOUT_FIELDS = ['name', 'email', 'phone', 'company', 'insurance', 'insurer', 'policy', 'coverage', 'expires'] as const;
export async function checkout(ctx: PublicContext & { form: FormData }, shop: Shop) {
	// A box people never see (hidden from screen readers and the keyboard too): filled in, it is a robot.
	if (str(ctx.form, 'website')) return { ok: false, message: 'We couldn’t take that order. Try again, or call us.' };
	const key = cartKey(ctx);
	let r: CheckedOut | null = await earlier(ctx, key);
	if (!r) {
		const cart = await cartOf(ctx);
		if (!cart) return { ok: false, message: 'Your cart is empty. Choose some gear first.' };
		r = await checkoutCart(ctx, shop, cart, key, ctx.form, null);
	}
	if (r.kind === 'answer') return r.answer;
	ctx.cookies?.delete('cart');
	return { ok: true, redirect: r.kind === 'held' ? `/pub/${ID}/confirm/${r.way === 'ask' ? 'asked' : 'sent'}` : `/pub/${ID}/order/${r.tok}` };
}

/** What a checkout ended in: an answer for the form (a refusal), an order placed (its token), or put aside with nothing
 *  booked, until the emailed link is opened (`link`) or staff say yes (`ask`). */
export type CheckedOut = { kind: 'answer'; answer: Record<string, unknown> } | { kind: 'placed'; tok: string; bookingId: number } | { kind: 'held'; way: 'link' | 'ask' };
/** At a kiosk (kiosk.ts): no certificate is taken on the screen (own insurance is shown at the counter), the Terms
 *  plugin's terms are agreed with a tick (`termsPrint`: the print of the terms shown), and the order says it came
 *  from a kiosk. */
export interface KioskCheckout { kioskId: number | null; termsPrint: string | null }

/** The checkout both the public shop and a kiosk run: the cart checked again (dates, what is free, prices), the
 *  customer's details, insurance, opening hours, then put aside until something stands behind it (guard.ts `wayFor`),
 *  or booked and invoiced in one transaction by `placeOrder`. */
export async function checkoutCart(ctx: Ctx, shop: Shop, cart: Cart, key: string | null, f: FormData, kiosk: KioskCheckout | null): Promise<CheckedOut> {
	const r = await checkoutOnce(ctx, shop, cart, key, f, kiosk);
	// Refused because another press of the same button got there first (the cart is gone, or its gear is booked): what that one made.
	return (r.kind === 'answer' && (await earlier(ctx, key))) || r;
}
async function checkoutOnce(ctx: Ctx, shop: Shop, cart: Cart, key: string | null, f: FormData, kiosk: KioskCheckout | null): Promise<CheckedOut> {
	const values = Object.fromEntries(CHECKOUT_FIELDS.map((k) => [k, str(f, k, 200)]));
	const no = (answer: Record<string, unknown>): CheckedOut => ({ kind: 'answer', answer });
	// Each cart gets a few tries an hour (the core also limits posts from one address).
	const hour = new Date(ctx.now.getTime() - 3_600_000).toISOString();
	const tries = cart.tries_at && cart.tries_at > hour ? cart.tries : 0;
	if (tries >= CHECKOUT_TRIES) return no({
		ok: false, code: 'too_many',
		message: kiosk ? 'That was tried too many times. Ask at the counter to book.' : 'That was tried too many times. Wait an hour, or call us to book.',
		values
	});
	await ctx.db.run(`UPDATE ${CART} SET tries = ?, tries_at = ? WHERE id = ?`, tries + 1, tries ? cart.tries_at : ctx.now.toISOString(), cart.id);
	// A new cart is free, so the network counts too. A kiosk is in the room, where staff see who stands at it.
	const net = kiosk ? null : (ctx.network ?? null);
	if (net && !(await take(ctx.db, `checkout:${net}`, CHECKOUTS_PER_NETWORK, ctx.now))) return no({
		ok: false, code: 'too_many',
		message: 'There were too many orders from your network in the last hour. Wait a while, or call us to book.', values
	});

	const call = kiosk ? 'Ask at the counter' : 'Call us';
	const v = await cartView(ctx, shop, cart);
	if (!v.lines.length) return no({ ok: false, message: 'Your cart is empty. Choose some gear first.' });
	// Passed, or closed since they were chosen (Opening hours), in the shop's own words: never about a person.
	if (!v.dates) return no({ ok: false, message: `${Object.values(v.dateErrors ?? {})[0] ?? 'Your dates need choosing first.'} Go back to your cart to choose other dates.`, values, dates: true });
	if (!v.pricing) return no({ ok: false, message: `Booking online isn’t open right now. ${call} to book.`, values });
	if (v.lines.some((l) => l.short)) return no({ ok: false, message: 'Some of your gear isn’t free for these dates any more. Go back to your cart to change it.', values });
	if (!v.price || v.price.unpriced) return no({ ok: false, message: `We can’t price some of this gear online yet. ${call} to book it.`, values });

	const errors: Record<string, string> = checkCustomer({ name: values.name, email: values.email, phone: values.phone, company: values.company }, await ctx.core.emailReady());
	const insurance = values.insurance;
	let cert: Record<string, unknown> | null = null;
	if (insurance !== 'waiver' && insurance !== 'own') errors.insurance = `Choose the ${shop.waiverLabel.toLowerCase()} or your own certificate of insurance.`;
	else if (insurance === 'own' && !kiosk) {
		const file = f.get('certificate');
		const bytes = file && typeof file === 'object' && 'arrayBuffer' in file && (file as File).size > 0 ? new Uint8Array(await (file as File).arrayBuffer()) : null;
		cert = { insurer: values.insurer, policy: values.policy, coverage: values.coverage, expires: values.expires, file: bytes ? { name: (file as File).name, bytes } : null };
		const check = await ctx.core.use<{ ok: boolean; errors?: Record<string, string> }>('insurance', 'checkCertificate', cert);
		if (check === null) errors.insurance = `We can’t take a certificate online right now. Choose the ${shop.waiverLabel.toLowerCase()}, or call us.`;
		else if (!check.ok) for (const [k, m] of Object.entries(check.errors ?? {})) errors[k === 'file' ? 'certificate' : k] = m;
	}
	let termsPrint: string | null = null;
	if (kiosk) {
		const shown = await termsShown(ctx);
		if (shown && shown.docs.length) {
			if (f.get('terms') !== 'yes') errors.terms = 'Tick that you agree to the rental terms.';
			else if ((kiosk.termsPrint ?? '') !== shown.print) return no({ ok: false, message: 'The rental terms changed while you were reading them. Read them again below, then tick and book.', values });
			else termsPrint = shown.print;
		}
	}
	if (Object.keys(errors).length) return no({ ok: false, message: 'Check your details.', errors, values });

	const { pickupAt, returnAt } = timesOf(v.dates, shop, ctx.zone);

	const lines = v.lines.map((l) => ({ target: l.key, qty: l.qty }));
	// Nothing is booked or invoiced until something stands behind the order (guard.ts). An address already on file has to
	// say so itself, unless the shopper is signed in to the customer portal as that customer.
	const onFile = await ctx.db.get<{ id: number; email: string }>(`SELECT id, email FROM borrowers WHERE lower(email) = ? ORDER BY id LIMIT 1`, values.email.toLowerCase());
	const signedInAs = cart.portal_session ? ((await ctx.core.use<{ borrowerId: number }>('portal', 'sessionBorrower', { sessionId: cart.portal_session }))?.borrowerId ?? null) : null;
	const mine = !!onFile && signedInAs === Number(onFile.id), mails = await mailsLink(ctx);
	const pays = await paysOnline(ctx, v.price.depositCents);
	const way = kiosk ? (!onFile || mine ? 'book' : 'link') : wayFor({ signedIn: mine, onFile: !!onFile, first: shop.first, paysOnline: pays, mails, approval: shop.approval });
	if (way !== 'book') {
		const r = kiosk && !mails
			? null
			: await holdOrder(ctx, shop, {
				way, onFile: onFile ? { id: Number(onFile.id), email: onFile.email } : null, cartId: cart.id, key, dates: v.dates, lines, insurance,
				cert, values, net, source: kiosk ? 'kiosk' : 'online'
			});
		if (r?.ok) return { kind: 'held', way };
		return no(kiosk || !r ? { ok: false, values, message: 'We can’t take this order here. Ask at the counter and we’ll book it with you.' } : r);
	}

	const tok = token();
	let made: Made;
	try {
		made = await ctx.core.transaction(async () => {
			// The cart is taken first: a second press waiting on this one finds it gone and goes to this order.
			await ctx.db.run(`DELETE FROM ${CL} WHERE cart_id = ?`, cart.id);
			if ((await ctx.db.run(`DELETE FROM ${CART} WHERE id = ?`, cart.id)).changes === 0) throw new Stop(GONE);
			const who = await ctx.core.findOrCreateBorrower({ name: values.name, email: values.email, phone: values.phone, group: values.company });
			if (!who.ok) throw new Stop({ ok: false, message: 'Check your details.', errors: { [who.field === 'group' ? 'company' : who.field]: who.message }, values });
			const r = await placeOrder(ctx, shop, {
				borrowerId: who.id, created: who.created, pickupAt, returnAt, lines, insurance, cert, tok, values,
				source: kiosk ? 'kiosk' : 'online', termsPrint, kioskId: kiosk?.kioskId ?? null, net
			});
			keep(placed, key, { tok });
			return r;
		});
	} catch (e) {
		if (e instanceof Stop) return no(e.answer);
		throw e;
	}
	await tellCustomer(ctx, shop, made.bookingId, made.told, tok);
	return { kind: 'placed', tok, bookingId: made.bookingId };
}

/** The Terms plugin's terms an invoice would print now, to agree to at a kiosk, or null without Terms. */
export async function termsShown(ctx: Ctx): Promise<{ docs: Array<{ heading: string; text: string }>; print: string } | null> {
	return ctx.core.use<{ docs: Array<{ heading: string; text: string }>; print: string }>('terms', 'shown', { kind: 'invoice', at: ctx.now.toISOString(), fill: {} });
}

export type Line = { target: string; qty: number };
/** Cart lines as the core books them: gear lines, and packages whole. */
const bookable = (lines: Line[]) => {
	const at = lines.map((l) => ({ t: readTarget(l.target)!, qty: l.qty }));
	return {
		lines: at.flatMap(({ t, qty }): Array<{ modelId?: number; kitModelId?: number; qty: number }> => (t.kind === 'm' ? [{ modelId: t.id, qty }] : t.kind === 'k' ? [{ kitModelId: t.id, qty }] : [])),
		sets: at.flatMap(({ t, qty }) => (t.kind === 'p' ? [{ id: t.id, qty }] : []))
	};
};
/** What a booking holds as its customer ordered it: each package with what is in it, then the gear beside them. */
async function itemsOf(ctx: Pick<Ctx, 'db' | 'core'>, bookingId: number): Promise<Array<{ name: string; qty: number; inside?: string[] }>> {
	const rows = await ctx.db.all<{ name: string; qty: number; model_id: number | null; option_id: number | null; kit_model_id: number | null }>(
		`SELECT l.model_id, l.option_id, l.kit_model_id, coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id WHERE l.booking_id = ? ORDER BY l.id`,
		bookingId
	);
	const on = (await ctx.core.use<BookedPackage[]>('packages', 'onBooking', { bookingId })) ?? [];
	const beside = apart(rows.map((r) => ({ name: r.name, qty: Number(r.qty), key: partKey({ modelId: r.model_id, optionId: r.option_id, kitModelId: r.kit_model_id }) })), on);
	return [...on.map((p) => ({ name: p.name, qty: p.qty, inside: partWords(p.parts, p.qty) })), ...beside.filter((l) => l.extra > 0).map((l) => ({ name: l.name, qty: l.extra }))];
}
/** An order just made, and which email says so. */
interface Made { bookingId: number; told: 'requested' | 'confirmed' | 'to_pay' }
/** Book, keep the certificate, make the invoice and the order: inside the caller's transaction (a Stop rolls it back).
 *  `approved`: staff said yes to it themselves, so it waits for nobody and nothing. */
async function placeOrder(
	ctx: Ctx, shop: Shop,
	o: {
		borrowerId: number; created: boolean; pickupAt: Date; returnAt: Date; lines: Line[]; insurance: string;
		cert: Record<string, unknown> | null; tok: string; values: Record<string, string>; source?: 'online' | 'kiosk';
		termsPrint?: string | null; kioskId?: number | null; net?: string | null; approved?: boolean
	}
): Promise<Made> {
	const values = o.values, asks = shop.approval && !o.approved;
	const b = await ctx.core.createBooking({ borrowerId: o.borrowerId, pickupAt: o.pickupAt, returnAt: o.returnAt, note: o.source === 'kiosk' ? 'Kiosk order' : 'Online order', ...bookable(o.lines) });
	// A refusal for someone already on file could be about them (a hold): only its fact is said, not its words.
	if (!b.ok) throw new Stop({
		ok: false,
		message: o.created
			? (shop.counts ? b.message : b.message.replace(/Only \d+[^.]*\./g, 'There aren’t enough free for these dates.')).replace(/ Choose an earlier return time\./g, ' Choose an earlier return date.').replace(/ Choose a later pickup time\./g, ' Choose a later pickup date.')
			: 'We couldn’t book this online. Call us and we’ll sort it out.',
		values
	});
	if (o.cert) {
		const c = await ctx.core.use<{ ok: boolean; errors?: Record<string, string> }>('insurance', 'addCertificate', { ...o.cert, borrowerId: o.borrowerId });
		if (!c?.ok) throw new Stop({
			ok: false, message: 'Check your certificate.',
			errors: { certificate: Object.values(c?.errors ?? {})[0] ?? 'We couldn’t keep your certificate. Try again.' }, values
		});
	}
	const inv = await ctx.core.use<MadeInvoice | { ok: false; message: string }>('pricing', 'invoiceForBooking', {
		bookingId: b.id, waiverBp: o.insurance === 'waiver' ? Math.round(shop.waiverPct * 100) : 0, waiverLabel: shop.waiverLabel,
		depositBp: Math.round(shop.depositPct * 100), issue: !asks
	});
	// From the website, with a deposit to pay online now: the gear is kept while they pay, not longer. At a kiosk and with
	// staff's own yes there is somebody to ask.
	const waits = !asks && !o.approved && o.source !== 'kiosk' && shop.holdMinutes > 0 && !!inv && inv.ok && inv.issued && (await paysOnline(ctx, inv.depositCents));
	if (waits) {
		const many = await tooManyUnpaid(ctx.db, { net: o.net ?? null, borrowerId: o.borrowerId });
		if (many) throw new Stop({ ok: false, code: 'too_many', message: many, values });
	}
	await ctx.db.run(
		`INSERT INTO ${O} (token_hash, booking_id, invoice_id, status, insurance, created_at, source, terms_print, pay_by, net) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		sha(o.tok), b.id, inv && inv.ok ? inv.id : null, asks ? 'requested' : 'confirmed', o.insurance, ctx.now.toISOString(),
		o.source ?? 'online', o.termsPrint ?? null, waits ? new Date(ctx.now.getTime() + shop.holdMinutes * 60_000).toISOString() : null,
		waits ? (o.net ?? null) : null
	);
	await ctx.core.audit('storefront_order', 'booking', b.id, {
		lines: o.lines.length, approval: asks,
		...(o.source === 'kiosk' ? { source: 'kiosk', ...(o.kioskId ? { kiosk: o.kioskId } : {}), terms: !!o.termsPrint } : {})
	});
	return { bookingId: b.id, told: asks ? 'requested' : waits ? 'to_pay' : 'confirmed' };
}

/** Put the order aside, nothing booked: until the link emailed to its address is opened (`link`), or staff say yes
 *  (`ask`). The cart's contents move into it. */
async function holdOrder(
	ctx: Ctx, shop: Shop,
	o: {
		way: 'link' | 'ask'; onFile: { id: number; email: string } | null; net: string | null; source: 'online' | 'kiosk'; cartId: number; key: string | null;
		dates: Dates; lines: Line[]; insurance: string; cert: Record<string, unknown> | null; values: Record<string, string>
	}
) {
	const origin = ctx.core.origin(), email = o.onFile?.email ?? o.values.email, about = { entity: o.onFile ? 'borrower' : 'plugin', id: o.onFile?.id ?? null };
	if (o.way === 'ask') {
		// One place can't fill the staff's list. Kept as a count for them (their page says how many were turned away).
		const waiting = o.net
			? Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${HELD} WHERE way = 'ask' AND used_at IS NULL AND expires_at > ? AND net = ?`, ctx.now.toISOString(), o.net))?.n ?? 0)
			: 0;
		if (waiting >= ASKS_PER_NETWORK) {
			await ctx.core.audit('storefront_turned_away', about.entity, about.id, { why: 'asks' });
			return { ok: false, code: 'too_many', message: 'We already have several requests from you. We’ll get in touch about those first, or call us.', values: o.values };
		}
	} else {
		// A new cart is free, so the count is kept by the address it would email: nobody can fill somebody's inbox from here.
		if (!(await take(ctx.db, `link:${sha(email.toLowerCase())}`, LINKS_PER_ADDRESS, ctx.now)) || (o.net && !(await take(ctx.db, `links:${o.net}`, LINKS_PER_NETWORK, ctx.now))))
			return { ok: false, code: 'too_many', message: 'We have already emailed several orders to confirm. Open one of those emails, or wait an hour and try again.', values: o.values };
	}
	const t = token();
	const until = new Date(ctx.now.getTime() + (o.way === 'ask' ? ASK_DAYS * 24 : HELD_HOURS) * 3_600_000);
	const cert = o.cert
		? {
			...o.cert,
			file: (o.cert.file as { name: string; bytes: Uint8Array } | null)
				? { name: (o.cert.file as { name: string }).name, b64: Buffer.from((o.cert.file as { bytes: Uint8Array }).bytes).toString('base64') }
				: null
		}
		: null;
	// The cart is taken first. Gone already: another press of the same button booked it or put it aside, and that one counts.
	const took = await ctx.core.transaction(async () => {
		await ctx.db.run(`DELETE FROM ${CL} WHERE cart_id = ?`, o.cartId);
		if ((await ctx.db.run(`DELETE FROM ${CART} WHERE id = ?`, o.cartId)).changes === 0) return false;
		await ctx.db.run(
			`INSERT INTO ${HELD} (token_hash, borrower_id, way, name, email, phone, company, net, source, from_day, to_day, lines, insurance, cert, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			sha(t), o.onFile?.id ?? null, o.way, o.values.name, email, o.values.phone, o.values.company, o.net, o.source, o.dates.from, o.dates.to, JSON.stringify(o.lines), o.insurance, cert ? JSON.stringify(cert) : null, ctx.now.toISOString(), until.toISOString()
		);
		await ctx.core.audit(o.way === 'ask' ? 'storefront_asked' : 'storefront_order_held', about.entity, about.id, { lines: o.lines.length });
		keep(aside, o.key, { way: o.way });
		return true;
	});
	if (!took) return GONE;
	ctx.cookies?.delete('cart');
	if (o.way === 'ask') return { ok: true };
	const names = new Map((await offers(ctx)).map((p) => [p.key, p.name]));
	await ctx.core.autoEmail(`${ID}.held`, {
		to: email, kind: 'storefront_held', secret: true, until, ...(o.onFile ? { about: { entity: 'borrower', id: o.onFile.id } } : {}),
		values: {
			shop: shop.name, link: ctx.confirmAt?.(t)
				?? `${origin}/pub/${ID}/confirm/${t}`, pickup: `${dayWords(o.dates.from)}, ${clockWords(shop.pickup)}`, return: `${dayWords(o.dates.to)}, by ${clockWords(shop.ret)}`,
			items: o.lines.map((l) => `${l.qty} × ${names.get(l.target) ?? 'Gear'}`).join('\n'), hours: String(HELD_HOURS), contact: shop.contact ? `Questions: ${shop.contact}` : ''
		}
	});
	return { ok: true };
}

export interface Held {
	id: number; borrower_id: number | null; way: 'link' | 'ask'; name: string; email: string; phone: string; company: string;
	net: string | null; source: string; created_at: string; from_day: string; to_day: string; lines: string; insurance: string;
	cert: string | null; expires_at: string; used_at: string | null
}
/** The button on the emailed link: the order put aside is taken once, inside the transaction that books it. */
export async function confirmHeld(ctx: PublicContext & { form: FormData }, shop: Shop) {
	const t = str(ctx.form, 'token', 60);
	if (t !== ctx.rest) return { ok: false, message: NO_LINK };
	const r = await confirmByToken(ctx, shop, t);
	return r.ok ? { ok: true, redirect: `/pub/${ID}/order/${r.tok}` } : r.answer;
}
const NO_LINK = 'This link doesn’t work. Place the order again, or call us.';
/** Books an order put aside, by the token its emailed link carries. */
export async function confirmByToken(ctx: Ctx, shop: Shop, t: string): ReturnType<typeof takeHeld> {
	if (!isToken(t)) return { ok: false, answer: { ok: false, message: NO_LINK } };
	return takeHeld(ctx, shop, await ctx.db.get<Held>(`SELECT * FROM ${HELD} WHERE token_hash = ? AND way = 'link'`, sha(t)), false);
}
/** Books an order that was put aside, once: its link was opened, or (`approved`) staff said yes. */
export async function takeHeld(ctx: Ctx, shop: Shop, h: Held | undefined, approved: boolean): Promise<{ ok: true; tok: string; bookingId: number } | { ok: false; answer: Record<string, unknown> }> {
	const no = (message: string) => ({ ok: false as const, answer: { ok: false, message } });
	const gone = approved ? 'That request was already decided.' : 'This link has been used or has expired. Place the order again, or call us.';
	if (!h || h.used_at || h.expires_at <= ctx.now.toISOString()) return no(gone);
	const dates = { from: h.from_day, to: h.to_day };
	const { pickupAt, returnAt } = timesOf(dates, shop, ctx.zone);
	if (pickupAt <= ctx.now) return no(`The pick-up day has passed, so this order can’t be booked.${approved ? '' : ' Place a new order for other dates.'}`);
	const hours = await ctx.core.use<{ problem: string | null }>('hours', 'checkTimes', { pickupAt: pickupAt.toISOString(), returnAt: returnAt.toISOString() });
	if (hours?.problem) return no(`${hours.problem}${approved ? '' : ' Place a new order for other dates.'}`);
	let cert: Record<string, unknown> | null = null;
	if (h.cert) {
		const c = JSON.parse(h.cert) as Record<string, unknown> & { file: { name: string; b64: string } | null };
		cert = { ...c, file: c.file ? { name: c.file.name, bytes: new Uint8Array(Buffer.from(c.file.b64, 'base64')) } : null };
	}
	const tok = token();
	let made: Made;
	try {
		made = await ctx.core.transaction(async () => {
			// What it held about them goes with it: the person's own record has it now.
			const won = await ctx.db.run(
				`UPDATE ${HELD} SET used_at = ?, cert = NULL, name = '', email = '', phone = '', company = '', net = NULL WHERE id = ? AND used_at IS NULL AND expires_at > ?`,
				ctx.now.toISOString(), h.id, ctx.now.toISOString()
			);
			if (!won.changes) throw new Stop({ ok: false, message: gone });
			const who = h.borrower_id
				? { ok: true as const, id: Number(h.borrower_id), created: false }
				: await ctx.core.findOrCreateBorrower({ name: h.name, email: h.email, phone: h.phone, group: h.company });
			if (!who.ok) throw new Stop({ ok: false, message: who.message });
			return placeOrder(ctx, shop, {
				borrowerId: who.id, created: who.created || approved, pickupAt, returnAt, lines: JSON.parse(h.lines) as Line[],
				insurance: h.insurance, cert, tok, values: {}, source: h.source === 'kiosk' ? 'kiosk' : 'online', net: ctx.network ?? h.net,
				approved
			});
		});
	} catch (e) {
		if (e instanceof Stop) return { ok: false, answer: e.answer };
		throw e;
	}
	await tellCustomer(ctx, shop, made.bookingId, made.told, tok);
	return { ok: true, tok, bookingId: made.bookingId };
}

/** From the customer portal (Book again, Shop for gear): take its one-time handoff, link this cart to the portal's
 *  session (an order from it books at once while that session lasts) and fill it with the rental's gear. */
export async function takePortal(ctx: PublicContext) {
	const t = ctx.rest.slice('portal/'.length);
	const h = isToken(t) ? await ctx.core.use<{ sessionId: number; borrowerId: number; lines: Line[] }>('portal', 'takeHandoff', { token: t }) : null;
	if (!h) return { missing: 'This link has been used or has expired. Go back to your account and try again.' };
	const cart = await cartOrNew(ctx);
	if (!h.lines.length) {
		await fillCart(ctx, cart, { sessionId: h.sessionId });
		return { redirect: HOME };
	}
	const { kept, left } = await fillCart(ctx, cart, h);
	return { redirect: `${CART_PATH}?again=${kept}${left ? `&left=${left}` : ''}` };
}
/** Link a cart to the customer signed in with `sessionId`, and with `lines` put those in it instead of what it holds, as
 *  far as they are on the shop. */
export async function fillCart(ctx: Pick<Ctx, 'db' | 'core' | 'now'>, cart: Cart, h: { sessionId: number; lines?: Line[] }): Promise<{ kept: number; left: number }> {
	await ctx.db.run(`UPDATE ${CART} SET portal_session = ?, updated_at = ? WHERE id = ?`, h.sessionId, ctx.now.toISOString(), cart.id);
	cart.portal_session = h.sessionId;
	if (!h.lines?.length) return { kept: 0, left: 0 };
	const shown = new Set((await offers(ctx)).map((p) => p.key));
	const keep = new Map<string, number>();
	for (const l of h.lines) if (shown.has(l.target)) keep.set(l.target, Math.min(999, (keep.get(l.target) ?? 0) + l.qty));
	await ctx.db.run(`DELETE FROM ${CL} WHERE cart_id = ?`, cart.id);
	await ctx.db.run(`UPDATE ${CART} SET from_day = NULL, to_day = NULL WHERE id = ?`, cart.id);
	for (const [target, qty] of keep) await ctx.db.run(`INSERT INTO ${CL} (cart_id, target, qty, added_at) VALUES (?, ?, ?, ?)`, cart.id, target, qty, ctx.now.toISOString());
	return { kept: keep.size, left: new Set(h.lines.map((l) => l.target)).size - keep.size };
}

/** The customer's email: what they booked, the total and the deposit, and the link to pay (once confirmed). */
export async function tellCustomer(
	ctx: Pick<PublicContext, 'db' | 'core' | 'zone'>, shop: Shop, bookingId: number,
	what: 'requested' | 'confirmed' | 'declined' | 'to_pay' | 'let_go', tok: string | null
) {
	const b = await ctx.db.get<{ email: string; pickup_at: string; return_at: string }>(
		`SELECT br.email, b.pickup_at, b.return_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?`, bookingId
	);
	if (!b) return;
	const o = await ctx.db.get<{ pay_by: string | null; invoice_id: number | null }>(`SELECT pay_by, invoice_id FROM ${O} WHERE booking_id = ? ORDER BY id DESC LIMIT 1`, bookingId);
	await ctx.core.autoEmail(`${ID}.${what}`, {
		to: b.email, kind: `storefront_${what}`, bookingId,
		values: async () => {
			const inv = await ctx.core.use<InvoiceSummary>('pricing', 'invoiceSummary', { bookingId });
			const items = await itemsOf(ctx, bookingId);
			return {
				shop: shop.name, booking: String(bookingId), pickup: `${day(b.pickup_at, ctx.zone)}, ${clockWords(shop.pickup)}`, return: `${day(b.return_at, ctx.zone)}, by ${clockWords(shop.ret)}`,
				items: items.flatMap((i) => [`${i.qty} × ${i.name}`, ...(i.inside ?? []).map((x) => `   ${x}`)]).join('\n'),
				total: inv
					? [
						`Total: ${money(inv.totalCents, inv.currency)}`,
						...(inv.depositCents ? [`Deposit due now: ${money(inv.depositCents, inv.currency)}`, `Balance later: ${money(Math.max(0, inv.totalCents - inv.depositCents), inv.currency)}`] : [])
					].join('\n')
					: '',
				pay: inv?.payUrl && inv.status === 'open' && (what === 'confirmed' || what === 'to_pay')
					? `Pay ${inv.paidCents ? 'the rest' : inv.depositCents ? 'the deposit' : 'online'}: ${inv.payUrl}`
					: '',
				by: o?.pay_by ? when(o.pay_by, ctx.zone) : '',
				link: tok && ctx.core.origin() ? `Your booking: ${ctx.core.origin()}/pub/${ID}/order/${tok}` : '',
				contact: shop.contact ? `Questions: ${shop.contact}` : ''
			};
		}
	});
}

const HOLES = [
	{ key: 'shop', label: 'the shop’s name' }, { key: 'pickup', label: 'the pick-up day and time' },
	{ key: 'return', label: 'the return day and time' }, { key: 'items', label: 'the gear, a line each' },
	{ key: 'contact', label: 'how to reach you' }
];
const ORDER = [...HOLES, { key: 'booking', label: 'its number' }, { key: 'total', label: 'the total, deposit and balance' }, { key: 'link', label: 'the link to their booking' }];
export const autoEmails: AutoEmail[] = [
	{
		key: 'held', label: 'Confirm an online order',
		when: 'Someone orders online with an address you already have, or is new and there is no deposit to pay online', to: 'That address',
		without: 'Those orders wait for you on the Storefront page while this is off: nothing else proves who placed them.',
		subject: 'Confirm your booking with {{shop}}',
		body: 'An order was placed on our website with this email address. We book it when you confirm that it’s yours:\n\n{{link}}\n\nPick up: {{pickup}}\nBring back: {{return}}\n{{items}}\n\nThe link works for {{hours}} hours. Open it and press “Confirm my booking”. Nothing is booked or charged until you do.\n\nIf you didn’t place this order, ignore this email: nothing happens without the link.\n\n{{contact}}',
		placeholders: [...HOLES, { key: 'link', label: 'the link (leave it in: without it the email is no use)' }, { key: 'hours', label: 'how long the link works' }]
	},
	{
		key: 'requested', label: 'Online request received', when: 'Someone asks for a booking online that you approve first',
		to: 'The customer', subject: 'We have your booking request, {{shop}}',
		body: 'Thanks. We have your booking request (number {{booking}}) and will confirm it soon. We’ll email you then with the link to pay the deposit.\n\nPick up: {{pickup}}\nBring back: {{return}}\n\n{{items}}\n\n{{total}}\n\n{{link}}\n\n{{contact}}',
		placeholders: ORDER
	},
	{
		key: 'to_pay', label: 'Online booking waiting for its deposit', when: 'An online booking is made and its deposit isn’t paid yet',
		to: 'The customer', subject: 'Pay the deposit to keep your booking with {{shop}}',
		body: 'Thanks. We are keeping your gear (booking {{booking}}) until {{by}} while you pay the deposit. After that it’s free for somebody else.\n\n{{pay}}\n\nPick up: {{pickup}}\nBring back: {{return}}\n\n{{items}}\n\n{{total}}\n\n{{link}}\n\n{{contact}}',
		placeholders: [...ORDER, { key: 'pay', label: 'the link to pay the deposit' }, { key: 'by', label: 'when the deposit has to be paid by' }]
	},
	{
		key: 'let_go', label: 'Online booking let go', when: 'The deposit of an online booking wasn’t paid in time', to: 'The customer',
		subject: 'We let your booking with {{shop}} go',
		body: 'The deposit for your booking (number {{booking}}) wasn’t paid in time, so we let the gear go. Nothing was charged and nothing is owed.\n\nPick up: {{pickup}}\nBring back: {{return}}\n\n{{items}}\n\nStill need it? Place the order again on our website.\n\n{{contact}}',
		placeholders: ORDER.filter((x) => x.key !== 'total' && x.key !== 'link')
	},
	{
		key: 'confirmed', label: 'Online booking confirmed',
		when: 'An online booking is made with nothing to pay first, its deposit is paid, or you approve one', to: 'The customer',
		subject: 'Your booking with {{shop}} is confirmed',
		body: 'Thanks. Your booking (number {{booking}}) is confirmed.\n\nPick up: {{pickup}}\nBring back: {{return}}\n\n{{items}}\n\n{{total}}\n\n{{pay}}\n\n{{link}}\n\n{{contact}}',
		placeholders: [...ORDER, { key: 'pay', label: 'the link to pay the deposit' }]
	},
	{
		key: 'declined', label: 'Online request declined', when: 'You decline an online request', to: 'The customer',
		subject: 'Your booking request with {{shop}}',
		body: 'We’re sorry: we can’t take your booking (number {{booking}}) for these dates. Nothing has been charged.\n\nPick up: {{pickup}}\nBring back: {{return}}\n\n{{items}}\n\n{{contact}}',
		placeholders: ORDER.filter((x) => x.key !== 'total' && x.key !== 'link')
	}
];

/** An order by its token, in words: the booking's number and state, when, what, insurance, the money and the way to
 *  pay. Null for a token that finds nothing. The public order page and a kiosk's done screen both show it. */
export async function orderView(ctx: Ctx, shop: Shop, tok: string) {
	if (!isToken(tok)) return null;
	const o = await ctx.db.get<{
		id: number; booking_id: number; status: string; insurance: string; created_at: string; pay_by: string | null; invoice_id: number | null
	}>(`SELECT id, booking_id, status, insurance, created_at, pay_by, invoice_id FROM ${O} WHERE token_hash = ?`, sha(tok));
	if (!o) return null;
	const b = await ctx.core.booking(o.booking_id);
	const items = await itemsOf(ctx, o.booking_id);
	const inv = await ctx.core.use<InvoiceSummary>('pricing', 'invoiceSummary', { bookingId: o.booking_id });
	const cancelled = b?.status === 'cancelled' || o.status === 'declined';
	const state = o.status === 'let_go'
		? 'let_go'
		: o.status === 'paid_late' || o.status === 'late_done' ? 'paid_late' : cancelled ? 'cancelled' : o.status === 'requested' ? 'requested' : b?.status === 'returned' ? 'done' : 'confirmed';
	const cur = inv?.currency ?? 'USD';
	// The waiver line (kind 'waiver'; 'other' on orders made before it had a kind of its own).
	const waiver = inv?.lines.filter((l) => l.kind === 'waiver' || l.kind === 'other').reduce((n, l) => n + l.amountCents, 0) ?? 0;
	const payOpen = !cancelled && !!inv?.payPath && inv.status === 'open';
	// Said only while it is still to pay: the minute it is paid, the minute's job clears it.
	const payBy = payOpen && o.pay_by && !inv!.paidCents ? o.pay_by : null;
	return {
		number: o.booking_id, state, payBy, payByText: payBy ? when(payBy, ctx.zone) : null,
		pickup: b ? `${day(b.pickup_at, ctx.zone)}, ${clockWords(shop.pickup)}` : '',
		ret: b ? `${day(b.return_at, ctx.zone)}, by ${clockWords(shop.ret)}` : '',
		items,
		insurance: o.insurance === 'own' ? 'Your own certificate of insurance' : shop.waiverLabel,
		money: inv
			? {
					rental: money(inv.rentalCents, cur), waiver: waiver ? money(waiver, cur) : '', waiverLabel: shop.waiverLabel, tax: money(inv.taxCents, cur), taxed: inv.taxCents > 0,
					total: money(inv.totalCents, cur), deposit: inv.depositCents ? money(inv.depositCents, cur) : '', later: money(Math.max(0, inv.totalCents - inv.depositCents), cur),
					paid: inv.paidCents ? money(inv.paidCents, cur) : '', owed: money(inv.owedCents, cur), allPaid: inv.status === 'paid', number: inv.number
				}
			: null,
		pay: payOpen
			? { href: inv!.payPath, url: inv!.payUrl, text: inv!.paidCents === 0 && inv!.depositCents ? `Pay the ${money(inv!.depositCents, cur)} deposit` : `Pay ${money(inv!.owedCents, cur)}` }
			: null,
		contact: shop.contact,
		/** The same as numbers and times, for a program (visitor.ts). */
		exact: { pickupAt: b?.pickup_at ?? null, returnAt: b?.return_at ?? null, invoice: inv }
	};
}

/** How long a kiosk's done screen shows its order at most, even if nobody presses Done. */
export const KIOSK_DONE_MINUTES = 15;
/** Is a kiosk order's done screen still showing (made at a kiosk, Done not pressed, and recent)? After Done or Start
 *  over, the kiosk's Back button finds the start again, never the last customer's booking. The emailed link to the
 *  order's own page is not touched. */
export async function kioskOrderOpen(db: PluginDb, tok: string, now: Date): Promise<boolean> {
	if (!isToken(tok)) return false;
	const o = await db.get<{ created_at: string; kiosk_closed_at: string | null }>(`SELECT created_at, kiosk_closed_at FROM ${O} WHERE token_hash = ? AND source = 'kiosk'`, sha(tok));
	return !!o && !o.kiosk_closed_at && now.getTime() - Date.parse(o.created_at) < KIOSK_DONE_MINUTES * 60_000;
}
/** Done (or Start over) on a kiosk's done screen: that address shows the start from now on. */
export async function closeKioskOrder(db: PluginDb, tok: string | null, now: Date) {
	if (!tok || !isToken(tok)) return;
	await db.run(`UPDATE ${O} SET kiosk_closed_at = ? WHERE token_hash = ? AND source = 'kiosk' AND kiosk_closed_at IS NULL`, now.toISOString(), sha(tok));
}

/** A kiosk's cart and its lines go (Start over, or nobody touched it for a while). */
export async function dropKioskCart(db: PluginDb, tok: string | null) {
	const c = await cartByToken(db, tok, true);
	if (!c) return;
	await db.run(`DELETE FROM ${CL} WHERE cart_id = ?`, c.id);
	await db.run(`DELETE FROM ${CART} WHERE id = ?`, c.id);
}
