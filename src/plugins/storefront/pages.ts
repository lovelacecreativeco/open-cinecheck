// What each page a visitor opens is given.
import type { PageData } from '../../lib/types/page-data.ts';
import { sha256 as sha } from '../../lib/server/sha256.ts';
import type { CoreApi, DocumentSpec, HomeCard, HomePart, PluginDb, PluginFileOut, PublicContext, PublicHead, SiteLink } from '../../lib/plugin-api.ts';
import { cut } from '../../lib/more.ts';
import { HELD, wayFor } from './guard.ts';
import { missed } from './missed.ts';
import { fieldParam, FREE, isFilter, KIND, narrow, narrowed, plainOf, PRICE, readAsked, WORDS, type Thing } from './filters.ts';
import { intOf, toDay } from '../kit.ts';
import type { CartPrice } from '../pricing/services.ts';
import {
	clockWords, dayWords, freeWords, localBusinessLd, money, organizationLd, productLd, productRest, shownFree, snippet, targetKey, toldFree,
	HELD_HOURS, type Dates, type Place, type Target, type WeekHours
} from './shop.ts';
import {
	ID, H, PL, HOME, PACKAGES, CART_PATH, type Shop, shopOf, type Product, photoOf, ONLINE, packagesOn, shopOpen, publicShop, offers,
	type ShopRates, ratesFor, roomFor, type Cart, cartOf, cartLines, frame, cartCount, placesOf, peopleOf, priceWords
} from './carts.ts';
import {
	isToken, openDates, insideOf, cartDates, waitFor, cartView, mailsLink, paysOnline, type Line, type Held, takePortal, orderView
} from './checkout.ts';

export const ABOUT = '/about';
export const PLACES = '/locations';
const paras = (t: string) => t.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
export const rateOf = (r: ShopRates | null, t: Target) => (r ? ((t.kind === 'm' ? r.models[t.id] : t.kind === 'k' ? r.kitModels[t.id] : r.packages?.[t.id]) ?? null) : null);
/** The name on top of the page leads to the shop; on an order whose shop is closed, to that order. */
const brand = (shop: Shop, here = HOME) => ({ name: shop.name, href: shop.open ? HOME : here });
const abs = (ctx: { core: { origin(): string } }, path: string) => (ctx.core.origin() ? ctx.core.origin() + path : path);

// ---- Public pages. ----
/** The dates asked for in the address, else the cart's while they still hold. */
async function datesAsked(ctx: PublicContext, shop: Shop, cart: Cart | null) {
	const today = toDay(ctx.now, ctx.zone);
	const q = { from: (ctx.url.searchParams.get('from') ?? '').slice(0, 10), to: (ctx.url.searchParams.get('to') ?? '').slice(0, 10) };
	const read = q.from || q.to ? await openDates(ctx, shop, q.from, q.to) : null;
	const fromCart = !read ? cartDates(cart) : null;
	const dates = read?.ok ? read.dates : fromCart && (await openDates(ctx, shop, fromCart.from, fromCart.to))?.ok ? fromCart : null;
	return {
		dates, asked: !!(q.from || q.to),
		page: {
			today, maxDays: shop.maxDays,
			dates: { from: dates?.from ?? q.from, to: dates?.to ?? q.to },
			chosen: dates ? { from: dayWords(dates.from), to: dayWords(dates.to) } : null,
			dateErrors: read && !read.ok ? read.errors : null,
			times: { pickup: clockWords(shop.pickup), ret: clockWords(shop.ret) }
		}
	};
}
/** A shop link that keeps the dates chosen, so nobody picks them twice on the way round. */
const withDates = (href: string, dates: Dates | null) => (dates ? `${href}${href.includes('?') ? '&' : '?'}from=${dates.from}&to=${dates.to}` : href);

