// Every booking's result, kept, so a list and a report of a year needn't work each one out. A minute job counts them again, the
// ones that still move first; the page of one booking always works its own out. What changed since (the activity record says so)
// is counted again before a list or a report is shown, so they never say something else than the booking's own page.
import type { BookingResult, HookContext, ResultRow } from '../../lib/plugin-api.ts';
import { marks } from '../kit.ts';
import { keepCosts, RES, SEEN } from './store.ts';

/** Instead of a time in `counted_at`: changed and not counted since; and counted for a page, with the news still to be said. */
const CHANGED = '', SHOWN = '0';

/** A kept result. */
export interface Kept {
	booking_id: number; status: string; stage: BookingResult['stage']; currency: string; income_cents: number; cost_cents: number; margin_cents: number | null;
	/** How many things in it aren't known. */
	gaps: number;
	/** 1 while part of what comes in isn't known: what is missing may well make a loss good. */
	income_open: number;
	agreed_cents: number; invoiced_cents: number; collected_cents: number; over_at: string | null; counted_at: string;
}
const DAY = 864e5;
/** Whether a margin is one to look at: a loss, or under what Settings says. An estimate counts too, for then a price can still be
 *  changed. Not while part of the income isn't known. The page, the lists, the widget and the news all ask this. */
export const isLow = (r: Pick<Kept, 'margin_cents' | 'income_cents' | 'income_open'>, low: number) =>
	!Number(r.income_open) && r.margin_cents !== null && (r.margin_cents < 0 || (low > 0 && r.income_cents > 0 && r.margin_cents * 100 < low * r.income_cents));
export const lowOf = (settings: Record<string, unknown>) => Math.min(90, Math.max(0, Number(settings.low_pct) || 0));

const agreed = (rows: ResultRow[]) => rows.reduce((n, r) => n + (r.missing || r.stage === 'planned' ? 0 : r.cents), 0);

/**
 * Counts these bookings again and keeps what came out.
 * @param quiet For a page somebody opened: the news (a loss) is left for the minute job, so it isn't said in their name.
 */
export async function count(ctx: HookContext, ids: number[], quiet = false): Promise<void> {
	const results = (await ctx.core.bookingResults?.(ids)) ?? [];
	if (!results.length) return;
	const q = marks(ids.length), currency = (await ctx.core.currency?.()) ?? 'USD', at = ctx.now.toISOString(), low = lowOf(ctx.settings);
	const over = new Map((await ctx.db.all<{ id: number; status: string; at: string | null }>(
		`SELECT b.id, b.status, CASE WHEN b.status = 'returned' THEN coalesce((SELECT max(x.at) FROM (SELECT booking_id, in_at AS at FROM assignments UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind <> 'out') x WHERE x.booking_id = b.id), b.return_at)
		   WHEN b.status = 'cancelled' THEN b.pickup_at END AS at FROM bookings b WHERE b.id IN (${q})`, ...ids
	)).map((b) => [Number(b.id), b]));
	const paid = (await ctx.core.use<{
		bookings: Record<number, { invoicedCents: number; refundedCents: number; collectedCents: number }>
	}>('pricing', 'bookingIncome', { bookingIds: ids }))?.bookings ?? {};
	for (const r of results) {
		const b = over.get(r.bookingId);
		if (!b) continue;
		const p = paid[r.bookingId], had = await ctx.db.get<{ told_final: number; told_low: number }>(`SELECT told_final, told_low FROM ${RES} WHERE booking_id = ?`, r.bookingId);
		// News is said once, and not about work that was over long before anybody counted it.
		const fresh = !b.at || Date.parse(b.at) > ctx.now.getTime() - 7 * DAY;
		const open = r.income.some((x) => x.missing) ? 1 : 0;
		const final = r.stage === 'final' && b.status === 'returned', isLoss = isLow({ margin_cents: r.marginCents, income_cents: r.incomeCents, income_open: open }, low);
		const tell = [final && fresh && !Number(had?.told_final) ? 'profit_final' : '', isLoss && fresh && !Number(had?.told_low) ? 'profit_low' : ''].filter(Boolean);
		await ctx.db.run(
			`INSERT INTO ${RES} (booking_id, status, stage, currency, income_cents, cost_cents, margin_cents, gaps, income_open, agreed_cents, invoiced_cents, collected_cents, over_at, counted_at, told_final, told_low)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (booking_id) DO UPDATE SET status = excluded.status, stage = excluded.stage, currency = excluded.currency, income_cents = excluded.income_cents,
			 cost_cents = excluded.cost_cents, margin_cents = excluded.margin_cents, gaps = excluded.gaps, income_open = excluded.income_open, agreed_cents = excluded.agreed_cents, invoiced_cents = excluded.invoiced_cents,
			 collected_cents = excluded.collected_cents, over_at = excluded.over_at, counted_at = excluded.counted_at, told_final = excluded.told_final, told_low = excluded.told_low`,
			r.bookingId, b.status, r.stage, currency, r.incomeCents, r.costCents, r.marginCents, r.missing.length, open, agreed(r.income), Math.max(
				0, (p?.invoicedCents ?? 0) - (p?.refundedCents ?? 0)
			), p?.collectedCents ?? 0,
			b.at, quiet && tell.length ? SHOWN : at, (final && !quiet) || Number(had?.told_final) ? 1 : 0, (isLoss && !quiet) || Number(had?.told_low) ? 1 : 0
		);
		if (!quiet) for (const action of tell) await ctx.core.audit(action, 'booking', r.bookingId, {});
	}
}

