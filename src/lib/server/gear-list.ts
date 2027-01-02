// The program's own public list of gear at /gear (opencinecheck.com/docs/settings/home-page), for one without a shop: names and pictures by kind,
// never how many there are, where they are or who has them. Off until an administrator turns it on. A plugin that has
// /gear for its own page (a shop) comes first, and this steps aside.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { kitModelLooks, modelPictures } from './pictures.ts';

/** A line of the public gear list: what it is, never how many there are. */
export interface PublicGear { key: string; name: string; kind: string; kindName: string; picture: { src: string; w: number; h: number } | null }
/** The kind every set of gear is listed under. */
export const SETS = 'sets';

/**
 * What the program has at least one of, by kind and name; kits last.
 * @returns No codes, no serial numbers, no names of people: anyone may read it.
 */
export async function publicGear(s?: Store): Promise<PublicGear[]> {
	const models = await all<{ id: number; name: string; cid: number | null; cat: string | null }>(sql`
		SELECT m.id, m.name, c.id AS cid, c.name AS cat FROM models m LEFT JOIN categories c ON c.id = m.category_id
		WHERE m.on_hand > 0 OR EXISTS (SELECT 1 FROM items i WHERE i.model_id = m.id AND i.status IN ('in_service', 'maintenance'))
		ORDER BY c.name IS NULL, lower(c.name), lower(m.name), m.id`, s);
	const sets = await all<{ id: number; name: string }>(sql`
		SELECT km.id, km.name FROM kit_models km WHERE EXISTS (SELECT 1 FROM kits k WHERE k.kit_model_id = km.id AND k.status NOT IN ('retired', 'lost'))
		ORDER BY lower(km.name), km.id`, s);
	// A kit without a picture of its own shows something that is in it.
	const inside = await all<{ kid: number; mid: number }>(sql`
		SELECT k.kit_model_id AS kid, i.model_id AS mid FROM items i JOIN kits k ON k.id = i.kit_id
		WHERE k.kit_model_id IS NOT NULL AND k.status NOT IN ('retired', 'lost') AND i.status NOT IN ('retired', 'lost') ORDER BY i.id`, s);
	const pics = await modelPictures({ modelIds: [...models.map((m) => Number(m.id)), ...inside.map((x) => Number(x.mid))] }, s), looks = await kitModelLooks(sets.map((k) => Number(k.id)), s);
	const within = (kit: number) => inside.filter((x) => Number(x.kid) === Number(kit)).map((x) => pics.models[Number(x.mid)]).find(Boolean);
	const pic = (p: { src: string; w: number; h: number } | undefined) => (p ? { src: p.src, w: p.w, h: p.h } : null);
	return [
		...models.map((m) => ({ key: `m${m.id}`, name: m.name, kind: m.cid ? String(m.cid) : 'other', kindName: m.cat ?? 'Other', picture: pic(pics.models[m.id]) })),
		...sets.map((k) => ({ key: `k${k.id}`, name: k.name, kind: SETS, kindName: 'Kits', picture: pic(looks[k.id]?.picture ?? within(k.id)) }))
	];
}

/** The pictures of what is borrowed most, first: what a visitor is likely to have come for. The rest follow as listed. */
export async function favorites(gear: PublicGear[], s?: Store): Promise<NonNullable<PublicGear['picture']>[]> {
	const times = new Map((await all<{ id: number; n: number }>(
		sql`SELECT model_id AS id, COUNT(*) AS n FROM booking_lines WHERE model_id IS NOT NULL GROUP BY model_id`, s
	)).map((r) => [`m${r.id}`, Number(r.n)]));
	return gear.filter((g) => g.kind !== SETS).sort((a, b) => (times.get(b.key) ?? 0) - (times.get(a.key) ?? 0)).flatMap((g) => g.picture ?? []);
}

/** Each kind once, in the list's order, with a picture from it when it has one. */
export function kindsOf(gear: PublicGear[]): Array<{ value: string; label: string; picture: PublicGear['picture'] }> {
	const by = new Map<string, { value: string; label: string; picture: PublicGear['picture'] }>();
	for (const g of gear) {
		const k = by.get(g.kind) ?? { value: g.kind, label: g.kindName, picture: null };
		k.picture ??= g.picture;
		by.set(g.kind, k);
	}
	return [...by.values()];
}

/** What was asked for: every word typed is in its name or its kind's. */
export function findGear(gear: PublicGear[], q: string, kind: string): PublicGear[] {
	const words = q.toLowerCase().split(/\s+/).filter(Boolean);
	return gear.filter((g) => (!kind || g.kind === kind) && words.every((w) => `${g.name} ${g.kindName}`.toLowerCase().includes(w)));
}