/** The shop's filters: their names in the address with their labels, and what each thing says in them. */
export async function filtersOf(ctx: { core: CoreApi }, shop: Shop, all: Product[], rates: ShopRates | null): Promise<{ labels: Record<string, string>; things: Thing[] }> {
	const labels: Record<string, string> = { [KIND]: all.some((p) => p.box) ? 'With' : 'Kind' };
	const live = shop.filters.length ? ((await ctx.core.fieldList?.()) ?? []).filter((f) => shop.filters.includes(f.key) && (f.on === 'model' || f.on === 'kit_model')) : [];
	for (const name of shop.filters) { const f = live.find((x) => x.key === name); if (f) labels[fieldParam(name)] = f.label; }
	const ids = (k: Target['kind']) => all.filter((p) => p.target.kind === k).map((p) => p.target.id), keys = live.map((f) => f.key);
	const [m, k] = keys.length ? await Promise.all([ctx.core.fieldValues?.('model', ids('m'), keys), ctx.core.fieldValues?.('kit_model', ids('k'), keys)]) : [];
	return {
		labels,
		things: all.map((p) => {
			const own = (p.target.kind === 'm' ? m : p.target.kind === 'k' ? k : undefined)?.[p.target.id] ?? {};
			const says = { [KIND]: p.kinds ?? (p.category ? [p.category] : []), ...Object.fromEntries(Object.entries(own).map(([n, v]) => [fieldParam(n), [v]])) };
			return { key: p.key, name: p.name, dayCents: rateOf(rates, p.target), says, words: plainOf([p.name, p.category, p.blurb, ...(insideOf(p) ?? []), ...Object.values(says).flat()].join(' ')) };
		})
	};
}

/** The full list: gear at /gear, packages at /packages, 25 at a time, with a search and the kinds of gear. */
export async function loadList(ctx: PublicContext, shop: Shop, what: 'gear' | 'packages') {
	const cart = await cartOf(ctx);
	const { dates, asked, page } = await datesAsked(ctx, shop, cart);
	const every = await offers(ctx);
	const all = every.filter((p) => (what === 'packages') === !!p.box);
	const others = every.length - all.length, here = what === 'packages' ? PACKAGES : HOME;
	// With nothing on this list, the other one is the shop.
	if (!all.length && others) return { redirect: (what === 'gear' ? PACKAGES : HOME) + ctx.url.search };
	const want = readAsked(ctx.url.searchParams), rates = await ratesFor(ctx, all);
	const held = cart ? await cartLines(ctx.db, cart.id) : [];
	const inCart = new Map<string, number>(held.map((l) => [l.target, l.qty]));
	const added = ctx.url.searchParams.get('added') ?? '';
	const room = dates ? roomFor(ctx, dates, shop, every, held) : null;
	const free = new Map<string, number>();
	const freeOf = async (p: Product) => {
		if (room && !free.has(p.key)) free.set(p.key, shownFree(await room(p), inCart.get(p.key) ?? 0));
		return free.get(p.key) ?? null;
	};
	// Only what is free, when somebody asks: what is in their cart already is theirs, so it stays.
	const onlyFree = want.free && !!room;
	const sayings = await filtersOf(ctx, shop, all, rates), at = new Map(all.map((p) => [p.key, p]));
	const things = [];
	for (const t of sayings.things) if (!onlyFree || inCart.has(t.key) || (await freeOf(at.get(t.key)!))) things.push(t);
	const { found, filters } = narrow(things, want, sayings.labels, rates?.currency ?? null);
	const asks = narrowed({ ...want, free: onlyFree });
	// With a filter on it may be on another shelf, so only a search of everything counts.
	if (want.q && !found.length && !onlyFree && !Object.keys(want.pick).length) await missed(ctx.db, want.q, ctx.network, ctx.now);
	const { rows, more } = cut(ctx.url, found.map((t) => at.get(t.key)!));
	// The address without one choice, and what a form of dates has to send along.
	const kept = [...ctx.url.searchParams].filter(([k, v]) => v && isFilter(k));
	const without = (name: string, value: string) => {
		const left = new URLSearchParams(kept.filter(([k, v]) => k !== name || v !== value));
		return withDates(here + (left.size ? `?${left}` : ''), dates);
	};
	const chips = [
		...(want.q ? [{ label: `“${want.q}”`, href: without(WORDS, ctx.url.searchParams.get(WORDS)!) }] : []),
		...(onlyFree ? [{ label: 'Free for my dates', href: without(FREE, '1') }] : []),
		...filters.flatMap((f) => f.options.filter((o) => o.on).map((o) => ({ label: f.name === KIND || f.name === PRICE ? o.label : `${f.label}: ${o.label}`, href: without(f.name, o.value) })))
	];
	const items = [];
	for (const p of rows) {
		const dayCents = rateOf(rates, p.target);
		const free = await freeOf(p);
		// A product's link carries the chosen dates, so its page opens on them (its canonical address has none).
		items.push({
			key: p.key, name: p.name, href: withDates(p.href, dates), blurb: snippet(p.blurb, 140), inside: insideOf(p), category: p.category,
			photo: p.photo, photos: p.photos, dayText: dayCents === null ? null : `${money(dayCents, rates!.currency)} a day`,
			free: free === null ? null : toldFree(free, shop.counts), freeText: free === null ? null : freeWords(free, shop.counts), inCart: inCart.get(p.key) ?? 0
		});
	}
	const people = await peopleOf(ctx.db);
	const head: PublicHead = {
		title: what === 'packages' ? 'Packages to rent' : 'Gear to rent',
		description: snippet(`Rent ${all.slice(0, 4).map((p) => p.name).join(', ')}${all.length > 4 ? ' and more' : ''} from ${shop.name}. Pick your dates, see what is free and reserve online.`),
		canonical: here,
		image: all.find((p) => p.photo)?.photo?.src,
		jsonLd: [
			organizationLd({ company: shop.name, url: abs(ctx, HOME), description: snippet(shop.about, 300), founders: people.filter((x) => x.kind === 'founder'), staff: [] }),
			{ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: all.slice(0, 100).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(ctx, p.href), name: p.name })) }
		],
		brand: brand(shop),
		// A page of dates or a search is the same catalog: only the plain address is indexed.
		noindex: asked || asks || !!(want.sort || ctx.url.searchParams.get('more'))
	};
	return {
		view: 'list' as const, what, here, ...frame(shop, [...inCart.values()].reduce((x, y) => x + y, 0)), ...page,
		q: want.q, filters, sort: want.sort, onlyFree, chips, kept, all: withDates(here, dates), counts: shop.counts, added: inCart.has(added) ? added : null, total: all.length, found: found.length,
		other: others
			? (what === 'gear'
				? { href: withDates(PACKAGES, dates), text: 'Want it all at one price?', label: 'See packages' }
				: { href: withDates(HOME, dates), text: 'Need something else beside it?', label: 'See all gear' })
			: null,
		items, more: { ...more, pick: undefined }, priced: rates !== null, currency: rates?.currency ?? null,
		head
	};
}

