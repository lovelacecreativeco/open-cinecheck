// Putting tags on gear, one step at a time: what is in hand (an item or a kit), and what was just read. The same steps
// whether a phone tapped it, a USB reader typed it or a person did, with or without JavaScript.
import type { CoreApi, GearCode, PluginDb } from '../../lib/plugin-api.ts';
import { shownCode } from '../../lib/item-code.ts';
import { eitherKind, readKind, readsAsTag, saidKind, sayWord, splitTap, tagBytes, tagKey, tagPath } from '../../lib/tag-number.ts';

export interface Gear {
	kind: 'item' | 'kit'; id: number; code: string; name: string; href: string; tags: GearCode[]; maybe: GearCode[]; path: string
}
export interface Step {
	ok: boolean; message: string; gear: Gear | null; on?: { code: string; already: boolean }; wait?: string
}

type Ctx = { db: PluginDb; core: CoreApi };
export const ownerOf = (g: { kind: 'item' | 'kit'; id: number }) => (g.kind === 'item' ? { itemId: g.id } : { kitId: g.id });

export async function gearOf({ db, core }: Ctx, kind: 'item' | 'kit', id: number): Promise<Gear | null> {
	const r = kind === 'item'
		? await db.get<{ id: number; code: string; name: string }>('SELECT i.id, i.code, m.name FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ?', id)
		: await db.get<{ id: number; code: string; name: string }>('SELECT id, code, name FROM kits WHERE id = ?', id);
	if (!r) return null;
	const codes = await core.codesOf!(ownerOf({ kind, id }));
	return {
		kind, id: Number(r.id), code: r.code, name: r.name, href: `/${kind === 'item' ? 'items' : 'kits'}/${r.id}`,
		tags: codes.filter((c) => c.kind), maybe: codes.filter((c) => couldBe(c)), path: tagPath(r.code)
	};
}
/** "Light kit B (K7QM4X)". */
export const named = (g: Pick<Gear, 'name' | 'code'>) => `${g.name} (${g.code})`;

/** Longer than a shop's barcode, and nothing but a tag's digits. */
const couldBe = (c: GearCode) => !c.kind && (tagBytes(c.code) ?? '').length >= 16;
/** Say which kind of tag one of its codes is. */
export async function sayKind(ctx: Ctx, had: Gear, code: string, kind: 'nfc' | 'rfid'): Promise<Step> {
	const t = had.tags.find((x) => x.code === code && eitherKind(code)) ?? had.maybe.find((x) => x.code === code && (eitherKind(code) || kind === 'rfid'));
	if (!t) return { ok: false, message: 'That tag was taken off already.', gear: had };
	const r = await ctx.core.addCode!(ownerOf(had), code, kind);
	return { ok: r.ok, message: r.ok ? `Kept as an ${kind === 'rfid' ? 'RFID' : 'NFC'} tag.` : r.message, gear: await gearOf(ctx, had.kind, had.id) };
}

/** One thing read, with `had` in hand: a label puts its gear in hand, a tag goes on what is in hand. `one`: it was just
 *  given a tag, so another new one waits for a yes: more likely the next piece's label was forgotten. `held`: a tag that
 *  was read first (at Scan) and goes on whatever label comes. */
