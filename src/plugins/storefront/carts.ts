// What the shop shows and what is in a visitor’s cart: products, rates, room on the days asked for, carts.
import { sha256 as sha } from '../../lib/server/sha256.ts';
import { randomBytes } from 'node:crypto';
import type { CoreApi, PluginDb, PublicContext } from '../../lib/plugin-api.ts';
import { wall } from '../kit.ts';
import type { CartPrice, Rates } from '../pricing/services.ts';
import { asks, readPart, roomLeft, sizeWords, type PackagePart } from '../package-kit.ts';
import { money, productRest, readTarget, targetKey, type Dates, type Place, type Target } from './shop.ts';

export const ID = 'storefront';
/** What the shop says of each thing and its own picture: a view of the record fields and the pictures. Only read. */
export const P = 'p_storefront_products';
/** A picture only the shop shows, for a model or kit model ('m12', 'k3'). */
export const PX = 'p_storefront_pictures';
export const F = 'p_storefront_photos';
export const H = 'p_storefront_people';
export const PL = 'p_storefront_places';
export const CART = 'p_storefront_carts';
export const CL = 'p_storefront_cart_lines';
/** The shop's short addresses (`addresses`, below). Orders and emailed links keep the long ones. */
export const HOME = '/gear';
export const PACKAGES = '/packages';
const productHref = (t: Target, name: string) => `${HOME}/${productRest(t, name)}`.replace(`${HOME}/packages/`, `${PACKAGES}/`);
export const CART_PATH = '/cart';
export const CART_DAYS = 30;

export const token = () => randomBytes(24).toString('hex');
const hm = (v: unknown, d: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? '')) ? String(v) : d);
const pct = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.min(100, Math.max(0, Number(v))) : d);

// ---- Settings, read once. ----
export interface Shop {
	name: string; tagline: string; about: string; contact: string; pickup: string; ret: string; maxDays: number; waiverPct: number;
	waiverLabel: string; depositPct: number; approval: boolean; holdMinutes: number; first: 'pay' | 'email'; open: boolean;
	/** Customers are told how many are free. Off: only whether it is, and that there aren't enough. */
	counts: boolean;
	/** The program's own fields customers can narrow the shop by, by their names. */
	filters: string[]
}
export function shopOf(settings: Record<string, unknown>, program: string): Shop {
	const s = settings;
	return {
		name: String(s.company ?? '').trim() || program,
		tagline: String(s.tagline ?? '').trim(),
		about: String(s.about ?? '').trim(),
		contact: String(s.contact ?? '').trim(),
		pickup: hm(s.pickup_time, '10:00'),
		ret: hm(s.return_time, '16:00'),
		maxDays: Math.max(1, Math.min(90, Math.round(Number(s.max_days) || 30))),
		// The damage waiver is Pricing's (shopFor); none until it is read from there.
		waiverPct: 0,
		waiverLabel: 'Damage waiver',
		depositPct: pct(s.deposit_pct, 25),
		approval: s.approval === true,
		holdMinutes: s.hold_minutes === undefined || s.hold_minutes === '' || !Number.isFinite(Number(s.hold_minutes)) ? 30 : Math.max(0, Math.min(1440, Math.round(Number(s.hold_minutes)))),
		first: s.new_customers === 'email' ? 'email' : 'pay',
		open: true,
		counts: s.show_counts !== false,
		filters: String(s.filters ?? '').split(',').map((x) => x.trim()).filter(Boolean)
	};
}
/** The shop's settings with the one damage waiver, set in Pricing's settings (the Storefront has none of its own;
 *  an old one is moved there the first time this asks, pricing/services.ts `waiver`). */
export async function shopFor(ctx: { settings: Record<string, unknown>; core: { use<T>(id: string, service: string, args?: unknown): Promise<T | null> } }, program: string): Promise<Shop> {
	const shop = shopOf(ctx.settings, program);
	const w = await ctx.core.use<{ pct: number; label: string }>('pricing', 'waiver', {});
	if (w) {
		shop.waiverPct = pct(w.pct, 0);
		shop.waiverLabel = String(w.label ?? '').trim().slice(0, 60) || 'Damage waiver';
	}
	return shop;
}
/** When a rental of these dates starts and ends: the shop's pick-up time on the first day, its return time on the last. */
export function timesOf(d: Dates, shop: Shop, zone: string): { pickupAt: Date; returnAt: Date } {
	const at = (day: string, t: string) => wall(Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10)), Number(t.slice(0, 2)), Number(t.slice(3, 5)), zone);
	return { pickupAt: at(d.from, shop.pickup), returnAt: at(d.to, shop.ret) };
}