/** What the home page shows of the shop: dates to pick, a few packages, the kinds of gear, the steps and where to go. */
export async function homePart(ctx: PublicContext): Promise<HomePart | null> {
	const shop = await publicShop(ctx);
	if (!shop.open) return null;
	const list = await offers(ctx);
	const boxes = list.filter((p) => p.box), gear = list.filter((p) => !p.box);
	const { dates, page } = await datesAsked(ctx, shop, await cartOf(ctx));
	const first = boxes.slice(0, 3);
	const rates = await ratesFor(ctx, list);
	// What people come for first: the dearest thing leads its kind, and the dearest kind leads the page.
	const cents = (p: Product) => rateOf(rates, p.target) ?? -1;
	const dear = [...gear].sort((x, y) => cents(y) - cents(x) || x.name.localeCompare(y.name));
	const kinds = [...new Set(dear.map((p) => p.category).filter(Boolean))];
	// Kinds of gear to choose from when there are enough of them; a small shop shows the gear itself.
	const byKind = kinds.length > 1 && gear.length > 6 && gear.every((p) => p.category) && kinds.length <= 12;
	const some = byKind ? [] : gear.slice(0, 6);
	const dayText = (p: Product) => { const c = rateOf(rates, p.target); return c === null ? undefined : `${money(c, rates!.currency)} a day`; };
	const card = (p: Product): HomeCard =>
		({ title: p.name, href: withDates(p.href, dates), text: snippet(p.blurb || (insideOf(p) ?? []).join(', '), 110), note: dayText(p), pictures: p.photos ?? (p.photo ? [p.photo] : []) });
	return {
		intro: { headline: shop.tagline, words: snippet(shop.about, 220) || 'Pick your dates, see what’s free and reserve it here.', name: shop.name },
		dates: {
			href: gear.length ? HOME : PACKAGES, today: page.today, from: page.dates.from, to: page.dates.to,
			hint: `Pick up from ${page.times.pickup} on the first day and bring it back by ${page.times.ret} on the last. Up to ${shop.maxDays} days.`
		},
		sections: [
			...(first.length
				? [{
					title: 'Packages', text: 'Everything in a package rents together at one price.', items: first.map(card),
					more: boxes.length > first.length ? { label: `See all ${boxes.length} packages`, href: withDates(PACKAGES, dates) } : undefined
				}]
				: []),
			...(gear.length ? [byKind
				? { title: 'Gear', look: 'tiles' as const, items: kinds.map((k) => {
					const of = dear.filter((p) => p.category === k), pic = of.find((p) => p.photo)?.photo;
					return { title: k, href: withDates(`${HOME}?${new URLSearchParams({ kind: k })}`, dates), note: of.length === 1 ? of[0].name : `${of.length} to choose from`, pictures: pic ? [pic] : [] };
				}), more: { label: `See all ${gear.length} things to rent`, href: withDates(HOME, dates) } }
				: { title: 'Gear', items: some.map(card), more: gear.length > some.length ? { label: `See all ${gear.length} things to rent`, href: withDates(HOME, dates) } : undefined }] : [])
		],
		steps: [
			{ title: 'Pick your dates', text: 'Choose when you need it. You see what is free for those days, and what it costs.' },
			{
				title: shop.approval ? 'Send your order' : 'Reserve it',
				text: shop.approval
					? 'Add what you need to the cart and send it. We check it and email you a link to pay.'
					: shop.depositPct
						? `Add what you need to the cart, tell us who you are and pay ${shop.depositPct}% to hold it.`
						: 'Add what you need to the cart, tell us who you are, and it is held for you.'
			},
			{ title: 'Pick it up, bring it back', text: `Pick up from ${page.times.pickup}. We check every piece out to you, and back in when you return it by ${page.times.ret}.` }
		],
		places: (await placesOf(ctx.db)).map((p, _i, all) => ({ name: p.name || shop.name, lines: placeLines(p, all), phone: p.phone }))
	};
}
/** An address to read; the country only when the shop is in more than one. */
const placeLines = (p: Place, all: Place[]) =>
	[p.street, [p.city, [p.region, p.postal].filter(Boolean).join(' ')].filter(Boolean).join(', '), all.some((x) => x.country !== p.country) ? p.country : ''].filter(Boolean);

