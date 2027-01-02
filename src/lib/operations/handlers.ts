// What each operation does (opencinecheck.com/docs/developers/api): the API answers with these, and so does a plugin that asks `core.operate`. Reads go straight to the core's tables with bound parameters; writes go
// through `ctx.core`, so every rule the app's own pages apply applies here too.
import type { OutPiece, Shortage, RecordKind, ApiAnswer, ApiHost, ApiPerson, AutoEmailRow, HookContext, KitContent, PluginDb, StaffHome, SetupChange, SetupProposal } from '../plugin-api.ts';
import { normalizeScan } from '../item-code.ts';
import { at } from '../addresses.ts';
import { findBooking } from '../find-booking.ts';
import { answered, Bad, fault, fields, intField, intParam, isId, isoTime, like, MAX_ID, mayAll, notFound, ok, oneOf, page, paged, textField, timeParam } from '../api-kit.ts';
import { calendarDays, parseLocal, toLocalInput } from '../format.ts';
import { isNoEnd, NO_END } from '../no-end.ts';
import { parseDay } from '../wall.ts';
import { isSheetKey, NOTE_MAX, PEOPLE_SHEETS } from '../sheets.ts';
import { RECORD_KINDS } from '../plugin-api.ts';
import { LABEL_HANDLERS } from './label-handlers.ts';
import { ACTIVITY_KINDS, BOOKING_STATUSES, DELETED_KINDS, EARLIER_WHY, EMAIL_STATUSES, HOME_STEPS, ITEM_STATUSES, LINK_STATES, LISTS, openApi, TAG_KINDS, WHERE, type OpId } from './routes.ts';

/** One request, let in: with a key, or by the person signed in from an app. */
export interface Call {
	ctx: HookContext & ApiHost;
	id: number | null;
	query: URLSearchParams;
	body: string;
	key: { id: number; name: string; scopes: readonly string[] } | null;
	/** People can sign in from an app here (this plugin's setting). */
	apps: boolean;
	may(scope: string): boolean;
	/** Who did it, for the audit log: the key's id, or that it came from a person's app. */
	by: Record<string, number | boolean>;
}
const TABLES: Record<RecordKind, string> = { model: 'models', kit_model: 'kit_models', item: 'items', borrower: 'borrowers' };
const isKind = (x: string): x is RecordKind => (RECORD_KINDS as readonly string[]).includes(x);
const detailsOf = async (ctx: HookContext, kind: RecordKind, id: number): Promise<Answer> =>
	((await ctx.db.get(`SELECT 1 AS x FROM ${TABLES[kind]} WHERE id = ?`, id)) ? ok({ fields: await ctx.core.fieldsOf!(kind, id) }) : notFound(kind.replace('_', ' ')));
async function setDetail({ ctx, id, body }: Call, kind: RecordKind): Promise<Answer> {
	const v = fields(body, ['field', 'value']), field = textField(v, 'field', 100), value = v.value === undefined || v.value === null ? '' : typeof v.value === 'string' ? v.value : String(v.value);
	if (!field) throw new Bad('`field` is needed: the detail’s name or key.', 'field');
	if (value.length > 2000) throw new Bad('`value` can be at most 2,000 characters.', 'value');
	const r = await ctx.core.setField!(kind, id!, field, value);
	return r.ok ? detailsOf(ctx, kind, id!) : r.field === 'id' ? notFound(kind.replace('_', ' ')) : fault(422, 'invalid', r.message, r.field);
}
/** What an address answers: a status and JSON. */
export type Answer = ApiAnswer;
/** The work behind one address. */
export type Handler = (c: Call) => Promise<Answer>;

/** `AND <col> >= ?` and its value when `updated_since` was given. */
const sinceSql = (col: string, since: string | null): [string, unknown[]] => (since ? [` AND ${col} >= ?`, [since]] : ['', []]);

/** Main pictures as whole addresses, for an app that isn't a page of this site. */
const pictureOut = (origin: string, p: { src: string; alt: string } | undefined) => (p ? { url: origin + p.src, alt: p.alt } : null);

async function modelsOut({ db, core, origin }: Call['ctx'], where: string, params: unknown[], limit: number) {
	const rows = await db.all<{
		id: number; name: string; category: string | null; category_id: number | null; code: string | null; description: string;
		tracking: string; in_service: number; location: string | null; updated_at: string | null
	}>(
		`SELECT m.id, m.name, c.name AS category, m.category_id, CASE WHEN m.tracking = 'bulk' THEN m.code END AS code, m.description, m.tracking, m.updated_at, (SELECT l.name FROM locations l WHERE l.id = m.location_id) AS location,
		        CASE WHEN m.tracking = 'bulk' THEN m.on_hand - m.in_repair ELSE (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.status = 'in_service') END AS in_service
		 FROM models m LEFT JOIN categories c ON c.id = m.category_id WHERE ${where} ORDER BY m.id LIMIT ?`,
		...params,
		limit
	);
	const ids = rows.map((r) => r.id);
	const opts = ids.length
		? await db.all<{ id: number; model_id: number; name: string }>(`SELECT id, model_id, name FROM model_options WHERE model_id IN (${ids.map(() => '?').join(', ')}) ORDER BY id`, ...ids)
		: [];
	const pics = (await core.modelPictures!({ modelIds: ids })).models;
	return rows.map((r) =>
		({
			id: r.id, name: r.name, category: r.category, category_id: r.category_id, code: r.code, picture: pictureOut(origin, pics[r.id]),
			description: r.description, tracking: r.tracking, in_service: Number(r.in_service), location: r.location,
			options: opts.filter((o) => o.model_id === r.id).map((o) => ({ id: o.id, name: o.name })), updated_at: r.updated_at
		}));
}

const ITEM_SQL = `SELECT i.id, i.code, i.model_id, m.name AS model, i.option_id, i.serial, i.status, i.kit_id, l.name AS location, b.id AS booking_id, b.return_at AS due_at, i.updated_at
	 FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN locations l ON l.id = i.location_id
	 LEFT JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL LEFT JOIN bookings b ON b.id = a.booking_id`;
interface ItemRow {
	id: number; code: string; model_id: number; model: string; option_id: number | null; serial: string; status: string;
	kit_id: number | null; location: string | null; booking_id: number | null; due_at: string | null; updated_at: string | null
}
async function itemsOut(db: PluginDb, rows: ItemRow[]) {
	const codes = await codesFor(db, 'item', rows.map((r) => r.id));
	return rows.map((r) => ({ ...r, ...codes(r.id), out: r.booking_id !== null }));
}
/** The other codes of items or kits, and which of them are tags. */
async function codesFor(db: PluginDb, of: 'item' | 'kit', ids: number[]) {
	const rows = ids.length
		? await db.all<{ id: number; code: string; kind: string; added_at: string | null }>(
			`SELECT ${of}_id AS id, code, kind, added_at FROM ${of}_codes WHERE ${of}_id IN (${ids.map(() => '?').join(', ')}) ORDER BY pos, code`,
			...ids
		)
		: [];
	return (id: number) => {
		const mine = rows.filter((c) => Number(c.id) === Number(id));
		return { other_codes: mine.map((c) => c.code), tags: mine.filter((c) => c.kind).map((c) => ({ code: c.code, kind: c.kind, added_at: c.added_at })) };
	};
}
const oneItem = async (db: PluginDb, id: number | null) => {
	const r = await db.get<ItemRow>(`${ITEM_SQL} WHERE i.id = ?`, id);
	return r ? (await itemsOut(db, [r]))[0] : null;
};

interface KitRow { id: number; code: string; name: string; kit_model_id: number; kit_model: string; status: string; updated_at: string | null }
const KIT_SQL = 'SELECT k.id, k.code, k.name, k.kit_model_id, km.name AS kit_model, k.status, k.updated_at FROM kits k JOIN kit_models km ON km.id = k.kit_model_id';
const partsOut = (l: KitContent[]) => l.map((x) => ({ model_id: x.modelId, model: x.model, qty: x.qty }));
async function oneKit({ db, core }: Call['ctx'], id: number | null) {
	const k = await db.get<KitRow>(`${KIT_SQL} WHERE k.id = ?`, id);
	if (!k) return null;
	const items = await db.all<{ id: number; code: string; model: string; location: string | null; status: string; out: number }>(
		`SELECT i.id, i.code, m.name AS model, l.name AS location, i.status, (SELECT count(*) FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out
		 FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN locations l ON l.id = i.location_id WHERE i.kit_id = ? ORDER BY i.id`,
		id
	);
	const c = (await core.checkKits!([k.id]))[k.id];
	return {
		...k, ...(await codesFor(db, 'kit', [k.id]))(k.id), item_ids: items.map((i) => i.id),
		locations: [...new Set(items.filter((i) => i.status !== 'retired' && i.status !== 'lost').map((i) => i.location).filter((x) => x !== null))],
		items: items.map((i) => ({ id: i.id, code: i.code, model: i.model, out: Number(i.out) > 0 })),
		check: c ? { matches: c.matches, short: partsOut(c.short), extra: partsOut(c.extra) } : null
	};
}

