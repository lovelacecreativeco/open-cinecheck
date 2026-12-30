// Shift notes: what the next person at the counter needs to know, written once and seen until it is over. A note goes away
// by itself at the time its writer chose, or stays until somebody ticks it done; it can be about a booking, and then
// that booking's page says it too. Nothing here changes a booking or gear: it is words between staff.
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { ApiCall, ApiRoute, ApiScope, HookContext, PageContext, Plugin, PluginDb, RowAction } from '../../lib/plugin-api.ts';
import { Bad, fault, fields, intField, notFound, nullable, ok, S, listOf, shape, textField } from '../../lib/api-kit.ts';
import { day, dayAt, inSiteWords, kept, mig, refuse, str, when } from '../kit.ts';
import { homeWidgets } from './home.ts';

export const ID = 'shift-notes';
const N = 'p_shift_notes_notes', SEEN = 'p_shift_notes_seen';
/** The longest note, and how many may be up at once: past that nobody reads them. */
export const LONGEST = 500, MOST = 50;
/** Days an ended note is kept. */
const KEEP = 90;

/** How long a note stays up. `done`: until somebody ticks it. */
export const UNTIL = { today: 'The end of today', tomorrow: 'The end of tomorrow', week: 'A week from now', done: 'Someone ticks it done' } as const;
export type Until = keyof typeof UNTIL;
/** When a note written now ends, or null for one that waits to be ticked. Pure. */
export function endsAt(until: Until, now: Date, zone: string): string | null {
	return until === 'done' ? null : dayAt(now, until === 'today' ? 1 : until === 'tomorrow' ? 2 : 8, 0, 0, zone).toISOString();
}

/** Until when, in words: the last day it is up. A note ends as that day does. */
const lastDay = (until: string, zone: string) => `The end of ${day(new Date(new Date(until).getTime() - 1), zone)}`;

interface Note {
	id: number; body: string; booking_id: number | null; until_at: string | null; created_at: string; created_by: number | null;
	writer: string | null; done_at: string | null; done_by: number | null; doer: string | null
}
const SELECT = `SELECT n.*, w.name AS writer, d.name AS doer FROM ${N} n LEFT JOIN staff w ON w.id = n.created_by LEFT JOIN staff d ON d.id = n.done_by`;
/** Up now: not ticked, not taken down, its time not over. */
const UP = 'n.done_at IS NULL AND (n.until_at IS NULL OR n.until_at > ?)';
const upNow = (db: PluginDb, now: Date) => db.all<Note>(`${SELECT} WHERE ${UP} ORDER BY n.until_at IS NOT NULL, n.id DESC`, now.toISOString());
const noteOf = (db: PluginDb, id: number) => db.get<Note>(`${SELECT} WHERE n.id = ?`, id);

/**
 * Writes a note, by the same rules for the page and the API.
 * @param i.until How long it stays up.
 * @param i.bookingId The booking it is about, if any.
 * @returns The note's id, or what is wrong and with which part of it.
 */
