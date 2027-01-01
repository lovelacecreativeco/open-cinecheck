// The other codes of an item or a kit (opencinecheck.com/docs/developers/core-and-plugins, step 6): what it also scans as besides its own label,
// such as a maker's barcode, an old label from another system, or the number in an NFC or RFID tag (`kind`). Each is one
// thing's only, and no item, kit, counted model or option has it as its own code. Kept as the scanner reads them
// (normalizeScan: upper case).
//
// A tag's number is written differently by different readers (src/lib/tag-number.ts). An exact code always wins; only
// then is a scan matched as another way of writing a tag. A code that would be another writing of a tag on something
// else is refused when it is added, so one tag never means two things.
import { sql, type RawBuilder } from 'kysely';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { normalizeScan } from '../item-code.ts';
import { changesEachTap, keepTag, plainlyTag, saidKind, sayWord, splitTap, tagBytes, tagForms, tagKindOf } from '../tag-number.ts';

/** The most other codes one item or kit can have. */
export const MAX_OTHER_CODES = 10;
const MAX_LEN = 64;

/** '' is a printed code of any sort. */
export type CodeKind = '' | 'nfc' | 'rfid';
/** A printed code, a tag that is tapped, or one read from a distance. */
export const CODE_KINDS: readonly CodeKind[] = ['', 'nfc', 'rfid'];
/** What a code is on: an item or a kit. */
export type Owner = { itemId: number } | { kitId: number };
/** One of those codes. */
export interface OtherCode { code: string; kind: CodeKind; added_at: string | null }

/** A code as a box, a sheet or a program writes it. Where the number alone doesn't say it is a tag's, or which kind, a
 *  word before it does: `rfid:000000000000000000001234`. One way in for all of them, so a tag's number has one shape and
 *  its kind however it came. */
export function readCode(written: string): { code: string; kind: CodeKind; /** The word before it said so. */ said: boolean } {
	const w = written.trim().toUpperCase(), word = sayWord(w);
	if (word) return { code: keepTag(word.number), kind: saidKind(word.number, word.said), said: true };
	const kind = tagKindOf(w);
	return { code: kind ? keepTag(w) : w, kind, said: false };
}
/**
 * A code as a sheet and a form write it, with `NFC:` or `RFID:` in front where the number alone doesn't say what it
 * is.
 */
export const writeCode = (c: { code: string; kind: string }) => (c.kind && tagKindOf(c.code) !== c.kind ? `${c.kind.toUpperCase()}:${c.code}` : c.code);

/**
 * The codes in a box or cell, each as writeCode writes it: split at commas, semicolons or spaces, read as a scanner reads
 * them, each once. A tag's number written in pairs or fours with spaces (04 A2 2B 6A) is one code, when a letter, a word
 * before it or a group that comes back (3014 0000 0000 …) shows it is one: codes in a list never repeat. With the
 * codes the record `had`, one that comes without its word keeps it.
 * @param text What was typed or pasted.
 * @param had The codes the record has now.
 * @returns The codes, ready to store.
 */
export function parseCodes(text: string, had: string[] = []): string[] {
	const joined = text.replace(/\b(rfid|epc|nfc)\s*:\s*/gi, '$1:').replace(/(^|[,;\n])([^,;\n]*)/g, (whole, before: string, part: string) => {
		const m = /^\s*((?:rfid|epc|nfc):)?((?:[0-9a-f]{2}(?: +[0-9a-f]{2}){3,})|(?:[0-9a-f]{4}(?: +[0-9a-f]{4})+))\s*$/i.exec(part);
		if (!m) return whole;
		const groups = m[2].split(/ +/), long = groups[0].length === 2 || groups.length >= 6;
		return m[1] || (long && (/[a-f]/i.test(m[2]) || (groups[0].length === 4 && new Set(groups).size < groups.length))) ? `${before}${m[1] ?? ''}${groups.join('')}` : whole;
	});
	const known = new Map(had.map((w) => [readCode(w).code, w])), out = new Map<string, string>();
	for (const x of joined.split(/[\s,;]+/)) {
		const c = readCode(normalizeScan(x));
		if (!c.code || (out.has(c.code) && !c.said)) continue;
		out.set(c.code, c.said ? writeCode(c) : (known.get(c.code) ?? writeCode(c)));
	}
	return [...out.values()];
}
/** How a list of codes is written back (a page's box, a sheet's cell). */
export const codesText = (codes: string[]) => codes.join(', ');

