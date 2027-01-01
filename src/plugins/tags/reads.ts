// A whole read at once (opencinecheck.com/docs/plugins/tags): every tag a reader saw, kept as one list, sorted against a booking, what is out,
// or an audit. Sorting changes nothing. The answers are the scan pages' own (core.tryScans), and only what a person
// ticks then goes through the ordinary scan, one piece after another.
import { plural as s } from '../../lib/format.ts';
import type { BlockLink, CoreApi, HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { shownCode } from '../../lib/item-code.ts';
import { tagBytes } from '../../lib/tag-number.ts';
import { MOST_TAGS, numbersIn, sameKey, setWrong } from './readers.ts';

export const R = 'p_tags_reads';
export const KEEP_DAYS = 30;
/** The most core.tryScans takes in one go (a test keeps the two the same). */
export const TRY_AT_ONCE = 500;
export const WAYS = ['out', 'in', 'audit', 'look'] as const;
export type Way = (typeof WAYS)[number];
export interface Read {
	id: number; created_at: string; looked_at?: string | null; created_by: number | null; source: 'page' | 'api'; reader: string; way: Way;
	booking_id: number | null; audit_id: number | null; codes: string; status: 'open' | 'done'; done_at: string | null;
	done_by: number | null; result: string
}
export interface Result {
	done: Array<{ name: string; code: string }>; refused: Array<{ name: string; code: string; message: string; action?: BlockLink }>;
	away?: true; said?: string; left?: number
}

export interface Piece { id: number; code: string; name: string }
export interface Row {
	/** What is scanned when it is confirmed. */
	code: string;
	name: string; href: string;
	/** The scan's own words. */
	words: string;
	/** Ticked to begin with. */
	tick: boolean;
	/** Look at it before you tick it, and why. */
	look: string;
	action?: BlockLink;
	/** The scan would hold it: something has to happen first (a signature, say), in these words. */
	held: string;
	/** A whole case: how many pieces it holds, how many of their tags were read, and what wasn't. */
	pieces?: { total: number; read: number; notRead: Piece[]; noTag: Piece[] };
}
export interface Sorted {
	/** One line that says it all: “Light kit B: all 12 pieces are here.” */
	head: string;
	/** Said when most of the list can't be tags' numbers or labels of yours: the reader is set wrong, more likely than not. */
	odd: string;
	/** Said when it was read a while ago, or came from several people: nothing, or not all, is ticked, and why. */
	mind: string;
	/** Put away: it is only looked at now. */
	away: boolean;
	/** Hours old, or put away: reading again starts a new list. */
	stale: boolean;
	/** All that was asked for is here. */
	all: boolean;
	ready: Row[];
	/** Should be here with no RFID tag on it, so no reader can see it: ticked by whoever does. */
	eye: Row[];
	refused: Row[];
	/** Every piece was refused for the same reason (its pickup day hasn’t come, say): said once. */
	blocked: string;
	/** Nothing goes out until this is done, whichever piece it is: said once, with the way to do it. */
	hold: { words: string; action?: BlockLink } | null;
	/** How many of the tags are on pieces that count with their case. */
	inCases: number;
	/** The top line is good news: the whole case, or all that was asked for, is here. */
	whole: boolean;
	/** Read, and nothing to do with this: the shelf behind the counter, one more than was booked, never out. */
	nearby: Array<{ name: string; code: string; href: string; /** On record as out, and heard here: on which booking. */ out?: string }>;
	/** Should be here and wasn't read, though it has a tag. */
	missing: Array<{ name: string; code: string; href: string; where?: string }>;
	/** Still wanted on the booking, by name. */
	wanted: Array<{ name: string; n: number; by: 'read' | 'hand' }>;
	unknown: string[];
	/** For a look and an audit: everything that was read. */
	found: Array<{ name: string; code: string; href: string; where: string; /** Heard beside the case this read is about: the shelf, or a piece of the case next to it. */ aside?: boolean }>;
}
/** `nameless`: for a program that may not read borrowers, a booking's number stands where a person's name would. */
type Ctx = { db: PluginDb; core: CoreApi; now: Date; staffId: number | null; nameless?: boolean };
/** Gear moves. A list older than this is still good to look at, and a person ticks what they can see. */
const FRESH_HOURS = 2;
const hoursOld = (ctx: Pick<Ctx, 'now'>, at: string) => (ctx.now.getTime() - Date.parse(at)) / 3600_000;
export interface Item {
	id: number; code: string; model: string; model_id: number; kit_id: number | null; status: string; booking_id: number | null;
	borrower_id: number | null; borrower: string | null
}
export interface Kit { id: number; code: string; name: string; kit_model_id: number }

const qs = (n: number) => Array(n).fill('?').join(',');
export const ITEM = `SELECT i.id, i.code, m.name AS model, i.model_id, i.kit_id, i.status, a.booking_id, b.borrower_id, br.name AS borrower FROM items i JOIN models m ON m.id = i.model_id
	LEFT JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id`;
const itemHref = (id: number) => `/items/${id}`;
const kitHref = (id: number) => `/kits/${id}`;
const pieceOf = (i: Item): Piece => ({ id: Number(i.id), code: i.code, name: i.model });

/** A look has nothing for a person to confirm, so it never waits for one. */
const stays = (r: Pick<Read, 'way'>) => (r.way === 'look' ? 'done' : 'open');
/** Nothing on it to do, to look for or to be told: a list like that never waits. An app was told the rest in its answer,
 *  so its list waits only for something a person can press. */
export const nothingLeft = (r: Pick<Read, 'way' | 'source'>, a: Sorted) =>
	(r.source === 'api' && r.way !== 'audit'
		? !a.ready.length && !a.eye.length
		: r.way === 'out' || r.way === 'in' ? !a.ready.length && !a.eye.length && !a.missing.length && !a.refused.length : !a.found.length);
/** Keep a list: read by a page or sent by an app. Answers its id, or why it can't be kept. */
export async function keepRead(
	ctx: Ctx, a: { way: Way; bookingId?: number | null; auditId?: number | null; numbers: string[]; source: 'page' | 'api'; reader?: string }
): Promise<{ ok: true; id: number } | { ok: false; message: string }> {
	const wrong = setWrong(a.numbers);
	if (wrong) return { ok: false, message: wrong };
	if (!a.numbers.length) return { ok: false, message: 'No tags were read yet.' };
	if (a.numbers.length > MOST_TAGS) return { ok: false, message: `That is ${a.numbers.length} different tags. Read at most ${MOST_TAGS} at a time.` };
	if (a.way === 'out' && !a.bookingId) return { ok: false, message: 'Say which booking the gear goes out on.' };
	if (a.bookingId && !(await ctx.core.booking(a.bookingId))) return { ok: false, message: 'That booking doesn’t exist.' };
	const r = await ctx.db.run(
		`INSERT INTO ${R} (created_at, created_by, source, reader, way, booking_id, audit_id, codes, status, result, looked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
		ctx.now.toISOString(), ctx.staffId, a.source, (a.reader ?? '').slice(0, 60), a.way, a.bookingId ?? null, a.auditId ?? null,
		JSON.stringify(a.numbers), stays(a), ctx.now.toISOString()
	);
	const id = Number(r.lastInsertRowid);
	await ctx.core.audit('tags_read', 'tag_read', id, { tags: a.numbers.length, way: a.way, source: a.source });
	if (a.source === 'page' && a.way !== 'look') await endCovered(ctx, (await readOf(ctx.db, id))!);
	if (a.source === 'api' && a.way !== 'look') {
		const mine = (await readOf(ctx.db, id))!;
		await endCovered(ctx, mine);
		await settle(ctx, mine);
	}
	return { ok: true, id };
}
/** The trigger pulled twice sends the same list twice. Lists that this one says all of stop waiting. */
async function endCovered(ctx: Ctx, r: Read) {
	const all = new Set(codesIn(r).map(sameKey));
	const same = (v: number | null) => (v === null ? 'IS NULL' : `= ${Number(v)}`);
	const others = await ctx.db.all<Read>(
		`SELECT * FROM ${R} WHERE status = 'open' AND way = ? AND id <> ? AND booking_id ${same(r.booking_id)} AND audit_id ${same(r.audit_id)} ORDER BY id DESC LIMIT 25`,
		r.way, r.id
	);
	for (const o of others) if (codesIn(o).every((c) => all.has(sameKey(c)))) await finish(ctx, o.id);
}
/** Lists that wait, where gear went out or came back since they were last looked at: one that has nothing left
 *  stops waiting. A few at a time, so the minute job stays short. After a day, none waits: gear moves. */
export async function settleWaiting(ctx: Ctx) {
	await ctx.db.run(
		`UPDATE ${R} SET status = 'done', done_at = ? WHERE status = 'open' AND (source = 'api' OR way IN ('out', 'in')) AND created_at < ?`,
		ctx.now.toISOString(), new Date(ctx.now.getTime() - 24 * 3600_000).toISOString()
	);
	const moved = await ctx.db.all<Read>(
		`SELECT r.* FROM ${R} r WHERE r.status = 'open' AND r.way IN ('out', 'in') AND EXISTS (SELECT 1 FROM assignments a WHERE (r.booking_id IS NULL OR a.booking_id = r.booking_id) AND (a.out_at > coalesce(r.looked_at, r.created_at) OR a.in_at > coalesce(r.looked_at, r.created_at))) ORDER BY coalesce(r.looked_at, r.created_at) LIMIT 3`
	);
	for (const r of moved) await settle(ctx, r);
}
/** Lists somebody read and hasn't finished with, the newest first: on this page or from an app; a page's own only while
 *  its gear can be thought to be where it was read, and the last one for the same thing. */
export async function openReads(ctx: Pick<Ctx, 'db' | 'now'>, a: { bookingId?: number; way?: Way; most?: number } = {}): Promise<Array<Read & { who: string | null }>> {
	const rows = await ctx.db.all<Read & { who: string | null }>(
		`SELECT r.*, br.name AS who FROM ${R} r LEFT JOIN bookings b ON b.id = r.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id
		 WHERE r.status = 'open' AND r.way <> 'look' AND (r.source = 'api' OR r.created_at > ?) AND (b.id IS NULL OR b.status IN ('reserved', 'out'))${a.bookingId ? ` AND r.booking_id = ${Number(a.bookingId)}` : ''}${a.way ? ` AND r.way = '${WAYS.find((w) => w === a.way)}'` : ''}
		 ORDER BY r.id DESC LIMIT 100`, new Date(ctx.now.getTime() - FRESH_HOURS * 3600_000).toISOString());
	const seen = new Set<string>();
	return rows.filter((r) => {
		if (r.source === 'api') return true;
		const at = `${r.way} ${r.booking_id} ${r.audit_id}`;
		return !seen.has(at) && !!seen.add(at);
	}).slice(0, a.most ?? 25);
}
export const readOf = (db: PluginDb, id: number) => db.get<Read>(`SELECT * FROM ${R} WHERE id = ?`, id);
export const codesIn = (r: Pick<Read, 'codes'>): string[] => JSON.parse(r.codes) as string[];
export const resultOf = (r: Pick<Read, 'result'>): Result | null => (r.result ? (JSON.parse(r.result) as Result) : null);
/** How a list stands now. One with nothing left on it (its gear went out another way, or none of it is yours) stops waiting. */
export async function settle(ctx: Ctx, r: Read): Promise<Sorted> {
	const a = await sortRead(ctx, r);
	if (r.status === 'open') await (nothingLeft(r, a) ? finish(ctx, r.id) : ctx.db.run(`UPDATE ${R} SET looked_at = ? WHERE id = ?`, ctx.now.toISOString(), r.id));
	return a;
}
/** Not this one: it is kept to look at, and nothing on it can be done any more. */
export const putAway = (ctx: Ctx, r: Read) =>
	ctx.db.run(
		`UPDATE ${R} SET status = 'done', done_at = ?, done_by = ?, result = ? WHERE id = ?`, ctx.now.toISOString(), ctx.staffId,
		JSON.stringify({ ...(resultOf(r) ?? { done: [], refused: [] }), away: true }), r.id
	);
/** A second walk around the same case: more tags into the same list. One that is old or was put away says nothing about
 *  where its gear is now, so a read after that is a list of its own (`fresh`), with only what was read this time. */
export async function readMore(ctx: Ctx, r: Read, text: string): Promise<{ ok: boolean; message: string; fresh?: number }> {
	const more = numbersIn(text), wrong = setWrong(more);
	if (wrong) return { ok: false, message: wrong };
	if (more.length && (resultOf(r)?.away || hoursOld(ctx, r.created_at) >= FRESH_HOURS)) {
		const a = await keepRead(ctx, { way: r.way, bookingId: r.booking_id && Number(r.booking_id), auditId: r.audit_id && Number(r.audit_id), numbers: more, source: 'page' });
		if (!a.ok) return a;
		if (r.status === 'open') await finish(ctx, r.id);
		return { ok: true, message: '', fresh: a.id };
	}
	const had = codesIn(r), keys = new Set(had.map(sameKey));
	const fresh = more.filter((n) => !keys.has(sameKey(n)));
	if (!fresh.length) return { ok: more.length > 0, message: more.length ? 'Nothing new: all of those were in the list.' : 'No tags were read yet.' };
	if (had.length + fresh.length > MOST_TAGS) return { ok: false, message: `One list holds at most ${MOST_TAGS} tags. Start another.` };
	// More for an audit is recorded with another press: what it answered to the last one is over.
	await ctx.db.run(`UPDATE ${R} SET codes = ?, status = ?, result = CASE way WHEN 'audit' THEN '' ELSE result END WHERE id = ?`, JSON.stringify([...had, ...fresh]), stays(r), r.id);
	return { ok: true, message: `${s(fresh.length, 'more tag')} read.` };
}

/** What each number is on, and the cases that brings in (`asked`: ones to look at whatever was read). Nothing changes. */
export async function known(ctx: Pick<Ctx, 'db' | 'core'>, codes: string[], asked: number[] = []) {
	const items = new Set<number>(), kits = new Set<number>(), counted = new Set<number>(), unknown: string[] = [];
	let strange = 0;
	for (const c of codes) {
		const f = await ctx.core.findByCode!(c);
		if (!f) {
			unknown.push(shownCode(c));
			if (!tagBytes(c)) strange++;
		} else (f.kind === 'item' ? items : f.kind === 'kit' ? kits : counted).add(Number(f.id));
	}
	const many = async <T>(sql: (q: string) => string, ids: Set<number>): Promise<T[]> => (ids.size ? await ctx.db.all<T>(sql(qs(ids.size)), ...ids) : []);
	const read = await many<Item>((q) => `${ITEM} WHERE i.id IN (${q}) ORDER BY lower(m.name), i.id`, items);
	/** Cases whose own tag was read, not only a piece in them. */
	const tagsOf = new Set(kits);
	for (const i of read) if (i.kit_id) kits.add(Number(i.kit_id));
	for (const id of asked) kits.add(id);
	const cases = await many<Kit>((q) => `SELECT id, code, name, kit_model_id FROM kits WHERE id IN (${q}) ORDER BY lower(name)`, kits);
	const inside = await many<Item>((q) => `${ITEM} WHERE i.kit_id IN (${q}) AND i.status NOT IN ('retired', 'lost') ORDER BY lower(m.name), i.id`, kits);
	const stock = await many<{ id: number; name: string }>((q) => `SELECT id, name FROM models WHERE id IN (${q})`, counted);
	return { ids: items, read, cases, inside, stock, unknown, strange, tagsOf };
}
/** Which of these have a tag a reader could see. */
export async function tagged(db: PluginDb, ids: number[]): Promise<Set<number>> {
	const out = new Set<number>();
	for (let i = 0; i < ids.length; i += 400) {
		const some = ids.slice(i, i + 400);
		for (const r of await db.all<{ item_id: number }>(`SELECT DISTINCT item_id FROM item_codes WHERE kind = 'rfid' AND item_id IN (${qs(some.length)})`, ...some)) out.add(Number(r.item_id));
	}
	return out;
}
/** “3 didn’t answer, 1 to check by eye.” */
const quiet = (silent: number, eye: number) => (silent || eye ? `${[silent ? `${silent} didn’t answer` : '', eye ? `${eye} to check by eye` : ''].filter(Boolean).join(', ')}.` : '');
const names = (p: Piece[], most = 4) => p.slice(0, most).map((x) => `${x.name} (${x.code})`).join(', ') + (p.length > most ? ` and ${p.length - most} more` : '');

/** The scan's own reason without the name it opens with, for a row that has just said it. */
const reason = (r: Pick<Row, 'name' | 'code' | 'words'>) => (r.words.startsWith(`${r.name} (${r.code}) `) ? `It ${r.words.slice(r.name.length + r.code.length + 4)}` : r.words);

/** The scans are tried under one lock, so never more than a few seconds of them: the rest waits for the next press. */
async function tryMost(ctx: Ctx, as: Parameters<NonNullable<CoreApi['tryScans']>>[0], codes: string[]) {
	const first = await ctx.core.tryScans!(as, codes.slice(0, TRY_AT_ONCE));
	return [
		...first,
		...codes.slice(TRY_AT_ONCE).map((code): (typeof first)[number] => ({ code, ok: false, message: `Too many for one go. Do the first ${TRY_AT_ONCE}, then this list offers the rest.` }))
	];
}

export async function sortRead(ctx: Ctx, r: Pick<Read, 'way' | 'booking_id' | 'audit_id' | 'codes'> & Partial<Pick<Read, 'result' | 'created_at'>>): Promise<Sorted> {
	const a = await sorted(ctx, r);
	if (r.way !== 'out' && r.way !== 'in') return a;
	const hours = r.created_at ? hoursOld(ctx, r.created_at) : 0;
	a.away = !!r.result && !!resultOf({ result: r.result })!.away;
	a.stale = a.away || hours >= FRESH_HOURS;
	if (a.away) Object.assign(a, { head: 'This list was put away.', mind: 'Nothing on it can be done any more. Read the gear again for a new list.', hold: null, blocked: '' });
	else if (hours >= FRESH_HOURS
		&& (a.ready.length || a.eye.length)) a.mind = `${a.mind ? `${a.mind} ` : ''}This was read ${hours < 48 ? `${Math.floor(hours)} hours` : `${Math.floor(hours / 24)} days`} ago, and gear moves. Tick only what you can see, or read again.`;
	if (a.stale) {
		a.ready = a.ready.map((x) => ({ ...x, tick: false }));
		a.whole = false;
	}
	return ctx.nameless ? await withoutNames(ctx, a) : a;
}
/** The scan's own words name who has a piece. For a program that may not read borrowers, they stop at the booking's number. */
export async function nameless(ctx: Pick<Ctx, 'db'>): Promise<(text: string) => string> {
	const people = (await ctx.db.all<{ name: string }>(
		`SELECT DISTINCT br.name FROM borrowers br JOIN bookings b ON b.borrower_id = br.id WHERE b.status IN ('reserved', 'out')`
	)).map((x) => x.name.trim()).filter(Boolean).sort((x, y) => y.length - x.length);
	// Whatever a rule says about them, in whatever words, their name never stands in it.
	const whole = people.map((n) => [n, new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu')] as const);
	return (t: string) =>
		whole.reduce(
			(s, [n, any]) =>
				(s.includes(n)
					? s.replaceAll(` with ${n}`, '').replaceAll(` for ${n}`, '').replaceAll(` (${n})`, '').replaceAll(` (${n},`, ' (').replaceAll(` from ${n}`, '').replace(
						any, (_, at: number, all: string) => (/(^|[.!?] )$/.test(all.slice(0, at)) ? 'The borrower' : 'the borrower')
					)
					: s),
			t
		);
}
async function withoutNames(ctx: Ctx, a: Sorted): Promise<Sorted> {
	const plain = await nameless(ctx);
	const rows = (list: Row[]) => list.map((x) => ({ ...x, words: plain(x.words), held: plain(x.held), look: plain(x.look) }));
	return { ...a, blocked: plain(a.blocked), hold: a.hold && { ...a.hold, words: plain(a.hold.words) }, ready: rows(a.ready), eye: rows(a.eye), refused: rows(a.refused) };
}
async function sorted(ctx: Ctx, r: Pick<Read, 'way' | 'booking_id' | 'audit_id' | 'codes'> & { result?: string }): Promise<Sorted> {
	const has_ = (i: Item) => (ctx.nameless || !i.borrower ? `booking #${i.booking_id}` : i.borrower);
	// What this list already did isn't offered, or refused, a second time.
	const gone = r.result ? resultOf({ result: r.result })!.done : [];
	const did = new Set(gone.map((x) => x.code));
	/** On this booking before this list came: its label was scanned, or another list did it. */
	let before = 0;
	const doneWords = (what: string, now: string) => (gone.length === 1 ? `${gone[0].name} is ${now}.` : `${s(did.size, what)} ${now}.`);
	const codes = codesIn(r), k = await known(ctx, codes);
	const has = await tagged(ctx.db, [...new Set([...k.inside, ...k.read].map((i) => Number(i.id)))]);
	const strange = k.strange > codes.length / 2;
	const out: Sorted = {
		head: '',
		odd: strange ? 'Most of this doesn’t look like tags’ numbers. Check how the reader is set: it should send the whole number of each tag, and nothing else.' : '',
		mind: '', away: false, stale: false, all: false, ready: [], eye: [], refused: [], blocked: '', hold: null, whole: false, inCases: 0,
		nearby: [], missing: [], wanted: [], unknown: k.unknown, found: []
	};
	const inside = (kit: Kit) => k.inside.filter((i) => Number(i.kit_id) === Number(kit.id));
	const parts = (list: Item[]) =>
		({
			total: list.length, read: list.filter((i) => k.ids.has(Number(i.id))).length,
			notRead: list.filter((i) => !k.ids.has(Number(i.id)) && has.has(Number(i.id))).map(pieceOf),
			noTag: list.filter((i) => !k.ids.has(Number(i.id)) && !has.has(Number(i.id))).map(pieceOf)
		});
	/** Most of what could answer did, so this case was read, not merely heard from the next shelf. */
	const mostly = (kit: Kit) => {
		const p = parts(inside(kit));
		return p.read > p.notRead.length;
	};
	const share = (kit: Kit) => {
		const p = parts(inside(kit));
		return p.read / Math.max(1, p.read + p.notRead.length);
	};
	const caseWords = (name: string, p: NonNullable<Row['pieces']>) =>
		p.read === p.total ? `${name}: ${p.total === 1 ? 'its one piece is' : `all ${p.total} pieces are`} here.`
			// Every tag in it answered: what is left has none, so it isn't said as missing.
			: p.read && !p.notRead.length ? `${name}: ${p.read === 1 ? 'the 1 piece with an RFID tag is' : `all ${p.read} pieces with an RFID tag are`} here. Check ${p.noTag.length} by eye.`
			: `${name}: ${p.read} of ${p.total} pieces read. ${quiet(p.notRead.length, p.noTag.length)}`;

	if (r.way === 'out') {
		// A case goes out by its own label, once, however many of its tags answered.
		// The fullest case first: one stray piece of its neighbor must not take its place on the booking.
		const all = [
			...[...k.cases].sort((a, b) => share(b) - share(a)).map((c) => ({ kit: c, item: null as Item | null, code: c.code })),
			...k.read.filter((i) => !i.kit_id).map((i) => ({ kit: null as Kit | null, item: i, code: i.code }))
		];
		const want = await wantedOn(ctx, Number(r.booking_id));
		const keyOf = (x: (typeof all)[number]) => (x.kit ? `k${x.kit.kit_model_id}` : `m${x.item!.model_id}`);
		// What the booking never asked for is only nearby, so a whole room can be heard and only its own gear is tried.
		const rows = all.filter((x) => {
			if (did.has(x.code)) return false;
			// It went out on this booking already, by its label or another list.
			const own = x.kit ? inside(x.kit) : [x.item!];
			if (own.length && own.every((i) => Number(i.booking_id) === Number(r.booking_id))) return void before++, false;
			if (!want.has(keyOf(x))) {
				const away = (x.kit ? own.filter((i) => k.ids.has(Number(i.id))) : own).find((i) => i.booking_id);
				out.nearby.push({
					name: x.kit?.name ?? x.item!.model, code: x.code, href: x.kit ? kitHref(x.kit.id) : itemHref(x.item!.id),
					...(away ? { out: `On record as out on ${ctx.nameless || !away.borrower ? `booking #${away.booking_id}` : `#${away.booking_id} with ${away.borrower}`}.` } : {})
				});
			}
			return want.has(keyOf(x));
		});
		const no: Array<{ x: (typeof rows)[number]; row: Row }> = [];
		const tried = rows.length ? await tryMost(ctx, { way: 'out', bookingId: Number(r.booking_id) }, rows.map((x) => x.code)) : [];
		const got = new Map<string, number>();
		rows.forEach((x, n) => {
			const t = tried[n], p = x.kit ? parts(inside(x.kit)) : undefined;
			const row: Row = {
				code: x.code, name: x.kit?.name ?? x.item!.model, href: x.kit ? kitHref(x.kit.id) : itemHref(x.item!.id), words: t.message,
				tick: true, look: '', held: t.held ? t.message : '', ...(t.action ? { action: t.action } : {}), ...(p ? { pieces: p } : {})
			};
			if (!t.ok && !t.held) return void no.push({ x, row: { ...row, tick: false } });
			if (p?.notRead.length) Object.assign(row, {
				tick: false,
				look: `Not read, though ${p.notRead.length === 1 ? 'it has a tag' : 'they have tags'}: ${names(p.notRead)}. Look in the case, or read again.`
			});
			else if (p?.noTag.length) row.look = `No RFID tag, so check by eye: ${names(p.noTag)}.`;
			row.words = !p ? '' : p.read === p.total ? 'Every piece was read.' : `${p.read} of ${p.total} pieces read.`;
			out.ready.push(row);
			got.set(keyOf(x), (got.get(keyOf(x)) ?? 0) + 1);
		});
		const free = (i: Item) => !i.booking_id && i.status === 'in_service';
		const isFree = (x: (typeof rows)[number]) => (x.kit ? inside(x.kit).every(free) : free(x.item!));
		// A reader hears the whole shelf. What this booking never asked for, or has enough of, is only nearby.
		for (const { x, row } of no) {
			const w = want.get(keyOf(x))!;
			if ((isFree(x) && w.n - (got.get(keyOf(x)) ?? 0) <= 0)) out.nearby.push({ name: row.name, code: row.code, href: row.href });
			else out.refused.push({ ...row, words: reason(row) });
		}
		// The booking itself can't go yet: what was read is here all the same, so it isn't still to find.
		if (out.refused.length > 1 && !out.ready.length && new Set(out.refused.map((x) => x.words)).size === 1) {
			out.blocked = out.refused[0].words;
			for (const { x } of no) if (isFree(x)) got.set(keyOf(x), (got.get(keyOf(x)) ?? 0) + 1);
		}
		const listed = new Set([...out.ready, ...out.refused].map((x) => x.code)), shown = new Set(k.cases.filter((c) => listed.has(c.code)).map((c) => Number(c.id)));
		out.inCases = k.read.filter((i) => shown.has(Number(i.kit_id))).length;
		out.wanted = [...want.entries()].map(([at, w]) => ({ ...w, n: w.n - (got.get(at) ?? 0) })).filter((w) => w.n > 0);
		for (const m of k.stock) out.refused.push({ code: '', name: m.name, href: `/models/${m.id}`, words: `${m.name} is counted stock: count it out on the booking.`, tick: false, look: '', held: '' });
		if (out.ready.length && out.ready.every((x) => x.held && x.held === out.ready[0].held)) out.hold = { words: out.ready[0].held, ...(out.ready[0].action ? { action: out.ready[0].action } : {}) };
		const cases = out.ready.filter((x) => x.pieces), short = out.ready.some((x) => !x.tick);
		out.all = out.ready.length > 0 && !out.wanted.length && !short && !out.refused.length;
		out.head = out.ready.length === 1 && cases.length === 1
			? caseWords(cases[0].name, cases[0].pieces!)
			: out.all
				? `Everything on this booking is here: ${s(out.ready.length, 'thing')} to hand over.`
				: out.ready.length
					? `${s(out.ready.length, 'thing')} ${out.hold ? (out.ready.length === 1 ? 'is here, waiting on one step.' : 'are here, waiting on one step.') : 'can go out.'}`
					: did.size
						? `${doneWords('thing', 'checked out')}${out.wanted.length ? ' Some of this booking is still to find.' : ''}`
						: before ? `${s(before, 'thing')} ${before === 1 ? 'is' : 'are'} out on this booking already. Nothing changed.` : 'Nothing here can go out on this booking.';
	} else if (r.way === 'in') {
		// Back in goes piece by piece: a case comes back as what is really in it.
		// Never out: the shelf behind the counter, not something that failed to come back.
		const back = k.read.filter((i) => !did.has(i.code) && i.booking_id);
		out.nearby = k.read.filter((i) => !did.has(i.code) && !i.booking_id).map((i) => ({ name: i.model, code: i.code, href: itemHref(i.id) }));
		const tried = back.length ? await tryMost(ctx, { way: 'in', ...(r.booking_id ? { bookingId: Number(r.booking_id) } : {}) }, back.map((i) => i.code)) : [];
		const caseOf = new Map(k.cases.map((c) => [Number(c.id), c.name]));
		back.forEach((i, n) => {
			const t = tried[n], from = i.kit_id ? ` in ${caseOf.get(Number(i.kit_id))}` : '';
			const row: Row = {
				code: i.code, name: i.model, href: itemHref(i.id),
				words: t.ok || t.held ? (r.booking_id ? from.trim() : `from ${has_(i)}${from}`) : t.message, tick: t.ok, look: '',
				held: t.held ? t.message : '', ...(t.action ? { action: t.action } : {})
			};
			if (t.ok) out.ready.push(row);
			else out.refused.push({ ...row, words: reason(row) });
		});
		// A reader hears the next customer's gear too. With no booking chosen, only what most of it belongs to is ticked.
		if (!r.booking_id) {
			const by = new Map<number, number>(), whose = new Map(back.map((i) => [i.code, Number(i.borrower_id)]));
			for (const x of out.ready) by.set(whose.get(x.code)!, (by.get(whose.get(x.code)!) ?? 0) + 1);
			const [first, second] = [...by].sort((a, b) => b[1] - a[1]);
			if (second) {
				const main = first[1] > second[1] ? first[0] : null;
				for (const x of out.ready) x.tick = whose.get(x.code) === main;
				out.ready.sort((a, b) => Number(b.tick) - Number(a.tick));
				const one = main === null ? null : back.find((i) => Number(i.borrower_id) === main)!;
				out.mind = `These are out with ${by.size} different people. ${one ? `Only what came from ${has_(one)} is ticked.` : 'None are ticked.'} Tick the rest only if you have it in front of you.`;
			}
		}
		// What should have come back with it: all that is out on this booking, or out from the cases that were read.
		const due = r.booking_id
			? await ctx.db.all<Item>(`${ITEM} WHERE a.booking_id = ? ORDER BY lower(m.name), i.id`, r.booking_id)
			// A piece on the shelf says nothing about the rest of its case; one that was out does, and so does the case's own tag.
			: k.inside.filter((i) => i.booking_id && (k.tagsOf.has(Number(i.kit_id)) || k.read.some((x) => x.kit_id === i.kit_id && (x.booking_id || did.has(x.code)))));
		const more = r.booking_id ? await tagged(ctx.db, due.map((i) => Number(i.id))) : has;
		for (const i of due) {
			if (k.ids.has(Number(i.id))) continue;
			if (more.has(Number(i.id))) out.missing.push({ name: i.model, code: i.code, href: itemHref(i.id) });
			else out.eye.push({
				code: i.code, name: i.model, href: itemHref(i.id),
				words: r.booking_id ? '' : ctx.nameless ? `out on booking #${i.booking_id}` : `out with ${i.borrower}`, tick: false, look: '',
				held: ''
			});
		}
		out.all = out.ready.length > 0 && !out.missing.length && !out.eye.length;
		out.head = k.cases.length === 1 && !r.booking_id && out.ready.length && out.ready.every((x) => k.read.find((i) => i.code === x.code)?.kit_id)
			? caseWords(k.cases[0].name, parts(inside(k.cases[0])))
			: out.all && r.booking_id ? `Everything still out on this booking is here: ${s(out.ready.length, 'piece')}.`
			: out.ready.length ? (r.booking_id
				? `${out.ready.length} of ${s(due.length, 'piece')} ${out.ready.length === 1 ? 'is' : 'are'} here.`
				: `${s(out.ready.length, did.size ? 'more piece' : 'piece')} can come back in.`)
				+ (out.missing.length || out.eye.length ? ` ${quiet(out.missing.length, out.eye.length)}` : '')
			: did.size
				? `${doneWords('piece', 'checked in')}${out.missing.length + out.eye.length ? ` ${out.missing.length + out.eye.length} still out.` : ' Nothing is still out.'}`
				: 'Nothing here is waiting to come back.';
	} else {
		const caseOf = new Map(k.cases.map((c) => [Number(c.id), c]));
		// What this read is about: the cases that mostly answered. A piece or two of another one is the next shelf, and says
		// how much of its case was heard; it never makes that case look short. Walking a room, every case counts.
		const sole = k.cases.length === 1 && k.read.every((i) => i.kit_id) && !k.stock.length;
		const about = r.way === 'audit' || sole ? k.cases : k.cases.filter(mostly), ids = new Set(about.map((c) => Number(c.id)));
		const heard = (c: Kit) => {
			const p = parts(inside(c));
			return ids.has(Number(c.id)) ? `In ${c.name}` : `In ${c.name}: ${p.read} of its ${p.total} pieces read`;
		};
		const aside = (kit: number | null) => (r.way === 'look' && about.length && !(kit && ids.has(Number(kit))) ? { aside: true } : {});
		out.found = [
			...k.read.map((i) =>
				({
					name: i.model, code: i.code, href: itemHref(i.id),
					where: i.booking_id
						? (ctx.nameless ? `Out on booking #${i.booking_id}` : `Out with ${i.borrower}`)
						: i.status === 'maintenance' ? 'Out of service' : i.status === 'retired' || i.status === 'lost' ? `Marked ${i.status}` : i.kit_id ? heard(caseOf.get(Number(i.kit_id))!) : 'On the shelf',
					...aside(i.kit_id)
				})),
			...(r.way === 'look'
				? k.cases.filter((c) => !ids.has(Number(c.id)) && !k.read.some((i) => Number(i.kit_id) === Number(c.id))).map((c) =>
					({ name: c.name, code: c.code, href: kitHref(c.id), where: 'The tag on the case was read, and none of its pieces', ...aside(c.id) }))
				: []),
			...k.stock.map((m) => ({ name: m.name, code: '', href: `/models/${m.id}`, where: 'Counted stock: count it by hand', ...aside(null) }))
		];
		// An audit is about its own list, not about the cases these pieces come from.
		const count = r.way === 'audit'
			? await ctx.core.use<{ expected: number; fresh: number; before: number; extra: number }>('audits', 'wouldFind', { audit: Number(r.audit_id), items: k.read.map((i) => Number(i.id)) })
			: null;
		if (r.way === 'audit') {
			const res = r.result ? resultOf({ result: r.result }) : null, said = res?.said ?? '';
			out.whole = !!said && res!.left === 0;
			out.head = said ? said : !k.read.length ? 'None of your gear was read.' : !count ? `${s(k.read.length, 'piece')} of yours read.`
				: `${count.fresh} ${count.before ? 'more ' : ''}of the ${s(count.expected, 'piece')} in this audit${count.extra ? `, and ${count.extra} that ${count.extra === 1 ? 'isn’t' : 'aren’t'} part of it` : ''}.`;
			return out;
		}
		// One case: the top line names it, so its pieces don't.
		const alone = about.length === 1, sums = about.map((c) => parts(inside(c)));
		out.missing = about.flatMap((c, n) => sums[n].notRead.map((p) => ({ name: p.name, code: p.code, href: itemHref(p.id), where: alone ? '' : `From ${c.name}` })));
		out.eye = about.flatMap((c, n) => sums[n].noTag.map((p) => ({ code: p.code, name: p.name, href: itemHref(p.id), words: alone ? '' : `From ${c.name}`, tick: false, look: '', held: '' })));
		const short = sums.filter((p) => p.notRead.length).length;
		out.whole = r.way === 'look' && sums.length > 0 && sums.every((p) => p.total > 0 && p.read === p.total);
		out.head = r.way === 'look' && alone ? caseWords(about[0].name, sums[0])
			: r.way === 'look' && about.length === 2 ? about.map((c, n) => caseWords(c.name, sums[n])).join(' ')
			: r.way === 'look' && about.length ? (out.whole
				? `All ${about.length} cases are whole.`
				: short
					? `${short} of ${about.length} cases ${short === 1 ? 'has' : 'have'} pieces that weren’t read.`
					: `${about.length} cases: every piece with an RFID tag is here. Check ${out.eye.length} by eye.`)
			: k.read.length ? `${s(k.read.length, 'piece')} of yours read.` : 'None of your gear was read.';
	}
	if (r.way === 'out' || r.way === 'in') out.whole = out.ready.length ? !out.hold
		&& (out.all || (out.ready.length === 1 && !!out.ready[0].pieces && out.ready[0].pieces.read === out.ready[0].pieces.total))
		: did.size + before > 0 && !out.wanted.length && !out.missing.length && !out.eye.length;
	return out;
}

/** What the booking asks for, by model or kind of kit, less what has gone out on it already. */
export async function wantedOn(ctx: Pick<Ctx, 'db'>, bookingId: number): Promise<Map<string, { name: string; n: number; by: 'read' | 'hand' }>> {
	const lines = await ctx.db.all<{ model_id: number | null; kit_model_id: number | null; name: string; tracking: string | null; qty: number }>(
		`SELECT l.model_id, l.kit_model_id, coalesce(m.name, km.name) AS name, m.tracking, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id WHERE l.booking_id = ? ORDER BY l.id`, bookingId);
	const gone = await ctx.db.all<{ model_id: number | null; kit_model_id: number | null; n: number }>(
		`SELECT l.model_id, l.kit_model_id, count(DISTINCT coalesce(-a.kit_id, a.item_id)) AS n FROM assignments a JOIN booking_lines l ON l.id = a.line_id WHERE a.booking_id = ? GROUP BY l.model_id, l.kit_model_id`, bookingId);
	const counted = await ctx.db.all<{ model_id: number; n: number }>(`SELECT model_id, sum(qty) AS n FROM bulk_moves WHERE booking_id = ? AND kind = 'out' GROUP BY model_id`, bookingId);
	const want = new Map<string, { name: string; n: number; by: 'read' | 'hand' }>();
	const key = (l: { model_id: number | null; kit_model_id: number | null }) => (l.kit_model_id ? `k${l.kit_model_id}` : `m${l.model_id}`);
	for (const l of lines) {
		const w = want.get(key(l)) ?? { name: l.name, n: 0, by: l.tracking === 'bulk' ? ('hand' as const) : ('read' as const) };
		w.n += Number(l.qty);
		want.set(key(l), w);
	}
	const less = (at: string, n: number) => {
		const w = want.get(at);
		if (w) w.n -= n;
	};
	for (const g of gone) less(key(g), Number(g.n));
	for (const c of counted) less(`m${c.model_id}`, Number(c.n));
	return want;
}

/** Do what a person ticked, one ordinary scan after another. Only what this list offers is taken. */
export async function confirmRead(ctx: Ctx, r: Read, codes: string[] | null): Promise<{ ok: boolean; message: string; result?: Result }> {
	if (r.way !== 'out' && r.way !== 'in') return { ok: false, message: 'There is nothing to confirm on this list.' };
	const now = await sortRead(ctx, r);
	if (now.away) return { ok: false, message: `${now.head} ${now.mind}` };
	const offered = [...now.ready, ...now.eye];
	const take = codes === null ? offered.filter((x) => x.tick) : offered.filter((x) => codes.includes(x.code));
	if (!take.length) return {
		ok: false,
		message: codes === null && now.mind ? now.mind : codes?.length ? 'Those were done already, or can’t be done any more. The list below is how it stands now.' : 'Tick at least one.'
	};
	let result: Result = { done: [], refused: [] };
	// Kept after each one: if the program stops halfway, the list still says what was done. Read again each time, so that
	// two people confirming the same list never lose what the other did.
	const keep = () => ctx.core.transaction(async () => {
		const at = await readOf(ctx.db, r.id), was = (at && resultOf(at)?.done) ?? [];
		result = { done: [...new Map([...was, ...result.done].map((x) => [x.code, x])).values()], refused: result.refused };
		await ctx.db.run(`UPDATE ${R} SET result = ? WHERE id = ?`, JSON.stringify(result), r.id);
	});
	let n = 0;
	for (const x of take) {
		const a: { ok: boolean; message: string; action?: BlockLink } = r.way === 'out'
			? await ctx.core.scanOut!(Number(r.booking_id), x.code)
			: await ctx.core.scanIn!(x.code, r.booking_id ? { bookingId: Number(r.booking_id) } : {});
		if (a.ok) {
			n++;
			result.done.push({ name: x.name, code: x.code });
		} else result.refused.push({ name: x.name, code: x.code, message: a.message, ...(a.action ? { action: a.action } : {}) });
		await keep();
	}
	// Nothing went through (all held, say): the list still waits.
	if (n) {
		await finish(ctx, r.id);
		await endCovered(ctx, r);
		if (r.booking_id) for (const o of await ctx.db.all<Read>(
			`SELECT * FROM ${R} WHERE status = 'open' AND way = ? AND booking_id = ? ORDER BY id DESC LIMIT 5`, r.way, r.booking_id
		)) await settle(ctx, o);
	}
	const did = r.way === 'out' ? 'checked out' : 'checked in';
	const no = result.refused.length;
	return {
		ok: n > 0,
		message: `${n ? `${n} ${did}.` : `Nothing was ${did}.`}${no ? `${n ? ` ${no} ${no === 1 ? 'was' : 'were'} not.` : ''} ${[...new Set(result.refused.map((x) => x.message))].slice(0, 3).join(' ')}` : ''}`.trim(),
		result
	};
}
export const finish = (ctx: Ctx, id: number) => ctx.db.run(`UPDATE ${R} SET status = 'done', done_at = ?, done_by = ? WHERE id = ?`, ctx.now.toISOString(), ctx.staffId, id);
export const sweepReads = (ctx: Pick<HookContext, 'db' | 'now'>) => ctx.db.run(`DELETE FROM ${R} WHERE created_at < ?`, new Date(ctx.now.getTime() - KEEP_DAYS * 86400_000).toISOString());