const gear = async (c: Call, of: 'item' | 'kit') => (of === 'item' ? await oneItem(c.ctx.db, c.id) : await oneKit(c.ctx, c.id));
const ownerOf = (c: Call, of: 'item' | 'kit') => (of === 'item' ? { itemId: c.id! } : { kitId: c.id! });
/** Add a code or a tag to an item or a kit, by the checks its page makes. */
async function addCodeTo(c: Call, of: 'item' | 'kit'): Promise<Answer> {
	const v = fields(c.body, ['code', 'kind']);
	const code = textField(v, 'code', 200, true)!;
	if (v.kind !== undefined && !(TAG_KINDS as readonly unknown[]).includes(v.kind)) throw new Bad(`\`kind\` must be ${TAG_KINDS.join(' or ')}, or left out for a printed code.`, 'kind');
	if (!(await gear(c, of))) return notFound(of);
	const r = await c.ctx.core.addCode!(ownerOf(c, of), code, (v.kind as (typeof TAG_KINDS)[number]) ?? '');
	if (!r.ok) return fault(409, 'refused', r.message, 'code');
	if (!r.already) await c.ctx.core.audit(`api_${of}_changed`, of, c.id, { ...c.by, fields: 1 });
	return ok(await gear(c, of));
}
const isKitModel = (ctx: Call['ctx'], id: number | null) => ctx.db.get('SELECT 1 AS x FROM kit_models WHERE id = ?', id);
const contentsOut = async (ctx: Call['ctx'], id: number) => { const c = await ctx.core.kitContents!(id); return { contents: partsOut(c.contents), usual: partsOut(c.usual) }; };
const pictured = (c: Call, of: 'model' | 'kit model') => (of === 'model' ? { modelId: c.id! } : { kitModelId: c.id! });
/** A model's or kit model's pictures, as this address answers them after every change too. */
async function picturesOut(c: Call, of: 'model' | 'kit model', status = 200): Promise<Answer> {
	const all = await c.ctx.core.gearPictures!(pictured(c, of));
	return all ? ok({ pictures: all.map((p) => ({ id: p.id, url: c.ctx.origin + p.src, alt: p.alt, width: p.w, height: p.h, from: p.from, from_url: p.from_url })) }, status) : notFound(of);
}
async function addPictureTo(c: Call, of: 'model' | 'kit model'): Promise<Answer> {
	const v = fields(c.body, ['picture', 'shows', 'from']);
	const shows = textField(v, 'shows', 250, true)!, from = textField(v, 'from', 2000), b64 = String(v.picture ?? '');
	if (typeof v.picture !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(b64)) throw new Bad('`picture` must be the file’s bytes as base64, with nothing in front.', 'picture');
	if (!(await c.ctx.core.gearPictures!(pictured(c, of)))) return notFound(of);
	const r = await c.ctx.core.addGearPicture!(pictured(c, of), new Uint8Array(Buffer.from(b64, 'base64')), { shows, from });
	return r.ok ? picturesOut(c, of, 201) : fault(409, 'refused', r.message, r.field);
}
async function changePictures(c: Call, of: 'model' | 'kit model', id: number, how: 'main' | 'remove'): Promise<Answer> {
	if (!(await c.ctx.core.gearPictures!(pictured(c, of)))) return notFound(of);
	const done = how === 'main' ? await c.ctx.core.mainGearPicture!(pictured(c, of), id) : await c.ctx.core.removeGearPicture!(pictured(c, of), id);
	return done ? picturesOut(c, of) : fault(404, 'not_found', `This ${of} has no picture with that id.`, how === 'main' ? 'main' : 'picture');
}
const mainId = (c: Call) => intField(fields(c.body, ['main']), 'main', 1, 2_000_000_000, 0) as number;
const pictureId = (c: Call) => { const id = intParam(c.query, 'picture'); if (!id) throw new Bad('`picture` must be the id of one of its pictures.', 'picture'); return id; };
/** What a question about free gear is about: a model, maybe one option of it, or a kit model. */
function gearAsked(query: URLSearchParams) {
	const modelId = intParam(query, 'model_id'), kitModelId = intParam(query, 'kit_model_id'), optionId = intParam(query, 'option_id');
	if ((modelId === null) === (kitModelId === null)) throw new Bad('Give either `model_id` or `kit_model_id`.', 'model_id');
	if (optionId !== null && modelId === null) throw new Bad('`option_id` goes with a `model_id`.', 'option_id');
	return { modelId, kitModelId, optionId };
}
/** What making another record part of this one would move. */
async function previewCombine(c: Call, kind: 'model' | 'kit_model'): Promise<Answer> {
	const other = intParam(c.query, 'with');
	if (!other) throw new Bad('`with` must be the id of the one that would go.', 'with');
	const p = await c.ctx.core.combinePreview!(kind, c.id!, other);
	return p ? ok({ problem: p.problem, moves: p.moves.map((m) => ({ what: m.what, records: m.n })) }) : notFound(kind === 'model' ? 'model' : 'kit model');
}
async function combine(c: Call, kind: 'model' | 'kit_model'): Promise<Answer> {
	const v = fields(c.body, ['with', 'name']);
	if (!isId(v.with)) throw new Bad('`with` must be the id of the one that goes.', 'with');
	const name = textField(v, 'name', 120);
	if (!(await c.ctx.core.combinePreview!(kind, c.id!, v.with as number))) return notFound(kind === 'model' ? 'model' : 'kit model');
	const r = await c.ctx.core.combineGear!(kind, c.id!, v.with as number, name);
	if (!r.ok) return fault(409, 'refused', r.message, r.field);
	await c.ctx.core.audit(`api_${kind}_changed`, kind, c.id, c.by);
	return ok({ id: r.id, name: r.name, moved: r.moved });
}
/** Take one off again. */
async function removeCodeFrom(c: Call, of: 'item' | 'kit'): Promise<Answer> {
	const code = (c.query.get('code') ?? '').trim();
	if (!code || code.length > 200) throw new Bad('`code` must be one of its other codes, as `other_codes` shows it.', 'code');
	if (!(await gear(c, of))) return notFound(of);
	if (!(await c.ctx.core.removeCode!(ownerOf(c, of), code))) return fault(404, 'not_found', `This ${of} doesn’t have that code.`, 'code');
	await c.ctx.core.audit(`api_${of}_changed`, of, c.id, { ...c.by, fields: 1 });
	return ok(await gear(c, of));
}

/** Names and notes are about people: a person signed in from an app reads them as they do on the bookings page, and a key
 *  only when it may read borrowers. */
const seesPeople = (c: Call) => c.ctx.person !== null || c.may('borrowers:read');
/** The class, group or company asked for: a filter that says who is in it, so it takes the right to read people. */
function groupAsked(c: Call): string | null {
	const g = (c.query.get('group') ?? '').trim().slice(0, 120);
	if (g && !seesPeople(c)) throw new Bad('Looking by `group` needs `borrowers:read`.', 'group');
	return g || null;
}
const shortOut = (x: Shortage, people: boolean) => ({
	booking_id: x.bookingId, borrower_id: x.borrowerId, borrower: people ? x.borrower : null, gear: x.what, model_id: x.modelId, option_id: x.optionId, kit_model_id: x.kitModelId,
	needs: x.needs, free: x.free, pickup_at: x.pickupAt, return_at: x.returnAt, soon: x.soon
});
/** Deletes a record that has no history, as its own page does. */
async function gone({ ctx, id }: Call, kind: 'item' | 'model' | 'borrower') {
	if (!(await ctx.db.get(`SELECT 1 AS x FROM ${kind}s WHERE id = ?`, id))) return notFound(kind);
	const why = await ctx.core.deleteRecord!(kind, id!);
	if (why) return fault(409, 'refused', why);
	return ok({ deleted: true, id });
}

async function bookingsOut(c: Call, where: string, params: unknown[], limit: number) {
	const { db, now } = c.ctx;
	const people = seesPeople(c);
	const rows = await db.all<{
		id: number; borrower_id: number; borrower: string; note: string; status: string; pickup_at: string; return_at: string;
		created_at: string; updated_at: string | null; dropped_off_at: string | null
	}>(
		`SELECT b.id, b.borrower_id, br.name AS borrower, b.note, b.status, b.pickup_at, b.return_at, b.dropped_at AS dropped_off_at, b.created_at, b.updated_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${where} ORDER BY b.id LIMIT ?`,
		...params,
		limit
	);
	const ids = rows.map((r) => r.id);
	const lines = ids.length
		? await db.all<{ id: number; booking_id: number; name: string; option_name: string | null; model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number }>(
				`SELECT l.id, l.booking_id, coalesce(m.name, km.name) AS name, o.name AS option_name, l.model_id, l.kit_model_id, l.option_id, l.qty FROM booking_lines l
				 LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
				 WHERE l.booking_id IN (${ids.map(() => '?').join(', ')}) ORDER BY l.id`,
				...ids
			)
		: [];
	return rows.map((r) => ({
		...r,
		borrower: people ? r.borrower : null,
		note: people ? r.note : null,
		no_end: isNoEnd(r.return_at),
		overdue: r.status === 'out' && !r.dropped_off_at && r.return_at < now.toISOString(),
		lines: lines.filter((l) => l.booking_id === r.id).map((l) =>
			({ id: l.id, name: l.option_name ? `${l.name} (${l.option_name})` : l.name, model_id: l.model_id, kit_model_id: l.kit_model_id, option_id: l.option_id, qty: Number(l.qty) }))
	}));
}
const oneBooking = async (c: Call, id: number | null) => (await bookingsOut(c, 'b.id = ?', [id], 1))[0];
const isBooking = async (c: Call) => !!(await c.ctx.db.get('SELECT 1 AS x FROM bookings WHERE id = ?', c.id));

/** "It came back earlier": when and why, for a scan kept while a program was offline. */
function cameBack(v: Record<string, unknown>): { at: Date; why: string } | undefined {
	if (v.came_back_at === undefined || v.came_back_at === null) {
		if (v.why !== undefined && v.why !== null) throw new Bad('`why` goes with `came_back_at`.', 'why');
		return undefined;
	}
	const at = isoTime(v.came_back_at, 'came_back_at');
	if (!(EARLIER_WHY as readonly unknown[]).includes(v.why)) throw new Bad(`\`why\` must be ${EARLIER_WHY.slice(0, -1).join(', ')} or ${EARLIER_WHY.at(-1)}.`, 'why');
	return { at, why: v.why as string };
}
const noBackdate = (c: Call) =>
	fault(
		403, 'scope',
		c.ctx.person
			? 'Your role can’t record a return at an earlier time. Send it without `came_back_at`, or ask an administrator.'
			: 'This key can’t record a return at an earlier time: it needs the “custody:backdate” scope.',
		'came_back_at'
	);
/** A scan's refusal, with the page where a person finishes it (sign, give a reason) when there is one. */
const scanFault = (c: Call, r: { message: string; held?: boolean; action?: { href: string } }): Answer => {
	const out = fault(409, r.held ? 'held' : 'refused', r.message);
	if (r.action) (out.json as { error: Record<string, string> }).error.url = c.ctx.origin + at(r.action.href);
	return out;
};
/** Who is signed in, as `GET /me` says it. */
export const personOut = (p: ApiPerson) => ({ id: p.id, name: p.name, role: p.role, device: p.device, permissions: [...p.permissions] });
const wordsNow = async (ctx: HookContext) => ({ name: ctx.program ?? '', time_zone: ctx.zone, words: { ...ctx.terms } });

const BORROWER_SQL = `SELECT id, name, email, phone, group_name AS "group", updated_at, forgotten_at AS details_removed_at FROM borrowers`;

/** The return time a body gives: `return_at`, or none at all with `no_end: true`. */
function returnOf(v: Record<string, unknown>): Date {
	if (v.no_end !== undefined && typeof v.no_end !== 'boolean') throw new Bad('`no_end` is true or false.', 'no_end');
	if (!v.no_end) return isoTime(v.return_at, 'return_at');
	if (v.return_at !== undefined && v.return_at !== null) throw new Bad('Give `return_at` or `no_end`, not both.', 'no_end');
	return new Date(NO_END);
}

/**
 * Read a new booking's body: borrower, times and 1 to 50 lines, each one model (an option of it) or one kit model.
 * @param body The JSON as it was sent.
 * @returns What to book, checked as far as the words themselves go.
 * @throws `Bad` for the first field that isn't right.
 */