/** Has About more to say than the home page already does (its first 220 letters)? */
export const aboutMore = (shop: Shop) => paras(shop.about).length > 1 || shop.about.length > 220;
export async function shopMenu(ctx: PublicContext): Promise<SiteLink[]> {
	if (!(await shopOpen(ctx))) return [];
	const shop = shopOf(ctx.settings, ctx.program);
	const { dates } = await datesAsked(ctx, shop, null);
	const [boxes, gear, people, places, n] = await Promise.all([
		packagesOn(ctx.core), ctx.db.get(`SELECT 1 AS x FROM (${ONLINE}) o LIMIT 1`),
		aboutMore(shop) ? true : ctx.db.get(`SELECT 1 AS x FROM ${H} LIMIT 1`), ctx.db.get(`SELECT 1 AS x FROM ${PL} LIMIT 1`), cartCount(ctx)
	]);
	return [
		...(boxes.length ? [{ label: 'Packages', href: withDates(PACKAGES, dates) }] : []),
		...(gear ? [{ label: 'Gear', href: withDates(HOME, dates) }] : []),
		...(people ? [{ label: 'About', href: ABOUT }] : []),
		...(places ? [{ label: 'Locations', href: PLACES }] : []),
		{ label: 'Cart', href: CART_PATH, end: true, count: n, drawer: true }
	];
}

