// What a kit should hold (the list on its kind), and how each kit compares: matches, short or extra. The list is only
// compared with: nothing here moves gear, and a kit that is short can still go out, with a word at the counter.
import { sql } from 'kysely';
import type { KitCheck, KitContent } from '../plugin-api.ts';
import { all, audit, get, immediate, run, type Store } from './db.ts';

/** The most different things a list may have. */
export const MOST_KINDS = 200;

/** What a kit of this kind should hold, by name. Empty: nobody has said. */
export async function contentsOf(kitModelId: number, s?: Store): Promise<KitContent[]> {
	return (await all<{ model_id: number; model: string; qty: number }>(
		sql`SELECT c.model_id, m.name AS model, c.qty FROM kit_contents c JOIN models m ON m.id = c.model_id WHERE c.kit_model_id = ${kitModelId} ORDER BY lower(m.name), m.id`,
		s
	))
		.map((r) => ({ modelId: Number(r.model_id), model: r.model, qty: Number(r.qty) }));
}

/** What is in each of these kits now. A piece in maintenance still belongs to its kit; a retired or lost one doesn't. */
async function held(where: ReturnType<typeof sql>, s?: Store): Promise<Map<number, Map<number, { model: string; n: number }>>> {
	const rows = await all<{ kit_id: number; model_id: number; model: string; n: number }>(
		sql`SELECT i.kit_id, i.model_id, m.name AS model, count(*) AS n FROM items i JOIN kits k ON k.id = i.kit_id JOIN models m ON m.id = i.model_id
		    WHERE ${where} AND i.status NOT IN ('retired', 'lost') GROUP BY i.kit_id, i.model_id, m.name ORDER BY lower(m.name), i.model_id`,
		s
	);
	const out = new Map<number, Map<number, { model: string; n: number }>>();
	for (const r of rows) {
		const kit = Number(r.kit_id);
		if (!out.has(kit)) out.set(kit, new Map());
		out.get(kit)!.set(Number(r.model_id), { model: r.model, n: Number(r.n) });
	}
	return out;
}

/**
 * What most kits of a kind hold, to start a list from: of each model, as many as more than half of the kits with
 * anything in them have. A kit that lost a cable doesn't take the cable off the list.
 */
export async function usualContents(kitModelId: number, s?: Store): Promise<{ contents: KitContent[]; kits: number }> {
	const kits = [...(await held(sql`k.kit_model_id = ${kitModelId} AND k.status NOT IN ('retired', 'lost')`, s)).values()];
	const names = new Map<number, string>(kits.flatMap((k) => [...k].map(([id, x]) => [id, x.model] as const)));
	const contents: KitContent[] = [];
	for (const [modelId, model] of names) {
		const most = kits.map((k) => k.get(modelId)?.n ?? 0).sort((a, b) => b - a)[Math.floor(kits.length / 2)];
		if (most > 0) contents.push({ modelId, model, qty: most });
	}
	return { contents: contents.sort((a, b) => a.model.toLowerCase().localeCompare(b.model.toLowerCase()) || a.modelId - b.modelId), kits: kits.length };
}

/**
 * Saves the whole list in place of the one before. An empty one stops the comparing.
 * @param kitModelId The kind of kit.
 * @param lines Each model once, with how many (1 to 999).
 * @returns Refused in words, with nothing changed; or whether it changed anything.
 */
