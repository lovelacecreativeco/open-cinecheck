// The shop for somebody else's page (opencinecheck.com/docs/developers/shop-api): what a visitor does on /gear, /cart and the checkout, for a website
// or an app of your own. Every address runs the same functions as the shop's own pages, so prices, what is free, the
// limits and what has to stand behind an order (guard.ts) can't differ between the two. A cart, an order and a customer's
// session are random tokens the caller keeps and sends in a header: never in an address, which is written down in logs.
import type { ApiContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { ApiAnswer, ApiCall, ApiRoute } from '../../lib/plugin-api.ts';
import { Bad, fault, fields, intField, listOf, nullable, ok, S, shape as named, textField } from '../../lib/api-kit.ts';
import type { CartPrice } from '../pricing/services.ts';
import { certificate, ownReturn, refusal, SESSION_HEADER, withParam } from '../visitor-kit.ts';
import { take } from './guard.ts';
import type * as Main from './index.ts';
import type { Place, WeekHours } from './shop.ts';

type Deps = Pick<typeof Main, 'shopFor'
	| 'shopOpen'
	| 'cartByToken'
	| 'newCart'
	| 'cartView'
	| 'cartKeyOf'
	| 'placedToken'
	| 'checkoutCart'
	| 'addToCart'
	| 'setDates'
	| 'updateLine'
	| 'orderView'
	| 'confirmByToken'
	| 'placesOf'
	| 'fillCart'
	| 'mailsLink'
	| 'paysOnline'>;
type Json = Record<string, unknown>;

/** Carts one network may start in an hour. A cart holds nothing back from anybody: this only keeps the table small. */
export const CARTS_PER_NETWORK = 120;
const MAX_ITEMS = 30;

class Refused extends Error {
	readonly answer: Json;
	constructor(answer: Json) {
		super('refused');
		this.answer = answer;
	}
}

const CENTS = { type: 'integer', description: 'In cents.' };
const DAY = { type: 'string', format: 'date', description: 'Like 2027-03-14.' };
const PRICE = {
	type: 'object',
	properties: {
		currency: S.str, days: { type: 'string', description: 'How the days came to the charge, in words.' }, rental_cents: CENTS,
		waiver_cents: CENTS, tax_cents: CENTS, total_cents: CENTS, deposit_cents: { type: 'integer', description: 'What is paid now.' },
		later_cents: { type: 'integer', description: 'What is paid later.' }
	}
};
const ITEMS = {
	type: 'array', maxItems: MAX_ITEMS,
	description: 'What to change: how many of each there should be. 0 takes it out; what isn’t named stays.',
	items: { type: 'object', required: ['key', 'qty'], properties: { key: { type: 'string', description: 'A product’s `key`.' }, qty: { type: 'integer', minimum: 0, maximum: 999 } } }
};
const CERTIFICATE = {
	type: 'object', description: 'With `insurance` own: the customer’s certificate of insurance.',
	properties: {
		insurer: S.str, policy: S.str, coverage: { type: 'string', description: 'What it covers, like 1,000,000.' }, expires: DAY,
		file_name: S.str, file_base64: { type: 'string', description: 'A PDF, JPEG or PNG of up to 3 MB, as base64.' }
	}
};

export const visitorSchemas = {
	ShopInfo: {
		type: 'object',
		properties: {
			open: { type: 'boolean', description: 'False while nothing is on the shop: nothing can be ordered.' },
			name: S.str, tagline: S.str, about: S.str, contact: S.str, time_zone: S.str, today: DAY,
			pickup_time: { type: 'string', description: 'When gear is picked up on the first day, like 10:00.' }, return_time: S.str, max_days: { type: 'integer', description: 'The longest rental.' },
			hours: listOf({ type: 'object', properties: { weekday: { type: 'integer', description: '1 is Monday, 7 is Sunday.' }, opens: S.str, closes: S.str } }),
			places: listOf({ type: 'object', properties: { name: S.str, street: S.str, city: S.str, region: S.str, postal: S.str, country: S.str, phone: S.str, hours: S.str } }),
			insurance: {
				type: 'object', description: 'The two choices at checkout.',
				properties: { waiver_label: S.str, waiver_percent: { type: 'number' }, own_certificate: { type: 'boolean', description: 'A certificate can be sent.' } }
			},
			deposit_percent: { type: 'number' },
			pay_online: { type: 'boolean', description: 'A deposit can be paid online.' },
			approval: { type: 'boolean', description: 'Staff say yes to every order first.' },
			hold_minutes: { type: 'integer', description: 'How long gear is kept while its deposit is paid. 0: until staff let it go.' },
			sign_in: { type: 'boolean', description: 'Customers can sign in (the Customer portal plugin, with email set up).' },
			pages: { type: 'object', description: 'The shop’s own pages, to send somebody to.', properties: { shop: S.str, cart: S.str, account: nullable(S.str) } }
		}
	},
	ShopCart: {
		type: 'object',
		properties: {
			token: { type: 'string', description: 'Only in the answer that makes the cart. Keep it (in the browser’s storage) and send it as `X-Cart`.' },
			from: nullable(DAY), to: nullable(DAY),
			items: listOf({
				type: 'object',
				properties: {
					key: S.str, name: S.str, qty: S.int, includes: listOf(S.str),
					free: nullable({ type: 'integer', description: 'How many are free for the dates, at most 99. Null without dates, and while the shop keeps its numbers to itself (`enough` still says).' }),
					enough: nullable({ type: 'boolean', description: 'As many as asked for are free. Null without dates.' }),
					day_cents: nullable(CENTS),
					amount_cents: nullable({ type: 'integer', description: 'For all of them for the whole time, before tax.' }), url: S.str
				}
			}),
			gone: { type: 'integer', description: 'Things that were in it and aren’t on the shop any more.' },
			price: nullable({ ...PRICE, description: 'Without the damage waiver. Null until there are dates and gear.' }),
			price_with_waiver: nullable(PRICE),
			ready: { type: 'boolean', description: 'It can be checked out: dates that are open, everything free and priced.' },
			problem: nullable({ type: 'string', description: 'Why not, in words for the customer.' })
		}
	},
	NewShopCart: { type: 'object', properties: { from: DAY, to: DAY, items: ITEMS, again: { type: 'integer', description: 'With `X-Session`: one of their own rentals, to start from its gear.' } } },
	ShopCartChange: { type: 'object', properties: { from: DAY, to: DAY, items: ITEMS } },
	ShopCheckout: {
		type: 'object', required: ['insurance'],
		properties: {
			name: { type: 'string', maxLength: 120 }, email: { type: 'string', maxLength: 120 }, phone: { type: 'string', maxLength: 40 }, company: { type: 'string', maxLength: 80 },
			insurance: { type: 'string', enum: ['waiver', 'own'], description: 'The damage waiver, or their own certificate.' }, certificate: CERTIFICATE,
			return_to: {
				type: 'string',
				description: 'A page on your site for the emailed link, when the order has to be confirmed first: it opens with `?confirm=` and a code for `POST /shop/confirm`. Left out: the link opens the shop’s own page.'
			}
		}
	},
	ShopPlaced: {
		type: 'object',
		properties: {
			state: {
				type: 'string', enum: ['placed', 'check_email', 'asked'],
				description: 'placed: booked. check_email: nothing is booked until they open the link we emailed. asked: nothing is booked until staff say yes; they hear by email or phone.'
			},
			message: { type: 'string', description: 'The same in words for the customer.' },
			order_token: nullable({ type: 'string', description: 'With `placed`: send it as `X-Order` to read the order. Whoever has it sees the order.' }),
			order: nullable(named('ShopOrder'))
		}
	},
	ShopConfirm: { type: 'object', required: ['code'], properties: { code: { type: 'string', description: 'From the address the emailed link opened (`confirm`).' } } },
	ShopOrder: {
		type: 'object',
		properties: {
			number: { type: 'integer', description: 'The booking’s number.' },
			state: {
				type: 'string', enum: ['requested', 'confirmed', 'let_go', 'paid_late', 'cancelled', 'done'],
				description: 'requested: staff look at it first. let_go: the deposit wasn’t paid in time, and the gear is free again. paid_late: money came after that, and staff sort it out.'
			},
			pickup_at: nullable(S.time), return_at: nullable(S.time),
			items: listOf({ type: 'object', properties: { name: S.str, qty: S.int, includes: listOf(S.str) } }),
			insurance: S.str,
			invoice: nullable({
				type: 'object',
				properties: {
					number: nullable(S.str), status: { type: 'string', enum: ['draft', 'open', 'paid', 'void'] }, currency: S.str,
					rental_cents: CENTS, tax_cents: CENTS, total_cents: CENTS, deposit_cents: CENTS, paid_cents: CENTS, owed_cents: CENTS
				}
			}),
			pay_url: nullable({ type: 'string', description: 'The page to pay on, ours: send them there. Null when there is nothing to pay online.' }),
			pay_by: nullable({
				type: 'string', format: 'date-time',
				description: 'The gear is kept until then while the deposit isn’t paid. Null once something is paid, and for an order that doesn’t wait for a deposit.'
			}),
			contact: S.str
		}
	}
};

const CART_HEADER = { name: 'x-cart', type: 'string', required: true, description: 'The cart’s token.' } as const;
const ORDER_HEADER = { name: 'x-order', type: 'string', required: true, description: 'The order’s token.' } as const;
const visitor = { scope: 'any', visitor: 'only', tool: false } as const;

/** Who is signed in, asked of the Customer portal. */
interface Session { sessionId: number; borrowerId: number; name: string; email: string; phone: string }

/** The routes, with the shop's own functions handed in (index.ts makes them, and reads this file). */
export function visitorRoutes(d: Deps): ApiRoute[] {
	const shopNow = async (ctx: Ctx) => ({ ...(await d.shopFor(ctx, ctx.program ?? 'Our shop')), open: await d.shopOpen(ctx) });
	const withNet = (ctx: Ctx, call: ApiCall) => ({ ...ctx, network: call.network });
	const closed = () => fault(409, 'shop_closed', 'Nothing can be ordered online right now.');
	const noCart = () => fault(404, 'no_cart', 'That cart isn’t here any more. Start a new one.');

	async function session(ctx: Ctx, call: ApiCall): Promise<Session | null | ApiAnswer> {
		const token = call.headers?.['x-session'];
		if (!token) return null;
		return (await ctx.core.use<Session>('portal', 'sessionByToken', { token, origins: call.site?.origins ?? [] }))
			?? fault(401, 'signed_out', 'They are signed out. Sign in again, or go on without `X-Session`.');
	}
	const isAnswer = (x: unknown): x is ApiAnswer => !!x && typeof x === 'object' && 'status' in x;

	const priceOf = (p: CartPrice | null) =>
		p && {
			currency: p.currency, days: p.daysWords, rental_cents: p.rentalCents, waiver_cents: p.waiverCents, tax_cents: p.taxCents,
			total_cents: p.totalCents, deposit_cents: p.depositCents, later_cents: p.laterCents
		};
	async function cartOut(ctx: Ctx, shop: Main.Shop, cart: Main.Cart, tok?: string) {
		const v = await d.cartView(ctx, shop, cart);
		const amounts = new Map((v.price?.lines ?? []).map((l) => [l.modelId ? `m${l.modelId}` : l.kitModelId ? `k${l.kitModelId}` : `p${l.packageId}`, l]));
		const problem = !v.lines.length
			? 'The cart is empty.'
			: v.dateErrors
				? Object.values(v.dateErrors)[0]
				: !v.dates
					? 'Choose the pick-up and return days first.'
					: v.lines.some((l) => l.short)
						? 'Some of this isn’t free for these dates.'
						: !v.pricing ? 'Booking online isn’t open right now.' : !v.canCheckout ? 'Some of this can’t be priced online.' : null;
		return {
			...(tok ? { token: tok } : {}),
			from: v.rawDates?.from ?? null, to: v.rawDates?.to ?? null,
			items: v.lines.map((l) =>
				({
					key: l.key, name: l.name, qty: l.qty, includes: l.inside ?? [], free: shop.counts ? l.free : null, enough: l.free === null ? null : !l.short, day_cents: amounts.get(l.key)?.dayCents ?? null,
					amount_cents: amounts.get(l.key)?.amountCents ?? null, url: ctx.origin + l.href
				})),
			gone: v.gone, price: priceOf(v.price), price_with_waiver: priceOf(v.priceWaiver), ready: v.canCheckout, problem: v.canCheckout ? null : problem
		};
	}
	async function orderOut(ctx: Ctx, shop: Main.Shop, tok: string) {
		const o = await d.orderView(ctx, shop, tok);
		if (!o) return null;
		const inv = o.exact.invoice;
		return {
			number: o.number, state: o.state, pickup_at: o.exact.pickupAt, return_at: o.exact.returnAt,
			items: o.items.map((i) => ({ name: i.name, qty: i.qty, includes: i.inside ?? [] })), insurance: o.insurance,
			invoice: inv
				&& {
					number: inv.number, status: inv.status, currency: inv.currency, rental_cents: inv.rentalCents, tax_cents: inv.taxCents,
					total_cents: inv.totalCents, deposit_cents: inv.depositCents, paid_cents: inv.paidCents, owed_cents: inv.owedCents
				},
			pay_url: o.pay ? ctx.origin + o.pay.href : null, pay_by: o.payBy, contact: o.contact
		};
	}

	const items = (v: Json): Array<{ key: string; qty: number }> => {
		if (v.items === undefined) return [];
		if (!Array.isArray(v.items) || v.items.length > MAX_ITEMS) throw new Bad(`\`items\` is a list of up to ${MAX_ITEMS}.`, 'items');
		return v.items.map((x) => {
			if (!x
				|| typeof x !== 'object'
				|| typeof (x as Json).key !== 'string'
				|| !/^[mkp]\d{1,9}$/.test((x as Json).key as string)) throw new Bad('Each of `items` needs a `key` from the list of products, like m12, and a `qty`.', 'items');
			return { key: (x as Json).key as string, qty: intField(x as Json, 'qty', 0, 999, 1) };
		});
	};
	const form = (o: Record<string, string | number>) => {
		const f = new FormData();
		for (const [k, v] of Object.entries(o)) f.set(k, String(v));
		return f;
	};
	/** Set the dates and how many of each, all or nothing: by the same functions the cart's own page posts to. */
	async function change(ctx: Ctx, shop: Main.Shop, cart: Main.Cart, v: Json) {
		const place: Main.CartPlace = { get: async () => cart, make: async () => cart, added: () => '' };
		const must = (r: Json) => {
			if (!r.ok) throw new Refused(r);
		};
		const from = textField(v, 'from', 10), to = textField(v, 'to', 10);
		if (from !== undefined || to !== undefined) {
			must(await d.setDates({ ...ctx, form: form({ from: from ?? cart.from_day ?? '', to: to ?? cart.to_day ?? '' }) }, shop, place));
			Object.assign(cart, { from_day: from ?? cart.from_day, to_day: to ?? cart.to_day });
		}
		const had = new Map((await d.cartView(ctx, shop, cart)).lines.map((l) => [l.key, l.qty]));
		for (const i of items(v)) {
			if (had.has(i.key)) must(await d.updateLine({ ...ctx, form: form({ target: i.key, qty: i.qty }) }, place));
			else if (i.qty) must(await d.addToCart({ ...ctx, form: form({ target: i.key, qty: i.qty, from: cart.from_day ?? '', to: cart.to_day ?? '' }) }, shop, place));
			if (i.qty) had.set(i.key, i.qty);
			else had.delete(i.key);
		}
	}
	/** A change that is undone whole when any part of it is refused. */
	async function whole(ctx: Ctx, work: () => Promise<void>): Promise<ApiAnswer | null> {
		try {
			await ctx.core.transaction(work);
			return null;
		} catch (e) {
			if (e instanceof Refused) return refusal(e.answer);
			throw e;
		}
	}

	return [
		{
			...visitor, op: 'getShopInfo', method: 'GET', path: '/shop/info', summary: 'The shop itself: its name, times, places and rules',
			description: 'With a website key (opencinecheck.com/docs/developers/shop-api). What a page needs before anything is chosen, and what the checkout will ask.',
			ok: { status: 200, schema: 'ShopInfo' },
			async run(ctx) {
				const shop = await shopNow(ctx), on = await ctx.core.installed();
				const week = (await ctx.core.use<{ week: WeekHours }>('hours', 'week'))?.week ?? {};
				const signIn = (await ctx.core.use<boolean>('portal', 'signInReady')) === true;
				return ok({
					open: shop.open, name: shop.name, tagline: shop.tagline, about: shop.about, contact: shop.contact, time_zone: ctx.zone, today: new Intl.DateTimeFormat('en-CA', { timeZone: ctx.zone }).format(ctx.now),
					pickup_time: shop.pickup, return_time: shop.ret, max_days: shop.maxDays,
					hours: Object.entries(week).map(([k, h]) => ({ weekday: Number(k), opens: h!.opens, closes: h!.closes })),
					places: (await d.placesOf(ctx.db)).map((p: Place & { hours: string }) =>
						({ name: p.name || shop.name, street: p.street, city: p.city, region: p.region, postal: p.postal, country: p.country, phone: p.phone, hours: p.hours })),
					insurance: { waiver_label: shop.waiverLabel, waiver_percent: shop.waiverPct, own_certificate: on.includes('insurance') },
					deposit_percent: shop.depositPct, pay_online: await d.paysOnline(ctx, shop.depositPct > 0 ? 1 : 0), approval: shop.approval, hold_minutes: shop.approval ? 0 : shop.holdMinutes, sign_in: signIn,
					pages: { shop: `${ctx.origin}/gear`, cart: `${ctx.origin}/cart`, account: signIn ? `${ctx.origin}/account` : null }
				});
			}
		},
		{
			...visitor, op: 'startShopCart', method: 'POST', path: '/shop/cart', summary: 'Start a cart', writes: true, once: false, body: 'NewShopCart', headers: [SESSION_HEADER],
			description: 'With a website key. Send dates and gear with it, or an empty object and fill it later. A cart keeps nothing from anybody else: gear is held only once an order is placed.',
			ok: { status: 201, schema: 'ShopCart' },
			async run(ctx, call) {
				const shop = await shopNow(ctx);
				if (!shop.open) return closed();
				const v = /^\s*(\{\s*\})?\s*$/.test(call.body) ? {} : fields(call.body, ['from', 'to', 'items', 'again']), again = intField(v, 'again', 1, 2_000_000_000, null);
				const who = await session(ctx, call);
				if (isAnswer(who)) return who;
				if (again && !who) throw new Bad('`again` is for somebody signed in: send `X-Session`.', 'again');
				if (call.network && !(await take(ctx.db, `cart:${call.network}`, CARTS_PER_NETWORK, ctx.now))) return fault(
					429, 'too_many', 'Too many carts were started from your network in the last hour. Wait a while.'
				);
				let made!: { cart: Main.Cart; tok: string };
				const no = await whole(ctx, async () => {
					made = await d.newCart(ctx);
					if (who) await d.fillCart(ctx, made.cart, { sessionId: who.sessionId, lines: [] });
					if (again) {
						const lines = await ctx.core.use<Array<{ target: string; qty: number }>>('portal', 'gearOf', { borrowerId: who!.borrowerId, bookingId: again });
						if (!lines) throw new Refused({ message: 'That rental isn’t one of theirs.', errors: { again: 'That rental isn’t one of theirs.' } });
						await d.fillCart(ctx, made.cart, { sessionId: who!.sessionId, lines });
					}
					await change(ctx, shop, made.cart, v);
				});
				return no ?? ok(await cartOut(ctx, shop, made.cart, made.tok), 201);
			}
		},
		{
			...visitor, op: 'getShopCart', method: 'GET', path: '/shop/cart', summary: 'What is in a cart, with prices', headers: [CART_HEADER],
			description: 'With a website key. Free counts and prices are worked out now, for its dates.',
			ok: { status: 200, schema: 'ShopCart' },
			async run(ctx, call) {
				const cart = await d.cartByToken(ctx.db, call.headers?.['x-cart']);
				return cart ? ok(await cartOut(ctx, await shopNow(ctx), cart)) : noCart();
			}
		},
		{
			...visitor, op: 'changeShopCart', method: 'PATCH', path: '/shop/cart', summary: 'Change a cart’s dates or gear', writes: true, undoes: true, body: 'ShopCartChange', headers: [CART_HEADER],
			description: 'With a website key. All of it is done or none: a refusal (not enough free, a day the shop is closed) changes nothing and says why.',
			ok: { status: 200, schema: 'ShopCart' },
			async run(ctx, call) {
				const cart = await d.cartByToken(ctx.db, call.headers?.['x-cart']);
				if (!cart) return noCart();
				const shop = await shopNow(ctx), v = fields(call.body, ['from', 'to', 'items']);
				return (await whole(ctx, () => change(ctx, shop, cart, v))) ?? ok(await cartOut(ctx, shop, (await d.cartByToken(ctx.db, call.headers!['x-cart']))!));
			}
		},
		{
			...visitor, op: 'checkOutShopCart', method: 'POST', path: '/shop/checkout', summary: 'Place the order', writes: true, once: false, body: 'ShopCheckout', headers: [CART_HEADER, SESSION_HEADER],
			description: 'With a website key. The gear, its prices and what is free are checked again. Somebody new with a deposit to pay online is booked at once, and the gear is kept while they pay on `pay_url`. Without a deposit to pay, and for an address already on file, we email a link first and nothing is booked until it is opened; with no email set up, staff decide. Signed in (`X-Session`), it is booked at once and `name`, `email` and `phone` may be left out. 429 when there were too many orders, or too many unpaid ones, from one person or network. Sending it again after it went through answers the same order.',
			ok: { status: 201, schema: 'ShopPlaced' },
			async run(ctx, call) {
				const tok = call.headers?.['x-cart'] ?? '', shop = await shopNow(ctx), v = fields(call.body, ['name', 'email', 'phone', 'company', 'insurance', 'certificate', 'return_to']);
				const placed = async (order: string) => ok({ state: 'placed', message: 'The order is placed.', order_token: order, order: await orderOut(ctx, shop, order) }, 201);
				const before = /^[a-f0-9]{48}$/.test(tok) ? d.placedToken(d.cartKeyOf(tok)) : null;
				if (before) return placed(before);
				const cart = await d.cartByToken(ctx.db, tok);
				if (!cart) return noCart();
				if (!shop.open) return closed();
				const returnTo = v.return_to === undefined ? undefined : ownReturn(call, v.return_to);
				const who = await session(ctx, call);
				if (isAnswer(who)) return who;
				if (who) await d.fillCart(ctx, cart, { sessionId: who.sessionId });
				const f = form({
					name: textField(v, 'name', 200) ?? who?.name ?? '', email: textField(v, 'email', 200) ?? who?.email ?? '',
					phone: textField(v, 'phone', 200) ?? who?.phone ?? '', company: textField(v, 'company', 200) ?? '',
					insurance: textField(v, 'insurance', 20) ?? ''
				});
				if (v.certificate !== undefined) certificate(v.certificate, f);
				const r = await d.checkoutCart({ ...withNet(ctx, call), ...(returnTo ? { confirmAt: (t: string) => withParam(returnTo, 'confirm', t) } : {}) }, shop, cart, d.cartKeyOf(tok), f, null);
				if (r.kind === 'answer') return refusal(r.answer, { insurer: 'certificate', policy: 'certificate', coverage: 'certificate', expires: 'certificate' });
				if (r.kind === 'placed') return placed(r.tok);
				return ok(
					{
						state: r.way === 'ask' ? 'asked' : 'check_email',
						message: r.way === 'ask' ? 'We have your request. Nothing is booked until we get back to you.' : 'We emailed you a link. Open it to book: nothing is booked until then.',
						order_token: null, order: null
					},
					201
				);
			}
		},
		{
			...visitor, op: 'confirmShopOrder', method: 'POST', path: '/shop/confirm', summary: 'Confirm an order from the emailed link', writes: true, once: false, body: 'ShopConfirm',
			description: 'With a website key. The link in the email opened your `return_to` page with `confirm` in its address. Send it when the customer presses a button: some mail programs open links by themselves. It works once, for a day.',
			ok: { status: 201, schema: 'ShopPlaced' },
			async run(ctx, call) {
				const shop = await shopNow(ctx), r = await d.confirmByToken(withNet(ctx, call), shop, textField(fields(call.body, ['code']), 'code', 100, true)!);
				if (!r.ok) return refusal(r.answer);
				return ok({ state: 'placed', message: 'The order is placed.', order_token: r.tok, order: await orderOut(ctx, shop, r.tok) }, 201);
			}
		},
		{
			...visitor, op: 'getShopOrder', method: 'GET', path: '/shop/order', summary: 'How an order stands', headers: [ORDER_HEADER],
			description: 'With a website key. Ask again after somebody comes back from paying: an order is paid when the payment provider told us so, never because a page says it.',
			ok: { status: 200, schema: 'ShopOrder' },
			async run(ctx, call) {
				const o = await orderOut(ctx, await shopNow(ctx), call.headers?.['x-order'] ?? '');
				return o ? ok(o) : fault(404, 'not_found', 'No order has that token.');
			}
		}
	];
}