/** A model with options (opencinecheck.com/docs/catalog/counted-stock), in plain words: the shop books any option, and says which there are. */
async function optionWords(db: PluginDb, t: Target): Promise<string[]> {
	if (t.kind !== 'm') return [];
	const m = await db.get<{ label: string }>(`SELECT option_label AS label FROM models WHERE id = ?`, t.id);
	const os = await db.all<{ name: string }>(`SELECT name FROM model_options WHERE model_id = ? ORDER BY lower(name)`, t.id);
	if (!m || !os.length) return [];
	const what = (m.label.trim() || 'option').toLowerCase();
	return [`Comes with a choice of ${what}: ${os.map((o) => o.name).join(', ')}. Say which you need in your request’s note; how many are free counts every ${what}.`];
}

export async function loadProduct(ctx: PublicContext, shop: Shop, t: Target) {
	const all = await offers(ctx);
	const p = all.find((x) => x.key === targetKey(t));
	// Two of the same made one since the link was made: the page of the one they are now.
	const now = !p && t.kind !== 'p' ? await ctx.core.combinedInto?.(t.kind === 'm' ? 'model' : 'kit_model', t.id) : null;
	const its = now ? all.find((x) => x.key === `${t.kind}${now.id}`) : undefined;
	if (its) return { redirect: its.href + ctx.url.search };
	if (!p) return { missing: 'That isn’t in the shop any more. Go back to the gear list to see what is.' };
	const cart = await cartOf(ctx);
	const { dates, asked, page } = await datesAsked(ctx, shop, cart);
	const rates = await ratesFor(ctx, [p]);
	const dayCents = rateOf(rates, t);
	const held = cart ? await cartLines(ctx.db, cart.id) : [];
	const inCart = held.find((l) => l.target === p.key)?.qty ?? 0;
	const left = dates ? shownFree(await roomFor(ctx, dates, shop, all, held)(p), inCart) : null, free = left === null ? null : toldFree(left, shop.counts);
	const canonical = p.href;
	// An address from before (/pub/storefront/shop/gear/…) or with an old name goes on to the page's own.
	if (ctx.rest !== productRest(t, p.name)) return { redirect: canonical + ctx.url.search };
	const head: PublicHead = {
		title: `Rent ${p.name}`,
		description: snippet(p.blurb || `Rent the ${p.name} from ${shop.name}${dayCents !== null ? ` for ${money(dayCents, rates!.currency)} a day` : ''}. Choose your dates to see ${shop.counts ? 'how many are free' : 'if it is free'}.`),
		canonical,
		image: p.photo?.src,
		type: 'product',
		jsonLd: [
			productLd({
				name: p.name, description: p.blurb, url: abs(ctx, canonical), image: p.photo ? abs(ctx, p.photo.src) : null, sku: p.key,
				brand: shop.name, dayCents, currency: rates?.currency ?? 'USD', available: free === null ? null : free > 0
			})
		],
		brand: brand(shop),
		noindex: asked
	};
	return {
		view: 'product' as const, ...frame(shop, await cartCount(ctx)), ...page, back: p.box ? { label: 'All packages', href: PACKAGES } : { label: 'All gear', href: HOME },
		product: {
			key: p.key, name: p.name, href: canonical, description: [...paras(p.blurb), ...(await optionWords(ctx.db, t))], inside: insideOf(p),
			category: p.category, photo: p.photo, photos: p.photos, priced: rates !== null,
			dayText: dayCents === null ? null : `${money(dayCents, rates!.currency)} a day`
		},
		free, freeText: free === null ? null : freeWords(free, shop.counts), counts: shop.counts, inCart,
		waitHref: free === 0 && !inCart ? await waitFor(ctx, shop, dates!, t, 1) : null,
		head
	};
}