export async function setContents(
	kitModelId: number, lines: Array<{ modelId: number; qty: number }>, staffId: number | null, s?: Store
): Promise<{ ok: true; changed: boolean } | { ok: false; message: string }> {
	return immediate(async () => {
		if (!(await get(sql`SELECT 1 AS x FROM kit_models WHERE id = ${kitModelId}`, s))) return { ok: false as const, message: 'That kind of kit isn’t here any more.' };
		if (lines.length > MOST_KINDS) return { ok: false as const, message: `A list can have up to ${MOST_KINDS} different things.` };
		const want = new Map<number, number>();
		for (const l of lines) {
			if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 999) return { ok: false as const, message: 'How many is a whole number from 1 to 999.' };
			if (want.has(l.modelId)) return { ok: false as const, message: 'The same model is on the list twice.' };
			const m = await get<{ name: string; tracking: string }>(sql`SELECT name, tracking FROM models WHERE id = ${l.modelId}`, s);
			if (!m) return { ok: false as const, message: 'Choose a model from the list.' };
			if (m.tracking === 'bulk') return { ok: false as const, message: `${m.name} is counted stock, with no label on each piece, so it can’t be put in a kit.` };
			want.set(l.modelId, l.qty);
		}
		const was = await contentsOf(kitModelId, s);
		if (was.length === want.size && was.every((w) => want.get(w.modelId) === w.qty)) return { ok: true as const, changed: false };
		await run(sql`DELETE FROM kit_contents WHERE kit_model_id = ${kitModelId}`, s);
		for (const [modelId, qty] of want) await run(sql`INSERT INTO kit_contents (kit_model_id, model_id, qty) VALUES (${kitModelId}, ${modelId}, ${qty})`, s);
		await audit('kit_contents', 'kit_model', kitModelId, { models: want.size, pieces: [...want.values()].reduce((a, b) => a + b, 0) }, staffId, s);
		return { ok: true as const, changed: true };
	}, s);
}

/**
 * How kits compare with the list on their kind.
 * @param kitIds The kits; ids that aren't kits are left out.
 * @returns By kit id. A kit whose kind has no list isn't there.
 */
export async function checkKits(kitIds: number[], s?: Store): Promise<Record<number, KitCheck>> {
	const out: Record<number, KitCheck> = {};
	if (!kitIds.length) return out;
	const listed = await all<{ kit_id: number; model_id: number; model: string; qty: number }>(
		sql`SELECT k.id AS kit_id, c.model_id, m.name AS model, c.qty FROM kits k JOIN kit_contents c ON c.kit_model_id = k.kit_model_id JOIN models m ON m.id = c.model_id
		    WHERE k.id IN (${sql.join(kitIds)}) ORDER BY lower(m.name), m.id`,
		s
	);
	if (!listed.length) return out;
	const has = await held(sql`k.id IN (${sql.join(kitIds)})`, s);
	const lists = new Map<number, Set<number>>();
	for (const l of listed) {
		const kit = Number(l.kit_id), modelId = Number(l.model_id), n = has.get(kit)?.get(modelId)?.n ?? 0, qty = Number(l.qty);
		const c = (out[kit] ??= { matches: true, short: [], extra: [] });
		if (!lists.has(kit)) lists.set(kit, new Set());
		lists.get(kit)!.add(modelId);
		if (n < qty) c.short.push({ modelId, model: l.model, qty: qty - n });
		if (n > qty) c.extra.push({ modelId, model: l.model, qty: n - qty });
	}
	for (const [kit, list] of lists) {
		for (const [modelId, x] of has.get(kit) ?? []) if (!list.has(modelId)) out[kit].extra.push({ modelId, model: x.model, qty: x.n });
		out[kit].matches = !out[kit].short.length && !out[kit].extra.length;
	}
	return out;
}

/** "2 × Lav mic, 1 × Boom pole and 3 more things": for a line at the counter. */
export function pieceWords(list: KitContent[], few = 4): string {
	const said = list.slice(0, few).map((x) => `${x.qty} × ${x.model}`).join(', '), more = list.length - few;
	return more > 0 ? `${said} and ${more} more ${more === 1 ? 'thing' : 'things'}` : said;
}

/** What the counter says as a kit goes out short, or null. Extra pieces keep nobody waiting, so they aren't said. */
export async function shortNote(kitId: number, s?: Store): Promise<string | null> {
	const c = (await checkKits([kitId], s))[kitId];
	if (!c?.short.length) return null;
	const kit = await get<{ name: string }>(sql`SELECT name FROM kits WHERE id = ${kitId}`, s);
	return `${kit?.name ?? 'This kit'} is short of what it should hold: ${pieceWords(c.short)}.`;
}