export async function addNote(
	ctx: Ctx, i: { body: string; until: Until; bookingId: number | null }, by: Record<string, number | boolean> = {}
): Promise<{ ok: true; id: number } | { ok: false; field: 'text' | 'booking_id'; message: string }> {
	if (!i.body) return { ok: false, field: 'text', message: 'Write what the next person needs to know.' };
	if (i.body.length > LONGEST) return { ok: false, field: 'text', message: `Keep it under ${LONGEST} characters: a note is read standing up.` };
	if (i.bookingId !== null && !(await ctx.core.booking(i.bookingId))) return { ok: false, field: 'booking_id', message: 'No booking has that number.' };
	const up = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${N} n WHERE ${UP}`, ctx.now.toISOString()))!.n);
	if (up >= MOST) return { ok: false, field: 'text', message: `${MOST} notes are up already, the most there can be. Tick or take down some first.` };
	const r = await ctx.db.run(
		`INSERT INTO ${N} (body, booking_id, until_at, created_at, created_by) VALUES (?, ?, ?, ?, ?)`, i.body, i.bookingId,
		endsAt(i.until, ctx.now, ctx.zone), ctx.now.toISOString(), ctx.staffId
	);
	const id = Number(r.lastInsertRowid);
	await ctx.core.audit('shift_note_added', 'shift_note', id, { ...(i.bookingId ? { booking: i.bookingId } : {}), ...by });
	return { ok: true, id };
}
/** Ticks a note done. False when it was over already. */
async function finish(ctx: Ctx, id: number, by: Record<string, number | boolean> = {}): Promise<boolean> {
	const r = await ctx.db.run(`UPDATE ${N} AS n SET done_at = ?, done_by = ? WHERE n.id = ? AND ${UP}`, ctx.now.toISOString(), ctx.staffId, id, ctx.now.toISOString());
	if (r.changes) await ctx.core.audit('shift_note_done', 'shift_note', id, by);
	return r.changes > 0;
}
/** Why this person may not end it, or null: somebody else's note that ends by itself is theirs, or an administrator's, to
 *  take down. A key may, by its scope. */
async function notYours(ctx: Ctx, n: Note): Promise<string | null> {
	if (!n.until_at || ctx.staffId === null || n.created_by === ctx.staffId) return null;
	return (await ctx.core.staff()).some((s) => s.id === ctx.staffId && s.role === 'admin') ? null : 'Only whoever wrote it, or an administrator, takes it down.';
}
/** Marks a note read by whoever is signed in. */
const read = async (ctx: Ctx, id: number) => {
	await ctx.db.run(`INSERT INTO ${SEEN} (note_id, staff_id, at) VALUES (?, ?, ?) ON CONFLICT (note_id, staff_id) DO NOTHING`, id, ctx.staffId, ctx.now.toISOString());
};
/** Notes this person hasn't read or written, and everything still to do. */
const left = async (ctx: Pick<HookContext, 'db' | 'now'>, staffId: number | null) =>
	Number((await ctx.db.get<{ n: number }>(
		`SELECT count(*) AS n FROM ${N} n WHERE ${UP} AND (n.until_at IS NULL OR (coalesce(n.created_by, 0) <> ? AND NOT EXISTS (SELECT 1 FROM ${SEEN} s WHERE s.note_id = n.id AND s.staff_id = ?)))`,
		ctx.now.toISOString(), staffId ?? 0, staffId ?? 0
	))!.n);
const readers = async (db: PluginDb, ids: number[]) => {
	const by = new Map<number, Array<{ id: number; name: string }>>();
	if (ids.length) for (const r of await db.all<{ note_id: number; id: number; name: string }>(
		`SELECT s.note_id, st.id, st.name FROM ${SEEN} s JOIN staff st ON st.id = s.staff_id WHERE s.note_id IN (${ids.map(() => '?').join(', ')}) ORDER BY s.at`,
		...ids
	)) by.set(Number(r.note_id), [...(by.get(Number(r.note_id)) ?? []), { id: Number(r.id), name: r.name }]);
	return by;
};
const HREF = `/p/${ID}` as const;

const apiScopes: ApiScope[] = [
	{ key: 'shift-notes:read', label: 'Read shift notes', hint: 'What staff leave for the next person, from Shift notes.', permission: `${ID}.use` },
	{ key: 'shift-notes:write', label: 'Write shift notes', hint: 'Leave a note, tick one done, take one down.', permission: `${ID}.use` }
];
const apiSchemas = {
	ShiftNote: {
		type: 'object',
		properties: {
			id: S.id, text: S.str, booking_id: nullable(S.id), until: {
				...nullable(S.time), description: 'When it goes away by itself; null for one that waits to be ticked done.'
			}, created_at: S.time, by: { type: 'string', description: 'Who wrote it; empty for a key.' },
			done_at: nullable(S.time), read_by: listOf(S.str)
		}
	},
	NewShiftNote: {
		type: 'object', required: ['text'],
		properties: {
			text: { type: 'string', maxLength: LONGEST },
			until: { type: 'string', enum: Object.keys(UNTIL), description: 'How long it stays up; `today` when left out. `done`: until somebody ticks it.' },
			booking_id: { type: 'integer', description: 'The booking it is about.' }
		}
	},
	ShiftNotes: { type: 'object', properties: { data: listOf(shape('ShiftNote')) } }
};
const shown = async (db: PluginDb, notes: Note[]) => {
	const by = await readers(db, notes.map((n) => Number(n.id)));
	return notes.map((n) =>
		({
			id: Number(n.id), text: n.body, booking_id: n.booking_id === null ? null : Number(n.booking_id), until: n.until_at,
			created_at: n.created_at, by: n.writer ?? '', done_at: n.done_at, read_by: (by.get(Number(n.id)) ?? []).map((r) => r.name)
		}));
};
const one = async (ctx: HookContext, id: number, status = 200) => ok((await shown(ctx.db, [(await noteOf(ctx.db, id))!]))[0], status);
const over = () => fault(409, 'refused', 'That note is over already.');
const apiRoutes: ApiRoute[] = [
	{
		op: 'listShiftNotes', method: 'GET', path: '/shift-notes', scope: 'shift-notes:read', permission: `${ID}.use`, summary: 'The notes that are up now', description: 'From the Shift notes plugin (404 while it isn’t installed). What is still to do comes first, then the newest.', ok: { status: 200, schema: 'ShiftNotes' },
		run: async (ctx) => ok({ data: await shown(ctx.db, await upNow(ctx.db, ctx.now)) })
	},
	{
		op: 'addShiftNote', method: 'POST', path: '/shift-notes', scope: 'shift-notes:write', permission: `${ID}.use`, writes: true, summary: 'Leave a note for the next person', body: 'NewShiftNote', ok: { status: 201, schema: 'ShiftNote' },
		async run(ctx, { body, by }: ApiCall) {
			const v = fields(body, ['text', 'until', 'booking_id']), until = v.until ?? 'today';
			if (typeof until !== 'string' || !Object.hasOwn(UNTIL, until)) throw new Bad(`\`until\` is one of ${Object.keys(UNTIL).join(', ')}.`, 'until');
			const r = await addNote(ctx, { body: textField(v, 'text', LONGEST, true)!, until: until as Until, bookingId: intField(v, 'booking_id', 1, 2_000_000_000, null) }, by);
			return r.ok ? one(ctx, r.id, 201) : fault(422, 'invalid', r.message, r.field);
		}
	},
	{
		op: 'finishShiftNote', method: 'POST', path: '/shift-notes/{id}/done', scope: 'shift-notes:write', permission: `${ID}.use`, writes: true, undoes: true, summary: 'Tick a note done', description: 'It goes from everyone’s list.', idOf: 'The note.', ok: { status: 200, schema: 'ShiftNote' },
		async run(ctx, { id, by }) {
			const n = await noteOf(ctx.db, id ?? 0), no = n && (await notYours(ctx, n));
			if (!n) return notFound('shift note');
			if (no) return fault(409, 'refused', no);
			return (await finish(ctx, id!, by)) ? one(ctx, id!) : over();
		}
	},
	{
		op: 'readShiftNote', method: 'POST', path: '/shift-notes/{id}/read', scope: 'shift-notes:write', permission: `${ID}.use`, writes: true, summary: 'Say you have read a note', description: 'For a person signed in from an app: it leaves their own list only. A key is nobody, so it is refused.', idOf: 'The note.', ok: { status: 200, schema: 'ShiftNote' },
		async run(ctx, { id }) {
			if (!(await noteOf(ctx.db, id ?? 0))) return notFound('shift note');
			if (ctx.staffId === null) return fault(409, 'refused', 'Only a person can have read a note.');
			await read(ctx, id!);
			return one(ctx, id!);
		}
	}
];