export async function loadAbout(ctx: PublicContext, shop: Shop) {
	const people = (await peopleOf(ctx.db)).map((x) => ({ id: x.id, kind: x.kind, name: x.name, role: x.role, bio: paras(x.bio), photo: photoOf(x) }));
	// Nothing to say beyond the home page's own line: that is where it is said.
	if (!people.length && !aboutMore(shop)) return { redirect: '/' };
	return {
		view: 'about' as const, ...frame(shop, await cartCount(ctx)),
		about: paras(shop.about),
		founders: people.filter((x) => x.kind === 'founder'),
		staff: people.filter((x) => x.kind === 'staff'),
		head: {
			title: 'About us',
			description: snippet(shop.about || `Who runs ${shop.name}: the founders and the people you meet at the counter.`),
			canonical: ABOUT,
			jsonLd: [
				organizationLd({
					company: shop.name, url: abs(ctx, HOME), description: snippet(shop.about, 300),
					founders: people.filter((x) => x.kind === 'founder'), staff: people.filter((x) => x.kind === 'staff')
				})
			],
			brand: brand(shop)
		} satisfies PublicHead
	};
}

export async function loadLocations(ctx: PublicContext, shop: Shop) {
	const places = await placesOf(ctx.db);
	const week = (await ctx.core.use<{ week: WeekHours }>('hours', 'week'))?.week ?? null;
	const hours = await ctx.core.use<NonNullable<HomePart['hours']>>('hours', 'front');
	return {
		view: 'locations' as const, ...frame(shop, await cartCount(ctx)),
		places: places.map((p) => ({
			id: p.id, name: p.name || shop.name,
			lines: placeLines(p, places),
			phone: p.phone, tel: p.phone.replace(/[^\d+]/g, ''), hours: paras(p.hours)
		})),
		hours,
		times: { pickup: clockWords(shop.pickup), ret: clockWords(shop.ret) },
		head: {
			title: 'Locations and hours',
			description: snippet(
				places.length ? `Find ${shop.name}: ${places.map((p) => [p.name, p.city].filter(Boolean).join(', ')).join('; ')}. Opening hours, phone and address.` : `Where to find ${shop.name}.`
			),
			canonical: PLACES,
			jsonLd: places.map((p) => localBusinessLd(p, { company: shop.name, url: abs(ctx, PLACES), week })),
			brand: brand(shop)
		} satisfies PublicHead
	};
}