export async function step(ctx: Ctx, had: Gear | null, raw: string, by: { one?: boolean; held?: string } = {}): Promise<Step> {
	if (by.held && raw.trim()) {
		const a = await step(ctx, null, raw);
		// Only a label says where it goes: another tag read meanwhile says what that one is on, and this one still waits.
		if (!a.gear || splitTap(raw) || a.gear.tags.some((t) => sameTag(t.code, sayWord(raw)?.number ?? raw))) return { ...a, gear: had ?? a.gear, wait: by.held };
		const b = await step(ctx, a.gear, by.held);
		return b.on ? b : { ...b, gear: a.gear };
	}
	const text = raw.trim().slice(0, 1000);
	if (!text) return { ok: false, message: 'Nothing was read. Try again.', gear: had };
	const tap = splitTap(text), word = tap ? null : sayWord(text);
	const number = tap ? tap.number : word ? word.number : text;
	const kind = tap ? 'nfc' as const : word ? saidKind(number, word.said) : readKind(number);
	const found = number ? await ctx.core.findByCode!(number) : null;
	const same = (f: { kind: string; id: number } | null) => !!f && !!had && f.kind === had.kind && Number(f.id) === had.id;
	if (had && same(found)) {
		const it = had.tags.find((t) => sameTag(t.code, number));
		// Read as a tag, and kept until now as a code of any sort: now it is known to be one.
		const plain = it ? null : tap ? (await ctx.core.codesOf!(ownerOf(had))).find((c) => sameTag(c.code, number)) : had.maybe.find((t) => sameTag(t.code, number));
		if (plain) {
			const r = await ctx.core.addCode!(ownerOf(had), number, kind);
			return r.ok
				? { ok: true, message: `The tag is on ${named(had)}.`, gear: await gearOf(ctx, had.kind, had.id), on: { code: r.code, already: true } }
				: { ok: false, message: r.message, gear: had };
		}
		return it
			? { ok: true, message: `This tag is on ${named(had)} already.`, gear: had, on: { code: it.code, already: true } }
			: { ok: true, message: `${named(had)} is in hand. Now hold a tag to the reader.`, gear: had };
	}
	if (found?.kind === 'model') return { ok: false, message: 'That is counted stock: one label for the lot. Tags go on items and kits.', gear: had };
	if (found) {
		const other = (await gearOf(ctx, found.kind as 'item' | 'kit', Number(found.id)))!;
		// A tag that is on something else never moves by itself; a label puts its own gear in hand.
		if (had && (tap || other.tags.some((t) => sameTag(t.code, number)))) return { ok: false, message: `This tag is on ${named(other)} already. Take it off there first, or use another.`, gear: had };
		return { ok: true, message: tap ? `This tag is on ${named(other)}.` : `${named(other)} is in hand. Now hold a tag to the reader.`, gear: other };
	}
	if (!had) {
		const by = tap?.written ? await ctx.core.findByCode!(tap.written) : null;
		if (by && by.kind !== 'model') {
			const g = (await gearOf(ctx, by.kind, Number(by.id)))!;
			return { ok: true, message: `The link on this tag opens ${named(g)}. Tap it once more to put the tag on it.`, gear: g };
		}
		return {
			ok: false,
			message: tap || tagBytes(number) ? 'This tag isn’t on anything yet. Scan the label of the gear first, then the tag.' : `No item or kit has the code ${shownCode(text) || '(nothing scanned)'}.`,
			gear: null
		};
	}
	if (!tap && !tagBytes(number)) return { ok: false, message: `${shownCode(text)} isn’t the code of anything here, and it isn’t a tag’s number.`, gear: had };
	if (!tap && !word && !readsAsTag(number)) return {
		ok: false,
		message: `${shownCode(text)} looks like a printed barcode, not a tag’s number, so it wasn’t kept. If it is a tag’s, type nfc: or rfid: before it.`,
		gear: had
	};
	if (by.one) return { ok: false, message: `That is another tag, and ${named(had)} has just got one. If it is for the next piece, scan that piece’s label first.`, gear: had, wait: text };
	const r = await ctx.core.addCode!(ownerOf(had), tap ? text : number, kind);
	if (!r.ok) return { ok: false, message: r.message, gear: had };
	return { ok: true, message: `The tag is on ${named(had)}.`, gear: await gearOf(ctx, had.kind, had.id), on: { code: r.code, already: r.already } };
}
const sameTag = (a: string, b: string) => tagKey(a) !== null && tagKey(a) === tagKey(b);

export interface Untagged { kind: 'item' | 'kit'; id: number; code: string; name: string; where: string }
/** Gear in service with no tag, a chunk at a time: the kits first or the items, by name. */
export async function untagged(db: PluginDb, kind: 'item' | 'kit', limit: number): Promise<{ total: number; rows: Untagged[] }> {
	const none = `x.status IN ('in_service', 'maintenance') AND NOT EXISTS (SELECT 1 FROM ${kind}_codes c WHERE c.${kind}_id = x.id AND c.kind <> '')`;
	const from = kind === 'item' ? 'FROM items x JOIN models m ON m.id = x.model_id LEFT JOIN kits k ON k.id = x.kit_id' : 'FROM kits x';
	const total = Number((await db.get<{ n: number }>(`SELECT count(*) AS n ${from} WHERE ${none}`))!.n);
	const rows = await db.all<{ id: number; code: string; name: string; place: string | null }>(
		kind === 'item'
			? `SELECT x.id, x.code, m.name, k.name AS place ${from} WHERE ${none} ORDER BY lower(m.name), x.id LIMIT ?`
			: `SELECT x.id, x.code, x.name, NULL AS place ${from} WHERE ${none} ORDER BY lower(x.name), x.id LIMIT ?`,
		limit
	);
	return { total, rows: rows.map((r) => ({ kind, id: Number(r.id), code: r.code, name: r.name, where: r.place ?? '' })) };
}
export async function counts(db: PluginDb) {
	const n = async (q: string) => Number((await db.get<{ n: number }>(q))!.n);
	const live = `status IN ('in_service', 'maintenance')`;
	return {
		items: await n(`SELECT count(*) AS n FROM items WHERE ${live}`), kits: await n(`SELECT count(*) AS n FROM kits WHERE ${live}`),
		/** With a tag an RFID reader can see. */
		rfidItems: await n(`SELECT count(*) AS n FROM items x WHERE ${live} AND EXISTS (SELECT 1 FROM item_codes c WHERE c.item_id = x.id AND c.kind = 'rfid')`),
		taggedItems: await n(`SELECT count(*) AS n FROM items x WHERE ${live} AND EXISTS (SELECT 1 FROM item_codes c WHERE c.item_id = x.id AND c.kind <> '')`),
		taggedKits: await n(`SELECT count(*) AS n FROM kits x WHERE ${live} AND EXISTS (SELECT 1 FROM kit_codes c WHERE c.kit_id = x.id AND c.kind <> '')`)
	};
}