// ---- Gear on the shop. ----
export interface Product {
	key: string; target: Target; name: string; blurb: string; category: string; /** The kinds of gear in a package. */ kinds?: string[]; photo: Photo | null; fromGear?: boolean; href: string;
	photos?: Photo[]; box?: { parts: PackagePart[]; dayCents: number | null }
}
interface Photo { src: string; alt: string; w: number; h: number }
const photoSrc = (r: { id: number; hash: string; type: string }) =>
	`/pub/${ID}/files/photo/${r.id}-${r.hash.slice(0, 16)}.${r.type === 'image/png' ? 'png' : r.type === 'image/webp' ? 'webp' : 'jpg'}`;
export const photoOf = (r: { photo_id: number | null; p_hash: string | null; p_type: string | null; p_alt: string | null; p_w: number | null; p_h: number | null }): Photo | null =>
	r.photo_id && r.p_hash && r.p_type ? { src: photoSrc({ id: r.photo_id, hash: r.p_hash, type: r.p_type }), alt: r.p_alt ?? '', w: Number(r.p_w) || 1, h: Number(r.p_h) || 1 } : null;
const said = (entity: 'model' | 'kit_model') => `LEFT JOIN record_fields o ON o.plugin = '${ID}' AND o.field = 'online' AND o.entity = '${entity}' AND o.entity_id = g.id AND o.made = g.created_at`;
/** The targets on the shop now ('m12', 'k3'), with the model's or kit model's id. All gear is on it until somebody takes it
 *  off: the On the shop field starts on, so no row is a yes. What nobody said anything about waits until there is some to
 *  rent: a loose piece (what lives in a kit goes out with the kit), something counted, or a kit with something in it. */
export const ONLINE = `SELECT 'm' || CAST(g.id AS TEXT) AS target, g.id AS model_id, CAST(NULL AS INTEGER) AS kit_model_id FROM models g ${said('model')}
	 WHERE o.value = '1' OR (o.value IS NULL AND (g.on_hand > 0
	   OR EXISTS (SELECT 1 FROM model_options mo WHERE mo.model_id = g.id AND mo.on_hand > 0)
	   OR EXISTS (SELECT 1 FROM items i WHERE i.model_id = g.id AND i.kit_id IS NULL AND i.status NOT IN ('retired', 'lost'))))
	 UNION ALL
	 SELECT 'k' || CAST(g.id AS TEXT), NULL, g.id FROM kit_models g ${said('kit_model')}
	 WHERE o.value = '1' OR (o.value IS NULL AND EXISTS (SELECT 1 FROM kits k WHERE k.kit_model_id = g.id AND k.status NOT IN ('retired', 'lost')
	   AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost'))))`;
/** What somebody took off the shop, by name. */
export const KEPT_OFF = `SELECT 'm' || CAST(g.id AS TEXT) AS target, g.name FROM models g ${said('model')} WHERE o.value = '0'
	 UNION ALL SELECT 'k' || CAST(g.id AS TEXT), g.name FROM kit_models g ${said('kit_model')} WHERE o.value = '0'`;

interface ShopPackage { id: number; name: string; words: string; dayCents: number | null; parts: PackagePart[] }
export const packagesOn = async (core: CoreApi) => (await core.use<ShopPackage[]>('packages', 'onShop', {})) ?? [];
/** Is anything on the shop? Until something is, nobody outside sees it: no pages, no sitemap, no way in from the portal. */
export async function shopOpen(ctx: { db: PluginDb; core: CoreApi }): Promise<boolean> {
	return !!(await ctx.db.get(`SELECT 1 AS x FROM (${ONLINE}) o LIMIT 1`)) || (await packagesOn(ctx.core)).length > 0;
}
export const CLOSED = 'This shop isn’t open yet.';
/** The shop as a public page has it: its settings, and whether it is open. */
export const publicShop = async (ctx: PublicContext): Promise<Shop> => ({ ...(await shopFor(ctx, ctx.program)), open: await shopOpen(ctx) });
/** A public action of the open shop; a closed one books nothing. */
export const whileOpen = <C extends PublicContext>(act: (ctx: C, shop: Shop) => Promise<Record<string, unknown>>) => async (ctx: C) => {
	const shop = await publicShop(ctx);
	return shop.open ? act(ctx, shop) : { ok: false, message: CLOSED };
};