export function readNewBooking(body: string): {
	borrowerId: number; pickupAt: Date; returnAt: Date; note: string;
	lines: Array<{ modelId?: number; kitModelId?: number; optionId?: number | null; qty: number }>
} {
	let v: Record<string, unknown>;
	try {
		v = JSON.parse(body);
	} catch {
		throw new Bad('Send the booking as JSON, with Content-Type: application/json.', 'body');
	}
	if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Bad('Send one booking as a JSON object.', 'body');
	const pos = (x: unknown) => Number.isInteger(x) && (x as number) > 0 && (x as number) <= 2_000_000_000;
	if (!pos(v.borrower_id)) throw new Bad('`borrower_id` must be a borrower’s id (a whole number).', 'borrower_id');
	const pickupAt = isoTime(v.pickup_at, 'pickup_at');
	const returnAt = returnOf(v);
	if (returnAt.getTime() <= pickupAt.getTime()) throw new Bad('`return_at` must be after `pickup_at`.', 'return_at');
	if (v.note !== undefined && typeof v.note !== 'string') throw new Bad('`note` must be text.', 'note');
	const note = String(v.note ?? '').trim();
	if (note.length > 500) throw new Bad('Keep `note` under 500 characters.', 'note');
	if (!Array.isArray(v.lines) || v.lines.length < 1 || v.lines.length > 50) throw new Bad('`lines` must list 1 to 50 things to book.', 'lines');
	const lines = v.lines.map((l: unknown, i: number) => {
		const x = (l ?? {}) as Record<string, unknown>;
		const hasM = x.model_id !== undefined && x.model_id !== null, hasK = x.kit_model_id !== undefined && x.kit_model_id !== null;
		if (hasM === hasK) throw new Bad(`Line ${i + 1}: give either \`model_id\` or \`kit_model_id\`.`, `lines[${i}]`);
		if ((hasM && !pos(x.model_id)) || (hasK && !pos(x.kit_model_id))) throw new Bad(`Line ${i + 1}: the id must be a whole number.`, `lines[${i}]`);
		if (x.option_id !== undefined && x.option_id !== null && (!hasM || !pos(x.option_id))) throw new Bad(
			`Line ${i + 1}: \`option_id\` goes with a \`model_id\` and must be a whole number.`, `lines[${i}]`
		);
		if (!Number.isInteger(x.qty) || (x.qty as number) < 1 || (x.qty as number) > 999) throw new Bad(`Line ${i + 1}: \`qty\` must be a whole number from 1 to 999.`, `lines[${i}]`);
		return hasM ? { modelId: x.model_id as number, optionId: (x.option_id as number | undefined) ?? null, qty: x.qty as number } : { kitModelId: x.kit_model_id as number, qty: x.qty as number };
	});
	return { borrowerId: v.borrower_id as number, pickupAt, returnAt, note, lines };
}

type Place = { id: number; name: string; place: number };
/** Every location with its place in the walking order, as `p`. */
const PLACES = 'SELECT p.id, p.name, p.place FROM (SELECT id, name, row_number() OVER (ORDER BY sort, lower(name)) AS place FROM locations) p';
const autoOut = (e: AutoEmailRow) =>
	({
		id: e.id, plugin: e.plugin, label: e.label, when: e.when, goes_to: e.to, on: e.on, own_words: e.custom, subject: e.subject,
		body: e.body, placeholders: e.placeholders.map(({ key, label }) => ({ key, label }))
	});
const placeOut = (p: Place) => ({ id: Number(p.id), name: p.name, place: Number(p.place) });

/** The Home of whoever is signed in from an app, or why there is none: a key is nobody, so it has no Home. */
async function homeHere(ctx: Call['ctx']): Promise<{ home: StaffHome; no?: undefined } | { home: null; no: ApiAnswer }> {
	const home = ctx.person ? await ctx.core.home!(ctx.person.id) : null;
	return home ? { home } : { home: null, no: fault(409, 'refused', 'A Home belongs to a person. This is an API key: sign in from an app instead.') };
}
const shortcutOut = (x: { href: string; label: string; icon: string }) => ({ href: x.href, label: x.label, icon: x.icon });
const homeOut = (h: Awaited<ReturnType<StaffHome['now']>>) => ({ ...h, shortcuts: h.shortcuts.map(shortcutOut) });

/**
 * Every address of the core and the work behind it: `ROUTES` in routes.ts names them.
 * @throws {Bad} A field that is missing or can't be, with its name.
 */
