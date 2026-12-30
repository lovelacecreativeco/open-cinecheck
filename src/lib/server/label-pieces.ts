// The other things a label can say, besides the five every label has: what the program knows of the gear, your own
// fields, and what installed plugins offer (`labelPieces`). Only the ones a design uses are looked up.
import { sql } from 'kysely';
import { dayYearText } from '../format.ts';
import { CORE_LABEL_FIELDS, ITEM_FIELDS, type LabelField } from '../label-fields.ts';
import type { RecordKind } from '../plugin-api.ts';
import { shownText } from '../record-fields.ts';
import { all, type Store } from './db.ts';
import { labelPieces } from './plugins.ts';
import type { Label } from './labels.ts';
import { fieldsOn, valuesOf } from './record-fields.ts';

/** Your own fields and the plugins' record fields, by the kind of record they are on, with how their keys begin. */
const RECORDS: Array<{ kind: RecordKind; at: string; group: string }> = [
	{ kind: 'item', at: 'item', group: 'This piece' }, { kind: 'model', at: 'model', group: 'Its model' }, { kind: 'kit_model', at: 'kit', group: 'Its kit' }
];

/** Every field a design can use now, in the order the designer lists them. */
export async function labelFields(s?: Store): Promise<LabelField[]> {
	const out = [...CORE_LABEL_FIELDS];
	for (const r of RECORDS) out.push(...(await fieldsOn(r.kind, s)).map((f) => ({ key: `${r.at}.${f.plugin}.${f.field.key}`, label: f.label, group: r.group })));
	out.push(...(await labelPieces(null, s)).map((p) => ({ key: p.key, label: p.label, group: p.from })));
	return out;
}

interface Facts { model: number; kitModel: number | null; option: string; added: string; category: string; kitcode: string; pieces: string; location: string; modelName: string }
const inParts = async <T>(ids: readonly number[], read: (part: number[]) => Promise<T[]>): Promise<T[]> => {
	const out: T[] = [];
	for (let i = 0; i < ids.length; i += 500) out.push(...(await read(ids.slice(i, i + 500))));
	return out;
};
const idsOf = (labels: readonly Label[], kind: Label['kind']) => [...new Set(labels.filter((l) => l.kind === kind && l.id).map((l) => l.id!))];

/** What the program knows of each piece of gear on these labels, by kind and id (counted stock: by its code, since an option has its own). */
async function factsFor(labels: readonly Label[], s?: Store): Promise<Map<string, Facts>> {
	type R = { id: number; code?: string; model: number; kit_model: number | null; option: string | null; added: string; category: string | null; kitcode: string | null; pieces: number | null; location: string | null; name: string };
	const out = new Map<string, Facts>();
	const keep = (key: string, r: R) =>
		out.set(key, {
			model: Number(r.model), kitModel: r.kit_model === null ? null : Number(r.kit_model), option: r.option ?? '', added: /^\d{4}-/.test(r.added) ? dayYearText(r.added) : '',
			category: r.category ?? '', kitcode: r.kitcode ?? '', pieces: r.pieces === null || r.pieces === undefined ? '' : String(Number(r.pieces)), location: r.location ?? '', modelName: r.name
		});
	const inKit = sql.raw("(SELECT count(*) FROM items p WHERE p.kit_id = k.id AND p.status NOT IN ('retired', 'lost'))");
	for (const r of await inParts(idsOf(labels, 'item'), (ids) => all<R>(
		sql`SELECT i.id, i.model_id AS model, k.kit_model_id AS kit_model, o.name AS option, i.created_at AS added, c.name AS category, k.code AS kitcode, CASE WHEN k.id IS NOT NULL THEN ${inKit} END AS pieces, l.name AS location, m.name AS name
		    FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN locations l ON l.id = i.location_id WHERE i.id IN (${sql.join(ids)})`, s
	))) keep(`item:${r.id}`, r);
	// A kit is where its pieces are, when they are all in one place.
	for (const r of await inParts(idsOf(labels, 'kit'), (ids) => all<R>(
		sql`SELECT k.id, 0 AS model, k.kit_model_id AS kit_model, NULL AS option, k.created_at AS added, NULL AS category, k.code AS kitcode, ${inKit} AS pieces, km.name AS name,
		    (SELECT CASE WHEN count(DISTINCT p.location_id) = 1 AND count(p.location_id) = count(*) THEN max(l.name) END FROM items p LEFT JOIN locations l ON l.id = p.location_id WHERE p.kit_id = k.id AND p.status NOT IN ('retired', 'lost')) AS location
		    FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE k.id IN (${sql.join(ids)})`, s
	))) keep(`kit:${r.id}`, r);
	for (const r of await inParts(idsOf(labels, 'counted'), (ids) => all<R>(
		sql`SELECT m.id, x.code, m.id AS model, NULL AS kit_model, x.option, m.created_at AS added, c.name AS category, NULL AS kitcode, NULL AS pieces, l.name AS location, m.name AS name
		    FROM models m JOIN (SELECT id AS model_id, code, NULL AS option FROM models UNION ALL SELECT model_id, code, name FROM model_options) AS x ON x.model_id = m.id
		    LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN locations l ON l.id = m.location_id WHERE x.code IS NOT NULL AND m.id IN (${sql.join(ids)})`, s
	))) keep(`counted:${r.code}`, r);
	return out;
}
const factKey = (l: Label) => (l.kind === 'counted' ? `counted:${l.code}` : `${l.kind}:${l.id}`);