/** The shop's products, in order. With `core`, a product without a picture of its own shows the gear's main picture
 *  (the core’s pictures of gear), when there is one. */
export async function products(db: PluginDb, only?: Target, core?: Pick<CoreApi, 'modelPictures'>): Promise<Product[]> {
	const rows = await db.all<{
		target: string; blurb: string; name: string | null; category: string | null; photo_id: number | null; p_hash: string | null;
		p_type: string | null; p_alt: string | null; p_w: number | null; p_h: number | null
	}>(
		`SELECT o.target, coalesce(p.blurb, '') AS blurb, coalesce(m.name, km.name) AS name, c.name AS category, p.photo_id, f.hash AS p_hash, f.type AS p_type, f.alt AS p_alt, f.w AS p_w, f.h AS p_h
		 FROM (${ONLINE}) o
		 LEFT JOIN ${P} p ON p.target = o.target
		 LEFT JOIN models m ON m.id = o.model_id
		 LEFT JOIN kit_models km ON km.id = o.kit_model_id
		 LEFT JOIN models mm ON mm.id = km.main_model_id
		 LEFT JOIN categories c ON c.id = coalesce(m.category_id, mm.category_id)
		 LEFT JOIN ${F} f ON f.id = p.photo_id
		 ${only ? 'WHERE o.target = ?' : ''}
		 ORDER BY lower(coalesce(m.name, km.name)), o.target`,
		...(only ? [targetKey(only)] : [])
	);
	const list: Product[] = rows.flatMap((r) => {
		const t = readTarget(r.target);
		if (!t || !r.name) return [];
		return [{ key: r.target, target: t, name: r.name, blurb: r.blurb, category: r.category ?? '', photo: photoOf(r), href: productHref(t, r.name) }];
	});
	const bare = list.filter((p) => !p.photo);
	if (core?.modelPictures && bare.length) {
		try {
			const pics = await core.modelPictures({
				modelIds: bare.flatMap((p) => (p.target.kind === 'm' ? [p.target.id] : [])),
				kitModelIds: bare.flatMap((p) => (p.target.kind === 'k' ? [p.target.id] : []))
			});
			for (const p of bare) {
				const g = p.target.kind === 'm' ? pics.models[p.target.id] : pics.kitModels[p.target.id];
				if (g) { p.photo = { src: g.src, alt: g.alt, w: g.w, h: g.h }; p.fromGear = true; }
			}
		} catch {
			// No gear pictures: the products show without one, as before.
		}
	}
	return list;
}

/** Everything a customer can put in a cart, or the one asked for: packages first, then gear. A package shows the
 *  pictures of the first four things in it that have one, or the first one's when fewer do. */