/** Reads what was changed since the last look and marks the bookings it touches, whatever it was: an invoice, an order's line, a repair. */
async function mark(ctx: HookContext): Promise<void> {
	const last = async () => Number((await ctx.db.get<{ n: number | null }>(`SELECT max(id) AS n FROM audit_log`))?.n ?? 0);
	const seen = (await ctx.db.get<{ upto: number }>(`SELECT upto FROM ${SEEN} WHERE id = 1`))?.upto;
	if (seen === undefined) { await ctx.db.run(`INSERT INTO ${SEEN} (id, upto) VALUES (1, ?) ON CONFLICT (id) DO NOTHING`, await last()); return; }
	for (let from = Number(seen), turn = 0; turn < 20; turn++) {
		const rows = await ctx.db.all<{ id: number; action: string; entity: string; entity_id: number | null; data: string | null }>(
			`SELECT id, action, entity, entity_id, data FROM audit_log WHERE id > ? ORDER BY id LIMIT 1000`, from
		);
		if (!rows.length) return;
		const records = rows.flatMap((r) => {
			const own = r.entity_id === null ? [] : [{ kind: r.entity, id: Number(r.entity_id) }];
			// Some name the booking beside what they are about, also the one it was for before.
			let said: { booking?: unknown; was_booking?: unknown } = {};
			if (r.data?.includes('booking"')) try { said = JSON.parse(r.data) as typeof said; } catch { /* cut off: nothing to read */ }
			return [...own, ...[said.booking, said.was_booking].flatMap((x) => (Number.isInteger(x) && Number(x) > 0 ? [{ kind: 'booking', id: Number(x) }] : []))];
		});
		const ids = await ctx.core.bookingsBehind?.(records) ?? [];
		// What a day of gear costs changes only bookings that hold that gear.
		const gear = (kind: string) => [...new Set(rows.filter((r) => r.action === 'profit_gear_cost' && r.entity === kind).map((r) => Number(r.entity_id)))];
		for (const [kind, column] of [['model', 'model_id'], ['kit_model', 'kit_model_id']] as const) {
			const g = gear(kind);
			if (g.length) ids.push(...(await ctx.db.all<{ id: number }>(`SELECT DISTINCT booking_id AS id FROM booking_lines WHERE ${column} IN (${marks(g.length)})`, ...g)).map((r) => Number(r.id)));
		}
		for (let i = 0; i < ids.length; i += 500) {
			const some = ids.slice(i, i + 500);
			await ctx.db.run(`UPDATE ${RES} SET counted_at = ? WHERE booking_id IN (${marks(some.length)})`, CHANGED, ...some);
		}
		from = Number(rows.at(-1)!.id);
		await ctx.db.run(`UPDATE ${SEEN} SET upto = ? WHERE id = 1 AND upto < ?`, from, from);
	}
}
/** Before a list or a report: whatever changed, or was booked minutes ago, is counted. After a second the rest is left, and `stillCounting` says so. */
export async function fresh(ctx: HookContext): Promise<void> {
	await mark(ctx);
	const until = Date.now() + 1000, lately = new Date(ctx.now.getTime() - 10 * 60_000).toISOString();
	while (Date.now() < until) {
		const ids = (await ctx.db.all<{ id: number }>(
			`SELECT b.id FROM bookings b LEFT JOIN ${RES} r ON r.booking_id = b.id
			 WHERE b.status <> 'draft' AND (r.counted_at = ? OR r.status <> b.status OR (r.booking_id IS NULL AND b.created_at > ?)) ORDER BY b.id DESC LIMIT 50`, CHANGED, lately
		)).map((r) => Number(r.id));
		if (!ids.length) return;
		await count(ctx, ids, true);
	}
}