export async function loadCart(ctx: PublicContext, shop: Shop) {
	const cart = await cartOf(ctx);
	const v = await cartView(ctx, shop, cart);
	const added = ctx.url.searchParams.get('added');
	const addedName = added && v.lines.find((l) => l.key === added)?.name;
	if (ctx.rest.startsWith('portal/')) return takePortal(ctx);
	const checkout = ctx.rest === 'checkout';
	if (ctx.rest && !checkout) return { missing: 'There is no such page.' };
	const again = intOf(ctx.url.searchParams, 'again'), left = intOf(ctx.url.searchParams, 'left') ?? 0;
	const signedInAs = cart?.portal_session ? ((await ctx.core.use<{ borrowerId: number }>('portal', 'sessionBorrower', { sessionId: cart.portal_session }))?.borrowerId ?? null) : null;
	const account = signedInAs
		? ((await ctx.db.get<{ name: string; email: string; phone: string; group_name: string }>(`SELECT name, email, phone, group_name FROM borrowers WHERE id = ?`, signedInAs)) ?? null)
		: null;
	const insurance = (await ctx.core.installed()).includes('insurance');
	return {
		view: checkout ? ('checkout' as const) : ('cart' as const), ...frame(shop, v.lines.reduce((a, l) => a + l.qty, 0)),
		...v,
		price: v.price ? priceWords(v.price) : null,
		priceWaiver: v.priceWaiver ? priceWords(v.priceWaiver) : null,
		chosen: v.dates ? { from: dayWords(v.dates.from), to: dayWords(v.dates.to) } : null,
		dateValues: { from: v.rawDates?.from ?? '', to: v.rawDates?.to ?? '' },
		maxDays: shop.maxDays,
		times: { pickup: clockWords(shop.pickup), ret: clockWords(shop.ret) },
		added: addedName ? `Added ${addedName} to your cart.` : null,
		again: again !== null
			? `We put the same gear in your cart${left ? ` (${left === 1 ? 'one thing isn’t' : `${left} things aren’t`} in the online shop any more)` : ''}. Choose your new dates below.`
			: null,
		account: account ? { name: account.name, email: account.email, phone: account.phone, company: account.group_name } : null,
		waiver: { label: shop.waiverLabel, pct: shop.waiverPct },
		depositPct: shop.depositPct,
		ownCert: insurance,
		approval: shop.approval, mails: await mailsOrder(ctx, shop), ...(checkout ? await whatNext(ctx, shop, v.price, !!account) : {}),
		head: { title: checkout ? 'Check out' : 'Your cart', brand: brand(shop) } satisfies PublicHead
	};
}
/** What pressing the button does, for the words beside it: `way` for somebody new, and how long the gear is kept. */
async function whatNext(ctx: PublicContext, shop: Shop, price: CartPrice | null, signedIn: boolean) {
	const pays = await paysOnline(ctx, price?.depositCents ?? 0);
	return {
		way: wayFor({ signedIn, onFile: false, first: shop.first, paysOnline: pays, mails: await mailsLink(ctx), approval: shop.approval }),
		holdMinutes: pays && !shop.approval ? shop.holdMinutes : 0
	};
}
/** After an add: from the list, back on the list (its dates and search kept) at that card; from a page of its own, the cart. */
export function added(ctx: PublicContext & { form?: FormData }, key: string): string {
	const list = [HOME, PACKAGES].find((x) => x === ctx.url.pathname.replace(/\/+$/, ''));
	if (!list || ctx.form?.get('stay') !== '1') return `${CART_PATH}?added=${key}`;
	const q = new URLSearchParams([...ctx.url.searchParams].filter(([k]) => ['from', 'to', 'more'].includes(k) || isFilter(k)));
	q.set('added', key);
	return `${list}?${q}#item-${key}`;
}
export async function loadConfirm(ctx: PublicContext, shop: Shop) {
	const base = {
		view: 'confirm' as const, ...frame(shop, await cartCount(ctx)),
		head: { title: 'Confirm your booking', brand: brand(shop, `/pub/${ID}/confirm/${ctx.rest}`) } satisfies PublicHead,
		portal: (await ctx.core.installed()).includes('portal')
	};
	if (ctx.rest === 'sent') return { ...base, state: 'sent' as const, hours: HELD_HOURS };
	if (ctx.rest === 'asked') return { ...base, state: 'asked' as const };
	const h = isToken(ctx.rest) ? await ctx.db.get<Held>(`SELECT * FROM ${HELD} WHERE token_hash = ? AND way = 'link'`, sha(ctx.rest)) : undefined;
	if (!h) return { ...base, state: 'missing' as const };
	if (h.used_at) return { ...base, state: 'used' as const };
	if (h.expires_at <= ctx.now.toISOString()) return { ...base, state: 'expired' as const };
	const names = new Map((await offers(ctx)).map((p) => [p.key, p.name]));
	const lines = (JSON.parse(h.lines) as Line[]).map((l) => ({ name: names.get(l.target) ?? 'Gear no longer in the shop', qty: l.qty }));
	return {
		...base, state: 'ready' as const, token: ctx.rest, from: dayWords(h.from_day), to: dayWords(h.to_day),
		times: { pickup: clockWords(shop.pickup), ret: clockWords(shop.ret) }, items: lines,
		insurance: h.insurance === 'own' ? 'Your own certificate of insurance' : shop.waiverLabel
	};
}
/** Whether an order placed now is answered by email: that email is on, and email is set up. */
export const mailsOrder = (
	ctx: Pick<PublicContext, 'core'>, shop: Shop, what: 'requested' | 'confirmed' | 'to_pay' = shop.approval ? 'requested' : 'confirmed'
) => ctx.core.autoEmailReady(`${ID}.${what}`);

export async function loadOrder(ctx: PublicContext, shop: Shop) {
	const o = await orderView(ctx, shop, ctx.rest);
	if (!o) return { missing: 'There is no booking at this address. Check the link in your email.' };
	return {
		view: 'order' as const, ...frame(shop, await cartCount(ctx)),
		...o, mails: await mailsOrder(ctx, shop, o.payBy ? 'to_pay' : undefined), address: abs(ctx, `/pub/${ID}/order/${ctx.rest}`),
		paper: `/pub/${ID}/files/order/${ctx.rest}?view=1`,
		pay: o.pay ? { href: o.pay.href, text: o.pay.text } : null,
		head: { title: `Booking ${o.number}`, brand: brand(shop, `/pub/${ID}/order/${ctx.rest}`) } satisfies PublicHead
	};
}