export async function offers(ctx: { db: PluginDb; core: CoreApi }, only?: Target): Promise<Product[]> {
	const boxes = only && only.kind !== 'p' ? [] : (await packagesOn(ctx.core)).filter((p) => !only || p.id === only.id);
	const out: Product[] = boxes.map((p) =>
		({
			key: `p${p.id}`, target: { kind: 'p', id: p.id }, name: p.name, blurb: p.words, category: `Package: ${sizeWords(p.parts)}`,
			photo: null, href: productHref({ kind: 'p', id: p.id }, p.name), box: { parts: p.parts, dayCents: p.dayCents }
		}));
	if (out.length) {
		const of = await kindsOf(ctx.db, boxes.flatMap((p) => p.parts));
		for (const [i, p] of boxes.entries()) out[i].kinds = [...new Set(p.parts.flatMap((x) => of.get(x.modelId ? `m${x.modelId}` : `k${x.kitModelId}`) ?? []))];
		try {
			const pics = await ctx.core.modelPictures?.({
				modelIds: boxes.flatMap((p) => p.parts.flatMap((x) => (x.modelId ? [x.modelId] : []))),
				kitModelIds: boxes.flatMap((p) => p.parts.flatMap((x) => (x.kitModelId ? [x.kitModelId] : [])))
			});
			for (const [i, p] of boxes.entries()) {
				const some = p.parts.flatMap((x) =>
					(x.modelId ? pics?.models[x.modelId] : pics?.kitModels[x.kitModelId!])
						?? []).map((g) => ({ src: g.src, alt: g.alt, w: g.w, h: g.h })).filter((g, k, all) => all.findIndex((y) => y.src === g.src) === k);
				if (some.length) Object.assign(out[i], { photo: some[0], fromGear: true, ...(some.length > 3 ? { photos: some.slice(0, 4) } : {}) });
			}
		} catch {
			// No gear pictures: packages show without one.
		}
	}
	return only?.kind === 'p' ? out : [...out, ...(await products(ctx.db, only, ctx.core))];
}
/** What kind of gear each of these is: a kit is what its main model is. */
async function kindsOf(db: PluginDb, parts: PackagePart[]): Promise<Map<string, string>> {
	const ids = (list: Array<number | null>) => [...new Set(list.filter((n): n is number => !!n))].slice(0, 500);
	const m = ids(parts.map((p) => p.modelId)), k = ids(parts.map((p) => p.kitModelId)), q = (list: number[]) => list.map(() => '?').join(', ');
	return new Map([
		...(m.length ? await db.all<{ key: string; name: string }>(`SELECT 'm' || m.id AS key, c.name FROM models m JOIN categories c ON c.id = m.category_id WHERE m.id IN (${q(m)})`, ...m) : []),
		...(k.length ? await db.all<{ key: string; name: string }>(`SELECT 'k' || k.id AS key, c.name FROM kit_models k JOIN models m ON m.id = k.main_model_id JOIN categories c ON c.id = m.category_id WHERE k.id IN (${q(k)})`, ...k) : [])
	].map((r) => [r.key, r.name]));
}
/** What one of it takes from the stock. */
const partsOf = (p: Product): PackagePart[] =>
	p.box?.parts ?? [{ modelId: p.target.kind === 'm' ? p.target.id : null, optionId: null, kitModelId: p.target.kind === 'k' ? p.target.id : null, qty: 1, name: p.name }];

/** What the shop's shared parts need: a staff kiosk page has these as a public page does. */
export type Ctx = Pick<PublicContext, 'db' | 'core' | 'zone' | 'now'> & {
	cookies?: PublicContext['cookies']; network?: string; confirmAt?: (token: string) => string
};

/** Pricing's day rates, with each package's own price. */
export type ShopRates = Rates & { packages?: Record<number, number> };
export async function ratesFor(ctx: { core: CoreApi }, ps: Array<Pick<Product, 'target' | 'box'>>): Promise<ShopRates | null> {
	// Pricing answers for 500 at a time.
	let r = null as Rates | null;
	for (let i = 0; i === 0 || i < ps.length; i += 500) {
		const part = ps.slice(i, i + 500), ids = (k: Target['kind']) => part.filter((p) => p.target.kind === k).map((p) => p.target.id);
		const one = await ctx.core.use<Rates>('pricing', 'rates', { models: ids('m'), kitModels: ids('k') });
		if (!one) return null;
		r = { currency: one.currency, models: { ...r?.models, ...one.models }, kitModels: { ...r?.kitModels, ...one.kitModels } };
	}
	return r && { ...r, packages: Object.fromEntries(ps.flatMap((p) => (p.box && p.box.dayCents !== null ? [[p.target.id, p.box.dayCents]] : []))) };
}
/** Asks how many of a thing are free for the dates beside everything else in the cart: a package and the gear added
 *  beside it can want the same C-stands. What the cart holds of the thing itself is not taken off. */
export function roomFor(ctx: Ctx, d: Dates, shop: Shop, all: Product[], cart: Array<{ target: string; qty: number }>): (p: Product) => Promise<number> {
	const { pickupAt, returnAt } = timesOf(d, shop, ctx.zone);
	const free = new Map<string, number>();
	const held = cart.flatMap((l) => {
		const p = all.find((x) => x.key === l.target);
		return p ? [{ key: p.key, qty: l.qty, parts: partsOf(p) }] : [];
	});
	return async (p) => {
		for (const k of asks([{ qty: 1, parts: partsOf(p) }]).keys())
			if (!free.has(k)) {
				const t = readPart(k)!;
				free.set(k, await ctx.core.available({ ...(t.modelId ? { modelId: t.modelId, optionId: t.optionId } : { kitModelId: t.kitModelId! }), from: pickupAt, to: returnAt }));
			}
		return roomLeft(partsOf(p), free, asks(held.filter((h) => h.key !== p.key)));
	};
}

