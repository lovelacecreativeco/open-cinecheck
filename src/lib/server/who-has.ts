// Who has what, and whether a piece may be taken out of service, lost or removed while somebody has it or counts on it.
// One of the parts of custody.ts.
import { sql } from 'kysely';
import { all, get, type Store } from './db.ts';
import { decideOutOfService, decideRemove } from '../custody-rules.ts';
import { changeFits, type Caps } from '../stock.ts';
import { type Target, bucketOfItem, capsOf, stockDemands, freeFromNow } from './free-now.ts';
import { holdersOf } from './booking-changes.ts';
import { unitName } from './scan-out.ts';

/**
 * Removing these items for good (delete, undo an import) or out of their kits: which targets lose an in-service
 * unit, and is that more than is free from now on? A loose in-service item takes one from its model;
 * an item that is the last thing left in an in-service kit takes the kit from its kit type. Returns the refusal
 * with the bookings in the way named, or null. Call it inside the same BEGIN IMMEDIATE as the write.
 */
/** A model with options (or counted stock) losing stock in some buckets: refused when what is booked fits now and
 *  wouldn't after. Returns the refusal with the bookings in the way, or null. */
export async function stockLossProblem(modelId: number, loss: Record<number, number>, name: string, now = new Date(), s?: Store): Promise<string | null> {
	const caps = await capsOf(modelId, s);
	const demands = await stockDemands(modelId, s);
	const after: Caps = { ...caps };
	let n = 0;
	for (const [b, x] of Object.entries(loss)) {
		after[Number(b)] = Math.max(0, (after[Number(b)] ?? 0) - x);
		n += x;
	}
	if (changeFits({ caps, demands }, { caps: after, demands }, now)) return null;
	return `${name}: without ${n === 1 ? 'this one' : `these ${n}`}, the bookings ahead would be short (${await holdersOf({ modelId }, now, s)}). Cancel or change those bookings first.`;
}

/**
 * Why these items can't be taken away: a booking still counts on them. It names the bookings.
 * @param itemIds The items that would go, asked together: one alone might be spared where two can't.
 * @returns Null when none is needed.
 */
export async function removalProblem(itemIds: number[], s?: Store, now = new Date()): Promise<string | null> {
	if (!itemIds.length) return null;
	const gone = new Set(itemIds);
	const lost = new Map<string, { t: Target; n: number; name: string }>();
	const add = (key: string, t: Target, name: string) => lost.set(key, { t, name, n: (lost.get(key)?.n ?? 0) + 1 });
	const kits = new Set<number>();
	const byBucket = new Map<number, { name: string; loss: Record<number, number> }>();
	for (const id of itemIds) {
		const it = await get<{ status: string; kit_id: number | null; model_id: number; model: string; out: number; b: number; options: number }>(
			sql`SELECT i.status, i.kit_id, i.model_id, m.name AS model, coalesce(i.option_id, 0) AS b, (SELECT count(*) FROM model_options o WHERE o.model_id = i.model_id) AS options, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out
			    FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ${id}`,
			s
		);
		if (!it) continue;
		const out = decideRemove({ out: !!it.out, free: 1, lost: 0 });
		if (!out.ok) return `${it.model}: ${out.message}`;
		if (it.kit_id !== null) kits.add(it.kit_id);
		else if (it.status === 'in_service' && Number(it.options) > 0) {
			const m = byBucket.get(it.model_id) ?? { name: it.model, loss: {} };
			m.loss[Number(it.b)] = (m.loss[Number(it.b)] ?? 0) + 1;
			byBucket.set(it.model_id, m);
		} else if (it.status === 'in_service') add('m' + it.model_id, { modelId: it.model_id }, it.model);
	}
	for (const k of kits) {
		const kit = await get<{ status: string; kit_model_id: number; name: string }>(
			sql`SELECT k.status, k.kit_model_id, km.name FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE k.id = ${k}`, s
		);
		if (!kit || kit.status !== 'in_service') continue;
		const left = (await all<{ id: number }>(sql`SELECT id FROM items WHERE kit_id = ${k} AND status NOT IN ('retired', 'lost')`, s)).filter((i) => !gone.has(i.id)).length;
		if (left === 0) add('k' + kit.kit_model_id, { kitModelId: kit.kit_model_id }, kit.name);
	}
	for (const [modelId, m] of byBucket) {
		const p = await stockLossProblem(modelId, m.loss, m.name, now, s);
		if (p) return p;
	}
	for (const { t, n, name } of lost.values()) {
		const d = decideRemove({ out: false, free: await freeFromNow(t, s, now), lost: n });
		if (!d.ok) return `${name}: without ${n === 1 ? 'this one' : `these ${n}`}, the bookings ahead would be short (${await holdersOf(t, now, s)}). Cancel or change those bookings first.`;
	}
	return null;
}