// One table each for items and kits; the names are these two only.
const table = (o: Owner) =>
	('itemId' in o
		? { codes: sql.table('item_codes'), own: sql.table('items'), ref: sql.ref('item_id'), id: o.itemId, word: 'item' }
		: { codes: sql.table('kit_codes'), own: sql.table('kits'), ref: sql.ref('kit_id'), id: o.kitId, word: 'kit' });
const list = (xs: string[]): RawBuilder<unknown> => sql.join(xs);

interface Held { code: string; kind: string; what: string; item_id: number | null; kit_id: number | null; own: string }
/** Who has any of these as another code. */
const holders = (codes: string[], s?: Store) =>
	all<Held>(
		sql`SELECT x.code, x.kind, 'item ' || i.code AS what, i.id AS item_id, NULL AS kit_id, i.code AS own FROM item_codes x JOIN items i ON i.id = x.item_id WHERE x.code IN (${list(codes)})
		    UNION ALL SELECT x.code, x.kind, 'kit ' || k.code, NULL, k.id, k.code FROM kit_codes x JOIN kits k ON k.id = x.kit_id WHERE x.code IN (${list(codes)})`,
		s
	);
/** What has any of these as its own code. */
const owners = (codes: string[], s?: Store) =>
	all<{ code: string; what: string; item_id: number | null; kit_id: number | null }>(
		sql`SELECT upper(code) AS code, 'item ' || code AS what, id AS item_id, NULL AS kit_id FROM items WHERE upper(code) IN (${list(codes)})
		    UNION ALL SELECT upper(code), 'kit ' || code, NULL, id FROM kits WHERE upper(code) IN (${list(codes)})
		    UNION ALL SELECT upper(code), name, NULL, NULL FROM models WHERE upper(code) IN (${list(codes)})
		    UNION ALL SELECT upper(o.code), o.name, NULL, NULL FROM model_options o WHERE upper(o.code) IN (${list(codes)})
		    UNION ALL SELECT c.code, m.name, NULL, NULL FROM model_codes c JOIN models m ON m.id = c.model_id WHERE c.code IN (${list(codes)})`,
		s
	);
/** Is this kept as a tag, so other ways of writing it are it too? */
const asTag = (code: string, kind: string) => kind !== '' || plainlyTag(code);
const mine = (r: { item_id: number | null; kit_id: number | null }, o: Owner | null) =>
	!!o && ('itemId' in o ? r.item_id !== null && Number(r.item_id) === o.itemId : r.kit_id !== null && Number(r.kit_id) === o.kitId);

/** What already has this code, in any way of writing it, or null when it is free. A record's own label counts by its exact
 *  text, and by its other writings only against a tag. */
export async function codeHolder(code: string, kind: CodeKind = '', except: Owner | null = null, s?: Store): Promise<{ what: string; mine: boolean; code: string } | null> {
	const c = code.toUpperCase();
	const forms = [...new Set([c, ...tagForms(c)])];
	const tag = asTag(c, kind);
	const own = (await owners(tag ? forms : [c], s))[0];
	if (own) return { what: own.what, mine: mine(own, except), code: own.code };
	const held = (await holders(forms, s)).filter((h) => h.code === c || tag || asTag(h.code, h.kind));
	const other = held.find((h) => !mine(h, except)) ?? held[0];
	return other ? { what: other.what, mine: mine(other, except), code: other.code } : null;
}

