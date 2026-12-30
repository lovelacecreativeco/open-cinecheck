// Packages: gear that rents together under one name and one day price ("3-ton grip and electric"). Administrators list
// what is in each and set its price. On New booking and in the shop a package is one line that can't be taken apart;
// anything else in stock can be added beside it. Booked, its gear becomes ordinary lines (the core's `gearSets` hook), so
// every piece is checked for the dates, scanned out and scanned in as always, and Pricing charges the one price. What a
// booking took is kept with it (name, price, gear), so changing a package later changes no booking already made.
// The pure rules are in ../package-kit.ts.
import type { Block, Cell, CoreApi, HookContext, PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { intOf, kept, lw, mig, notice, refuse, str, namedBy } from '../kit.ts';
import { apart, heldBy, partKey, readPart, roomLeft, sizeWords, asks, type BookedPackage, type PackagePart } from '../package-kit.ts';
import { formatMoney, parseMoney } from '../../lib/money.ts';
import { roundToCurrency } from '../pay-kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';

const ID = 'packages';
const PK = 'p_packages_list';
const PT = 'p_packages_parts';
const ON = 'p_packages_on';
/** The most kinds of gear in one package, and the most of one kind. */
const MAX_KINDS = 200, MAX_QTY = 500;

export interface Package { id: number; name: string; words: string; dayCents: number | null; online: boolean; removed: boolean; parts: PackagePart[] }
interface Row { id: number; name: string; words: string; day_cents: number | null; online: number; removed_at: string | null }
type Ctx = Pick<HookContext, 'db' | 'core'>;

const NAME = `coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name)`;

/** Packages with their gear, in their order. */
export async function packages(db: PluginDb, opts: { id?: number; removed?: boolean } = {}): Promise<Package[]> {
	const rows = await db.all<Row>(
		`SELECT id, name, words, day_cents, online, removed_at FROM ${PK} ${opts.id ? 'WHERE id = ?' : opts.removed ? 'WHERE removed_at IS NOT NULL' : 'WHERE removed_at IS NULL'} ORDER BY lower(name), id`,
		...(opts.id ? [opts.id] : [])
	);
	if (!rows.length) return [];
	const parts = await db.all<{ package_id: number; model_id: number | null; option_id: number | null; kit_model_id: number | null; qty: number; name: string }>(
		`SELECT p.package_id, p.model_id, p.option_id, p.kit_model_id, p.qty, ${NAME} AS name FROM ${PT} p
		 LEFT JOIN models m ON m.id = p.model_id LEFT JOIN model_options o ON o.id = p.option_id LEFT JOIN kit_models km ON km.id = p.kit_model_id ${opts.id ? 'WHERE p.package_id = ?' : ''} ORDER BY p.id`,
		...(opts.id ? [opts.id] : [])
	);
	return rows.map((r) => ({
		id: Number(r.id), name: r.name, words: r.words, dayCents: r.day_cents === null ? null : Number(r.day_cents), online: !!Number(r.online), removed: r.removed_at !== null,
		parts: parts.filter((p) => Number(p.package_id) === Number(r.id)).map((p) =>
			({
				modelId: p.model_id === null ? null : Number(p.model_id), optionId: p.option_id === null ? null : Number(p.option_id),
				kitModelId: p.kit_model_id === null ? null : Number(p.kit_model_id), qty: Number(p.qty), name: p.name
			}))
	}));
}

/** The packages on a booking, as they were booked. One booked before it had a price takes the price it has now. */
export async function onBooking(db: PluginDb, bookingId: number): Promise<BookedPackage[]> {
	const rows = await db.all<{ package_id: number; name: string; day_cents: number | null; qty: number; parts: string }>(
		`SELECT x.package_id, x.name, coalesce(x.day_cents, p.day_cents) AS day_cents, x.qty, x.parts FROM ${ON} x LEFT JOIN ${PK} p ON p.id = x.package_id WHERE x.booking_id = ? ORDER BY x.id`,
		bookingId
	);
	return rows.map((r) => ({ id: Number(r.package_id), name: r.name, dayCents: r.day_cents === null ? null : Number(r.day_cents), qty: Number(r.qty), parts: JSON.parse(r.parts) as PackagePart[] }));
}

/** Keep that these packages are on the booking, with the gear they were booked with. */
async function keep(ctx: Pick<HookContext, 'db' | 'now'>, bookingId: number, id: number, qty: number, parts: PackagePart[]) {
	const p = await ctx.db.get<Row>(`SELECT * FROM ${PK} WHERE id = ?`, id);
	if (!p) throw new Error('No such package');
	if ((await ctx.db.run(`UPDATE ${ON} SET qty = qty + ? WHERE booking_id = ? AND package_id = ?`, qty, bookingId, id)).changes) return;
	await ctx.db.run(
		`INSERT INTO ${ON} (booking_id, package_id, name, day_cents, qty, parts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, bookingId, id,
		p.name, p.day_cents, qty, JSON.stringify(parts), ctx.now.toISOString()
	);
}

/** What is free of each kind of gear in these parts, for dates. */
async function freeOfParts(core: CoreApi, parts: PackagePart[], from: Date, to: Date): Promise<Map<string, number>> {
	const free = new Map<string, number>();
	for (const k of asks([{ qty: 1, parts }]).keys()) {
		const t = readPart(k)!;
		free.set(k, await core.available({ ...(t.modelId ? { modelId: t.modelId, optionId: t.optionId } : { kitModelId: t.kitModelId! }), from, to }));
	}
	return free;
}

class Stop extends Error {}
const linesOf = async (db: PluginDb, bookingId: number) =>
	(await db.all<{ model_id: number | null; option_id: number | null; kit_model_id: number | null; qty: number }>(
		`SELECT model_id, option_id, kit_model_id, qty FROM booking_lines WHERE booking_id = ?`, bookingId
	)).map((l) => ({
		key: partKey({ modelId: l.model_id, optionId: l.option_id, kitModelId: l.kit_model_id }), qty: Number(l.qty)
	}));
/** Move a booking's lines by a package's gear, by the core's own checks. Inside a transaction: a refusal undoes it all. */
async function moveLines(ctx: Ctx, bookingId: number, parts: PackagePart[], by: number) {
	const now = new Map((await linesOf(ctx.db, bookingId)).map((l) => [l.key, l.qty]));
	for (const p of parts) {
		const r = await ctx.core.setBookingLine(bookingId, p.modelId ? { modelId: p.modelId, optionId: p.optionId } : { kitModelId: p.kitModelId! }, Math.max(0, (now.get(partKey(p)) ?? 0) + p.qty * by));
		if (!r.ok) throw new Stop(`${p.name}: ${r.message}`);
	}
}
async function allOrNothing(ctx: Ctx, fn: () => Promise<string>): Promise<{ ok: boolean; message: string }> {
	try {
		return { ok: true, message: await ctx.core.transaction(fn) };
	} catch (e) {
		if (e instanceof Stop) return { ok: false, message: e.message };
		throw e;
	}
}

/** Put a package on a booking already made: its gear joins the lines, all of it or none. */
export async function addTo(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, bookingId: number, id: number, qty: number): Promise<{ ok: boolean; message: string }> {
	if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { ok: false, message: 'How many: from 1 to 99.' };
	return allOrNothing(ctx, async () => {
		// More of one already on it is the same package they booked, not what it has become since.
		const had = (await onBooking(ctx.db, bookingId)).find((x) => x.id === id);
		const p = (await packages(ctx.db, { id }))[0];
		if (!p || p.removed || !p.parts.length) throw new Stop('That package isn’t offered any more.');
		const parts = had?.parts ?? p.parts;
		await moveLines(ctx, bookingId, parts, qty);
		await keep(ctx, bookingId, id, qty, parts);
		await ctx.core.audit('package_added', 'booking', bookingId, { package: id, qty });
		return `Added ${qty > 1 ? `${qty} × ` : ''}${p.name}.`;
	});
}
/** Take a package off a booking whole; gear added beside it stays. */
export async function takeOff(ctx: Ctx, bookingId: number, id: number): Promise<{ ok: boolean; message: string }> {
	return allOrNothing(ctx, async () => {
		const p = (await onBooking(ctx.db, bookingId)).find((x) => x.id === id);
		if (!p) throw new Stop('That package isn’t on it any more.');
		// The record goes first, so its own gear is free to go (beforeBookingChange, below).
		await ctx.db.run(`DELETE FROM ${ON} WHERE booking_id = ? AND package_id = ?`, bookingId, id);
		await moveLines(ctx, bookingId, p.parts, -p.qty);
		await ctx.core.audit('package_taken_off', 'booking', bookingId, { package: id, qty: p.qty });
		return `Took ${p.name} off. Gear added beside it stays.`;
	});
}

// ---- Pages ----

const currencyOf = async (core: CoreApi) => (await core.use<{ currency: string }>('pricing', 'rates', {}))?.currency ?? null;
const priceCell = (cents: number | null, cur: string | null): Cell => (cents === null ? { text: 'No price yet', tone: 'warn' } : formatMoney(cents, cur ?? 'USD'));

async function gearOptions(db: PluginDb): Promise<Array<{ value: string; label: string }>> {
	const ms = await db.all<{ id: number; name: string }>(`SELECT id, name FROM models ORDER BY lower(name), id`);
	const os = await db.all<{ id: number; model_id: number; name: string }>(`SELECT id, model_id, name FROM model_options ORDER BY lower(name), id`);
	const ks = await db.all<{ id: number; name: string }>(`SELECT id, name FROM kit_models ORDER BY lower(name), id`);
	return [
		...ms.flatMap((m) => {
			const mine = os.filter((o) => o.model_id === m.id);
			return [{ value: `m${m.id}`, label: `${m.name}${mine.length ? ' (any)' : ''}` }, ...mine.map((o) => ({ value: `m${m.id}o${o.id}`, label: `${m.name} (${o.name})` }))];
		}),
		...ks.map((k) => ({ value: `k${k.id}`, label: `${k.name} (kit)` }))
	];
}

/** A price typed for a package: whole cents, null for none yet, or why it can't be read. */
function readPrice(v: string, cur: string | null): { cents: number | null } | { error: string } {
	if (!v) return { cents: null };
	const c = parseMoney(v, 999_999_999);
	return c === null ? { error: 'Write the price as an amount, like 450 or 450.00.' } : { cents: cur ? roundToCurrency(c, cur) : c };
}

async function listPage(ctx: PageContext) {
	const admin = ctx.staffRole === 'admin';
	const cur = await currencyOf(ctx.core);
	const store = (await ctx.core.installed()).includes('storefront');
	const all = await packages(ctx.db);
	const gone = admin ? await packages(ctx.db, { removed: true }) : [];
	const blocks: Block[] = [
		{
			type: 'table', caption: 'Your packages', columns: ['Package', ...(cur ? ['A day'] : []), 'What’s in it', ...(store ? ['On the shop'] : [])], empty: admin
				? 'No packages yet. Make the first one below.'
				: 'No packages yet. An administrator makes them.',
			rows: all.map((p) => ({
				cells: [
					{ text: p.name, href: `/p/${ID}/package?id=${p.id}`, ...(p.words ? { note: p.words.slice(0, 120) } : {}) },
					...(cur ? [priceCell(p.dayCents, cur)] : []),
					p.parts.length ? sizeWords(p.parts) : { text: 'Nothing yet', tone: 'warn' as const }, ...(store ? [p.online ? 'Yes' : 'No'] : [])
				]
			}))
		}
	];
	if (admin)
		blocks.push({
			type: 'form', action: 'make', submit: 'Make the package', title: 'New package', id: 'new',
			fields: [
				{ name: 'name', label: 'Name', type: 'text', max: 120, required: true, hint: 'Like “3-ton grip and electric”.' },
				...(cur ? [{ name: 'price', label: 'Price a day', type: 'text' as const, hint: `One price for all of it, in ${cur}.` }] : []),
				...(all.length
					? [{
						name: 'copy', label: 'Start with the gear in', type: 'select' as const,
						options: [{ value: '', label: 'Nothing: an empty package' }, ...all.map((p) => ({ value: p.id, label: p.name }))],
						hint: 'A copy to add to, for the next size up.'
					}]
					: [])
			]
		});
	if (gone.length) blocks.push({
		type: 'fold', title: `Removed packages (${gone.length})`,
		blocks: [{
			type: 'table', caption: 'Removed packages', columns: ['Package', 'What was in it'],
			rows: gone.map((p) => ({ cells: [p.name, p.parts.length ? sizeWords(p.parts) : 'Nothing'], actions: [{ label: 'Put back', name: `Put back ${p.name}`, action: 'back', values: { id: p.id } }] }))
		}]
	});
	return { title: 'Packages', intro: 'Gear that rents together at one price. Customers take a package whole and can add anything else beside it.', blocks };
}

async function packagePage(ctx: PageContext) {
	const admin = ctx.staffRole === 'admin';
	const cur = await currencyOf(ctx.core);
	const store = (await ctx.core.installed()).includes('storefront');
	const p = (await packages(ctx.db, { id: intOf(ctx.url.searchParams, 'id') ?? -1 }))[0];
	if (!p || p.removed) return { title: 'Package', blocks: [notice('warn', 'That package isn’t here any more')] };
	const blocks: Block[] = [];
	// Months away nothing is booked, so what is free then is what there is: short of that, it can never be offered.
	const far = new Date(ctx.now.getTime() + 700 * 86_400_000);
	const have = await freeOfParts(ctx.core, p.parts, far, new Date(far.getTime() + 3_600_000));
	const need = asks([{ qty: 1, parts: p.parts }]);
	const never = p.parts.filter((x) => (have.get(partKey(x)) ?? 0) < (need.get(partKey(x)) ?? 0));
	if (never.length)
		blocks.push({
			type: 'notice', tone: 'warn', title: 'You don’t have enough gear for this package', text: 'It shows as none free until you do.',
			items: never.slice(0, 5).map((x) =>
				`${x.name}: it needs ${need.get(partKey(x))}, you have ${have.get(partKey(x)) ?? 0} in service`).concat(never.length > 5 ? [`and ${never.length - 5} more`] : [])
		});
	else if (cur && p.dayCents === null) blocks.push(
		notice('warn', 'No price yet', store && p.online ? 'Customers can’t book it on the shop until it has one.' : 'An invoice for it can’t be sent until it has one.')
	);
	blocks.push({
		type: 'facts',
		items: [
			...(cur ? [{ label: 'A day', value: p.dayCents === null ? 'No price yet' : formatMoney(p.dayCents, cur) }] : []),
			{ label: 'In it', value: p.parts.length ? sizeWords(p.parts) : 'Nothing yet' },
			...(store ? [{ label: 'On the shop', value: p.online ? 'Yes' : 'No' }] : [])
		]
	});
	if (p.words) blocks.push({ type: 'text', text: p.words });
	blocks.push({
		type: 'table', caption: 'What’s in it', columns: ['Gear', 'How many'], empty: 'Nothing yet.',
		rows: p.parts.map((x) => ({
			cells: [{ text: x.name, href: x.modelId ? `/models/${x.modelId}` : `/kits/models/${x.kitModelId}` }, x.qty],
			...(admin ? { actions: [{ label: 'Remove', name: `Remove ${x.name}`, action: 'unpart', values: { id: p.id, part: partKey(x) } }] } : {})
		}))
	});
	if (admin) {
		blocks.push({
			type: 'form', action: 'part', submit: 'Add to the package', title: 'Add gear', id: 'add',
			fields: [
				{ name: 'id', label: '', type: 'hidden', value: p.id },
				{ name: 'part', label: 'Gear', type: 'select', required: true, search: true, options: await gearOptions(ctx.db) },
				{ name: 'qty', label: 'How many', type: 'number', required: true, min: 1, max: MAX_QTY, value: 1, hint: 'Gear already in it is set to this number.' }
			]
		});
		blocks.push({
			type: 'form', action: 'save', submit: 'Save', title: 'Name and price', tone: 'quiet', id: 'details',
			fields: [
				{ name: 'id', label: '', type: 'hidden', value: p.id },
				{ name: 'name', label: 'Name', type: 'text', max: 120, required: true, value: p.name },
				{ name: 'words', label: 'About it', type: 'textarea', max: 2000, value: p.words, hint: 'What it is good for. Customers read this.' },
				...(cur
					? [{
						name: 'price', label: 'Price a day', type: 'text' as const, value: p.dayCents === null ? '' : (p.dayCents / 100).toFixed(2),
						hint: `In ${cur}. A changed price is for new bookings; ones already made keep theirs.`
					}]
					: []),
				...(store
					? [{ name: 'online', label: 'On the shop', type: 'checkbox' as const, value: p.online, hint: 'Customers can book it on the website. The gear in it needn’t be on the shop by itself.' }]
					: [])
			]
		});
		blocks.push({ type: 'form', action: 'remove', submit: 'Remove this package', tone: 'danger', inline: true, fields: [{ name: 'id', label: '', type: 'hidden', value: p.id }] });
	}
	return { title: p.name, blocks };
}

async function bookingPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? -1;
	const b = await ctx.core.booking(id);
	const word = lw(ctx.terms.booking, 'booking');
	if (!b) return { title: 'Packages', blocks: [notice('warn', `That ${word} isn’t here any more`)] };
	const live = b.status === 'reserved' || b.status === 'out';
	const cur = await currencyOf(ctx.core);
	const on = await onBooking(ctx.db, id);
	const extras = apart(await linesOf(ctx.db, id), on).reduce((n, l) => n + l.extra, 0);
	const offered = (await packages(ctx.db)).filter((p) => p.parts.length);
	const from = new Date(b.pickup_at), to = new Date(b.return_at);
	const blocks: Block[] = [
		{ type: 'links', style: 'plain', items: [{ label: `Back to ${word} #${id}`, href: `/bookings/${id}` }] },
		{
			type: 'table', caption: `Packages on this ${word}`, columns: ['Package', ...(cur ? ['A day'] : []), 'How many', 'What’s in it'], empty: 'No package on it.',
			rows: on.map((p) =>
				({
					cells: [p.name, ...(cur ? [priceCell(p.dayCents, cur)] : []), p.qty, sizeWords(p.parts)],
					...(live
						? { actions: [{
							label: 'Take off', name: `Take off ${p.name}`, action: 'off', values: { id, package: p.id }, tone: 'danger' as const,
							confirm: `Take ${p.name} off, with all its gear? Gear added beside it stays.`
						}] }
						: {})
				}))
		},
		...on.map((p): Block =>
			({ type: 'fold', title: `What’s in ${p.name}`, blocks: [{ type: 'table', caption: p.name, columns: ['Gear', 'How many'], rows: p.parts.map((x) => ({ cells: [x.name, x.qty * p.qty] })) }] }))
	];
	if (on.length && extras) blocks.push({
		type: 'text', muted: true,
		text: `${extras} more ${extras === 1 ? 'piece was' : 'pieces were'} added beside ${on.length === 1 ? 'it' : 'them'}${cur ? ', charged at the usual day rates' : ''}.`
	});
	if (live && offered.length) {
		// How many of each still fit beside what is on this booking already (which holds its own gear).
		const free = await freeOfParts(ctx.core, offered.flatMap((p) => p.parts), from, to);
		const options = offered.map((p) => ({ value: p.id, n: roomLeft(p.parts, free), name: p.name }));
		blocks.push({
			type: 'form', action: 'on', submit: 'Add the package', title: 'Add a package', id: 'add',
			fields: [
				{ name: 'id', label: '', type: 'hidden', value: id },
				{
					name: 'package', label: 'Package', type: 'select', required: true, value: intOf(ctx.url.searchParams, 'package') ?? undefined,
					options: options.map((o) => ({ value: o.value, label: `${o.name} (${o.n ? `${Math.min(o.n, 99)} free` : 'none free'})` }))
				},
				{ name: 'qty', label: 'How many', type: 'number', required: true, min: 1, max: 99, value: 1 }
			]
		});
	}
	return { title: `Packages on ${word} #${id}`, blocks };
}

const LIVE_ON = `SELECT count(DISTINCT x.booking_id) AS n FROM ${ON} x JOIN bookings b ON b.id = x.booking_id WHERE b.status IN ('reserved', 'out')`;

export const packagesPlugin: Plugin = withPageApi({
	id: ID,
	name: 'Packages',
	description: 'Gear that rents together under one name at one price, like a 3-ton grip and electric package. Customers take it whole and can add other gear beside it.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	icon: 'box',
	gearColumns: [{ table: PT, column: 'target', as: 'target', add: { column: 'qty', most: MAX_QTY } }, { table: ON, column: 'parts', as: 'json' }],
	worksWith: [{ id: 'pricing', line: 'quotes and invoices charge the package’s one price, not each piece' }, { id: 'storefront', line: 'customers book packages on your website' }],
	adds: ['A list of packages, each with its gear and one day price', 'Packages at the top of New booking', 'Every piece still checked for the dates, scanned out and scanned in'],
	events: [
		{ type: 'removed', label: 'A package is deleted (Packages plugin)', actions: ['package_removed'] },
		{ type: 'made', label: 'A package is made (Packages plugin)', actions: ['package_made'], about: 'package' },
		{ type: 'changed', label: 'What a package holds or is called changes (Packages plugin)', actions: ['package_changed', 'package_gear'], about: 'package' },
		{ type: 'added_to_booking', label: 'A package is put on a booking (Packages plugin)', actions: ['package_added'], about: 'booking' },
		{ type: 'taken_off_booking', label: 'A package is taken off a booking (Packages plugin)', actions: ['package_taken_off'], about: 'booking' }
	],
	migrations: [
		mig(
			'001_packages',
			`CREATE TABLE ${PK} (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	words TEXT NOT NULL DEFAULT '',
	day_cents INTEGER CHECK (day_cents IS NULL OR day_cents >= 0),
	online INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	removed_at TEXT
);
CREATE TABLE ${PT} (
	id INTEGER PRIMARY KEY,
	package_id INTEGER NOT NULL REFERENCES ${PK}(id) ON DELETE CASCADE,
	target TEXT NOT NULL,
	model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
	option_id INTEGER REFERENCES model_options(id) ON DELETE CASCADE,
	kit_model_id INTEGER REFERENCES kit_models(id) ON DELETE CASCADE,
	qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND ${MAX_QTY}),
	UNIQUE (package_id, target)
);
CREATE TABLE ${ON} (
	id INTEGER PRIMARY KEY,
	booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	package_id INTEGER NOT NULL,
	name TEXT NOT NULL,
	day_cents INTEGER,
	qty INTEGER NOT NULL CHECK (qty > 0),
	parts TEXT NOT NULL,
	created_at TEXT NOT NULL,
	UNIQUE (booking_id, package_id)
);`
		)
	],
	settings: [],
	menu: [{ label: 'Packages', href: `/p/${ID}`, group: 'catalog', icon: 'box' }],
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(LIVE_ON))?.n ?? 0);
		return `${n ? `${n} open ${n === 1 ? 'booking has' : 'bookings have'} a package on ${n === 1 ? 'it' : 'them'}: the gear stays, but until Packages is installed again a new invoice charges each piece at its own day rate. ` : ''}The packages, their gear and their prices are kept.`;
	},
	provides: {
		/** The packages on a booking as booked: `{ bookingId }` → name, day price, how many, and the gear in one. */
		onBooking: async (ctx, args) => {
			const id = Number((args as { bookingId?: unknown })?.bookingId);
			return Number.isInteger(id) && id > 0 ? onBooking(ctx.db, id) : [];
		},
		/** Names and day prices by id: `{ ids }` → `{ <id>: { name, dayCents } }`, removed ones left out. */
		prices: async (ctx, args) => {
			const ids = new Set((Array.isArray((args as { ids?: unknown })?.ids) ? (args as { ids: unknown[] }).ids : []).map(Number));
			return Object.fromEntries((await packages(ctx.db)).filter((p) => ids.has(p.id)).map((p) => [p.id, { name: p.name, dayCents: p.dayCents }]));
		},
		/** Every package that can be booked, with its gear (Vehicles offers them as loadouts). */
		all: async (ctx) => (await packages(ctx.db)).filter((p) => p.parts.length).map(({ id, name, words, dayCents, parts }) => ({ id, name, words, dayCents, parts })),
		/** The packages on the shop, with their gear (the Storefront). */
		onShop: async (ctx) => (await packages(ctx.db)).filter((p) => p.online && p.parts.length).map(({ id, name, words, dayCents, parts }) => ({ id, name, words, dayCents, parts }))
	},
	hooks: {
		gearSets: async (ctx) => (await packages(ctx.db)).filter((p) => p.parts.length).map((p) => ({ id: p.id, name: p.name, line: p.words, parts: p.parts })),
		async gearSetsBooked(ctx, e) {
			for (const x of e.sets) await keep(ctx, e.bookingId, x.id, x.qty, x.parts);
		},
		// A package leaves a booking whole: the gear in it can't be lowered a piece at a time.
		async beforeBookingChange(ctx, e) {
			if (e.what !== 'lines' || !e.line || e.line.to >= e.line.from) return { ok: true };
			const key = partKey(e.line);
			const mine = (await onBooking(ctx.db, e.bookingId)).filter((p) => p.parts.some((x) => partKey(x) === key));
			const n = heldBy(mine).get(key) ?? 0;
			if (e.line.to >= n) return { ok: true };
			return { ok: false, reason: `${n} of these came with ${mine.map((p) => p.name).join(' and ')}, so the number can’t go below ${n}. Take the package off under Packages instead.` };
		},
		async bookingNotices(ctx, e) {
			const on = await onBooking(ctx.db, e.bookingId);
			if (!on.length) return [];
			const names = on.map((p) => `${p.qty > 1 ? `${p.qty} × ` : ''}${p.name}`).join(', ');
			return [{
				tone: 'info' as const, title: `${on.length === 1 ? 'Package' : 'Packages'}: ${names}`,
				text: `${sizeWords(on.flatMap((p) => p.parts.map((x) => ({ ...x, qty: x.qty * p.qty }))))}. They are in the gear list, with anything added beside ${on.length === 1 ? 'it' : 'them'}.`,
				action: { label: 'See or change it', href: `/p/${ID}/booking?id=${e.bookingId}` }
			}];
		},
		async bookingLinks(ctx, e) {
			if (e.status !== 'reserved' && e.status !== 'out') return [];
			return (await ctx.db.get(`SELECT 1 AS x FROM ${PK} WHERE removed_at IS NULL LIMIT 1`)) ? [{ label: 'Add a package', href: `/p/${ID}/booking?id=${e.bookingId}` }] : [];
		}
	},
	pages: {
		'': {
			adminActions: ['make', 'back'],
			load: listPage,
			actions: {
				async make(ctx) {
					const values = kept(ctx.form, ['name', 'price', 'copy']);
					const name = str(ctx.form, 'name', 120);
					if (!name) return refuse('Give the package a name.', 'name', values);
					const price = readPrice(str(ctx.form, 'price', 20), await currencyOf(ctx.core));
					if ('error' in price) return refuse(price.error, 'price', values);
					if (await ctx.db.get(`SELECT 1 AS x FROM ${PK} WHERE lower(name) = lower(?) AND removed_at IS NULL`, name)) return refuse('There is a package with that name already.', 'name', values);
					const copy = intOf(ctx.form, 'copy');
					const id = await ctx.core.transaction(async () => {
						const made = Number((await ctx.db.run(`INSERT INTO ${PK} (name, day_cents, created_at) VALUES (?, ?, ?)`, name, price.cents, ctx.now.toISOString())).lastInsertRowid);
						if (copy) await ctx.db.run(
							`INSERT INTO ${PT} (package_id, target, model_id, option_id, kit_model_id, qty) SELECT CAST(? AS INTEGER), target, model_id, option_id, kit_model_id, qty FROM ${PT} WHERE package_id = ? ORDER BY id`,
							made, copy
						);
						await ctx.core.audit('package_made', 'package', made, copy ? { copied: copy } : {});
						return made;
					});
					return { ok: true, redirect: `/p/${ID}/package?id=${id}` };
				},
				async back(ctx) {
					const id = intOf(ctx.form, 'id');
					const p = id ? (await packages(ctx.db, { id }))[0] : undefined;
					if (!p?.removed) return { ok: false, message: 'That package is back already.' };
					if (await ctx.db.get(`SELECT 1 AS x FROM ${PK} WHERE lower(name) = lower(?) AND removed_at IS NULL`, p.name)) return {
						ok: false, message: `There is another package called ${p.name} now. Rename that one first.`
					};
					await ctx.db.run(`UPDATE ${PK} SET removed_at = NULL WHERE id = ?`, id);
					await ctx.core.audit('package_put_back', 'package', id, {});
					return { ok: true, message: `${p.name} is back. It is off the shop until you put it on again.` };
				}
			}
		},
		package: {
			adminActions: ['save', 'part', 'unpart', 'remove'],
			record: { kind: 'package', name: 'A package', named: namedBy('p_packages_list') },
			load: packagePage,
			actions: {
				async save(ctx) {
					const values = kept(ctx.form, ['name', 'words', 'price']);
					const id = intOf(ctx.form, 'id');
					const p = id ? (await packages(ctx.db, { id }))[0] : undefined;
					if (!p || p.removed) return { ok: false, message: 'That package isn’t here any more.' };
					const name = str(ctx.form, 'name', 120);
					if (!name) return refuse('Give the package a name.', 'name', values);
					if (await ctx.db.get(
						`SELECT 1 AS x FROM ${PK} WHERE lower(name) = lower(?) AND removed_at IS NULL AND id <> ?`, name, id
					)) return refuse('There is a package with that name already.', 'name', values);
					const cur = await currencyOf(ctx.core);
					const price = cur ? readPrice(str(ctx.form, 'price', 20), cur) : { cents: p.dayCents };
					if ('error' in price) return refuse(price.error, 'price', values);
					const online = (await ctx.core.installed()).includes('storefront') ? ctx.form.get('online') !== null : p.online;
					await ctx.db.run(`UPDATE ${PK} SET name = ?, words = ?, day_cents = ?, online = ? WHERE id = ?`, name, str(ctx.form, 'words', 2000), price.cents, online ? 1 : 0, id);
					await ctx.core.audit('package_changed', 'package', id, { online: online ? 1 : 0 });
					return { ok: true, message: 'Saved.' };
				},
				async part(ctx) {
					const values = kept(ctx.form, ['part', 'qty']);
					const id = intOf(ctx.form, 'id');
					const p = id ? (await packages(ctx.db, { id }))[0] : undefined;
					if (!p || p.removed) return { ok: false, message: 'That package isn’t here any more.' };
					const t = readPart(ctx.form.get('part'));
					const there = t
						&& (await ctx.db.get(
							t.optionId
								? `SELECT 1 AS x FROM model_options WHERE id = ? AND model_id = ${t.modelId}`
								: t.modelId ? `SELECT 1 AS x FROM models WHERE id = ?` : `SELECT 1 AS x FROM kit_models WHERE id = ?`,
							t.optionId ?? t.modelId ?? t.kitModelId
						));
					if (!t || !there) return refuse('Choose the gear.', 'part', values);
					const qty = intOf(ctx.form, 'qty');
					if (!qty || qty > MAX_QTY) return refuse(`How many: from 1 to ${MAX_QTY}.`, 'qty', values);
					const key = partKey(t);
					if (!p.parts.some((x) => partKey(x) === key) && p.parts.length >= MAX_KINDS) return refuse(`A package holds at most ${MAX_KINDS} kinds of gear.`, 'part', values);
					await ctx.db.run(
						`INSERT INTO ${PT} (package_id, target, model_id, option_id, kit_model_id, qty) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (package_id, target) DO UPDATE SET qty = excluded.qty`,
						id, key, t.modelId, t.optionId, t.kitModelId, qty
					);
					await ctx.core.audit('package_gear', 'package', id, { target: key, qty });
					const now = (await packages(ctx.db, { id: id! }))[0].parts.find((x) => partKey(x) === key)!;
					return { ok: true, message: `${now.qty} × ${now.name} in it now.` };
				},
				async unpart(ctx) {
					const id = intOf(ctx.form, 'id'), key = str(ctx.form, 'part', 40);
					const gone = (await ctx.db.run(`DELETE FROM ${PT} WHERE package_id = ? AND target = ?`, id, key)).changes;
					if (gone) await ctx.core.audit('package_gear', 'package', id, { target: key, qty: 0 });
					return { ok: true, message: 'Removed from the package. Bookings already made keep it.' };
				},
				async remove(ctx) {
					const id = intOf(ctx.form, 'id');
					await ctx.db.run(`UPDATE ${PK} SET removed_at = ?, online = 0 WHERE id = ? AND removed_at IS NULL`, ctx.now.toISOString(), id);
					await ctx.core.audit('package_removed', 'package', id, {});
					return { ok: true, redirect: `/p/${ID}` };
				}
			}
		},
		booking: {
			load: bookingPage,
			actions: {
				async on(ctx) {
					const values = kept(ctx.form, ['package', 'qty']);
					const id = intOf(ctx.form, 'id'), pkg = intOf(ctx.form, 'package');
					if (!id || !pkg) return refuse('Choose a package.', 'package', values);
					const r = await addTo(ctx, id, pkg, intOf(ctx.form, 'qty') ?? 0);
					return r.ok ? r : { ...r, values };
				},
				async off(ctx) {
					const id = intOf(ctx.form, 'id'), pkg = intOf(ctx.form, 'package');
					return id && pkg ? takeOff(ctx, id, pkg) : { ok: false, message: 'Choose a package.' };
				}
			}
		}
	}
}, pageApi);