// ---- The cart: a random token in a cookie, its hash here. ----
export interface Cart { id: number; from_day: string | null; to_day: string | null; tries: number; tries_at: string | null; portal_session: number | null }
/** A cart by its token: the public shop's in a cookie, a kiosk's (`kiosk`) in the kiosk page's address. */
export async function cartByToken(db: PluginDb, t: string | null | undefined, kiosk = false): Promise<Cart | null> {
	if (!t || !/^[a-f0-9]{48}$/.test(t)) return null;
	return (await db.get<Cart>(`SELECT id, from_day, to_day, tries, tries_at, portal_session FROM ${CART} WHERE token_hash = ? AND kiosk = ?`, sha(t), kiosk ? 1 : 0)) ?? null;
}
export async function cartOf(ctx: PublicContext): Promise<Cart | null> {
	return cartByToken(ctx.db, ctx.cookies?.get('cart'));
}
/** A new cart for a kiosk: its token goes in the kiosk page's address, never a cookie. */
export async function newKioskCart(ctx: Ctx): Promise<{ cart: Cart; tok: string }> {
	const t = token();
	const now = ctx.now.toISOString();
	const r = await ctx.db.run(`INSERT INTO ${CART} (token_hash, created_at, updated_at, tries, kiosk) VALUES (?, ?, ?, 0, 1)`, sha(t), now, now);
	return { cart: { id: Number(r.lastInsertRowid), from_day: null, to_day: null, tries: 0, tries_at: null, portal_session: null }, tok: t };
}
export async function cartOrNew(ctx: PublicContext): Promise<Cart> {
	const had = await cartOf(ctx);
	if (had) return had;
	const { cart, tok } = await newCart(ctx);
	ctx.cookies?.set('cart', tok, CART_DAYS);
	return cart;
}
/** A new empty cart and its token, for whoever keeps it: a cookie here, another site's page through the API. */
export async function newCart(ctx: Pick<Ctx, 'db' | 'now'>): Promise<{ cart: Cart; tok: string }> {
	const tok = token(), now = ctx.now.toISOString();
	const r = await ctx.db.run(`INSERT INTO ${CART} (token_hash, created_at, updated_at, tries) VALUES (?, ?, ?, 0)`, sha(tok), now, now);
	return { cart: { id: Number(r.lastInsertRowid), from_day: null, to_day: null, tries: 0, tries_at: null, portal_session: null }, tok };
}
export async function cartLines(db: PluginDb, cartId: number) {
	return db.all<{ target: string; qty: number }>(`SELECT target, qty FROM ${CL} WHERE cart_id = ? ORDER BY added_at, target`, cartId);
}

// ---- Shared page parts. ----
export function frame(shop: Shop, count: number) {
	return {
		shop: { name: shop.name, tagline: shop.tagline, contact: shop.contact, home: HOME, cart: CART_PATH },
		cartCount: count
	};
}
export async function cartCount(ctx: PublicContext): Promise<number> {
	const c = await cartOf(ctx);
	if (!c) return 0;
	return Number((await ctx.db.get<{ n: number }>(`SELECT coalesce(sum(qty), 0) AS n FROM ${CL} WHERE cart_id = ?`, c.id))?.n ?? 0);
}

export async function placesOf(db: PluginDb) {
	return db.all<Place & { id: number; hours: string }>(`SELECT id, name, street, city, region, postal, country, phone, hours, lat, lng FROM ${PL} ORDER BY sort, id`);
}
export async function peopleOf(db: PluginDb) {
	return db.all<{
		id: number; kind: 'founder' | 'staff'; name: string; role: string; bio: string; photo_id: number | null; p_hash: string | null;
		p_type: string | null; p_alt: string | null; p_w: number | null; p_h: number | null
	}>(
		`SELECT h.id, h.kind, h.name, h.role, h.bio, h.photo_id, f.hash AS p_hash, f.type AS p_type, f.alt AS p_alt, f.w AS p_w, f.h AS p_h FROM ${H} h LEFT JOIN ${F} f ON f.id = h.photo_id ORDER BY CASE h.kind WHEN 'founder' THEN 0 ELSE 1 END, h.sort, h.id`
	);
}

export function priceWords(p: CartPrice) {
	return {
		days: p.daysWords,
		rental: money(p.rentalCents, p.currency),
		waiver: p.waiverCents ? money(p.waiverCents, p.currency) : '',
		tax: money(p.taxCents, p.currency),
		taxPct: p.taxPct,
		total: money(p.totalCents, p.currency),
		deposit: money(p.depositCents, p.currency),
		later: money(p.laterCents, p.currency),
		unpriced: p.unpriced
	};
}