export const HANDLERS: Record<OpId, Handler> = {
	async about({ ctx, apps }) {
		return ok({ api: 'v1', program: await wordsNow(ctx), sign_in: { app: apps }, openapi: `${ctx.origin}/api/v1/openapi.json`, assistants: `${ctx.origin}/api/v1/mcp` });
	},
	async openapi({ ctx }) {
		return ok(openApi(ctx.origin, '1', await ctx.core.apiParts!()));
	},
	async connect({ ctx, apps, body }) {
		const v = fields(body, ['code', 'device']);
		const code = textField(v, 'code', 40, true)!, device = textField(v, 'device', 60, true)!;
		if (!apps) return fault(403, 'apps_off', 'People can’t sign in from an app here. An administrator turns it on in the API plugin’s settings.');
		const r = await ctx.connect(code, device);
		return r
			? ok({ token: r.token, expires_at: r.expires.toISOString(), person: personOut(r.person) }, 201)
			: fault(400, 'code_wrong', 'That code is wrong, was used already or is too old. Make a new one under “Connect a phone” and try again.', 'code');
	},
	async signOut({ ctx }) {
		if (!ctx.person) return fault(409, 'refused', 'This is an API key, not an app someone signed in from. An administrator turns it off on the API keys page.');
		await ctx.signOut();
		return ok({ signed_out: true });
	},
	async lookup(c) {
		const code = (c.query.get('code') ?? '').trim();
		if (!code || code.length > 200) throw new Bad('`code` must be the code as it was scanned, up to 200 characters.', 'code');
		const f = await c.ctx.core.findByCode!(code);
		if (!f) return fault(404, 'not_found', 'No item, kit or counted stock has that code.', 'code');
		return ok({
			kind: f.kind,
			item: f.kind === 'item' ? await oneItem(c.ctx.db, f.id) : null,
			kit: f.kind === 'kit' ? await oneKit(c.ctx, f.id) : null,
			model: f.kind === 'model' ? (await modelsOut(c.ctx, 'm.id = ?', [f.id], 1))[0] : null,
			option_id: f.optionId
		});
	},
	async getModelDetails({ ctx, id }) {
		return (await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', id)) ? ok({ fields: await ctx.core.fieldsOf!('model', id!) }) : notFound('model');
	},
	getKitModelDetails: ({ ctx, id }) => detailsOf(ctx, 'kit_model', id!),
	getBorrowerDetails: ({ ctx, id }) => detailsOf(ctx, 'borrower', id!),
	setModelDetail: (c) => setDetail(c, 'model'),
	setItemDetail: (c) => setDetail(c, 'item'),
	setKitModelDetail: (c) => setDetail(c, 'kit_model'),
	setBorrowerDetail: (c) => setDetail(c, 'borrower'),
	async listDetailFields({ ctx, query }) {
		const on = query.get('on');
		if (on !== null && !isKind(on)) throw new Bad('`on` must be model, kit_model, item or borrower.', 'on');
		return ok({ data: await ctx.core.fieldList!(on ?? undefined) });
	},
	async getSheet({ ctx, query, may }) {
		const sheet = query.get('sheet'), file = query.get('file') ?? 'xlsx';
		if (!isSheetKey(sheet)) throw new Bad('`sheet` must be categories, models, kit_models, kits, items, borrowers or bookings.', 'sheet');
		if (file !== 'csv' && file !== 'xlsx') throw new Bad('`file` must be csv or xlsx.', 'file');
		if (PEOPLE_SHEETS.includes(sheet) && !may('sheets:people')) return fault(
			403, 'scope', 'Borrowers and bookings hold people’s details: exporting them needs the “sheets:people” scope, or an administrator.'
		);
		const f = (await ctx.core.sheet!(sheet, file))!;
		return ok({ filename: f.filename, base64: Buffer.from(f.bytes).toString('base64') });
	},
	async getItemDetails({ ctx, id }) {
		return (await ctx.db.get('SELECT 1 AS x FROM items WHERE id = ?', id)) ? ok({ fields: await ctx.core.fieldsOf!('item', id!) }) : notFound('item');
	},
	async listCategories({ ctx, query }) {
		const { limit, after } = page(query);
		return ok(paged(await ctx.db.all<{ id: number; name: string }>('SELECT id, name FROM categories WHERE id > ? ORDER BY id LIMIT ?', after, limit + 1), limit));
	},
	async listLocations({ ctx, query }) {
		const { limit, after } = page(query);
		return ok(paged((await ctx.db.all<Place>(`${PLACES} WHERE p.id > ? ORDER BY p.id LIMIT ?`, after, limit + 1)).map(placeOut), limit));
	},
	async updateLocation({ ctx, id, body, by }) {
		const v = fields(body, ['place']);
		const read = () => ctx.db.get<Place>(`${PLACES} WHERE p.id = ?`, id);
		if (!(await read())) return notFound('location');
		const n = Number((await ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM locations'))!.n);
		if (!Number.isInteger(v.place) || (v.place as number) < 1 || (v.place as number) > n) throw new Bad(`\`place\` must be a whole number from 1 to ${n}.`, 'place');
		await ctx.core.placeLocation!(id!, v.place as number);
		await ctx.core.audit('api_location_moved', 'location', id, { ...by, place: v.place as number });
		return ok(placeOut((await read())!));
	},
	async listEmails({ ctx, query }) {
		const { limit } = page(query);
		const raw = query.get('before');
		if (raw !== null && !/^[1-9][0-9]{0,14}$/.test(raw)) throw new Bad('`before` must be the id of an email.', 'before');
		const rows = await ctx.core.emailLog!({
			limit: limit + 1, before: raw ? Number(raw) : undefined, status: oneOf(query, 'status', EMAIL_STATUSES) ?? undefined,
			bookingId: intParam(query, 'booking_id') || undefined
		});
		const some = rows.slice(0, limit);
		return ok({
			emails: some.map((e) =>
				({
					id: e.id, at: e.at, kind: e.kind, to: e.to_email, subject: e.subject, status: e.status, came_back: e.came_back || null, error: e.error, tries: Number(e.tries),
					next_try_at: e.next_at, booking_id: e.booking_id, can_send_again: e.can_send_again
				})),
			next_before: rows.length > limit ? some.at(-1)!.id : null
		});
	},
	async listActivity(c) {
		const { ctx, query } = c, entity = query.get('entity'), id = intParam(query, 'entity_id') || null, before = intParam(query, 'before') || null;
		if (entity !== null && !/^[a-z_]{1,40}$/.test(entity)) throw new Bad('`entity` must be a kind of record, like booking.', 'entity');
		if (!entity !== !id) throw new Bad('Give `entity` and `entity_id` together.', entity ? 'entity_id' : 'entity');
		const a = await ctx.core.activity!({
			record: entity && id ? { entity, id } : undefined, kind: oneOf(query, 'kind', ACTIVITY_KINDS) ?? undefined,
			staff: intParam(query, 'staff_id') || null, before, people: c.may('borrowers:read'), may: (p) => mayAll(c, [p])
		});
		return ok({
			activity: a.rows.map((r) => ({ id: r.id, at: r.at, staff: r.who, what: r.what, detail: r.detail, entity: r.entity, entity_id: r.entityId, name: r.name, gear: r.gear })),
			next_before: a.more
		});
	},
	async getPictureSites({ ctx }) {
		return ok({ sites: await ctx.core.pictureSites!() });
	},
	async setPictureSites({ ctx, body }) {
		const { sites } = fields(body, ['sites']);
		if (!Array.isArray(sites) || sites.length > 200 || !sites.every((x) => typeof x === 'string')) throw new Bad('`sites` must be a list of up to 200 names, like ["example.com"].', 'sites');
		const r = await ctx.core.setPictureSites!(sites as string[]);
		return r.ok ? ok({ sites: r.sites }) : fault(422, 'invalid', r.message, 'sites');
	},
	async listPictureLinks({ ctx, query }) {
		const limit = intParam(query, 'limit', 1, 200) ?? 50;
		const rows = await ctx.core.pictureLinks!({ state: oneOf(query, 'state', LINK_STATES) ?? undefined, before: intParam(query, 'before') ?? undefined, limit });
		return ok({ links: rows, next_before: rows.length === limit ? rows.at(-1)!.id : null });
	},
	async addPictureLink({ ctx, body }) {
		const v = fields(body, ['url', 'model_id', 'kit_model_id']), url = textField(v, 'url', 2000, true)!;
		const model = intField(v, 'model_id', 1, MAX_ID, null), kit = intField(v, 'kit_model_id', 1, MAX_ID, null);
		if ((model === null) === (kit === null)) throw new Bad('Give `model_id` or `kit_model_id`, one of the two.', 'model_id');
		const of = model !== null ? { modelId: model } : { kitModelId: kit! };
		if (!(await ctx.core.gearPictures!(of))) return notFound(model !== null ? 'model' : 'kit model');
		const r = await ctx.core.addPictureLink!(of, url);
		return r.ok ? ok({ link: r.link }, 201) : fault(422, 'invalid', r.message, 'url');
	},
	async retryPictureLink({ ctx, id }) {
		if (!(await ctx.core.pictureLinks!({ id: id! })).length) return notFound('link');
		return (await ctx.core.retryPictureLink!(id!)) ? ok({ link: id }) : fault(409, 'refused', 'That link didn’t fail.');
	},
	async forgetPictureLink({ ctx, id }) {
		if (!(await ctx.core.pictureLinks!({ id: id! })).length) return notFound('link');
		return (await ctx.core.forgetPictureLink!(id!)) ? ok({ link: id }) : fault(409, 'refused', 'That picture is here already. Take it off its model instead.');
	},
	async listStaff({ ctx }) {
		return ok({ staff: (await ctx.core.staff()).map((x) => ({ id: Number(x.id), name: x.name, role: x.role })) });
	},
	async sendEmailAgain({ ctx, id, by }) {
		if (!(await ctx.db.get('SELECT 1 AS x FROM email_log WHERE id = ?', id))) return notFound('email');
		if (!(await ctx.core.sendEmailAgain!(id!))) return fault(409, 'refused', 'That email can’t be sent again: it went, it is waiting already, or its words aren’t kept any more.');
		await ctx.core.audit('api_email_again', 'email', id, by);
		return ok({ id, status: 'waiting' });
	},
	async stopEmail({ ctx, id, by }) {
		if (!(await ctx.db.get('SELECT 1 AS x FROM email_log WHERE id = ?', id))) return notFound('email');
		if (!(await ctx.core.stopEmail!(id!))) return fault(409, 'refused', 'That email isn’t waiting.');
		await ctx.core.audit('api_email_stopped', 'email', id, by);
		return ok({ id, status: 'stopped' });
	},
	async listAutoEmails({ ctx }) {
		return ok({ auto_emails: (await ctx.core.autoEmails!()).map(autoOut) });
	},
	async changeAutoEmail({ ctx, body, by }) {
		const v = fields(body, ['id', 'on', 'subject', 'body', 'reset']);
		if (typeof v.id !== 'string' || !v.id) throw new Bad('`id` must be the id of an automatic email.', 'id');
		for (const k of ['on', 'reset'] as const) if (v[k] !== undefined && typeof v[k] !== 'boolean') throw new Bad(`\`${k}\` must be true or false.`, k);
		for (const k of ['subject', 'body'] as const) if (v[k] !== undefined && typeof v[k] !== 'string') throw new Bad(`\`${k}\` must be text.`, k);
		if (['on', 'subject', 'body', 'reset'].every((k) => v[k] === undefined)) throw new Bad('Say what to change: `on`, `subject`, `body` or `reset`.', 'on');
		const r = await ctx.core.changeAutoEmail!(v.id, {
			on: v.on as boolean | undefined, subject: v.subject as string | undefined, body: v.body as string | undefined,
			reset: v.reset as boolean | undefined
		});
		if (!r) return fault(404, 'not_found', 'No automatic email has that id. Its plugin may not be installed.', 'id');
		if (!r.ok) { const [k, why] = Object.entries(r.errors)[0]; throw new Bad(why, k); }
		await ctx.core.audit('api_auto_email', 'auto_email', null, { ...by, email: v.id });
		return ok(autoOut((await ctx.core.autoEmails!()).find((e) => e.id === v.id)!));
	},
	async listDeleted({ ctx, query }) {
		const { limit, after, since } = page(query);
		const kind = oneOf(query, 'kind', DELETED_KINDS);
		const [s, sp] = sinceSql('deleted_at', since);
		return ok(
			paged(
				await ctx.db.all<{ id: number; kind: string; record_id: number; deleted_at: string; replaced_by: number | null }>(
					`SELECT id, kind, record_id, deleted_at, (SELECT max(c.new_id) FROM combined_records c WHERE c.kind = deleted_records.kind AND c.old_id = deleted_records.record_id) AS replaced_by FROM deleted_records WHERE id > ?${kind ? ' AND kind = ?' : ''}${s} ORDER BY id LIMIT ?`,
					after, ...(kind ? [kind] : []), ...sp, limit + 1
				),
				limit
			)
		);
	},
	async getToday(c) {
		const date = c.query.get('date');
		const day = date ? parseDay(date, c.ctx.zone) : c.ctx.now;
		if (!day) throw new Bad('`date` must be a day like 2026-12-10.', 'date');
		const d = await c.ctx.core.dayAtCounter!(day);
		const people = seesPeople(c);
		const rows = (x: typeof d.pickups) => x.map((r) => ({ booking_id: r.id, borrower: people ? r.borrower : null, pickup_at: r.pickup_at, return_at: r.return_at, gear: r.gear }));
		return ok({
			date: day.toLocaleDateString('en-CA', { timeZone: c.ctx.zone }), now: c.ctx.now.toISOString(), pickups: rows(d.pickups),
			due_back: rows(d.back), overdue: rows(d.late),
			dropped_off: (d.dropped ?? []).map((r, i) => ({ ...rows(d.dropped as typeof d.pickups)[i], dropped_off_at: r.dropped_at })),
			keep: (d.keep ?? []).map((k) => ({ name: k.name, code: k.code, qty: k.qty, from_booking_id: k.from, to_booking_id: k.to, pickup_at: k.at }))
		});
	},
	async getBookingGear(c) {
		if (!(await isBooking(c))) return notFound('booking');
		const items = await c.ctx.db.all<{ item_id: number; code: string; model: string; line_id: number; kit_id: number | null; out_at: string; in_at: string | null }>(
			'SELECT a.item_id, i.code, m.name AS model, a.line_id, a.kit_id, a.out_at, a.in_at FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id WHERE a.booking_id = ? ORDER BY a.id', c.id);
		const counted = await c.ctx.db.all<{ line_id: number; model_id: number; model: string; option_id: number | null; went: number; back: number; missing: number; damaged: number }>(
			`SELECT bm.line_id, bm.model_id, m.name AS model, bm.option_id, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE 0 END) AS went, sum(CASE WHEN bm.kind = 'back' THEN bm.qty ELSE 0 END) AS back,
			        sum(CASE WHEN bm.kind = 'missing' THEN bm.qty ELSE 0 END) AS missing, sum(CASE WHEN bm.kind = 'damaged' THEN bm.qty ELSE 0 END) AS damaged
			 FROM bulk_moves bm JOIN models m ON m.id = bm.model_id WHERE bm.booking_id = ? GROUP BY bm.line_id, bm.model_id, m.name, bm.option_id ORDER BY bm.line_id, bm.option_id`, c.id);
		const waiting = await c.ctx.db.all<{
			id: number; code: string; label: string; held_at: string; ready: number; qty: number | null; line_id: number | null
		}>('SELECT id, code, label, held_at, ready, qty, line_id FROM held_scans WHERE booking_id = ? ORDER BY id', c.id);
		return ok({
			items,
			counted: counted.map((r) =>
				({
					line_id: r.line_id, model_id: r.model_id, model: r.model, option_id: r.option_id,
					out: Number(r.went) - Number(r.back) - Number(r.missing) - Number(r.damaged), back: Number(r.back), missing: Number(r.missing),
					damaged: Number(r.damaged)
				})),
			waiting: waiting.map((r) => ({ code: r.code.startsWith('#') ? '' : r.code, name: r.label, since: r.held_at, waiting_id: r.id, ready: !!Number(r.ready), qty: r.qty, line_id: r.line_id }))
		});
	},
	async getBookingList(c) {
		const kind = LISTS.find((k) => k === c.query.get('kind'));
		if (!kind) throw new Bad('`kind` must be pull, out, due or booked.', 'kind');
		const file = c.query.get('file');
		if (file && file !== 'pdf') throw new Bad('`file` can only be pdf.', 'file');
		const people = seesPeople(c);
		const l = await c.ctx.core.bookingList!(c.id!, kind, { pdf: !!file, people });
		if (!l) return notFound('booking');
		const { booking: b, pdf, ...rest } = l;
		return ok({
			kind: rest.kind, booking_id: b.id, borrower: people ? b.borrower : null, status: b.status, pickup_at: b.pickup_at,
			return_at: b.return_at, late: rest.late, grouped_by: rest.grouped_by, groups: rest.groups, pieces: rest.pieces,
			pieces_back: rest.pieces_back, to_go: rest.to_go, value_cents: rest.value_cents, value_complete: rest.value_complete,
			pdf: pdf ? { filename: pdf.filename, base64: Buffer.from(pdf.bytes).toString('base64') } : null
		});
	},
	async countOut(c) {
		const v = fields(c.body, ['line_id', 'qty', 'option_id']);
		const lineId = intField(v, 'line_id', 1, 2_000_000_000, null), qty = intField(v, 'qty', 1, 999, null), optionId = intField(v, 'option_id', 1, 2_000_000_000, null);
		if (lineId === null || qty === null) throw new Bad('Send `line_id` (one of the booking’s lines) and `qty`.', lineId === null ? 'line_id' : 'qty');
		if (!(await isBooking(c))) return notFound('booking');
		const r = await c.ctx.core.countOut!({ bookingId: c.id!, lineId, qty, optionId });
		if (!r.ok) return scanFault(c, r);
		await c.ctx.core.audit('api_checked_out', 'booking', c.id, c.by);
		return ok({ message: r.message, booking_id: c.id, item_id: null });
	},
	async setAside(c) {
		const v = fields(c.body, ['code', 'line_id', 'qty', 'option_id']);
		const code = textField(v, 'code', 200),
			lineId = intField(v, 'line_id', 1, 2_000_000_000, null),
			qty = intField(v, 'qty', 1, 999, null),
			optionId = intField(v, 'option_id', 1, 2_000_000_000, null);
		if (!code && (lineId === null || qty === null)) throw new Bad('Send `code`, or `line_id` and `qty` for counted stock.', lineId === null ? 'code' : 'qty');
		if (!(await isBooking(c))) return notFound('booking');
		const r = await c.ctx.core.setAside!(c.id!, code ? { code } : { lineId: lineId!, qty: qty!, optionId });
		if (!r.ok) return fault(409, 'refused', r.message);
		await c.ctx.core.audit('api_set_aside', 'booking', c.id, c.by);
		return ok({ message: r.message, booking_id: c.id, ready: r.ready ?? 0, to_go: r.toGo ?? 0 });
	},
	async putBack(c) {
		const id = intField(fields(c.body, ['waiting_id']), 'waiting_id', 1, 2_000_000_000, null);
		if (id === null) throw new Bad('Send `waiting_id`.', 'waiting_id');
		if (!(await isBooking(c))) return notFound('booking');
		if (!(await c.ctx.core.putBack!(c.id!, id))) return fault(409, 'refused', 'That isn’t on this booking’s list.');
		await c.ctx.core.audit('api_put_back', 'booking', c.id, c.by);
		const n = await c.ctx.db.get<{ n: number }>('SELECT coalesce(sum(coalesce(qty, 1)), 0) AS n FROM held_scans WHERE booking_id = ? AND ready = 1', c.id);
		return ok({ message: 'Off the list. It stays on the booking.', booking_id: c.id, ready: Number(n?.n ?? 0), to_go: (await c.ctx.core.bookingList!(c.id!, 'pull', {}))?.to_go ?? 0 });
	},
	async handOver(c) {
		if (!(await isBooking(c))) return notFound('booking');
		const r = await c.ctx.core.handOver!(c.id!);
		if (r.message) return fault(409, 'refused', r.message);
		if (r.out) await c.ctx.core.audit('api_checked_out', 'booking', c.id, c.by);
		return ok({ booking_id: c.id, out: r.out, waiting: r.waiting, refused: r.refused.map((x) => ({ name: x.label, message: x.message })) });
	},
	async countIn(c) {
		const v = fields(c.body, ['line_id', 'option_id', 'back', 'missing', 'damaged', 'note', 'came_back_at', 'why']);
		const lineId = intField(v, 'line_id', 1, 2_000_000_000, null), optionId = intField(v, 'option_id', 1, 2_000_000_000, null);
		const n = { back: intField(v, 'back', 0, 999, 0), missing: intField(v, 'missing', 0, 999, 0), damaged: intField(v, 'damaged', 0, 999, 0) };
		if (lineId === null) throw new Bad('Send `line_id` (one of the booking’s lines).', 'line_id');
		if (!(n.back + n.missing + n.damaged)) throw new Bad('Send how many: `back`, `missing` or `damaged`.', 'back');
		const earlier = cameBack(v), note = textField(v, 'note', 300);
		if (earlier && !c.may('custody:backdate')) return noBackdate(c);
		if (!(await isBooking(c))) return notFound('booking');
		const r = await c.ctx.core.countIn!({ bookingId: c.id!, lineId, optionId, ...n, note, earlier });
		if (!r.ok) return fault(409, 'refused', r.message);
		await c.ctx.core.audit('api_checked_in', 'booking', c.id, c.by);
		return ok({ message: r.message, booking_id: c.id, item_id: null });
	},
	async listModels({ ctx, query }) {
		const { limit, after, since } = page(query);
		const q = (query.get('q') ?? '').trim().slice(0, 80);
		const category = intParam(query, 'category_id'), tracking = oneOf(query, 'tracking', ['serial', 'bulk'] as const);
		const [s, sp] = sinceSql('m.updated_at', since);
		const rows = await modelsOut(
			ctx,
			(q ? `m.id > ? AND lower(m.name) LIKE lower(?) ESCAPE '\\'` : 'm.id > ?') + (category ? ' AND m.category_id = ?' : '') + (tracking ? ' AND m.tracking = ?' : '') + s,
			[...(q ? [after, like(q)] : [after]), ...(category ? [category] : []), ...(tracking ? [tracking] : []), ...sp], limit + 1
		);
		return ok(paged(rows, limit));
	},
	async getModel({ ctx, id }) {
		const [m] = await modelsOut(ctx, 'm.id = ?', [id], 1);
		return m ? ok(m) : notFound('model');
	},
	async listItems({ ctx, query }) {
		const { limit, after, since } = page(query);
		const model = intParam(query, 'model_id');
		const category = intParam(query, 'category_id'), location = intParam(query, 'location_id'), kit = oneOf(query, 'kit', ['in', 'loose'] as const);
		const status = oneOf(query, 'status', ITEM_STATUSES), where = oneOf(query, 'where', WHERE);
		const q = (query.get('q') ?? '').trim().slice(0, 80);
		const and: Array<[string, unknown[]]> = [
			['i.id > ?', [after]],
			...(model ? [['i.model_id = ?', [model]] as [string, unknown[]]] : []),
			...(category ? [['m.category_id = ?', [category]] as [string, unknown[]]] : []),
			...(location ? [['i.location_id = ?', [location]] as [string, unknown[]]] : []),
			...(kit ? [[kit === 'in' ? 'i.kit_id IS NOT NULL' : 'i.kit_id IS NULL', []] as [string, unknown[]]] : []),
			...(status ? [['i.status = ?', [status]] as [string, unknown[]]] : []),
			...(where === 'in' ? [['a.id IS NULL', []] as [string, unknown[]]] : where ? [['a.id IS NOT NULL', []] as [string, unknown[]]] : []),
			...(where === 'overdue' ? [['b.dropped_at IS NULL AND b.return_at < ?', [ctx.now.toISOString()]] as [string, unknown[]]] : []),
			...(q
				? [[
					`(lower(i.code) LIKE lower(?) ESCAPE '\\' OR lower(i.serial) LIKE lower(?) ESCAPE '\\' OR lower(m.name) LIKE lower(?) ESCAPE '\\' OR EXISTS (SELECT 1 FROM item_codes c WHERE c.item_id = i.id AND lower(c.code) LIKE lower(?) ESCAPE '\\'))`,
					[like(q), like(q), like(q), like(q)]
				] as [string, unknown[]]]
				: []),
			...(since ? [['i.updated_at >= ?', [since]] as [string, unknown[]]] : [])
		];
		const rows = await ctx.db.all<ItemRow>(`${ITEM_SQL} WHERE ${and.map((x) => x[0]).join(' AND ')} ORDER BY i.id LIMIT ?`, ...and.flatMap((x) => x[1]), limit + 1);
		const out = paged(rows, limit);
		return ok({ ...out, data: await itemsOut(ctx.db, out.data) });
	},
	async getItem({ ctx, id }) {
		const r = await oneItem(ctx.db, id);
		return r ? ok(r) : notFound('item');
	},
	async updateItem({ ctx, id, body, by }) {
		const v = fields(body, ['status', 'serial', 'location']);
		if (v.status !== undefined && !(ITEM_STATUSES as readonly unknown[]).includes(v.status)) throw new Bad('`status` must be in_service, maintenance, retired or lost.', 'status');
		const change = { status: v.status as string | undefined, serial: textField(v, 'serial', 80), location: textField(v, 'location', 80) };
		if (!(await oneItem(ctx.db, id))) return notFound('item');
		const wrong = Object.entries(await ctx.core.changeItem!(id!, change));
		if (wrong.length) return fault(409, 'refused', wrong.map(([, m]) => m).join(' '), wrong[0][0]);
		await ctx.core.audit('api_item_changed', 'item', id, { ...by, fields: Object.keys(v).length });
		return ok(await oneItem(ctx.db, id));
	},
	async shortWithoutItem(c) {
		if (!(await oneItem(c.ctx.db, c.id))) return notFound('item');
		const people = seesPeople(c);
		return ok({
			bookings: (await c.ctx.core.shortWithout!(c.id!)).map((b) =>
				({ booking_id: b.bookingId, borrower: people ? b.borrower : null, gear: b.what, needs: b.needs, free: b.free, pickup_at: b.pickupAt, return_at: b.returnAt }))
		});
	},
	async duplicateItem({ ctx, id, body, by }) {
		const v = fields(body, ['count']), count = intField(v, 'count', 1, 50, 1)!;
		const i = await ctx.db.get<{ model_id: number; option_id: number | null; location_id: number | null }>('SELECT model_id, option_id, location_id FROM items WHERE id = ?', id);
		if (!i) return notFound('item');
		const r = await ctx.core.addItems({ modelId: Number(i.model_id), optionId: i.option_id === null ? null : Number(i.option_id), count });
		if (!r.ok) return fault(409, 'refused', r.message);
		if (i.location_id !== null) for (const x of r.ids) await ctx.db.run('UPDATE items SET location_id = ? WHERE id = ?', i.location_id, x);
		await ctx.core.audit('api_model_changed', 'model', Number(i.model_id), { ...by, fields: r.ids.length });
		return { ...ok({ item_ids: r.ids }), status: 201 };
	},
	deleteItem: (c) => gone(c, 'item'),
	deleteModel: (c) => gone(c, 'model'),
	deleteBorrower: (c) => gone(c, 'borrower'),
	async replaceItem({ ctx, id, body, by }) {
		const v = fields(body, ['why', 'serial']);
		if (v.why !== 'retired' && v.why !== 'lost') throw new Bad('`why` must be retired or lost.', 'why');
		if (!(await oneItem(ctx.db, id))) return notFound('item');
		const r = await ctx.core.replaceItem!({ itemId: id!, why: v.why, serial: textField(v, 'serial', 80) });
		if (!r.ok) return fault(409, 'refused', r.message, r.field);
		await ctx.core.audit('api_item_changed', 'item', id, { ...by, fields: 1 });
		return { ...ok(await oneItem(ctx.db, r.id)), status: 201 };
	},
	async addModel({ ctx, body, by }) {
		const v = fields(body, ['name', 'category', 'tracking', 'count']), tracking = v.tracking ?? 'serial';
		if (tracking !== 'serial' && tracking !== 'bulk') throw new Bad('`tracking` must be serial or bulk.', 'tracking');
		const r = await ctx.core.addModel!({ name: textField(v, 'name', 120, true)!, category: textField(v, 'category', 60), tracking, count: intField(v, 'count', 0, 100_000, 0)! });
		if (!r.ok) return fault(409, 'refused', r.message, r.field);
		await ctx.core.audit('api_model_changed', 'model', r.id, { ...by, fields: 1 });
		return { ...ok((await modelsOut(ctx, 'm.id = ?', [r.id], 1))[0]), status: 201 };
	},
	async updateModel({ ctx, id, body, by }) {
		const v = fields(body, ['name', 'category', 'description', 'location']);
		if (!(await modelsOut(ctx, 'm.id = ?', [id], 1)).length) return notFound('model');
		const r = await ctx.core.changeModel!(id!, {
			name: textField(v, 'name', 120), category: textField(v, 'category', 60), description: textField(v, 'description', NOTE_MAX),
			location: textField(v, 'location', 80)
		});
		if (!r.ok) return fault(409, 'refused', r.message, r.field);
		await ctx.core.audit('api_model_changed', 'model', id, { ...by, fields: Object.keys(v).length });
		return ok((await modelsOut(ctx, 'm.id = ?', [id], 1))[0]);
	},
	async addItems({ ctx, id, body, by }) {
		const v = fields(body, ['count', 'serials', 'option_id', 'codes']), serials = v.serials ?? [], codes = v.codes ?? [];
		if (!Array.isArray(serials)
			|| serials.length > 200
			|| !serials.every((x) => typeof x === 'string' && x.trim() && x.length <= 80)) throw new Bad('`serials` must be at most 200 texts of 80 characters.', 'serials');
		if (!Array.isArray(codes) || codes.length > 200 || !codes.every((x) => typeof x === 'string' && x.trim() && x.length <= 200)) throw new Bad('`codes` must be at most 200 label codes.', 'codes');
		if (v.count === undefined && !serials.length && codes.length) v.count = codes.length;
		if ((v.count === undefined) === !serials.length) throw new Bad('Give either `count` or `serials`.', 'count');
		if (!(await modelsOut(ctx, 'm.id = ?', [id], 1)).length) return notFound('model');
		const r = await ctx.core.addItems({
			modelId: id!, count: serials.length || intField(v, 'count', 1, 200, 0)!, serials: serials as string[], codes: codes as string[],
			optionId: intField(v, 'option_id', 1, 2_000_000_000, null)
		});
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_model_changed', 'model', id, { ...by, fields: r.ids.length });
		return { ...ok({ item_ids: r.ids }), status: 201 };
	},
	async setStock({ ctx, id, body, by }) {
		const v = fields(body, ['on_hand', 'in_repair', 'option_id']), onHand = intField(v, 'on_hand', 0, 100_000, null);
		if (onHand === null) throw new Bad('Say how many are `on_hand`.', 'on_hand');
		if (!(await modelsOut(ctx, 'm.id = ?', [id], 1)).length) return notFound('model');
		const r = await ctx.core.setStock!(id!, { onHand, inRepair: intField(v, 'in_repair', 0, 100_000, 0)!, optionId: intField(v, 'option_id', 1, 2_000_000_000, null) });
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_model_changed', 'model', id, { ...by, fields: 1 });
		return ok((await modelsOut(ctx, 'm.id = ?', [id], 1))[0]);
	},
	async addKit({ ctx, body, by }) {
		const v = fields(body, ['name', 'kind', 'code']), code = textField(v, 'code', 200);
		const r = await ctx.core.addKit!({ name: textField(v, 'name', 80, true)!, kind: textField(v, 'kind', 80), ...(code ? { code: normalizeScan(code) } : {}) });
		if (!r.ok) return fault(409, 'refused', r.message, r.field);
		await ctx.core.audit('api_kit_changed', 'kit', r.id, { ...by, fields: 1 });
		return { ...ok(await oneKit(ctx, r.id)), status: 201 };
	},
	async updateKit({ ctx, id, body, by }) {
		const v = fields(body, ['name', 'status', 'location']);
		if (v.status !== undefined && !(ITEM_STATUSES as readonly unknown[]).includes(v.status)) throw new Bad('`status` must be in_service, maintenance, retired or lost.', 'status');
		if (!(await oneKit(ctx, id))) return notFound('kit');
		const r = await ctx.core.changeKit!(id!, { name: textField(v, 'name', 80), status: v.status as 'lost' | undefined, location: textField(v, 'location', 80) });
		if (!r.ok) return fault(409, 'refused', r.message, r.field);
		await ctx.core.audit('api_kit_changed', 'kit', id, { ...by, fields: Object.keys(v).length });
		return ok(await oneKit(ctx, id));
	},
	async moveItems({ ctx, id, body, by }) {
		const list = fields(body, ['item_ids']).item_ids;
		if (!Array.isArray(list) || !list.length || list.length > 500 || !list.every(isId)) throw new Bad('`item_ids` must be 1 to 500 item ids.', 'item_ids');
		if (!(await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', id))) return notFound('model');
		const r = await ctx.core.moveItems!({ itemIds: list as number[], modelId: id! });
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_model_changed', 'model', id, { ...by, fields: r.moved });
		return ok({ moved: r.moved });
	},
	async putInKit({ ctx, id, body, by }) {
		const v = fields(body, ['item_id', 'move']);
		if (!isId(v.item_id)) throw new Bad('`item_id` must be the id of an item.', 'item_id');
		if (v.move !== undefined && typeof v.move !== 'boolean') throw new Bad('`move` must be true or false.', 'move');
		if (!(await oneKit(ctx, id))) return notFound('kit');
		if (!(await oneItem(ctx.db, v.item_id as number))) return notFound('item');
		const r = await ctx.core.putInKit!({ kitId: id!, itemId: v.item_id as number, move: v.move === true });
		if (!r.ok) return fault(409, 'refused', r.message, 'item_id');
		await ctx.core.audit('api_kit_changed', 'kit', id, { ...by, fields: 1 });
		return ok(await oneKit(ctx, id));
	},
	async takeOutOfKit({ ctx, id, query, by }) {
		const item = intParam(query, 'item_id');
		if (!item) throw new Bad('`item_id` must be the id of an item in the kit.', 'item_id');
		const kit = await oneKit(ctx, id);
		if (!kit) return notFound('kit');
		if (!(await ctx.db.get('SELECT 1 AS x FROM items WHERE id = ? AND kit_id = ?', item, id))) return fault(404, 'not_found', 'That item isn’t in this kit.', 'item_id');
		const r = await ctx.core.takeOutOfKit!({ kitId: id!, itemId: item });
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_kit_changed', 'kit', id, { ...by, fields: 1 });
		return ok(await oneKit(ctx, id));
	},
	async listLabelQueue({ ctx }) {
		return ok({ labels: await ctx.core.labelQueue!() });
	},
	async queueLabels({ ctx, body }) {
		const v = fields(body, ['item_ids', 'kit_ids']), ids = (k: 'item_ids' | 'kit_ids') => {
			const list = v[k] ?? [];
			if (!Array.isArray(list) || list.length > 500 || !list.every(isId)) throw new Bad(`\`${k}\` must be a list of at most 500 ids.`, k);
			return list as number[];
		};
		const items = ids('item_ids'), kits = ids('kit_ids');
		if (!items.length && !kits.length) throw new Bad('Send `item_ids`, `kit_ids` or both.', 'item_ids');
		return ok({ added: await ctx.core.queueLabels!({ items, kits }) });
	},
	async makeBlankLabels({ ctx, body }) {
		const r = await ctx.core.blankLabels!(intField(fields(body, ['count']), 'count', 1, 300, 0)!);
		return { ...ok({ codes: r.codes, made_at: r.at }), status: 201 };
	},
	async dropLabel({ ctx, query }) {
		const item = query.has('item_id') ? intParam(query, 'item_id', 1, MAX_ID) : undefined, kit = query.has('kit_id') ? intParam(query, 'kit_id', 1, MAX_ID) : undefined;
		if (!item === !kit) throw new Bad('Send `item_id` or `kit_id`, not both.', 'item_id');
		return ok({ removed: await ctx.core.dropLabels!({ items: item ? [item] : [], kits: kit ? [kit] : [] }) });
	},
	async labelsPrinted({ ctx, body }) {
		const list = fields(body, ['codes']).codes;
		if (!Array.isArray(list) || !list.length || list.length > 500 || !list.every((c) => typeof c === 'string' && c.length <= 200)) throw new Bad('`codes` must be 1 to 500 label codes.', 'codes');
		return ok({ printed: await ctx.core.labelsPrinted!(list as string[]) });
	},
	...LABEL_HANDLERS,
	async breakUpKit({ ctx, id, by }) {
		if (!(await oneKit(ctx, id))) return notFound('kit');
		const r = await ctx.core.breakUpKit!(id!);
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_kit_changed', 'kit', id, { ...by, fields: 1 });
		return ok(await oneKit(ctx, id));
	},
	listModelPictures: (c) => picturesOut(c, 'model'),
	addModelPicture: (c) => addPictureTo(c, 'model'),
	setMainModelPicture: (c) => changePictures(c, 'model', mainId(c), 'main'),
	removeModelPicture: (c) => changePictures(c, 'model', pictureId(c), 'remove'),
	listKitModelPictures: (c) => picturesOut(c, 'kit model'),
	addKitModelPicture: (c) => addPictureTo(c, 'kit model'),
	setMainKitModelPicture: (c) => changePictures(c, 'kit model', mainId(c), 'main'),
	removeKitModelPicture: (c) => changePictures(c, 'kit model', pictureId(c), 'remove'),
	addItemCode: (c) => addCodeTo(c, 'item'),
	removeItemCode: (c) => removeCodeFrom(c, 'item'),
	addKitCode: (c) => addCodeTo(c, 'kit'),
	removeKitCode: (c) => removeCodeFrom(c, 'kit'),
	async listKits({ ctx, query }) {
		const { limit, after, since } = page(query);
		const q = (query.get('q') ?? '').trim().slice(0, 80);
		const [s, sp] = sinceSql('k.updated_at', since);
		const rows = await ctx.db.all<KitRow>(
			`${KIT_SQL} WHERE k.id > ?${q ? " AND (lower(k.name) LIKE lower(?) ESCAPE '\\' OR lower(k.code) LIKE lower(?) ESCAPE '\\')" : ''}${s} ORDER BY k.id LIMIT ?`,
			after, ...(q ? [like(q), like(q)] : []), ...sp, limit + 1
		);
		const out = paged(rows, limit), codes = await codesFor(ctx.db, 'kit', out.data.map((r) => r.id));
		return ok({ ...out, data: out.data.map((r) => ({ ...r, ...codes(r.id) })) });
	},
	async getKit({ ctx, id }) {
		const k = await oneKit(ctx, id);
		return k ? ok(k) : notFound('kit');
	},
	async listKitModels({ ctx, query }) {
		const { limit, after, since } = page(query);
		const [s, sp] = sinceSql('km.updated_at', since);
		const rows = await ctx.db.all<{ id: number; name: string; kits_in_service: number; updated_at: string | null }>(
			`SELECT km.id, km.name, (SELECT count(*) FROM kits k WHERE k.kit_model_id = km.id AND k.status = 'in_service') AS kits_in_service, km.updated_at FROM kit_models km WHERE km.id > ?${s} ORDER BY km.id LIMIT ?`,
			after,
			...sp,
			limit + 1
		);
		const pics = (await ctx.core.modelPictures!({ kitModelIds: rows.map((r) => r.id) })).kitModels;
		return ok(paged(rows.map((r) => ({ ...r, picture: pictureOut(ctx.origin, pics[r.id]), kits_in_service: Number(r.kits_in_service) })), limit));
	},
	previewModelCombine: (c) => previewCombine(c, 'model'),
	combineModels: (c) => combine(c, 'model'),
	previewKitModelCombine: (c) => previewCombine(c, 'kit_model'),
	combineKitModels: (c) => combine(c, 'kit_model'),
	async getKitContents({ ctx, id }) {
		return (await isKitModel(ctx, id)) ? ok(await contentsOut(ctx, id!)) : notFound('kit model');
	},
	async setKitContents({ ctx, id, body, by }) {
		const list = fields(body, ['contents']).contents;
		if (!Array.isArray(list)) throw new Bad('`contents` must be a list.', 'contents');
		const lines = list.map((l) => {
			const v = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
			if (!isId(v.model_id) || !Number.isInteger(v.qty)) throw new Bad('Each of `contents` has a `model_id` and a `qty`, whole numbers.', 'contents');
			return { modelId: v.model_id as number, qty: v.qty as number };
		});
		if (!(await isKitModel(ctx, id))) return notFound('kit model');
		const r = await ctx.core.setKitContents!(id!, lines);
		if (!r.ok) throw new Bad(r.message, 'contents');
		if (r.changed) await ctx.core.audit('api_kit_model_changed', 'kit_model', id, by);
		return ok(await contentsOut(ctx, id!));
	},
	async availabilityByDay({ ctx, query }) {
		const { modelId, kitModelId, optionId } = gearAsked(query);
		const today = toLocalInput(ctx.now).slice(0, 10), day = query.get('from') ?? today, days = intParam(query, 'days') ?? 14;
		const from = /^\d{4}-\d\d-\d\d$/.test(day) ? parseLocal(`${day}T00:00`) : null;
		if (!from || toLocalInput(from).slice(0, 10) !== day || day < today) throw new Bad('`from` must be a day, YYYY-MM-DD, today or later.', 'from');
		if (days < 1 || days > 62) throw new Bad('`days` must be from 1 to 62.', 'days');
		const known = modelId ? await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', modelId) : await ctx.db.get('SELECT 1 AS x FROM kit_models WHERE id = ?', kitModelId);
		if (!known) return notFound(modelId ? 'model' : 'kit model');
		return ok({
			model_id: modelId, kit_model_id: kitModelId, option_id: optionId,
			days: await ctx.core.freeByDay!({ ...(modelId ? { modelId, optionId } : { kitModelId: kitModelId! }), from, days })
		});
	},
	async availability({ ctx, query }) {
		const { modelId, kitModelId, optionId } = gearAsked(query);
		const from = isoTime(query.get('from'), 'from'), to = isoTime(query.get('to'), 'to');
		if (to.getTime() <= from.getTime()) throw new Bad('`to` must be after `from`.', 'to');
		const known = modelId ? await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', modelId) : await ctx.db.get('SELECT 1 AS x FROM kit_models WHERE id = ?', kitModelId);
		if (!known) return notFound(modelId ? 'model' : 'kit model');
		const free = await ctx.core.available({ ...(modelId ? { modelId, optionId } : { kitModelId: kitModelId! }), from, to });
		return ok({ model_id: modelId, kit_model_id: kitModelId, option_id: optionId, from: from.toISOString(), to: to.toISOString(), free });
	},
	async listBookings(c) {
		const { ctx, query } = c;
		const { limit, after, since } = page(query);
		const status = oneOf(query, 'status', BOOKING_STATUSES), overdue = oneOf(query, 'overdue', ['yes']);
		const borrower = intParam(query, 'borrower_id'), model = intParam(query, 'model_id'), kitModel = intParam(query, 'kit_model_id'), item = intParam(query, 'item_id'), category = intParam(query, 'category_id'), group = groupAsked(c);
		const times = (['pickup_from', 'pickup_to', 'return_from', 'return_to'] as const).map((n) => [n, timeParam(query, n)] as const).filter((x) => x[1] !== null);
		const and: Array<[string, unknown]> = [
			['b.id > ?', after],
			...(status ? [['b.status = ?', status] as [string, unknown]] : []),
			...(borrower ? [['b.borrower_id = ?', borrower] as [string, unknown]] : []),
			...(model ? [['EXISTS (SELECT 1 FROM booking_lines x WHERE x.booking_id = b.id AND x.model_id = ?)', model] as [string, unknown]] : []),
			...(kitModel ? [['EXISTS (SELECT 1 FROM booking_lines x WHERE x.booking_id = b.id AND x.kit_model_id = ?)', kitModel] as [string, unknown]] : []),
			...(item ? [['EXISTS (SELECT 1 FROM assignments x WHERE x.booking_id = b.id AND x.item_id = ?)', item] as [string, unknown]] : []),
			...(category
				? [[`EXISTS (SELECT 1 FROM booking_lines x LEFT JOIN models m ON m.id = x.model_id LEFT JOIN kit_models km ON km.id = x.kit_model_id LEFT JOIN models mm ON mm.id = km.main_model_id
					WHERE x.booking_id = b.id AND ? IN (m.category_id, mm.category_id))`, category] as [string, unknown]]
				: []),
			...(group ? [['b.borrower_id IN (SELECT x.id FROM borrowers x WHERE x.group_name = ?)', group] as [string, unknown]] : []),
			...(overdue ? [["b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ?", ctx.now.toISOString()] as [string, unknown]] : []),
			...times.map(([n, v]): [string, unknown] => [`b.${n.startsWith('pickup') ? 'pickup_at' : 'return_at'} ${n.endsWith('from') ? '>=' : '<'} ?`, v]),
			...(since ? [['b.updated_at >= ?', since] as [string, unknown]] : [])
		];
		const f = findBooking(query.get('q') ?? '', seesPeople(c));
		return ok(paged(await bookingsOut(c, [...and.map((x) => x[0]), ...(f ? [f.sql] : [])].join(' AND '), [...and.map((x) => x[1]), ...(f?.params ?? [])], limit + 1), limit));
	},
	async listOut(c) {
		const { ctx, query } = c, now = ctx.now.getTime(), people = seesPeople(c), group = groupAsked(c), late = oneOf(query, 'overdue', ['yes']);
		const booking = intParam(query, 'booking_id'), borrower = intParam(query, 'borrower_id'), category = intParam(query, 'category_id');
		const isLate = (r: OutPiece) => !r.droppedAt && new Date(r.dueAt).getTime() < now;
		const rows = (await ctx.core.outNow!()).filter((r) =>
			(!late || isLate(r)) && (!booking || r.bookingId === booking) && (!borrower || r.borrowerId === borrower) && (!category || r.categoryId === category) && (!group || r.group === group));
		return ok({
			total: rows.length,
			out: rows.slice(0, 5000).map((r) => ({
				booking_id: r.bookingId, borrower_id: r.borrowerId, borrower: people ? r.borrower : null, group: people ? r.group : null, item_id: r.itemId, code: r.code, model_id: r.modelId, name: r.name,
				category_id: r.categoryId, category: r.category, kit: r.kit, qty: r.qty, out_at: r.outAt, return_at: r.dueAt, dropped_at: r.droppedAt, overdue: isLate(r),
				days_late: isLate(r) ? calendarDays(new Date(r.dueAt), ctx.now, ctx.zone) : 0
			}))
		});
	},
	async listShortages(c) {
		return ok({ shortages: (await c.ctx.core.shortages!()).map((x) => shortOut(x, seesPeople(c))) });
	},
	async getWaysOut(c) {
		if (!(await isBooking(c))) return notFound('booking');
		const w = await c.ctx.core.waysOut!(c.id!);
		return ok({ shortages: (w?.short ?? []).map((x) => shortOut(x, seesPeople(c))), instead: (w?.instead ?? []).map((i) => ({ name: i.what, like: i.like, next: i.next })) });
	},
	async getBooking(c) {
		const b = await oneBooking(c, c.id);
		return b ? ok(b) : notFound('booking');
	},
	async createBooking(c) {
		const { ctx, body } = c;
		const input = readNewBooking(body);
		if (!(await ctx.db.get('SELECT 1 AS x FROM borrowers WHERE id = ?', input.borrowerId))) return fault(400, 'bad_request', 'No borrower has that `borrower_id`.', 'borrower_id');
		const r = await ctx.core.createBooking({ borrowerId: input.borrowerId, pickupAt: input.pickupAt, returnAt: input.returnAt, note: input.note || undefined, lines: input.lines });
		if (!r.ok) return fault(409, 'refused', r.message || 'The booking was refused.');
		await ctx.core.audit('api_booking_created', 'booking', r.id, { ...c.by, lines: input.lines.length });
		return ok(await oneBooking(c, r.id), 201);
	},
	async updateBooking(c) {
		const { ctx, id, body } = c;
		const v = fields(body, ['return_at', 'no_end', 'note']);
		if (v.return_at === undefined && v.no_end === undefined && v.note === undefined) throw new Bad('Give `return_at`, `no_end`, `note` or more of them.', 'return_at');
		const at = v.return_at === undefined && v.no_end === undefined ? null : returnOf(v), note = v.note === undefined ? null : v.note;
		if (note !== null && typeof note !== 'string') throw new Bad('`note` must be text.', 'note');
		if (note !== null && note.trim().length > 500) throw new Bad('Keep `note` under 500 characters.', 'note');
		if (!(await isBooking(c))) return notFound('booking');
		// Both or neither: a refused time leaves the note as it was.
		if (at) {
			const r = await ctx.core.changeReturn(id!, at);
			if (!r.ok) return fault(409, 'refused', r.message);
		}
		if (note !== null) {
			const r = await ctx.core.setBookingNote!(id!, note);
			if (!r.ok) return fault(409, 'refused', r.message);
		}
		await ctx.core.audit('api_booking_changed', 'booking', id, c.by);
		return ok(await oneBooking(c, id));
	},
	async setBookingLine(c) {
		const { ctx, id, body } = c;
		const v = fields(body, ['model_id', 'kit_model_id', 'option_id', 'qty']);
		const has = (k: string) => v[k] !== undefined && v[k] !== null;
		if (has('model_id') === has('kit_model_id')) throw new Bad('Give either `model_id` or `kit_model_id`.', 'model_id');
		for (const k of ['model_id', 'kit_model_id', 'option_id']) if (has(k) && !isId(v[k])) throw new Bad(`\`${k}\` must be a whole number.`, k);
		if (has('option_id') && !has('model_id')) throw new Bad('`option_id` goes with a `model_id`.', 'option_id');
		if (!Number.isInteger(v.qty) || (v.qty as number) < 0 || (v.qty as number) > 999) throw new Bad('`qty` must be a whole number from 0 to 999.', 'qty');
		if (!(await isBooking(c))) return notFound('booking');
		const known = has('model_id') ? await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', v.model_id) : await ctx.db.get('SELECT 1 AS x FROM kit_models WHERE id = ?', v.kit_model_id);
		if (!known) return notFound(has('model_id') ? 'model' : 'kit model');
		if (has('option_id')
			&& !(await ctx.db.get('SELECT 1 AS x FROM model_options WHERE id = ? AND model_id = ?', v.option_id, v.model_id))) throw new Bad('That option isn’t one of this model’s.', 'option_id');
		const r = await ctx.core.setBookingLine(
			id!,
			has('model_id') ? { modelId: v.model_id as number, optionId: (v.option_id as number | undefined) ?? null } : { kitModelId: v.kit_model_id as number },
			v.qty as number
		);
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_booking_changed', 'booking', id, c.by);
		return ok(await oneBooking(c, id));
	},
	async checkOut(c) {
		const code = textField(fields(c.body, ['code']), 'code', 200, true)!;
		if (!(await isBooking(c))) return notFound('booking');
		const r = await c.ctx.core.scanOut!(c.id!, code);
		if (!r.ok) return scanFault(c, r);
		await c.ctx.core.audit('api_checked_out', 'booking', c.id, c.by);
		return ok({ message: r.message, booking_id: c.id, item_id: null, notes: r.notes ?? [] });
	},
	async checkIn(c) {
		const v = fields(c.body, ['code', 'booking_id', 'came_back_at', 'why']);
		const code = textField(v, 'code', 200, true)!, bookingId = intField(v, 'booking_id', 1, 2_000_000_000, undefined);
		const earlier = cameBack(v);
		if (earlier && !c.may('custody:backdate')) return noBackdate(c);
		const r = await c.ctx.core.scanIn!(code, { bookingId, earlier });
		if (!r.ok) return fault(409, 'refused', r.message);
		await c.ctx.core.audit('api_checked_in', 'booking', r.bookingId ?? null, c.by);
		return ok({ message: r.message, booking_id: r.bookingId ?? null, item_id: r.itemId ?? null, notes: r.notes ?? [] });
	},
	async cancelBooking(c) {
		const { ctx, id } = c;
		if (!(await isBooking(c))) return notFound('booking');
		const r = await ctx.core.cancelBooking(id!);
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_booking_cancelled', 'booking', id, c.by);
		return ok(await oneBooking(c, id));
	},
	async reopenBooking(c) {
		const { ctx, id } = c;
		if (!(await isBooking(c))) return notFound('booking');
		const r = await ctx.core.reopenBooking!(id!);
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_booking_reopened', 'booking', id, c.by);
		return ok(await oneBooking(c, id));
	},
	async setDroppedOff(c) {
		const { ctx, id } = c;
		if (!(await isBooking(c))) return notFound('booking');
		const v = fields(c.body, ['on']), on = v.on;
		if (typeof on !== 'boolean') throw new Bad('Send `on`: true when it was dropped off, false when it wasn’t all there.', 'on');
		const r = await ctx.core.droppedOff!(id!, on);
		if (!r.ok) return fault(409, 'refused', r.message);
		return ok(await oneBooking(c, id));
	},
	async listBorrowers({ ctx, query }) {
		const { limit, after, since } = page(query);
		const q = (query.get('q') ?? '').trim().slice(0, 80);
		const [s, sp] = sinceSql('updated_at', since);
		const rows = await ctx.db.all<{ id: number; name: string; email: string; phone: string; group: string; updated_at: string | null }>(
			`${BORROWER_SQL} WHERE id > ?${q ? ` AND (lower(name) LIKE lower(?) ESCAPE '\\' OR lower(email) LIKE lower(?) ESCAPE '\\')` : ''}${s} ORDER BY id LIMIT ?`,
			after,
			...(q ? [like(q), like(q)] : []),
			...sp,
			limit + 1
		);
		return ok(paged(rows, limit));
	},
	async getBorrower({ ctx, id }) {
		const r = await ctx.db.get(`${BORROWER_SQL} WHERE id = ?`, id);
		return r ? ok(r) : notFound('borrower');
	},
	async getBookingSteps({ ctx, id }) {
		if (!(await ctx.db.get('SELECT 1 AS x FROM borrowers WHERE id = ?', id))) return notFound('borrower');
		const steps = (await ctx.core.bookingSteps?.(id!)) ?? [];
		return ok({ ready: !steps.some((x) => !x.done && !x.for), steps });
	},
	async createBorrower({ ctx, body, by }) {
		const v = fields(body, BORROWER_FIELDS);
		const r = await ctx.core.findOrCreateBorrower({
			name: textField(v, 'name', 200, true)!, email: textField(v, 'email', 200, true)!, phone: textField(v, 'phone', 80),
			group: textField(v, 'group', 200)
		});
		if (!r.ok) return fault(400, 'bad_request', aboutThem(r.message), r.field);
		if (!r.created) return fault(409, 'exists', `Someone with that email is already on file: borrower ${r.id}. Nothing was changed.`, 'email');
		await ctx.core.audit('api_borrower_added', 'borrower', r.id, by);
		return ok(await ctx.db.get(`${BORROWER_SQL} WHERE id = ?`, r.id), 201);
	},
	async updateBorrower({ ctx, id, body, by }) {
		const v = fields(body, BORROWER_FIELDS);
		if (await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ? AND forgotten_at IS NOT NULL`, id)) return fault(
			409, 'refused', 'Their details were taken off for good. Add them again if they are back.'
		);
		const r = await ctx.core.updateBorrower(id!, { name: textField(v, 'name', 200), email: textField(v, 'email', 200), phone: textField(v, 'phone', 80), group: textField(v, 'group', 200) });
		if (!r.ok) return r.field === 'id' ? notFound('borrower') : fault(400, 'bad_request', aboutThem(r.message), r.field);
		await ctx.core.audit('api_borrower_changed', 'borrower', id, { ...by, fields: r.changed.length });
		return ok(await ctx.db.get(`${BORROWER_SQL} WHERE id = ?`, id));
	},
	async removeBorrowerDetails({ ctx, id, by }) {
		if (!(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, id))) return notFound('borrower');
		const r = await ctx.core.removeDetails!(id!);
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_borrower_details_removed', 'borrower', id, by);
		return ok(await ctx.db.get(`${BORROWER_SQL} WHERE id = ?`, id));
	},
	async getMe({ ctx, key }) {
		return ok({ key: key ? { name: key.name, scopes: key.scopes } : null, person: ctx.person ? personOut(ctx.person) : null, program: await wordsNow(ctx), now: ctx.now.toISOString() });
	},
	async getHome({ ctx }) {
		const h = await homeHere(ctx);
		return h.home ? ok(homeOut(await h.home.now())) : h.no;
	},
	async listHomeWidgets({ ctx }) {
		const h = await homeHere(ctx);
		if (!h.home) return h.no;
		const o = await h.home.offered();
		return ok({
			widgets: o.widgets.map((w) => ({ key: w.key, title: w.title, about: w.about, group: w.group, icon: w.icon, sizes: w.sizes, choices: w.choices ?? [] })),
			pages: o.pages.map(shortcutOut)
		});
	},
	async getHomeWidget({ ctx, query }) {
		const key = query.get('key') ?? '', size = oneOf(query, 'size', ['sixth', 'quarter', 'third', 'half', 'full']);
		if (!key || key.length > 100) throw new Bad('`key` must be a widget’s key.', 'key');
		const h = await homeHere(ctx);
		if (!h.home) return h.no;
		const w = await h.home.widget(key, { size, choice: query.get('choice') });
		return w ? ok({ key, title: w.title, body: w.body, failed: w.failed }) : fault(404, 'not_found', 'No widget you may have has that key.', 'key');
	},
	async arrangeHome({ ctx, body }) {
		const v = fields(body, ['do', 'id', 'key', 'size', 'choice', 'text', 'before', 'href']);
		for (const [k, x] of Object.entries(v)) if (typeof x !== 'string' || x.length > 1200) throw new Bad(`\`${k}\` must be text, up to 1,200 characters.`, k);
		if (!(HOME_STEPS as readonly unknown[]).includes(v.do)) throw new Bad(`\`do\` must be one of: ${HOME_STEPS.join(', ')}.`, 'do');
		const h = await homeHere(ctx);
		if (!h.home) return h.no;
		const r = await h.home.arrange(v as Record<string, string>);
		return r.ok ? ok(homeOut(await h.home.now())) : fault(409, 'refused', r.message);
	},
	async getSetup({ ctx, query }) {
		const plugin = (query.get('plugin') ?? '').trim().slice(0, 60);
		const now = await ctx.core.setupNow!(plugin || undefined);
		return plugin && !now.plugins.length ? notFound('plugin') : ok(now);
	},
	async getSetupQuestions({ ctx }) {
		return ok({ questions: ctx.core.setupQuestions!() });
	},
	async suggestSetup({ ctx, body, by, key }) {
		const v = fields(body, ['summary', 'answers', 'changes']);
		const r = await ctx.core.proposeSetup!({
			source: key ? `${key.name} (API key)` : `${ctx.person!.name} (from an app)`, summary: textField(v, 'summary', 1000),
			answers: readAnswers(v.answers), changes: readChanges(v.changes)
		});
		if (!r.ok) return fault(409, 'refused', r.message);
		await ctx.core.audit('api_setup_suggested', 'setup_proposal', r.id, by);
		return ok(suggestionOut(ctx.origin, (await ctx.core.setupProposal!(r.id))!), 201);
	},
	async getSetupSuggestion({ ctx, id }) {
		const p = await ctx.core.setupProposal!(id!);
		return p ? ok(suggestionOut(ctx.origin, p)) : notFound('suggestion');
	}
};

const BORROWER_FIELDS = ['name', 'email', 'phone', 'group'] as const;
/** The core's refusals speak to the person filling in a form; here it is someone else's name. */
const aboutThem = (m: string) => m.replace('Enter your ', 'Give their ');

const suggestionOut = (origin: string, p: SetupProposal) => ({
	id: p.id, status: p.status, url: `${origin}/admin/settings/guide#suggestion-${p.id}`, summary: p.summary,
	changes: p.status === 'open' ? p.changes.map((c) => ({ what: c.change.kind === 'install' ? `Install ${c.label}` : c.label, from: c.from, to: c.to })) : [],
	result: p.result, created_at: p.created_at, decided_at: p.decided_at
});

/** The guide's answers: a value, or a list of values, by question id. */
function readAnswers(v: unknown): Record<string, string | string[]> | undefined {
	if (v === undefined) return undefined;
	const good = (x: unknown) => typeof x === 'string' || (Array.isArray(x) && x.length <= 20 && x.every((y) => typeof y === 'string'));
	if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.values(v).every(good)) throw new Bad(
		'`answers` must be an object: each question’s id, and the answer’s value or a list of values.', 'answers'
	);
	return v as Record<string, string | string[]>;
}

/** A list of changes, each with just what its kind takes. Whether each can be made is the core's to say. */
function readChanges(v: unknown): SetupChange[] | undefined {
	if (v === undefined) return undefined;
	if (!Array.isArray(v) || v.length > 60) throw new Bad('`changes` must be a list of up to 60 changes.', 'changes');
	return v.map((x: unknown, i) => {
		const c = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
		const at = `changes[${i}]`;
		const word = (k: string) => {
			if (typeof c[k] !== 'string' || !(c[k] as string).trim()) throw new Bad(`Change ${i + 1}: give \`${k}\` as text.`, at);
			return (c[k] as string).trim();
		};
		if (c.kind === 'install') return { kind: 'install', plugin: word('plugin') };
		if (c.kind === 'word') return { kind: 'word', word: word('word'), value: word('value') };
		if (c.kind === 'program') return { kind: 'program', key: word('key') as 'name', value: word('value') };
		if (c.kind === 'setting') {
			if (!['string', 'number', 'boolean'].includes(typeof c.value)) throw new Bad(`Change ${i + 1}: give \`value\` as text, a number, or true or false.`, at);
			return { kind: 'setting', plugin: word('plugin'), key: word('key'), value: c.value as string };
		}
		throw new Bad(`Change ${i + 1}: \`kind\` must be install, setting, word or program.`, at);
	});
}

/** Run a handler, turning a mistake in the request into a 400 in words. */
export const run = (h: Handler, c: Call): Promise<Answer> => answered(() => h(c));