const CHANGES = 'looks like one that gives a new number every time it is read, as phones and bank cards do. Use an NFC tag or sticker, or another one.';
/** What is wrong with these codes for this item or kit (null for a new one), or null when they can be its other codes. */
export async function codesProblem(codes: string[], o: Owner | null, s?: Store, word = o ? table(o).word : 'item'): Promise<string | null> {
	if (codes.length > MAX_OTHER_CODES) return `${word === 'item' ? 'An item' : 'A kit'} has at most ${MAX_OTHER_CODES} other codes.`;
	for (const { code: c, kind } of codes.map(readCode)) {
		if (c.length > MAX_LEN) return `${c.slice(0, 20)}… is too long for a code (at most ${MAX_LEN} characters).`;
		if (kind && changesEachTap(c)) return `${c} ${CHANGES}`;
		const h = await codeHolder(c, kind, o, s);
		if (h && !h.mine) return `${c} is already the code of ${h.what}.`;
		if (h?.mine && (await isOwn(o!, c, s))) return `${c} is this ${word}’s own code already.`;
	}
	return null;
}
const isOwn = async (o: Owner, c: string, s?: Store) => {
	const t = table(o);
	return !!(await get(sql`SELECT 1 AS x FROM ${t.own} WHERE id = ${t.id} AND upper(code) = ${c}`, s));
};
/**
 * Why an item can't have these codes, or null. No two things may answer to one label.
 * @param itemId The item being changed, or null for a new one.
 */
export const otherCodesProblem = (codes: string[], itemId: number | null, s?: Store) => codesProblem(codes, itemId === null ? null : { itemId }, s, 'item');

/** The other codes of an item or a kit, in the order they were given. */
export async function codesOf(o: Owner, s?: Store): Promise<OtherCode[]> {
	const t = table(o);
	return await all<OtherCode>(sql`SELECT code, kind, added_at FROM ${t.codes} WHERE ${t.ref} = ${t.id} ORDER BY pos, code`, s);
}
/** An item's other codes. */
export const otherCodes = async (itemId: number, s?: Store): Promise<string[]> => (await codesOf({ itemId }, s)).map((r) => r.code);

const grouped = (rows: Array<{ id: number; code: string }>, by = new Map<number, string[]>()) => {
	for (const r of rows) by.set(Number(r.id), [...(by.get(Number(r.id)) ?? []), r.code]);
	return by;
};
/** The other codes of many items at once, by item id. */
export async function otherCodesOf(itemIds: number[], s?: Store): Promise<Map<number, string[]>> {
	const by = new Map<number, string[]>();
	for (let i = 0; i < itemIds.length; i += 500) grouped(await all(sql`SELECT item_id AS id, code FROM item_codes WHERE item_id IN (${sql.join(itemIds.slice(i, i + 500))}) ORDER BY pos, code`, s), by);
	return by;
}
/** Every item's (or kit's) other codes as they are written, by id (a sheet's export and walk read them once). */
const written = (rows: Array<{ id: number; code: string; kind: string }>) => grouped(rows.map((r) => ({ id: r.id, code: writeCode(r) })));
/** Every item's other codes in one go, for lists and exports. */
export const allOtherCodes = async (s?: Store) => written(await all(sql`SELECT item_id AS id, code, kind FROM item_codes ORDER BY item_id, pos, code`, s));
/** The same for kits. */
export const allKitCodes = async (s?: Store) => written(await all(sql`SELECT kit_id AS id, code, kind FROM kit_codes ORDER BY kit_id, pos, code`, s));

/** Replaces the other codes of an item or a kit. Check them with codesProblem first. One that stays keeps what it is (a
 *  tag) and when it was added, unless this puts back what was `before`; a new one that can only be a tag's number is a
 *  tag, wherever it was written. The record is marked as changed, for a program that keeps a copy.
 * @param o The item or kit.
 * @param codes All its other codes, as `readCode` reads them; one left out is taken off.
 * @param before Puts back what was there before, so a code says for itself whether it is a tag.
 */