/** The same as `isLow`, for a WHERE over kept results `r`; its one value is the percent. */
export const LOW = 'r.income_open = 0 AND r.margin_cents IS NOT NULL AND (r.margin_cents < 0 OR (r.income_cents > 0 AND r.margin_cents * 100 < ? * r.income_cents))';

/** Which bookings are due to be counted: new ones and changed ones, live ones every ten minutes, one that is over every day and later every week. */
async function due(ctx: HookContext, most: number): Promise<number[]> {
	const ago = (ms: number) => new Date(ctx.now.getTime() - ms).toISOString();
	return (await ctx.db.all<{ id: number }>(
		`SELECT b.id FROM bookings b LEFT JOIN ${RES} r ON r.booking_id = b.id WHERE b.status <> 'draft' AND (r.booking_id IS NULL OR r.status <> b.status
		   OR r.counted_at < CASE WHEN b.status IN ('reserved', 'out') THEN ? WHEN r.stage = 'final' AND r.over_at < ? THEN ? ELSE ? END)
		 ORDER BY CASE WHEN r.counted_at IN ('${CHANGED}', '${SHOWN}') THEN 0 WHEN b.status IN ('reserved', 'out') THEN 1 ELSE 2 END, r.counted_at, b.id DESC LIMIT ?`,
		ago(10 * 60_000), ago(90 * DAY), ago(7 * DAY), ago(DAY), most
	)).map((r) => Number(r.id));
}
/** The minute job. It stops after half a second and the rest is for the next minute; after installing, while many were never
 *  counted, it goes on for longer and lets everybody else through in between. */
export async function countDue(ctx: HookContext, forMs?: number): Promise<void> {
	await keepCosts(ctx, 'live');
	await mark(ctx);
	forMs ??= (await uncounted(ctx)) > 100 ? 15_000 : 500;
	const until = Date.now() + forMs, done = new Set<number>();
	while (Date.now() < until) {
		const ids = (await due(ctx, 20)).filter((id) => !done.has(id));
		if (!ids.length) return;
		await count(ctx, ids);
		for (const id of ids) done.add(id);
		await new Promise((go) => setImmediate(go));
	}
}
/** How many bookings were never counted yet, or changed since: a report says so. One made in the last minutes just waits for the job. */
export const uncounted = async (ctx: Pick<HookContext, 'db' | 'now'>): Promise<number> =>
	Number((await ctx.db.get<{ n: number }>(
		`SELECT count(*) AS n FROM bookings b WHERE b.status NOT IN ('draft', 'cancelled') AND b.created_at < ? AND NOT EXISTS (SELECT 1 FROM ${RES} r WHERE r.booking_id = b.id AND r.counted_at <> '${CHANGED}')`,
		new Date(ctx.now.getTime() - 3 * 60_000).toISOString()
	))?.n ?? 0);
/** That, in a sentence for whoever reads a sum made of them. */
export async function stillCounting(ctx: Pick<HookContext, 'db' | 'now'>): Promise<string | null> {
	const n = await uncounted(ctx);
	return n ? `Still counting: ${n.toLocaleString('en-US')} ${n === 1 ? '{booking} isn’t' : '{bookings} aren’t'} in these sums yet. It takes a few minutes.` : null;
}