export const shiftNotes: Plugin = {
	id: ID,
	name: 'Shift notes',
	description: 'Short notes for the next person at the counter, on Home until they are read or done.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	icon: 'chat',
	adds: ['Notes that go away by themselves, or stay until somebody ticks them done', 'Unread ones counted on Home, with who has read each', 'A note about a booking shows on that booking’s page'],
	migrations: [mig('001_notes', `CREATE TABLE ${N} (
		id INTEGER PRIMARY KEY, body TEXT NOT NULL, booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL, until_at TEXT,
		created_at TEXT NOT NULL, created_by INTEGER, done_at TEXT, done_by INTEGER
	);
	CREATE TABLE ${SEEN} (note_id INTEGER NOT NULL REFERENCES ${N}(id) ON DELETE CASCADE, staff_id INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (note_id, staff_id))`)],
	events: [
		{ type: `${ID}.added`, label: 'A shift note was left', actions: ['shift_note_added'] },
		{ type: `${ID}.done`, label: 'A shift note was ticked done', actions: ['shift_note_done'] }
	],
	apiScopes,
	apiSchemas,
	apiRoutes,
	menu: [{ label: 'Shift notes', href: HREF, group: 'communication', icon: 'chat' }],
	homeWidgets,
	hooks: {
		async waiting(ctx) {
			const n = await left(ctx, ctx.staffId);
			return n ? { count: n, label: n === 1 ? 'shift note for you' : 'shift notes for you', href: HREF } : null;
		},
		async bookingNotices(ctx, e) {
			return (await ctx.db.all<Note>(`${SELECT} WHERE ${UP} AND n.booking_id = ? ORDER BY n.id`, ctx.now.toISOString(), e.bookingId)).map((n) =>
				({ tone: 'info' as const, title: `Shift note from ${n.writer ?? 'an app'}`, text: n.body, action: { label: 'Open shift notes', href: HREF } }));
		},
		bookingLinks: (_ctx, e) => (e.status === 'reserved' || e.status === 'out' ? [{ label: 'Leave a shift note', href: `${HREF}?booking=${e.bookingId}` }] : []),
		async tick(ctx) {
			await ctx.db.run(`DELETE FROM ${N} WHERE coalesce(done_at, until_at) < ?`, new Date(ctx.now.getTime() - KEEP * 86400_000).toISOString());
		}
	},
	pages: inSiteWords({
		'': {
			async load(ctx: PageContext) {
				const up = await upNow(ctx.db, ctx.now), by = await readers(ctx.db, up.map((n) => Number(n.id)));
				const booking = /^\d{1,9}$/.test(ctx.url.searchParams.get('booking') ?? '') ? ctx.url.searchParams.get('booking')! : '';
				const about = (n: Note) => (n.booking_id ? { text: n.body, note: `About #${n.booking_id}`, href: `/bookings/${n.booking_id}` } : n.body);
				const ended = await ctx.db.all<Note>(`${SELECT} WHERE NOT (${UP}) ORDER BY coalesce(n.done_at, n.until_at) DESC LIMIT 50`, ctx.now.toISOString());
				return {
					title: 'Shift notes',
					intro: 'What the next person at the counter needs to know. It shows on Home until it is read, done or over.',
					blocks: [
						{
							type: 'table', caption: 'Up now', columns: ['Note', 'From', 'Up until', 'Read by'], first: true, empty: 'Nothing for the next person.',
							rows: up.map((n) => {
								const seen = by.get(Number(n.id)) ?? [], mine = n.created_by === ctx.staffId, id = Number(n.id);
								const actions: RowAction[] = [];
								if (!n.until_at) actions.push({ label: 'Done', action: 'done', values: { id }, name: `Done: ${n.body.slice(0, 60)}` });
								if (n.until_at && !mine && !seen.some((s) => s.id === ctx.staffId)) actions.push({ label: 'Got it', action: 'read', values: { id }, name: `Got it: ${n.body.slice(0, 60)}` });
								if (n.until_at && (mine || ctx.staffRole === 'admin')) actions.push({ label: 'Take it down', action: 'done', values: { id }, name: `Take it down: ${n.body.slice(0, 60)}` });
								return {
									cells: [
										about(n), { text: n.writer ?? 'An app', note: when(n.created_at, ctx.zone) },
										n.until_at ? lastDay(n.until_at, ctx.zone) : 'Someone ticks it done',
										n.until_at ? seen.map((s) => s.name).join(', ') || 'Nobody yet' : ''
									],
									actions
								};
							})
						},
						{
							type: 'form', title: 'Leave a note', action: 'add', submit: 'Leave the note',
							fields: [
								{ name: 'text', label: 'What they need to know', type: 'textarea', required: true, hint: 'Everyone on staff reads it. Leave out anything private about a person.' },
								{ name: 'until', label: 'It stays up until', type: 'select', required: true, value: 'today', options: Object.entries(UNTIL).map(([value, label]) => ({ value, label })) },
								{ name: 'booking', label: 'About booking number', type: 'text', max: 12, value: booking, hint: 'It shows on that booking’s page too.' }
							]
						},
						...(ended.length
							? [{
								type: 'fold' as const, title: 'Earlier notes', note: `Kept ${KEEP} days`,
								blocks: [{
									type: 'table' as const, caption: 'Earlier notes', columns: ['Note', 'From', 'How it ended'],
									rows: ended.map((n) =>
										({ cells: [
											about(n), { text: n.writer ?? 'An app', note: when(n.created_at, ctx.zone) },
											n.done_at
												? { text: `${n.until_at ? 'Taken down' : 'Done'} by ${n.doer ?? 'an app'}`, note: when(n.done_at, ctx.zone) }
												: { text: 'Its time was over', note: lastDay(n.until_at!, ctx.zone) }
										] }))
								}]
							}]
							: [])
					]
				};
			},
			actions: {
				async add(ctx) {
					const values = kept(ctx.form, ['text', 'until', 'booking']), typed = str(ctx.form, 'booking', 12).replace(/^#/, '');
					const until = str(ctx.form, 'until'), body = str(ctx.form, 'text', LONGEST + 1);
					if (!Object.hasOwn(UNTIL, until)) return refuse('Choose how long it stays up.', 'until', values);
					if (typed && !/^\d{1,9}$/.test(typed)) return refuse('Type the booking’s number, like 12.', 'booking', values);
					const r = await addNote(ctx, { body, until: until as Until, bookingId: typed ? Number(typed) : null });
					return r.ok ? { ok: true, message: 'It is up. Whoever is next sees it on Home.' } : refuse(r.message, r.field === 'text' ? 'text' : 'booking', values);
				},
				async read(ctx) {
					const n = await noteOf(ctx.db, Number(ctx.form.get('id')) || 0);
					if (!n) return { ok: false, message: 'That note is gone.' };
					await read(ctx, Number(n.id));
					return { ok: true, message: 'Read. It is off your list.' };
				},
				async done(ctx) {
					const n = await noteOf(ctx.db, Number(ctx.form.get('id')) || 0);
					if (!n) return { ok: false, message: 'That note is gone.' };
					const no = await notYours(ctx, n);
					if (no) return { ok: false, message: no };
					return (await finish(ctx, Number(n.id))) ? { ok: true, message: n.until_at ? 'Taken down.' : 'Done. It is off everyone’s list.' } : { ok: false, message: 'That note is over already.' };
				}
			}
		}
	})
};