/**
 * Why this item or kit can't leave service now, or null when it can.
 * @param unit The item or kit.
 * @param to The status it would get.
 * @returns A sentence for the page.
 */
export async function outOfServiceProblem(unit: { itemId: number } | { kitId: number }, to: string, s?: Store, now = new Date()): Promise<string | null> {
	if (to === 'in_service') return null;
	const facts =
		'itemId' in unit
			? await get<{ status: string; loose: number; target: number; out: number }>(
					sql`SELECT i.status, i.kit_id IS NULL AS loose, i.model_id AS target,
					           EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out
					    FROM items i WHERE i.id = ${unit.itemId}`,
					s
				)
			: await get<{ status: string; loose: number; target: number; out: number }>(
					sql`SELECT k.status, EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost')) AS loose, k.kit_model_id AS target,
					           EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = k.id AND a.in_at IS NULL) AS out
					    FROM kits k WHERE k.id = ${unit.kitId}`,
					s
				);
	if (!facts || facts.status === to) return null;
	const t: Target = 'itemId' in unit ? { modelId: facts.target } : { kitModelId: facts.target };
	// A kit with nothing in it can't go out, so it isn't counted as stock and nobody goes without when it leaves.
	const countsNow = facts.status === 'in_service' && !!facts.loose;
	let free = Number.MAX_SAFE_INTEGER;
	if (countsNow && 'itemId' in unit) {
		// A model with options: its option's stock, searched with every line of the model.
		const o = await get<{ b: number; options: number; model: string }>(
			sql`SELECT coalesce(i.option_id, 0) AS b, (SELECT count(*) FROM model_options x WHERE x.model_id = i.model_id) AS options, m.name AS model FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ${unit.itemId}`,
			s
		);
		const lent = o ? await bucketOfItem(unit.itemId, facts.target, Number(o.b) || null, s) : 0;
		if (o && (Number(o.options) > 0 || lent < 0) && !facts.out) {
			const p = await stockLossProblem(facts.target, { [lent]: 1 }, o.model, now, s);
			if (p) return p;
		} else free = await freeFromNow(t, s, now);
	} else if (countsNow) free = await freeFromNow(t, s, now);
	// An item retired or lost out of a kit can leave the kit empty, and an empty kit can't go out.
	if (!countsNow && 'itemId' in unit && (to === 'retired' || to === 'lost') && !facts.out) {
		const p = await removalProblem([unit.itemId], s, now);
		if (p) return p;
	}
	const d = decideOutOfService({ out: !!facts.out, retiring: to === 'retired' || to === 'lost', free, countsNow, noun: 'itemId' in unit ? 'item' : 'kit' });
	return d.ok ? null : d.message;
}

