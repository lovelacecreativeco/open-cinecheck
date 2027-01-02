// What New booking lists, in its order: kits, then models by category, with a row per option (opencinecheck.com/docs/catalog/counted-stock). Shared
// by the page and by /bookings/new/price, which prices the same rows as numbers are typed.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { lineWords } from '../stock.ts';
import type { GearSet, PriceAsk } from '../plugin-api.ts';
import { availableFor, type Target } from './custody.ts';

/** A line of New booking: what it is, the heading it stands under, and what choosing it books. */
export interface GearRow { key: string; name: string; group: string; t: Target }

/**
 * Everything that can be booked. What has nothing in service is left out.
 * @returns Models by category, a row for each option of one that has any, then kits. `key` names a row in the form.
 */
export async function bookingGear(s?: Store): Promise<GearRow[]> {
	const models = await all<{ id: number; name: string; category: string | null; label: string; tracking: string }>(
		sql`SELECT m.id, m.name, c.name AS category, m.option_label AS label, m.tracking FROM models m LEFT JOIN categories c ON c.id = m.category_id
		    WHERE EXISTS (SELECT 1 FROM items i WHERE i.model_id = m.id AND i.status = 'in_service' AND i.kit_id IS NULL)
		       OR (m.tracking = 'bulk' AND (m.on_hand > m.in_repair OR EXISTS (SELECT 1 FROM model_options o WHERE o.model_id = m.id AND o.on_hand > o.in_repair)))
		    ORDER BY c.name IS NULL, lower(c.name), lower(m.name)`,
		s
	);
	const options = await all<{ id: number; model_id: number; name: string }>(sql`SELECT id, model_id, name FROM model_options ORDER BY lower(name)`, s);
	const kits = await all<{ id: number; name: string }>(
		sql`SELECT km.id, km.name FROM kit_models km WHERE EXISTS (SELECT 1 FROM kits k WHERE k.kit_model_id = km.id AND k.status = 'in_service') ORDER BY lower(km.name)`,
		s
	);
	// A model with options: one row for any option, then one per option.
	const rows = models.flatMap((m): GearRow[] => {
		const mine = options.filter((o) => o.model_id === m.id);
		const counted = m.tracking === 'bulk' ? ' (counted)' : '';
		const group = m.category ?? 'Other';
		if (!mine.length) return [{ key: `m_${m.id}`, name: m.name + counted, group, t: { modelId: m.id } }];
		return [
			{ key: `m_${m.id}`, name: lineWords(m.name, m.label, null, true) + counted, group, t: { modelId: m.id, optionId: null } },
			...mine.map((o) => ({ key: `o_${o.id}`, name: lineWords(m.name, m.label, o.name, true) + counted, group, t: { modelId: m.id, optionId: o.id } }))
		];
	});
	return [...kits.map((k): GearRow => ({ key: `k_${k.id}`, name: k.name, group: 'Kits', t: { kitModelId: k.id } })), ...rows];
}

/** The numbers typed on the list, from an address: m_12=2, o_3=1, k_4=1, s_5=1 (a gear set). */
export function qtyIn(q: URLSearchParams): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of q) if (/^[mkos]_\d+$/.test(k)) out[k] = v;
	return out;
}

/** How many whole gear sets are free for the dates: as many as the gear it is shortest of allows. */
export async function setsFree(sets: GearSet[], from: Date, to: Date): Promise<number[]> {
	const seen = new Map<string, number>();
	const out: number[] = [];
	for (const s of sets) {
		let n = Infinity;
		for (const p of s.parts) {
			const k = `${p.modelId}.${p.optionId}.${p.kitModelId}`;
			if (!seen.has(k)) seen.set(k, await availableFor(p.modelId !== null ? { modelId: p.modelId, optionId: p.optionId } : { kitModelId: p.kitModelId! }, from, to));
			n = Math.min(n, Math.floor(seen.get(k)! / p.qty));
		}
		out.push(Number.isFinite(n) ? Math.max(0, n) : 0);
	}
	return out;
}

/** The list with how many are chosen, for the `bookingPrice` hook. */
export const asked = (gear: GearRow[], qty: Record<string, string>, sets: GearSet[] = []): PriceAsk['gear'] => [
	...sets.map((s) => ({ key: `s_${s.id}`, name: s.name, setId: s.id, qty: typed(qty[`s_${s.id}`]) })),
	...gear.map((g) => {
		const t = g.t as { modelId?: number; kitModelId?: number };
		return { key: g.key, name: g.name, ...(t.kitModelId ? { kitModelId: t.kitModelId } : { modelId: t.modelId }), qty: typed(qty[g.key]) };
	})
];
const typed = (v: string | undefined) => {
	const n = Number(v ?? 0);
	return Number.isInteger(n) && n > 0 && n <= 500 ? n : 0;
};