/**
 * Fills in what a design uses beyond the five fields.
 * @param labels The labels to print.
 * @param keys The fields that are used (`piecesIn`), and what parts depend on (`when`).
 * @param now The day it is printed.
 * @returns The same labels with `more` on each. A field with nothing in it isn't there.
 */
export async function fillPieces(labels: Label[], keys: readonly string[], now = new Date(), s?: Store): Promise<Label[]> {
	const want = new Set(keys.filter((k) => !Object.hasOwn(ITEM_FIELDS, k) && k !== 'contents'));
	if (!want.size || !labels.length) return labels;
	const facts = await factsFor(labels, s), more = labels.map((): Record<string, string> => ({}));
	const put = (i: number, key: string, v: string | undefined) => { if (v && want.has(key)) more[i][key] = v; };
	labels.forEach((l, i) => {
		const f = facts.get(factKey(l));
		put(i, 'printed', dayYearText(now));
		if (f) for (const k of ['option', 'added', 'category', 'kitcode', 'pieces', 'location'] as const) put(i, k, f[k]);
		if (f) put(i, 'model', f.modelName);
	});
	for (const r of RECORDS) {
		if (![...want].some((k) => k.startsWith(`${r.at}.`))) continue;
		const fields = (await fieldsOn(r.kind, s)).map((f) => ({ ...f, key: `${r.at}.${f.plugin}.${f.field.key}` })).filter((f) => want.has(f.key));
		const idOf = (l: Label) => (r.kind === 'item' ? (l.kind === 'item' ? l.id : undefined) : facts.get(factKey(l))?.[r.kind === 'model' ? 'model' : 'kitModel']) || undefined;
		const values = await valuesOf(r.kind, [...new Set(labels.map(idOf).filter((x): x is number => !!x))], s);
		labels.forEach((l, i) => { for (const f of fields) put(i, f.key, shownText(f.field, values.get(idOf(l) ?? 0)?.[f.name], f.sign ?? f.unit)); });
	}
	if ([...want].some((k) => k.includes('.'))) {
		const gear = { items: idsOf(labels, 'item'), kits: idsOf(labels, 'kit'), models: idsOf(labels, 'counted') };
		for (const p of await labelPieces(gear, s)) if (want.has(p.key)) labels.forEach((l, i) => put(i, p.key, l.id ? (l.kind === 'item' ? p.items : l.kind === 'kit' ? p.kits : p.models)?.[l.id] : undefined));
	}
	return labels.map((l, i) => ({ ...l, more: { ...l.more, ...more[i] } }));
}
