// Room bookings: rooms, requests for a time, approved or turned down by an administrator. Two approved bookings
// never share a room at the same time: every approval checks for a clash inside one write transaction.
import type { Block, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { span, parseDay, lw, borrowerField, cap, intOf, kept, mig, parseWall, refuse, str, toWall, when, dayAt, keptBy } from '../kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { roomEmails, tell } from './told.ts';
import { dimensions, figures, reports } from './figures.ts';

const R = 'p_rooms_rooms';
const Q = 'p_rooms_requests';

interface Req {
	id: number; room_id: number; room: string; borrower_id: number | null; who: string; purpose: string; start_at: string; end_at: string;
	status: string; created_by: number | null; note: string
}

/** An approved booking of that room overlapping [start, end), other than `except`. Run it inside the transaction. */
export async function clashOf(ctx: Pick<PageContext, 'db'>, roomId: number, start: string, end: string, except = 0) {
	return await ctx.db.get<{ id: number; who: string; start_at: string; end_at: string }>(
		`SELECT id, who, start_at, end_at FROM ${Q} WHERE room_id = ? AND status = 'approved' AND id <> ? AND start_at < ? AND end_at > ? ORDER BY start_at LIMIT 1`,
		roomId, except, end, start
	);
}

/** Rename a room (and change its notes when given). Refused when empty or another room has that name. */
export async function renameRoom(ctx: Pick<PageContext, 'db'> & Partial<Pick<PageContext, 'core'>>, id: number, name: string, notes = '', clearNotes = false): Promise<Record<string, unknown>> {
	const values = { id: String(id), name, notes };
	const room = await ctx.db.get<{ name: string }>(`SELECT name FROM ${R} WHERE id = ?`, id);
	if (!room) return refuse('Choose a room.', 'id', values);
	if (!name.trim()) return refuse('Give it a new name.', 'name', values);
	if (await ctx.db.get(`SELECT 1 AS x FROM ${R} WHERE lower(name) = lower(?) AND id <> ?`, name.trim(), id)) return refuse('There’s already a room with that name.', 'name', values);
	if (notes.trim() || clearNotes) await ctx.db.run(`UPDATE ${R} SET name = ?, notes = ? WHERE id = ?`, name.trim(), clearNotes ? '' : notes.trim(), id);
	else await ctx.db.run(`UPDATE ${R} SET name = ? WHERE id = ?`, name.trim(), id);
	await ctx.core?.audit('room_changed', 'room', id, {});
	return { ok: true, message: room.name === name.trim() ? `Saved ${room.name}.` : `Renamed ${room.name} to ${name.trim()}.` };
}

/** Approve a waiting request, unless it clashes with an approved one. Checked and written in one transaction. */
export async function approveRequest(ctx: Pick<PageContext, 'db' | 'core' | 'staffId' | 'zone' | 'now'>, id: number): Promise<{ ok: boolean; message: string }> {
	return await ctx.core.transaction(async () => {
		const r = await ctx.db.get<Req & { active: number }>(`SELECT q.*, r.name AS room, r.active FROM ${Q} q JOIN ${R} r ON r.id = q.room_id WHERE q.id = ?`, id);
		if (!r || r.status !== 'pending') return { ok: false, message: 'That request isn’t waiting any more.' };
		if (!r.active) return { ok: false, message: `${r.room} is out of use now. Turn this request down, or put the room back in use first.` };
		if (r.created_by !== null && r.created_by === ctx.staffId) return { ok: false, message: 'Someone else has to approve a request you made.' };
		const c = await clashOf(ctx, r.room_id, r.start_at, r.end_at, r.id);
		if (c) return {
			ok: false,
			message: `${r.room} is already booked then, for ${c.who} (${when(c.start_at, ctx.zone)} to ${when(c.end_at, ctx.zone)}). Turn this one down or ask them to choose another time.`
		};
		await ctx.db.run(`UPDATE ${Q} SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'`, ctx.staffId, ctx.now.toISOString(), id);
		await ctx.core.audit('room_approved', 'room_booking', id, { room: r.room_id });
		await tell(ctx, id, 'approved');
		return { ok: true, message: `Approved: ${r.room}, ${when(r.start_at, ctx.zone)}, for ${r.who}.` };
	});
}

/** A new request. An administrator's own is approved at once (no one else needs to); anyone else's waits. */
export async function requestRoom(
	ctx: Pick<PageContext, 'db' | 'core' | 'staffId' | 'staffRole' | 'zone' | 'now'>,
	input: { roomId: number; borrowerId: number | null; who: string; purpose: string; start: Date; end: Date }
): Promise<{ ok: true; id: number; status: string; message: string } | { ok: false; message: string; field?: string }> {
	if (!(input.end > input.start)) return { ok: false, message: 'The end must be after the start.', field: 'end' };
	if (input.end.getTime() - input.start.getTime() > 14 * 86_400_000) return { ok: false, message: 'A room booking can run at most 14 days.', field: 'end' };
	if (input.end <= ctx.now) return { ok: false, message: 'That time has already passed.', field: 'end' };
	if (input.start.getTime() - ctx.now.getTime() > 2 * 366 * 86_400_000) return { ok: false, message: 'A room can be booked at most two years ahead. Check the year.', field: 'start' };
	return await ctx.core.transaction(async () => {
		const room = await ctx.db.get<{ id: number; name: string; active: number }>(`SELECT id, name, active FROM ${R} WHERE id = ?`, input.roomId);
		if (!room || !room.active) return { ok: false as const, message: 'Choose a room from the list.', field: 'room' };
		const s = input.start.toISOString(), e = input.end.toISOString();
		const c = await clashOf(ctx, room.id, s, e);
		if (c) return { ok: false as const, message: `${room.name} is already booked from ${when(c.start_at, ctx.zone)} to ${when(c.end_at, ctx.zone)}. Choose another time or room.`, field: 'start' };
		const status = ctx.staffRole === 'admin' ? 'approved' : 'pending';
		const r = await ctx.db.run(
			`INSERT INTO ${Q} (room_id, borrower_id, who, purpose, start_at, end_at, status, created_by, created_at, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			room.id, input.borrowerId, input.who, input.purpose, s, e, status, ctx.staffId, ctx.now.toISOString(), status === 'approved' ? ctx.staffId : null, status === 'approved'
				? ctx.now.toISOString()
				: null
		);
		await ctx.core.audit('room_asked', 'room_booking', Number(r.lastInsertRowid), { room: room.id });
		if (status === 'pending') await tell(ctx, Number(r.lastInsertRowid), 'asked');
		else await ctx.core.audit('room_approved', 'room_booking', Number(r.lastInsertRowid), { room: room.id });
		if (status === 'approved' && input.borrowerId) await tell(ctx, Number(r.lastInsertRowid), 'approved');
		return {
			ok: true as const, id: r.lastInsertRowid, status,
			message: status === 'approved' ? `Booked: ${room.name}, ${when(s, ctx.zone)}.` : `Requested: ${room.name}, ${when(s, ctx.zone)}. An administrator approves it.`
		};
	});
}

const statusCell = (s: string) =>
	({
		text: s === 'pending' ? 'Waiting' : s === 'approved' ? 'Approved' : s === 'denied' ? 'Turned down' : 'Cancelled',
		tone: s === 'approved' ? ('ok' as const) : s === 'pending' ? ('warn' as const) : ('info' as const)
	});

/** What this program calls a bookable space (its own setting, never the program's equipment-room name). */
const space = (ctx: { settings: Record<string, unknown> }) => String(ctx.settings.word ?? '').trim().toLowerCase().slice(0, 30) || 'room';

export const rooms: Plugin = withPageApi({
	id: 'rooms',
	name: 'Room bookings',
	description: 'Book rooms and stages for a time. Staff request, an administrator approves, and two approved times never overlap.',
	version: 1,
	category: 'Spaces',
	bestFor: ['education', 'high-school', 'higher-ed'],
	icon: 'door',
	adds: [
		'A Rooms page: every approved time and request from now on', 'Approve or turn down requests (administrators)',
		'A list of rooms to manage', 'Emails about each request and its answer, each off until you turn it on',
		'Booked rooms on the Calendar and its feed, while Calendar is installed'
	],
	events: [
		{ type: 'asked', label: 'A room is asked for (Room bookings plugin)', actions: ['room_asked'], about: 'room_booking' },
		{ type: 'approved', label: 'A room booking is approved (Room bookings plugin)', actions: ['room_approved'], about: 'room_booking' },
		{ type: 'denied', label: 'A room booking is turned down (Room bookings plugin)', actions: ['room_denied'], about: 'room_booking' },
		{ type: 'cancelled', label: 'A room booking is cancelled (Room bookings plugin)', actions: ['room_cancelled'], about: 'room_booking' },
		{ type: 'room_added', label: 'A room is added (Room bookings plugin)', actions: ['room_added'], about: 'room' },
		{ type: 'room_changed', label: 'A room’s name or notes change (Room bookings plugin)', actions: ['room_changed'], about: 'room' },
		{ type: 'room_out_of_use', label: 'A room is taken out of use (Room bookings plugin)', actions: ['room_out_of_use'], about: 'room' },
		{ type: 'room_in_use', label: 'A room is put back in use (Room bookings plugin)', actions: ['room_in_use'], about: 'room' },
		{ type: 'room_deleted', label: 'A room is deleted (Room bookings plugin)', actions: ['room_deleted'] }
	],
	migrations: [
		mig('001_rooms', `CREATE TABLE ${R} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE ${Q} (id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES ${R}(id), borrower_id INTEGER REFERENCES borrowers(id), who TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '', start_at TEXT NOT NULL, end_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'cancelled')), note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at TEXT NOT NULL, decided_by INTEGER, decided_at TEXT, CHECK (end_at > start_at));
CREATE INDEX ${Q}_room ON ${Q}(room_id, status, start_at)`)
	],
	autoEmails: roomEmails,
	settings: [{ key: 'word', label: 'What you call them', type: 'text', default: 'room', hint: 'One word, like room, studio or stage.' }],
	menu: [{ label: 'Rooms', href: '/p/rooms', group: 'spaces', icon: 'calendar', sub: [{ label: 'Manage rooms', href: '/p/rooms/manage' }] }],
	pages: {
		'': {
			adminActions: ['approve', 'deny'],
			async load(ctx) {
				const word = cap(space(ctx), 'Room');
				const list = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${R} WHERE active = 1 ORDER BY lower(name)`);
				const from = new Date(ctx.now.getTime() - 3_600_000).toISOString();
				const upcoming = await ctx.db.all<Req>(
					`SELECT q.*, r.name AS room FROM ${Q} q JOIN ${R} r ON r.id = q.room_id WHERE q.status IN ('pending', 'approved') AND q.end_at > ? ORDER BY q.start_at LIMIT 200`,
					from
				);
				const waiting = upcoming.filter((r) => r.status === 'pending');
				const booked = upcoming.filter((r) => r.status === 'approved');
				const start = dayAt(ctx.now, 1, 10, 0, ctx.zone);
				const blocks: Block[] = [];
				if (!list.length)
					blocks.push({
						type: 'notice', tone: 'info', title: `No ${space(ctx)}s yet`,
						text: ctx.staffRole === 'admin' ? 'Add your rooms first.' : 'An administrator adds the rooms first.',
						action: ctx.staffRole === 'admin' ? { label: 'Add rooms', href: '/p/rooms/manage' } : undefined
					});
				blocks.push({
					type: 'table', caption: 'Waiting for approval', columns: [word, 'When', 'Who', 'What for'], empty: 'Nothing is waiting.',
					rows: waiting.map((r) => {
						// A request that overlaps an approved booking can't be approved: said in the row, and only Turn down
						// is offered. Approve still checks again inside its transaction.
						const clash = booked.find((b) => b.room_id === r.room_id && b.start_at < r.end_at && b.end_at > r.start_at);
						return {
						cells: [r.room, span(r.start_at, r.end_at, ctx.zone), clash ? { text: `${r.who} • clashes with ${clash.who}`, tone: 'warn' as const } : r.who, r.purpose || '—'],
						actions: ctx.staffRole === 'admin'
							? [
								...(clash ? [] : [{ label: 'Approve', action: 'approve', values: { id: r.id } }]),
								{ label: 'Turn down', action: 'deny', values: { id: r.id }, confirm: `Turn down ${r.who}’s request for ${r.room}?`, tone: 'danger' as const }
							]
							: r.created_by === ctx.staffId
								? [{ label: 'Withdraw', action: 'cancel', values: { id: r.id }, confirm: 'Withdraw this request?', tone: 'danger' as const }]
								: []
						};
					})
				});
				blocks.push({
					type: 'table', caption: 'Booked', columns: [word, 'When', 'Who', 'What for'], empty: 'Nothing booked from now on.',
					rows: booked.map((r) =>
						({
							cells: [r.room, span(r.start_at, r.end_at, ctx.zone), r.who, r.purpose || '—'],
							actions: ctx.staffRole === 'admin' || r.created_by === ctx.staffId
								? [{ label: 'Cancel', action: 'cancel', values: { id: r.id }, confirm: `Cancel ${r.room} for ${r.who}?`, tone: 'danger' as const }]
								: []
						}))
				});
				if (list.length)
					blocks.push({
						type: 'form', id: 'request', title: ctx.staffRole === 'admin'
							? `Book a ${space(ctx)}`
							: `Request a ${space(ctx)}`, action: 'request', submit: ctx.staffRole === 'admin' ? 'Book it' : 'Send the request',
						fields: [
							{ name: 'room', label: word, type: 'select', required: true, value: list.length === 1 ? list[0].id : undefined, options: list.map((r) => ({ value: r.id, label: r.name })) },
							await borrowerField(ctx.core, ctx.terms, {
								label: `Who it’s for: a ${lw(ctx.terms.borrower, 'borrower')}`, required: false,
								hint: `Choose a ${lw(ctx.terms.borrower, 'borrower')}, or write a name in the next box. One of the two is needed.`,
								optionalText: false
							}),
							{ name: 'who', label: 'Who it’s for: a name', type: 'text', max: 120, hint: 'A teacher, a club, anyone not in the list.', optionalText: false },
							{ name: 'purpose', label: 'What for', type: 'text', max: 200 },
							{ name: 'start', label: 'From', type: 'datetime', required: true, value: toWall(start, ctx.zone) },
							{ name: 'end', label: 'Until', type: 'datetime', required: true, value: toWall(new Date(start.getTime() + 2 * 3_600_000), ctx.zone) }
						]
					});
				// What became of your own requests, and what is over: a turned-down request doesn't vanish.
				const mine = await ctx.db.all<Req>(`SELECT q.*, r.name AS room FROM ${Q} q JOIN ${R} r ON r.id = q.room_id WHERE q.created_by = ? ORDER BY q.created_at DESC, q.id DESC LIMIT 30`, ctx.staffId);
				const past = await ctx.db.all<Req>(
					`SELECT q.*, r.name AS room FROM ${Q} q JOIN ${R} r ON r.id = q.room_id WHERE q.status = 'approved' AND q.end_at <= ? ORDER BY q.end_at DESC LIMIT 30`,
					from
				);
				blocks.push({
					type: 'fold', id: 'mine', title: 'Your requests', note: `${mine.length}`,
					blocks: [{
						type: 'table', caption: 'Your last 30 requests', columns: [word, 'When', 'Who', 'Status'], empty: 'None yet.',
						rows: mine.map((r) => ({ cells: [r.room, span(r.start_at, r.end_at, ctx.zone), r.who, statusCell(r.status)] }))
					}]
				});
				blocks.push({
					type: 'fold', id: 'past', title: 'Past bookings', note: `${past.length}`,
					blocks: [{
						type: 'table', caption: 'The last 30 that ended', columns: [word, 'When', 'Who', 'What for'], empty: 'None yet.',
						rows: past.map((r) => ({ cells: [r.room, span(r.start_at, r.end_at, ctx.zone), r.who, r.purpose || '—'] }))
					}]
				});
				if (ctx.staffRole === 'admin') blocks.push({ type: 'links', head: true, items: [{ label: 'Manage rooms', href: '/p/rooms/manage' }] });
				return {
					title: `${word} bookings`,
					intro: ctx.staffRole === 'admin'
						? 'Requests from staff wait here for you. Two approved bookings never overlap in one room.'
						: 'Requests wait for an administrator. Two approved bookings never overlap in one room.',
					blocks
				};
			},
			actions: {
				async request(ctx) {
					const f = ctx.form;
					const values = kept(f, ['room', 'borrower', 'who', 'purpose', 'start', 'end']);
					const roomId = intOf(f, 'room');
					if (!roomId) return refuse('Choose a room.', 'room', values);
					const borrowerId = intOf(f, 'borrower');
					let who = str(f, 'who', 120);
					if (borrowerId) {
						const b = (await ctx.core.borrowers()).find((x) => x.id === borrowerId);
						if (!b) return refuse('Choose someone from the list.', 'borrower', values);
						who = b.name;
					}
					if (!who) return refuse('Choose who it’s for, or write a name.', 'who', values);
					const start = parseWall(str(f, 'start'), ctx.zone), end = parseWall(str(f, 'end'), ctx.zone);
					if (!start) return refuse('Enter when it starts.', 'start', values);
					if (!end) return refuse('Enter when it ends.', 'end', values);
					const r = await requestRoom(ctx, { roomId, borrowerId, who, purpose: str(f, 'purpose', 200), start, end });
					return r.ok ? { ok: true, message: r.message } : refuse(r.message, r.field, values);
				},
				async approve(ctx) {
					const id = intOf(ctx.form, 'id');
					return id ? await approveRequest(ctx, id) : { ok: false, message: 'No such request.' };
				},
				async deny(ctx) {
					const id = intOf(ctx.form, 'id');
					const done = await ctx.core.transaction(async () => {
						const r = await ctx.db.run(`UPDATE ${Q} SET status = 'denied', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'`, ctx.staffId, ctx.now.toISOString(), id ?? 0);
						if (!r.changes) return false;
						await ctx.core.audit('room_denied', 'room_booking', id, {});
						await tell(ctx, id!, 'denied');
						return true;
					});
					return done ? { ok: true, message: 'Turned down.' } : { ok: false, message: 'That request isn’t waiting any more.' };
				},
				async cancel(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const r = await ctx.db.get<{ created_by: number | null; status: string }>(`SELECT created_by, status FROM ${Q} WHERE id = ?`, id);
					if (!r || !['pending', 'approved'].includes(r.status)) return { ok: false, message: 'That booking is already over or cancelled.' };
					if (ctx.staffRole !== 'admin' && r.created_by !== ctx.staffId) return { ok: false, message: 'Only an administrator or the person who made it can cancel it.' };
					const done = await ctx.core.transaction(async () => {
						if (!(await ctx.db.run(
							`UPDATE ${Q} SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ? AND status IN ('pending', 'approved')`,
							ctx.staffId, ctx.now.toISOString(), id
						)).changes) return false;
						await ctx.core.audit('room_cancelled', 'room_booking', id, {});
						await tell(ctx, id, 'cancelled');
						return true;
					});
					if (!done) return { ok: false, message: 'That booking is already over or cancelled.' };
					return { ok: true, message: 'Cancelled.' };
				}
			}
		},
		manage: {
			admin: true,
			async load(ctx) {
				const list = await ctx.db.all<{ id: number; name: string; notes: string; active: number; n: number; any_booked: number }>(
					`SELECT r.id, r.name, r.notes, r.active, (SELECT count(*) FROM ${Q} q WHERE q.room_id = r.id AND q.status = 'approved') AS n, (SELECT count(*) FROM ${Q} q WHERE q.room_id = r.id) AS any_booked FROM ${R} r ORDER BY r.active DESC, lower(r.name)`
				);
				const word = cap(space(ctx), 'Room');
				return {
					title: `Manage ${space(ctx)}s`,
					intro: 'Rooms people can book. A room taken out of use keeps its past bookings.',
					blocks: [
						{
							type: 'form', id: 'add', title: `Add a ${space(ctx)}`, action: 'add', submit: 'Add it', inline: true,
							fields: [{ name: 'name', label: 'Name', type: 'text', max: 80, required: true }, { name: 'notes', label: 'Notes', type: 'text', max: 200, hint: 'Seats, what’s in it.' }]
						},
						{
							type: 'table', caption: `${word}s`, columns: ['Name', 'Notes', 'Approved bookings', 'In use'], empty: 'No rooms yet.',
							rows: list.map((r) =>
								({
									cells: [r.name, r.notes || '—', r.n, r.active ? { text: 'In use', tone: 'ok' as const } : { text: 'Taken out of use', tone: 'info' as const }],
									actions: [
										{ label: r.active ? 'Take out of use' : 'Put back in use', action: 'toggle', values: { id: r.id, on: r.active ? 'no' : 'yes' } },
										...(Number(r.any_booked) ? [] : [{ label: 'Delete', action: 'remove', values: { id: r.id }, confirm: `Delete ${r.name} for good?`, tone: 'danger' as const }])
									]
								}))
						},
						// A typo in a name is fixed in place: its bookings follow.
						...(list.length
							? [{
								type: 'fold' as const, id: 'rename', title: `Rename a ${space(ctx)}`,
								blocks: [{
									type: 'form' as const, id: 'rename-room', action: 'rename', submit: 'Rename it',
									fields: [
										{ name: 'id', label: word, type: 'select' as const, required: true, options: list.map((r) => ({ value: r.id, label: r.name })) },
										{ name: 'name', label: 'New name', type: 'text' as const, max: 80, required: true },
										{ name: 'notes', label: 'Notes', type: 'text' as const, max: 200, hint: 'Left blank, the notes stay as they are.' },
										{ name: 'clear_notes', label: 'Remove its notes', type: 'checkbox' as const }
									]
								}]
							}]
							: [])
					]
				};
			},
			actions: {
				async add(ctx) {
					const name = str(ctx.form, 'name', 80);
					if (!name) return refuse('Give the room a name.', 'name');
					if (await ctx.db.get(`SELECT 1 AS x FROM ${R} WHERE lower(name) = lower(?)`, name)) return refuse('There’s already a room with that name.', 'name', kept(ctx.form, ['name', 'notes']));
					const made = await ctx.db.run(`INSERT INTO ${R} (name, notes, created_at) VALUES (?, ?, ?)`, name, str(ctx.form, 'notes', 200), ctx.now.toISOString());
					await ctx.core.audit('room_added', 'room', Number(made.lastInsertRowid), {});
					return { ok: true, message: `Added ${name}.` };
				},
				rename: async (ctx) => await renameRoom(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'name', 80), str(ctx.form, 'notes', 200), ctx.form.get('clear_notes') === 'yes'),
				async toggle(ctx) {
					// Which way is said with it: pressed twice, or from two screens, it stays as was meant.
					const id = intOf(ctx.form, 'id') ?? 0, was = await ctx.db.get<{ name: string; active: number }>(`SELECT name, active FROM ${R} WHERE id = ?`, id), said = ctx.form.get('on');
					if (!was) return { ok: false, message: 'No such room.' };
					const on = said === null ? !Number(was.active) : said === 'yes';
					if (on !== !!Number(was.active)) {
						await ctx.db.run(`UPDATE ${R} SET active = ? WHERE id = ?`, on ? 1 : 0, id);
						await ctx.core.audit(on ? 'room_in_use' : 'room_out_of_use', 'room', id, {});
					}
					return { ok: true, message: on ? `${was.name} is in use.` : `${was.name} is out of use. Its bookings stay.` };
				},
				async remove(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0, was = await ctx.db.get<{ name: string }>(`SELECT name FROM ${R} WHERE id = ?`, id);
					if (!was) return { ok: false, message: 'No such room.' };
					const r = await ctx.db.run(`DELETE FROM ${R} WHERE id = ? AND NOT EXISTS (SELECT 1 FROM ${Q} q WHERE q.room_id = ${R}.id)`, id);
					if (!r.changes) return { ok: false, message: `${was.name} has been booked or asked for, so it stays. Take it out of use instead.` };
					await ctx.core.audit('room_deleted', 'room', id, {});
					return { ok: true, message: `${was.name} is deleted.` };
				}
			}
		}
	},
	provides: {
		/** Rooms booked between two days, for the Calendar and its feed: { from, to } (days, to not included). `end` is when it is over. */
		calendar: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { from?: unknown; to?: unknown };
			const from = parseDay(String(a.from ?? ''), ctx.zone), to = parseDay(String(a.to ?? ''), ctx.zone);
			if (!from || !to) return [];
			const rows = await ctx.db.all<Req>(
				`SELECT q.*, r.name AS room FROM ${Q} q JOIN ${R} r ON r.id = q.room_id WHERE q.status = 'approved' AND q.end_at > ? AND q.start_at < ? ORDER BY q.start_at, q.id LIMIT 1000`,
				from.toISOString(), to.toISOString()
			);
			return rows.map((r) => ({ id: r.id, at: r.start_at, end: r.end_at, what: r.room, who: r.who, href: '/p/rooms', detail: r.purpose, status: 'Booked' }));
		}
	},
	homeWidgets,
	dimensions, figures, reports,
	hooks: {
		keepsPerson: async (ctx, e) => [
			...(await keptBy(
				ctx.db, e.borrowerIds,
				(q) => `SELECT borrower_id FROM ${Q} WHERE borrower_id IN (${q}) AND status IN ('pending', 'approved') AND end_at > ?`,
				'a room booked', ctx.now.toISOString()
			)),
			...(e.before ? await keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${Q} WHERE borrower_id IN (${q}) AND end_at >= ?`, 'a room used since', e.before) : [])
		],
		async forgetPerson(ctx, e) {
			await ctx.db.run(`UPDATE ${Q} SET who = 'Removed person', purpose = '', note = '' WHERE borrower_id = ?`, e.borrowerId);
		},
		async waiting(ctx) {
			if (ctx.staffRole !== 'admin') return null;
			// The same time filter as the page's list: a request whose time is over isn't counted.
			const from = new Date(ctx.now.getTime() - 3_600_000).toISOString();
			const n = Number((await ctx.db.get<{ n: number }>(
				`SELECT count(*) AS n FROM ${Q} WHERE status = 'pending' AND end_at > ? AND (created_by IS NULL OR created_by <> ?)`, from,
				ctx.staffId
			))?.n ?? 0);
			return n ? { count: n, label: n === 1 ? 'room request to decide' : 'room requests to decide', href: '/p/rooms' } : null;
		},
	}
}, pageApi);