export async function setCodes(o: Owner, codes: string[], s?: Store, before = false): Promise<void> {
	const t = table(o);
	const had = new Map((await codesOf(o, s)).map((c) => [c.code, c]));
	const next = codes.map(readCode).map((c) => ({ ...c, kind: c.said || before ? c.kind : had.get(c.code)?.kind || c.kind }));
	if ([...had.values()].map((c) => `${c.kind}:${c.code}`).join() === next.map((c) => `${c.kind}:${c.code}`).join()) return;
	await run(sql`DELETE FROM ${t.codes} WHERE ${t.ref} = ${t.id}`, s);
	const now = new Date().toISOString();
	let pos = 0;
	for (const { code, kind } of next) await run(
		sql`INSERT INTO ${t.codes} (code, ${t.ref}, pos, kind, added_at) VALUES (${code}, ${t.id}, ${pos++}, ${kind}, ${had.has(code) ? had.get(code)!.added_at : now})`,
		s
	);
	await usedUp(next.map((c) => c.code), s);
	await touched(o, s);
}
/** A blank label put on gear that is here already isn't blank any more. */
const usedUp = async (codes: string[], s?: Store) => {
	if (codes.length) await run(sql`DELETE FROM label_blanks WHERE code IN (${sql.join(codes)})`, s);
};
const touched = async (o: Owner, s?: Store) => {
	const t = table(o);
	await run(sql`UPDATE ${t.own} SET code = code WHERE id = ${t.id}`, s);
};
/** Sets an item's other codes to exactly these. */
export const setOtherCodes = (itemId: number, codes: string[], s?: Store) => setCodes({ itemId }, codes, s);

/** The code as it was kept, or why it wasn't. */
export type Added = { ok: true; code: string; /** It was on this already. */ already: boolean } | { ok: false; message: string; /** Whose it is, when that is why. */ holder?: string };
/**
 * Add one code to an item or a kit: a tag held to a reader, a barcode scanned.
 * @param o The item or kit.
 * @param raw What the reader or scanner typed.
 * @param said A tag of this kind, or an empty text when nobody said.
 * @returns The code as stored, and `already` when it was there; or why not, naming what has it.
 */
export async function addCode(o: Owner, raw: string, said: CodeKind, staffId: number | null, s?: Store): Promise<Added> {
	const tap = splitTap(raw);
	// The same door as the box and the sheet: a word before the number is read, and a kind it can't be is put right.
	const read = readCode(normalizeScan(tap ? tap.number : raw));
	const kind = !said ? read.kind : tagBytes(read.code) ? saidKind(read.code, said) : said;
	const code = kind ? keepTag(read.code) : read.code;
	if (!code) return { ok: false, message: tap ? 'This tag gives no number, so it can’t be told from another. Use a different tag.' : 'Nothing was read. Try again.' };
	if (/[\s,;]/.test(code)) return { ok: false, message: 'That is more than one code. Read one tag at a time.' };
	if (code.length > MAX_LEN) return { ok: false, message: `That is too long for a code (at most ${MAX_LEN} characters).` };
	if (kind && !tagBytes(code)) return { ok: false, message: `${code} isn’t a tag’s number. A tag’s number is 8 or more of the digits 0–9 and letters A–F.` };
	if (kind && changesEachTap(code)) return { ok: false, message: `This one ${CHANGES}` };
	return await immediate(async (): Promise<Added> => {
		const t = table(o);
		if (!(await get(sql`SELECT 1 AS x FROM ${t.own} WHERE id = ${t.id}`, s))) return { ok: false, message: `That ${t.word} isn’t here any more.` };
		const h = await codeHolder(code, kind, o, s);
		if (h && !h.mine) return { ok: false, message: `This ${kind ? 'tag' : 'code'} is on ${h.what} already. Take it off there first, or use another.`, holder: h.what };
		if (h?.mine) {
			if (kind) await run(sql`UPDATE ${t.codes} SET kind = ${kind} WHERE code = ${h.code} AND ${t.ref} = ${t.id}`, s);
			return { ok: true, code: h.code, already: true };
		}
		const have = await codesOf(o, s);
		if (have.length >= MAX_OTHER_CODES) return { ok: false, message: `This ${t.word} has ${MAX_OTHER_CODES} other codes, the most it can have. Take one off first.` };
		await run(
			sql`INSERT INTO ${t.codes} (code, ${t.ref}, pos, kind, added_at) VALUES (${code}, ${t.id}, coalesce((SELECT max(pos) + 1 FROM ${t.codes} WHERE ${t.ref} = ${t.id}), 0), ${kind}, ${new Date().toISOString()})`,
			s
		);
		await usedUp([code], s);
		await touched(o, s);
		await audit('code_added', t.word, t.id, { code, kind }, staffId, s);
		return { ok: true, code, already: false };
	}, s);
}
/** Take one code off an item or a kit. False when it wasn't on it. */
export async function removeCode(o: Owner, code: string, staffId: number | null, s?: Store): Promise<boolean> {
	return await immediate(async () => {
		const t = table(o);
		const r = await run(sql`DELETE FROM ${t.codes} WHERE code IN (${code.trim().toUpperCase()}, ${readCode(code).code}) AND ${t.ref} = ${t.id}`, s);
		if (!r.changes) return false;
		await touched(o, s);
		await audit('code_removed', t.word, t.id, { code: code.trim().toUpperCase() }, staffId, s);
		return true;
	}, s);
}