/** How an order stands, as its stamp and its first sentence. */
function standing(o: NonNullable<Awaited<ReturnType<typeof orderView>>>): { stamp: DocumentSpec['stamp']; words: string } {
	if (o.state === 'requested') return { stamp: { text: 'Requested', tone: 'info' }, words: 'We have your request. It isn’t confirmed yet.' };
	if (o.state === 'let_go') return { stamp: { text: 'Let go', tone: 'danger' }, words: 'The deposit wasn’t paid in time, so the gear is free for others again. Nothing was charged and nothing is owed.' };
	if (o.state === 'paid_late') return { stamp: { text: 'Paid late', tone: 'danger' }, words: 'Your payment came after we let this booking go. We have your money and will get in touch.' };
	if (o.state === 'cancelled') return { stamp: { text: 'Canceled', tone: 'danger' }, words: 'This booking was canceled. Nothing more is owed for it.' };
	const first = !!o.pay && !o.money?.paid;
	return {
		stamp: first ? { text: 'Held for you', tone: 'info' } : { text: o.state === 'done' ? 'Returned' : 'Confirmed', tone: 'ok' },
		words: first ? `${o.pay!.text}${o.payByText ? ` by ${o.payByText} to keep it. After that it’s free for somebody else.` : ' to finish.'}` : ''
	};
}
/** An order to print or keep, for whoever has its private address: what, when, what it costs, and the way back to it. */
export async function orderPdf(ctx: PublicContext): Promise<PluginFileOut | { missing: string }> {
	const shop = await publicShop(ctx), o = await orderView(ctx, shop, ctx.rest);
	if (!o) return { missing: 'There is no booking at this address. Check the link in your email.' };
	const { stamp, words } = standing(o), m = o.money, site = ctx.core.origin();
	const r = await ctx.core.document({
		kind: 'shop-order', ref: o.number, title: 'Booking', number: `#${o.number}`, stamp, ...(words ? { intro: words } : {}), fromLines: shop.contact ? [shop.contact] : [],
		parties: [{ label: 'Insurance', lines: [o.insurance] }], ...(site ? { scan: { text: abs(ctx, `/pub/${ID}/order/${ctx.rest}`), label: 'Scan to open this booking: how it stands, and paying' } } : {}),
		facts: [{ label: 'Pick up', value: o.pickup }, { label: 'Bring back', value: o.ret }, ...(m?.number ? [{ label: 'Invoice', value: m.number }] : [])],
		table: {
			columns: [{ label: 'What', width: 5 }, { label: 'Qty', width: 1, align: 'right' }], rows: o.items.map((i) => ({ cells: [i.name, String(i.qty)], sub: i.inside ?? [] })),
			...(m
				? {
					totals: [
						{ label: 'Rental', value: m.rental }, ...(m.waiver ? [{ label: m.waiverLabel, value: m.waiver }] : []), ...(m.taxed ? [{ label: 'Tax', value: m.tax }] : []), { label: 'Total', value: m.total, strong: true },
						...(m.deposit ? [{ label: 'Deposit', value: m.deposit }, { label: 'Balance later', value: m.later }] : []), ...(m.paid ? [{ label: 'Paid so far', value: m.paid }, { label: 'Still to pay', value: m.owed }] : [])
					]
				}
				: {})
		},
		...(shop.contact ? { sections: [{ text: `Questions: ${shop.contact}` }] } : {})
	});
	return r.ok ? { filename: `booking-${o.number}.pdf`, type: 'application/pdf', body: r.pdf } : { missing: r.message };
}

/** What the shop's page draws, by its `view`. */
export type ShopData =
	| PageData<typeof loadList> | PageData<typeof loadProduct> | PageData<typeof loadAbout> | PageData<typeof loadLocations> | PageData<typeof loadCart> | PageData<typeof loadConfirm> | PageData<typeof loadOrder>;

/** What a post to the shop answered, for the form it came from (`_form`). */
export type ShopAnswer = { ok?: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, string>; _form?: string; dates?: boolean } | null;
