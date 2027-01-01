// What a day of our own gear costs, and what it cost on a booking. A cost is copied onto a booking the first time it is known
// there, so changing it today doesn't rewrite what last year's work earned.
import type { PlainContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { BookingSum, HookContext } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { marks, mig } from '../kit.ts';

export const ID = 'profit', HOME = `/p/${ID}` as const, SEE = `${ID}.use`;
/** The field on models and kit models that says what a day of one costs. */
export const FIELD = 'day_cost';
export const RATE = 'p_profit_rates', KEPT = 'p_profit_kept', EXTRA = 'p_profit_costs', RES = 'p_profit_results', SEEN = 'p_profit_seen';
/** The most a day of one thing, and one cost typed on a booking, can be. */
export const MOST_CENTS = 100_000_000, LABEL = 120;

export const migrations = [mig('001_profit', `CREATE TABLE ${RATE} (
	id INTEGER PRIMARY KEY, model_id INTEGER UNIQUE REFERENCES models(id) ON DELETE CASCADE, kit_model_id INTEGER UNIQUE REFERENCES kit_models(id) ON DELETE CASCADE,
	day_cents INTEGER NOT NULL CHECK (day_cents >= 0), CHECK ((model_id IS NULL) <> (kit_model_id IS NULL))
);
CREATE TABLE ${KEPT} (
	id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	model_id INTEGER REFERENCES models(id) ON DELETE CASCADE, kit_model_id INTEGER REFERENCES kit_models(id) ON DELETE CASCADE,
	day_cents INTEGER NOT NULL, UNIQUE (booking_id, model_id), UNIQUE (booking_id, kit_model_id)
);
CREATE INDEX ${KEPT}_model ON ${KEPT}(model_id);
CREATE INDEX ${KEPT}_kit ON ${KEPT}(kit_model_id);
CREATE TABLE ${EXTRA} (
	id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, label TEXT NOT NULL, cents INTEGER NOT NULL CHECK (cents > 0),
	created_at TEXT NOT NULL, created_by INTEGER
);
CREATE INDEX ${EXTRA}_booking ON ${EXTRA}(booking_id);
CREATE TABLE ${RES} (
	booking_id INTEGER PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE, status TEXT NOT NULL, stage TEXT NOT NULL, currency TEXT NOT NULL,
	income_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL, margin_cents INTEGER, gaps INTEGER NOT NULL, income_open INTEGER NOT NULL,
	agreed_cents INTEGER NOT NULL, invoiced_cents INTEGER NOT NULL, collected_cents INTEGER NOT NULL,
	over_at TEXT, counted_at TEXT NOT NULL, told_final INTEGER NOT NULL DEFAULT 0, told_low INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ${RES}_over ON ${RES}(over_at);
CREATE TABLE ${SEEN} (id INTEGER PRIMARY KEY, upto INTEGER NOT NULL)`),
// What a day costs lives on the models and kit models now (the core's record fields: their pages, their lists' bulk edit,
// their sheets). The table becomes a view of them, so every margin reads it as before.
mig('002_costs_on_records', `INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	SELECT '${ID}', '${FIELD}', 'model', r.model_id, m.created_at, CAST(r.day_cents AS TEXT) FROM ${RATE} r JOIN models m ON m.id = r.model_id;
INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	SELECT '${ID}', '${FIELD}', 'kit_model', r.kit_model_id, k.created_at, CAST(r.day_cents AS TEXT) FROM ${RATE} r JOIN kit_models k ON k.id = r.kit_model_id;
DROP TABLE ${RATE};
CREATE VIEW ${RATE} AS
	SELECT m.id * 2 AS id, m.id AS model_id, CAST(NULL AS INTEGER) AS kit_model_id, CAST(f.value AS INTEGER) AS day_cents
	FROM record_fields f JOIN models m ON m.id = f.entity_id AND m.created_at = f.made WHERE f.plugin = '${ID}' AND f.field = '${FIELD}' AND f.entity = 'model'
	UNION ALL SELECT k.id * 2 + 1, CAST(NULL AS INTEGER), k.id, CAST(f.value AS INTEGER)
	FROM record_fields f JOIN kit_models k ON k.id = f.entity_id AND k.created_at = f.made WHERE f.plugin = '${ID}' AND f.field = '${FIELD}' AND f.entity = 'kit_model'`)];

/** A model or a kind of kit. */
export interface Gear { kind: 'model' | 'kit_model'; id: number }
const COLUMN = { model: 'model_id', kit_model: 'kit_model_id' } as const, TABLES = { model: 'models', kit_model: 'kit_models' } as const;
/** The page of this gear, where its cost is written. */
export const gearHref = (g: Gear) => (g.kind === 'model' ? `/models/${g.id}` : `/kits/models/${g.id}`) as `/${string}`;
/** `m12` for a model and `k3` for a kind of kit, as forms say it. */
export const gearKey = (g: Gear) => `${g.kind === 'model' ? 'm' : 'k'}${g.id}`;
export const readGear = (v: string): Gear | null => {
	const m = /^([mk])(\d{1,9})$/.exec(v.trim());
	return m ? { kind: m[1] === 'm' ? 'model' : 'kit_model', id: Number(m[2]) } : null;
};

/**
 * Copies today's cost onto bookings that have none yet for that gear.
 * @param only One booking, one kind of gear, or `live` for every booking that isn't over; left out, every booking there is.
 */
export async function keepCosts(ctx: Pick<HookContext, 'db'>, only?: number | 'live' | Gear): Promise<void> {
	const gear = typeof only === 'object' ? only : null;
	const where = only === 'live' ? `b.status IN ('reserved', 'out')` : gear ? `b.status <> 'draft' AND l.${COLUMN[gear.kind]} = ?` : only ? 'b.id = ?' : `b.status <> 'draft'`;
	for (const c of gear ? [COLUMN[gear.kind]] : Object.values(COLUMN)) await ctx.db.run(
		`INSERT INTO ${KEPT} (booking_id, ${c}, day_cents) SELECT l.booking_id, l.${c}, r.day_cents FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN ${RATE} r ON r.${c} = l.${c}
		 WHERE ${where} AND NOT EXISTS (SELECT 1 FROM ${KEPT} k WHERE k.booking_id = l.booking_id AND k.${c} = l.${c}) GROUP BY l.booking_id, l.${c}, r.day_cents ON CONFLICT DO NOTHING`,
		...(gear ? [gear.id] : typeof only === 'number' ? [only] : [])
	);
}

/** What a day of these costs now. */
export async function costsNow(ctx: Pick<HookContext, 'db'>, gear: Gear[]): Promise<Map<string, number>> {
	const out = new Map<string, number>();
	for (const kind of ['model', 'kit_model'] as const) {
		const ids = gear.filter((g) => g.kind === kind).map((g) => g.id);
		if (!ids.length) continue;
		const rows = await ctx.db.all<{ id: number; day_cents: number }>(`SELECT ${COLUMN[kind]} AS id, day_cents FROM ${RATE} WHERE ${COLUMN[kind]} IN (${marks(ids.length)})`, ...ids);
		for (const r of rows) out.set(gearKey({ kind, id: Number(r.id) }), Number(r.day_cents));
	}
	return out;
}

/**
 * Writes down what a day of gear costs. Bookings made before keep the cost they had; one that had none takes this one.
 * @param everywhere Every booking, old ones too: for a cost that was written down wrong.
 * @returns How many changed.
 */
export async function saveCosts(ctx: Ctx, said: Array<Gear & { dayCents: number | null }>, everywhere: boolean): Promise<number> {
	return ctx.core.transaction(async () => {
		const had = await costsNow(ctx, said);
		// What bookings hold is written down before it changes, whatever the minute job got to.
		await keepCosts(ctx);
		let n = 0;
		for (const g of said) {
			const was = had.get(gearKey(g)) ?? null, c = COLUMN[g.kind];
			if (was === g.dayCents && !everywhere) continue;
			await ctx.db.run(`DELETE FROM record_fields WHERE plugin = '${ID}' AND field = '${FIELD}' AND entity = ? AND entity_id = ?`, g.kind, g.id);
			if (g.dayCents !== null) await ctx.db.run(
				`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT '${ID}', '${FIELD}', ?, id, created_at, ? FROM ${TABLES[g.kind]} WHERE id = ?`, g.kind, String(g.dayCents), g.id
			);
			if (everywhere) await ctx.db.run(`DELETE FROM ${KEPT} WHERE ${c} = ?`, g.id);
			await ctx.core.audit('profit_gear_cost', g.kind, g.id, { everywhere, cleared: g.dayCents === null });
			n++;
		}
		if (n) await keepCosts(ctx);
		return n;
	});
}

/** Somebody is about to change a cost on its model, in a list, in a spreadsheet or by the API: what bookings hold is written down first. */
export async function costChanging(ctx: Pick<HookContext, 'db' | 'core'>, g: Gear, cleared: boolean): Promise<void> {
	await keepCosts(ctx, g);
	await ctx.core.audit('profit_gear_cost', g.kind, g.id, { everywhere: false, cleared });
}
/** How many bookings hold another cost for this gear than it has today. */
export const keepOther = async (ctx: Pick<HookContext, 'db'>, g: Gear, dayCents: number) =>
	Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${KEPT} WHERE ${COLUMN[g.kind]} = ? AND day_cents <> ?`, g.id, dayCents))?.n ?? 0);

/** A booking takes the costs of today, in place of the ones it was booked with. */
export async function takeToday(ctx: Ctx, bookingId: number): Promise<void> {
	await ctx.core.transaction(async () => {
		await ctx.db.run(`DELETE FROM ${KEPT} WHERE booking_id = ?`, bookingId);
		await keepCosts(ctx, bookingId);
		await ctx.core.audit('profit_costs_today', 'booking', bookingId, {});
	});
}

/** One kind of our own gear on a booking. */
export interface GearCost {
	gear: Gear; name: string; qty: number;
	/** Of those, how many aren't ours. */
	others: number;
	/** Days that pieces of it came back late, together: two pieces a day late are two. */
	late: number;
	/** The most days any piece of it came back late. */
	lateMost: number; dayCents: number | null; cents: number | null
}
export interface OwnGear { bookingId: number; status: string; /** Null with no end date. */ days: number | null; lines: GearCost[] }

/** What our own gear costs on these bookings. Of a booking that is over, what went out counts, not what was asked for. */
export async function ownGear(ctx: Pick<HookContext, 'db' | 'core'>, ids: number[]): Promise<OwnGear[]> {
	if (!ids.length) return [];
	const q = marks(ids.length);
	const rows = await ctx.db.all<{
		id: number; booking_id: number; model_id: number | null; kit_model_id: number | null; qty: number; status: string; start: string;
		return_at: string; name: string; day_cents: number | null
	}>(
		`SELECT l.id, l.booking_id, l.model_id, l.kit_model_id, l.qty, b.status, coalesce(b.booked_pickup_at, b.pickup_at) AS start, b.return_at, coalesce(m.name, km.name) AS name,
		   coalesce((SELECT k.day_cents FROM ${KEPT} k WHERE k.booking_id = l.booking_id AND k.model_id = l.model_id), (SELECT k.day_cents FROM ${KEPT} k WHERE k.booking_id = l.booking_id AND k.kit_model_id = l.kit_model_id),
		     (SELECT r.day_cents FROM ${RATE} r WHERE r.model_id = l.model_id), (SELECT r.day_cents FROM ${RATE} r WHERE r.kit_model_id = l.kit_model_id)) AS day_cents
		 FROM booking_lines l JOIN bookings b ON b.id = l.booking_id LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id
		 WHERE b.status IN ('reserved', 'out', 'returned') AND l.booking_id IN (${q}) ORDER BY l.booking_id, l.id`, ...ids
	);
	if (!rows.length) return [];
	const went = new Map((await ctx.db.all<{ line: number; n: number }>(
		`SELECT line, sum(n) AS n FROM (SELECT line_id AS line, count(DISTINCT coalesce(kit_id, -item_id)) AS n FROM assignments WHERE booking_id IN (${q}) GROUP BY line_id
		 UNION ALL SELECT line_id, sum(qty) FROM bulk_moves WHERE kind = 'out' AND booking_id IN (${q}) GROUP BY line_id) t GROUP BY line`, ...ids, ...ids
	)).map((r) => [Number(r.line), Number(r.n)]));
	const days = (await ctx.core.use<Record<number, number>>('pricing', 'rentedDays', { bookingIds: ids })) ?? {};
	const others = new Map<string, number>();
	for (const o of (await ctx.core.use<Array<{ bookingId: number; modelId: number; qty: number }>>('supply', 'notOurs', { bookingIds: ids })) ?? []) others.set(`${o.bookingId}:${o.modelId}`, o.qty);
	const late = new Map<number, number>(), most = new Map<number, number>();
	for (const x of (await ctx.core.use<Array<{ lineId: number; qty: number; days: number }>>('pricing', 'lateGear', { bookingIds: ids }))
		?? []) { late.set(x.lineId, (late.get(x.lineId) ?? 0) + x.qty * x.days); most.set(x.lineId, Math.max(most.get(x.lineId) ?? 0, x.days)); }
	const out = new Map<number, OwnGear>();
	for (const r of rows) {
		const bookingId = Number(r.booking_id), blocks = Math.max(1, Math.ceil((Date.parse(r.return_at) - Date.parse(r.start)) / 864e5));
		if (!out.has(bookingId)) out.set(bookingId, { bookingId, status: r.status, days: isNoEnd(r.return_at) ? null : days[bookingId] ?? blocks, lines: [] });
		const it = out.get(bookingId)!, qty = r.status === 'returned' ? went.get(Number(r.id)) ?? 0 : Number(r.qty);
		if (!qty) continue;
		const gear: Gear = r.model_id !== null ? { kind: 'model', id: Number(r.model_id) } : { kind: 'kit_model', id: Number(r.kit_model_id) };
		// The same model with two options is one kind of gear here.
		const had = it.lines.find((l) => l.gear.kind === gear.kind && l.gear.id === gear.id), over = late.get(Number(r.id)) ?? 0, longest = most.get(Number(r.id)) ?? 0;
		if (had) { had.qty += qty; had.late += over; had.lateMost = Math.max(had.lateMost, longest); }
		else it.lines.push({ gear, name: r.name, qty, others: 0, late: over, lateMost: longest, dayCents: r.day_cents === null ? null : Number(r.day_cents), cents: null });
	}
	for (const b of out.values()) for (const l of b.lines) {
		if (l.gear.kind === 'model') l.others = Math.min(l.qty, others.get(`${b.bookingId}:${l.gear.id}`) ?? 0);
		const ours = l.qty - l.others;
		// Which of them were late isn't asked when some are rented in: ours by their share.
		l.late = l.qty ? Math.round((l.late * ours) / l.qty) : 0;
		l.cents = !ours ? 0 : l.dayCents === null || b.days === null ? null : l.dayCents * (ours * b.days + l.late);
	}
	return [...out.values()];
}

export const daysWords = (n: number) => (n === 1 ? '1 day' : `${n} days`);
/** Days that cost something: “5 days (3 booked, 2 late)”, or “up to” the most late days of any piece when they differ. */
export const costDays = (booked: number, together: number, pieces: number, most: number) =>
	(!together ? daysWords(booked) : together === pieces * most ? `${daysWords(booked + most)} (${booked} booked, ${most} late)` : `${daysWords(booked)} booked, up to ${most} more late`);
const few = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));
export const bookingHref = (id: number) => `${HOME}/booking?id=${id}`;

/** Costs somebody typed on these bookings. */
export const typedOn = (ctx: Pick<HookContext, 'db'>, ids: number[]) =>
	ctx.db.all<{ id: number; booking_id: number; label: string; cents: number; created_at: string }>(
		`SELECT id, booking_id, label, cents, created_at FROM ${EXTRA} WHERE booking_id IN (${marks(ids.length)}) ORDER BY id`, ...ids
	);

/** The `bookingCosts` hook: our own gear, and what was typed. Every row asks for the right to see what things cost. */
export async function bookingSums(ctx: Pick<HookContext, 'db' | 'core' | 'settings'>, ids: number[]): Promise<BookingSum[]> {
	if (!ids.length) return [];
	const out: BookingSum[] = [];
	for (const b of ctx.settings.own_gear === false ? [] : await ownGear(ctx, ids)) {
		const it = { bookingId: b.bookingId, href: bookingHref(b.bookingId), permission: SEE }, ours = b.lines.filter((l) => l.qty > l.others);
		if (!ours.length) continue;
		if (b.days === null) { out.push({ ...it, label: 'What our own gear costs, until there is an end date', cents: 0, missing: true }); continue; }
		const known = ours.filter((l) => l.cents !== null),
			unknown = ours.filter((l) => l.cents === null),
			n = known.reduce((s, l) => s + l.qty - l.others, 0),
			over = known.reduce((s, l) => s + l.late, 0), most = Math.max(0, ...known.map((l) => (l.late ? l.lateMost : 0)));
		if (known.length) out.push({
			...it, label: `Our own gear: ${n === 1 ? '1 piece' : `${n} pieces`}, ${costDays(b.days, over, n, most)}`,
			cents: known.reduce((s, l) => s + l.cents!, 0), stage: b.status === 'returned' ? 'final' : 'planned'
		});
		// Each is written on its own model; past three of them the booking's page lists them.
		const each = unknown.length > 3 ? [] : unknown;
		for (const l of each) out.push({ ...it, label: `What a day of ${l.name} costs`, cents: 0, missing: true, href: gearHref(l.gear) });
		if (unknown.length > 3) out.push({ ...it, label: `What a day of ${few(unknown.map((l) => l.name))} costs`, cents: 0, missing: true });
	}
	for (const x of await typedOn(ctx, ids)) out.push({
		bookingId: Number(x.booking_id), label: x.label, cents: Number(x.cents), stage: 'final', href: bookingHref(Number(x.booking_id)),
		permission: SEE
	});
	return out;
}

type Answer = { ok: true; message: string; id?: number } | { ok: false; message: string; field?: string };
/** Another cost of a booking, that nothing else writes down: a permit, a courier. */
export async function addCost(ctx: Ctx, bookingId: number, label: string, cents: number | null): Promise<Answer> {
	if (!(await ctx.core.booking(bookingId))) return { ok: false, message: 'No booking has that number.', field: 'booking' };
	if (!label) return { ok: false, message: 'Write what it was for.', field: 'label' };
	if (!cents || cents > MOST_CENTS) return { ok: false, message: 'Write what it cost: more than nothing, and at most a million.', field: 'cost' };
	const id = Number((await ctx.db.run(
		`INSERT INTO ${EXTRA} (booking_id, label, cents, created_at, created_by) VALUES (?, ?, ?, ?, ?)`, bookingId, label, cents,
		ctx.now.toISOString(), ctx.staffId
	)).lastInsertRowid);
	await ctx.core.audit('profit_cost_added', 'booking', bookingId, { cost: id });
	return { ok: true, message: 'Added.', id };
}
export async function removeCost(ctx: Ctx, id: number): Promise<Answer> {
	const r = await ctx.db.get<{ booking_id: number }>(`SELECT booking_id FROM ${EXTRA} WHERE id = ?`, id);
	if (!r) return { ok: false, message: 'That cost isn’t here any more.' };
	await ctx.db.run(`DELETE FROM ${EXTRA} WHERE id = ?`, id);
	await ctx.core.audit('profit_cost_removed', 'booking', Number(r.booking_id), { cost: id });
	return { ok: true, message: 'Taken off.' };
}