/** One piece of gear that is out, and who has it. */
export interface OutRow {
	assignment_id: number;
	booking_id: number;
	borrower_id: number;
	borrower: string;
	item_code: string;
	model: string;
	kit_name: string | null;
	out_at: string;
	return_at: string;
	/** Left at the counter then, and not scanned in yet. */
	dropped_at: string | null;
	/** 1 for an item; how many for counted stock (then assignment_id is 0 and item_code the label's, or empty). */
	qty: number;
	key: string;
	counted: boolean;
	/** Null for counted stock, which has no item. */
	item_id: number | null;
	model_id: number;
	category_id: number | null;
	category: string | null;
	serial: string;
	kit_code: string | null;
	group_name: string;
	email: string;
	phone: string;
}

/**
 * Every item out now, and every counted model out (how many, on which booking). Model names carry the option.
 * @returns By the borrower's name, then by when it is due.
 */
export async function whoHasWhat(s?: Store): Promise<OutRow[]> {
	const items = await all<Omit<OutRow, 'qty' | 'key' | 'counted'> & { option: string | null; label: string }>(
		sql`SELECT a.id AS assignment_id, a.booking_id, br.id AS borrower_id, br.name AS borrower, i.code AS item_code, m.name AS model,
		           k.name AS kit_name, a.out_at, b.return_at, b.dropped_at, o.name AS option, m.option_label AS label,
		           i.id AS item_id, m.id AS model_id, m.category_id, c.name AS category, i.serial, k.code AS kit_code, br.group_name, br.email, br.phone
		    FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN categories c ON c.id = m.category_id
		    JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id LEFT JOIN kits k ON k.id = a.kit_id
		    WHERE a.in_at IS NULL`,
		s
	);
	const counted = await all<{
		booking_id: number; borrower_id: number; borrower: string; code: string | null; model: string; option: string | null; label: string;
		out_at: string; return_at: string; dropped_at: string | null; n: number; line_id: number; b: number;
		model_id: number; category_id: number | null; category: string | null; group_name: string; email: string; phone: string
	}>(
		sql`SELECT bm.booking_id, br.id AS borrower_id, br.name AS borrower, coalesce(o.code, m.code) AS code, m.name AS model, o.name AS option, m.option_label AS label,
		           min(bm.at) AS out_at, b.return_at, b.dropped_at, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) AS n, bm.line_id, coalesce(bm.option_id, 0) AS b,
		           m.id AS model_id, m.category_id, c.name AS category, br.group_name, br.email, br.phone
		    FROM bulk_moves bm JOIN models m ON m.id = bm.model_id LEFT JOIN model_options o ON o.id = bm.option_id LEFT JOIN categories c ON c.id = m.category_id
		    JOIN bookings b ON b.id = bm.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    GROUP BY bm.booking_id, br.id, br.name, o.code, m.code, m.name, o.name, m.option_label, b.return_at, b.dropped_at, bm.line_id, coalesce(bm.option_id, 0),
		      m.id, m.category_id, c.name, br.group_name, br.email, br.phone`,
		s
	);
	const rows: OutRow[] = [
		...items.map(({ option, label, ...r }) => ({ ...r, model: unitName(r.model, label, option), qty: 1, key: `a${r.assignment_id}`, counted: false })),
		...counted
			.filter((c) => Number(c.n) > 0)
			.map((c) =>
				({
					assignment_id: 0, booking_id: c.booking_id, borrower_id: c.borrower_id, borrower: c.borrower, item_code: c.code ?? '',
					model: unitName(c.model, c.label, c.option), kit_name: null, out_at: c.out_at, return_at: c.return_at, dropped_at: c.dropped_at,
					qty: Number(c.n), key: `c${c.line_id}-${c.b}`, counted: true, item_id: null, model_id: c.model_id, category_id: c.category_id, category: c.category,
					serial: '', kit_code: null, group_name: c.group_name, email: c.email, phone: c.phone
				}))
	];
	return rows.sort((a, b) => a.borrower.toLowerCase().localeCompare(b.borrower.toLowerCase()) || a.return_at.localeCompare(b.return_at) || a.model.localeCompare(b.model));
}