/** What a scan means: the own code of the item or kit that has it as another code, else the scan as it was. */
export async function resolveCode(code: string, s?: Store): Promise<string> {
	if (!code) return code;
	const c = code.toUpperCase();
	const forms = tagForms(c);
	const held = await holders([...new Set([c, ...forms])], s);
	const exact = held.find((h) => h.code === c);
	if (exact) return exact.own.toUpperCase();
	const same = held.filter((h) => asTag(h.code, h.kind));
	if (!same.length) {
		const word = sayWord(c);
		return word ? await resolveCode(word.number, s) : code;
	}
	return (await owners([c], s)).length ? code : same[0].own.toUpperCase();
}

/** Any scan (typed, printed, tapped) as the code it stands for. A tap is found by the tag's number first, then by the
 *  link written on it, so a tag nobody added by its number still opens what it was written for. */
/** What this scan is a tag of, or null: a label, a printed code, or a number that is on nothing. A label's own text wins. */
export async function tagOn(raw: string, s?: Store): Promise<{ found: 'item' | 'kit'; id: number; code: string; tag: 'nfc' | 'rfid' } | null> {
	const c = (splitTap(raw)?.number || normalizeScan(raw)).toUpperCase(), said = sayWord(c);
	if (!c || (await owners([c], s)).length) return null;
	const held = (await holders([...new Set([c, ...tagForms(c)])], s)).sort((a, b) => Number(b.code === c) - Number(a.code === c))[0];
	if (!held && said) return tagOn(said.number, s);
	if (!held?.kind) return null;
	return { found: held.item_id === null ? 'kit' : 'item', id: Number(held.item_id ?? held.kit_id), code: held.code, tag: held.kind as 'nfc' | 'rfid' };
}
/**
 * What a scan stands for: the item's or kit's own code. Labels, other codes, links and tags all end here, so the rest
 * of the program only knows one code for a thing.
 * @param raw What the scanner typed or the tag gave.
 * @returns That code, or what was scanned, tidied, when nothing has it.
 */
export async function readScan(raw: string, s?: Store): Promise<string> {
	const tap = splitTap(raw);
	if (!tap) return resolveCode(normalizeScan(raw), s);
	const number = tap.number ? keepTag(tap.number) : '';
	const by = await resolveCode(number, s);
	if (by !== number || !tap.written) return by;
	const link = await resolveCode(normalizeScan(tap.written), s);
	return !number || (await owners([link.toUpperCase()], s)).length ? link : number;
}
