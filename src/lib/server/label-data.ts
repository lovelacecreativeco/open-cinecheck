// Which labels to print, and what each one says.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import type { Label } from './labels.ts';

/** Which labels to print. */
export type LabelScope = { kind: 'all' }
	| { kind: 'items'; ids: number[] }
	| { kind: 'picked'; items: number[]; kits: number[] }
	| { kind: 'model'; id: number }
	| { kind: 'item'; id: number }
	| { kind: 'kit'; id: number }
	| { kind: 'kits' }
	| { kind: 'waiting' }
	| { kind: 'blank'; at: string };

/** The parts of an address that say which labels: one page hands them on to the next. */
export const SCOPE_KEYS: readonly string[] = ['ids', 'kits', 'item', 'kit', 'model', 'blank', 'what'];

/**
 * Reads which labels to print from the page's address or a posted form.
 * @param p Its values: `ids` (items), `kits`, `item`, `kit`, `model`, `blank` (when a sheet of blank labels was made) or `what`.
 * @returns Every label, when none of them is there.
 */
export function scopeFrom(p: URLSearchParams): LabelScope {
	const n = (k: string) => (/^\d+$/.test(p.get(k) ?? '') ? Number(p.get(k)) : null);
	// Items ticked on the Items list (its bulk bar posts them here as ids=1&ids=2): at most 500, numbers only.
	const list = (k: string) => [...new Set(p.getAll(k).filter((v) => /^\d{1,9}$/.test(v)).map(Number))].slice(0, 500);
	const ids = list('ids'), kits = list('kits');
	if (kits.length) return { kind: 'picked', items: ids, kits };
	if (ids.length) return { kind: 'items', ids };
	if (n('item')) return { kind: 'item', id: n('item')! };
	if (n('kit')) return { kind: 'kit', id: n('kit')! };
	if (n('model')) return { kind: 'model', id: n('model')! };
	// A sheet of blank labels, by when it was made.
	const at = p.get('blank') ?? '';
	if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at)) return { kind: 'blank', at };
	if (p.get('what') === 'kits') return { kind: 'kits' };
	if (p.get('what') === 'waiting') return { kind: 'waiting' };
	return { kind: 'all' };
}

/** Labels for chosen items and kits (a plugin's reprint queue), in the usual order; retired ones left out. */
export async function labelsForIds(itemIds: number[], kitIds: number[] = [], s?: Store): Promise<Label[]> {
	const out: Label[] = [];
	if (kitIds.length) out.push(...(await all<Label>(sql`SELECT 'kit' AS kind, id, code, name, '' AS serial FROM kits WHERE status NOT IN ('retired', 'lost') AND id IN (${sql.join(kitIds)}) ORDER BY lower(name)`, s)));
	if (itemIds.length) out.push(
		...(await all<Label>(
			sql`SELECT 'item' AS kind, i.id, i.code, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END AS name, i.serial, k.name AS kit FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id WHERE i.status NOT IN ('retired', 'lost') AND i.id IN (${sql.join(itemIds)}) ORDER BY lower(m.name), i.code`,
			s
		))
	);
	return out;
}

/**
 * The labels themselves, with what stands on each one.
 * @param scope One item, kit or model, a list of items, or all of a kind.
 * @returns In the order they are printed.
 */
export async function labelsFor(scope: LabelScope): Promise<Label[]> {
	const items = (where: ReturnType<typeof sql>) =>
		all<Label>(
			sql`SELECT 'item' AS kind, i.id, i.code, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END AS name, i.serial, k.name AS kit FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id WHERE i.status NOT IN ('retired', 'lost') AND ${where} ORDER BY lower(m.name), i.code`
		);
	// Counted stock (opencinecheck.com/docs/catalog/counted-stock): one label for the model, and one per option, each saying it is counted.
	const counted = (where: ReturnType<typeof sql>) =>
		all<Label>(sql`SELECT 'counted' AS kind, id, code, name || ' (counted)' AS name, '' AS serial FROM (
		      SELECT m.code, m.name, 0 AS o, m.id FROM models m WHERE m.tracking = 'bulk' AND m.code IS NOT NULL
		      UNION ALL SELECT o.code, m.name || ' (' || o.name || ')', 1, m.id FROM model_options o JOIN models m ON m.id = o.model_id WHERE m.tracking = 'bulk' AND o.code IS NOT NULL) AS x
		    WHERE ${where} ORDER BY lower(name), o`);
	const kits = (where: ReturnType<typeof sql>) => all<Label>(sql`SELECT 'kit' AS kind, id, code, name, '' AS serial FROM kits WHERE status NOT IN ('retired', 'lost') AND ${where} ORDER BY lower(name)`);
	switch (scope.kind) {
		case 'item': return items(sql`i.id = ${scope.id}`);
		case 'items': return items(sql`i.id IN (${sql.join(scope.ids)})`);
		case 'picked': return [...(await kits(sql`id IN (${sql.join(scope.kits)})`)), ...(scope.items.length ? await items(sql`i.id IN (${sql.join(scope.items)})`) : [])];
		case 'model': return [...(await counted(sql`x.id = ${scope.id}`)), ...(await items(sql`i.model_id = ${scope.id}`))];
		case 'kit': return [...(await kits(sql`id = ${scope.id}`)), ...(await items(sql`i.kit_id = ${scope.id}`))];
		case 'kits': return kits(sql`1 = 1`);
		case 'blank': return await all<Label>(sql`SELECT 'blank' AS kind, code, '' AS name, '' AS serial FROM label_blanks WHERE made_at = ${scope.at} ORDER BY code`);
		case 'waiting': return [
			...(await kits(sql`id IN (SELECT kit_id FROM label_queue WHERE printed_at IS NULL AND kit_id IS NOT NULL)`)),
			...(await items(sql`i.id IN (SELECT item_id FROM label_queue WHERE printed_at IS NULL AND item_id IS NOT NULL)`))
		];
		default: return [...(await kits(sql`1 = 1`)), ...(await counted(sql`1 = 1`)), ...(await items(sql`1 = 1`))];
	}
}
