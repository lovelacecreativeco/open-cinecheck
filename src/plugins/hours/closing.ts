// What closing a day (or changing the week) does to bookings already made: the returns that move, the ones that can't,
// and the pick-ups nobody will be there for. Looked at before it is done, done together with it, told to the people it
// changes, and listed until staff have dealt with what is left.
import type { AutoEmail, HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { wall, when } from '../kit.ts';
import { local, movedReturn, openAt, spansOn, type Closure, type Week } from './hours.ts';

const KEPT = 'p_hours_kept';
type Ctx = Pick<HookContext, 'db' | 'core' | 'zone' | 'now'>;
export interface Hours { week: Week; closures: Closure[] }

/** A booking a change of hours falls on. */
export interface Touched {
	id: number; borrower: string; email: string;
	what: 'pickup' | 'return';
	/** The time it had, and the one it has now: null when it stays and somebody must look at it. */
	was: string; now: string | null;
	/** Why a return couldn't move, in words. */
	why: string;
}
type Row = { id: number; status: string; pickup_at: string; return_at: string; created_at: string; borrower: string; email: string };

const live = (db: PluginDb, now: Date, madeBefore?: string) =>
	db.all<Row>(
		`SELECT b.id, b.status, b.pickup_at, b.return_at, b.created_at, br.name AS borrower, br.email FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		 WHERE b.status IN ('reserved', 'out') AND b.return_at > ?${madeBefore ? ' AND b.created_at < ?' : ''} ORDER BY b.return_at, b.id`,
		...[now.toISOString(), ...(madeBefore ? [madeBefore] : [])]
	);

/** Open before and shut now: one that was already outside the hours (allowed once) is nobody's news. */
function shutNow(at: Date, zone: string, before: Hours, after: Hours): boolean {
	if (openAt(at, zone, after.week, after.closures)) return false;
	const date = local(at, zone).date;
	return openAt(at, zone, before.week, before.closures) || (spansOn(date, before.week, before.closures).length > 0 && !spansOn(date, after.week, after.closures).length);
}

/** Where a return goes: the next open day's closing time when its day is shut; when a break in the day covers it, the
 *  time the doors open again. Null when neither helps (we close early that day): a person decides. */
export function newReturn(at: Date, zone: string, h: Hours): Date | null {
	const l = local(at, zone), spans = spansOn(l.date, h.week, h.closures);
	if (!spans.length) return movedReturn(at, zone, h.week, h.closures);
	const again = spans.find((s) => s.opens > l.hm);
	if (!again || !h.closures.some((c) => c.date === l.date && c.from && c.from <= l.hm && c.to! >= l.hm)) return null;
	const [y, m, d] = l.date.split('-').map(Number), [hh, mi] = again.opens.split(':').map(Number);
	return wall(y, m, d, hh, mi, zone);
}

/** Moves the returns that can move and answers every booking the change falls on. Inside the transaction that saves it. */
export async function settle(ctx: Ctx, before: Hours, after: Hours): Promise<Touched[]> {
	const out: Touched[] = [];
	for (const b of await live(ctx.db, ctx.now)) {
		const who = { id: Number(b.id), borrower: b.borrower, email: b.email };
		if (b.status === 'reserved'
			&& new Date(b.pickup_at) > ctx.now
			&& shutNow(new Date(b.pickup_at), ctx.zone, before, after)) out.push({ ...who, what: 'pickup', was: b.pickup_at, now: null, why: '' });
		const was = new Date(b.return_at);
		if (!shutNow(was, ctx.zone, before, after)) continue;
		const to = newReturn(was, ctx.zone, after);
		const r = to ? await ctx.core.changeReturn(who.id, to) : null;
		if (to && r?.ok) {
			// Kept so the booking's page can say it was moved, from when to when (bookingNotices).
			await ctx.core.audit('hours_return_moved', 'booking', who.id, { from: was.toISOString(), to: to.toISOString() });
			out.push({ ...who, what: 'return', was: b.return_at, now: to.toISOString(), why: '' });
		} else out.push({ ...who, what: 'return', was: b.return_at, now: null, why: r && !r.ok ? r.message : 'We close before then that day.' });
	}
	return out;
}

class Undo extends Error {}
/** What `change` would do, done and taken back: the same rules answer, so what is shown is what happens. */
export async function tryOut(ctx: Ctx, change: () => Promise<Touched[]>): Promise<Touched[]> {
	let found: Touched[] = [];
	await ctx.core.transaction(async () => {
		found = await change();
		throw new Undo();
	}).catch((e) => {
		if (!(e instanceof Undo)) throw e;
	});
	return found;
}

const HOLES = [{ key: 'borrower', label: 'their first name' }, { key: 'booking', label: 'its number' }, { key: 'was', label: 'the time it had' }];
export const EMAILS: AutoEmail[] = [
	{
		key: 'return_moved', label: 'Return moved', when: 'A day you close moves a return that was due then', to: 'The borrower',
		subject: 'New return time for booking #{{booking}}: {{now}}',
		body: 'Hi {{borrower}},\n\nWe’re closed when booking #{{booking}} was due back ({{was}}), so please bring it back by {{now}} instead.\n\nIf that doesn’t suit you, reply to this email.\n\n{{business}}',
		placeholders: [...HOLES, { key: 'now', label: 'the new time' }]
	},
	{
		key: 'pickup_closed', label: 'Closed at pick-up', when: 'You close at a time somebody was going to pick gear up', to: 'The borrower',
		subject: 'We’re closed when you planned to pick up booking #{{booking}}',
		body: 'Hi {{borrower}},\n\nYou were going to pick up booking #{{booking}} {{was}}, and we’ll be closed then. Reply to this email with a time that suits you and we’ll change it.\n\n{{business}}',
		placeholders: HOLES
	}
];

/** Says it to the people it changes. `quiet`: the events are raised and nobody is emailed. */
export async function tell(ctx: Ctx, touched: Touched[], quiet = false): Promise<number> {
	let n = 0;
	for (const t of touched) {
		if (t.what === 'return' && !t.now) continue;
		const r = await ctx.core.autoEmail(`hours.${t.what === 'return' ? 'return_moved' : 'pickup_closed'}`, {
			to: quiet ? '' : t.email, bookingId: t.id, once: `${t.id}:${t.was}:${t.now ?? ''}`,
			data: { was: t.was, ...(t.now ? { now: t.now } : {}) },
			values: { borrower: t.borrower.split(' ')[0] || t.borrower, booking: String(t.id), was: when(t.was, ctx.zone), ...(t.now ? { now: when(t.now, ctx.zone) } : {}) }
		});
		if (r.did === 'queued' || r.did === 'taken') n++;
	}
	return n;
}

/** Bookings made before the hours last changed whose pick-up or return is now when we're closed, and which nobody has
 *  dealt with. One booked outside the hours on purpose, or said to be fine, isn't here. */
export async function leftOver(ctx: Pick<Ctx, 'db' | 'zone' | 'now'>, h: Hours): Promise<Array<Omit<Touched, 'now' | 'why'>>> {
	const changed = await ctx.db.get<{ at: string | null }>(`SELECT max(at) AS at FROM audit_log WHERE entity = 'plugin' AND action IN ('hours_saved', 'room_closure_added')`);
	if (!changed?.at) return [];
	const closed = await ctx.db.all<{ date: string; created_at: string }>(`SELECT date, max(created_at) AS created_at FROM p_hours_closures GROUP BY date`);
	const saved = (await ctx.db.get<{ at: string | null }>(`SELECT max(at) AS at FROM audit_log WHERE entity = 'plugin' AND action = 'hours_saved'`))?.at ?? '';
	const at = new Map(closed.map((c) => [c.date, c.created_at]));
	const kept = new Set((await ctx.db.all<{ booking_id: number; what: string; at: string }>(`SELECT booking_id, what, at FROM ${KEPT}`)).map((k) => `${k.booking_id}|${k.what}|${k.at}`));
	const out: Array<Omit<Touched, 'now' | 'why'>> = [];
	for (const b of await live(ctx.db, ctx.now, changed.at))
		for (const what of ['pickup', 'return'] as const) {
			const time = what === 'pickup' ? b.pickup_at : b.return_at, t = new Date(time);
			if ((what === 'pickup' && b.status !== 'reserved') || t <= ctx.now || openAt(t, ctx.zone, h.week, h.closures) || kept.has(`${b.id}|${what}|${time}`)) continue;
			const since = [at.get(local(t, ctx.zone).date) ?? '', saved].sort().pop()!;
			if (b.created_at < since) out.push({ id: Number(b.id), borrower: b.borrower, email: b.email, what, was: time });
		}
	return out;
}

/** Somebody will be there for it after all: it leaves the list, until its time changes. */
export async function keepAsIs(ctx: Pick<Ctx, 'db' | 'core' | 'now'>, id: number, what: string): Promise<boolean> {
	if (what !== 'pickup' && what !== 'return') return false;
	const b = await ctx.db.get<{ pickup_at: string; return_at: string }>(`SELECT pickup_at, return_at FROM bookings WHERE id = ?`, id);
	if (!b) return false;
	await ctx.db.run(
		`INSERT INTO ${KEPT} (booking_id, what, at, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (booking_id, what) DO UPDATE SET at = excluded.at, created_at = excluded.created_at`,
		id, what, what === 'pickup' ? b.pickup_at : b.return_at, ctx.now.toISOString()
	);
	await ctx.core.audit('hours_kept', 'booking', id, { what });
	return true;
}
export const keptTable = `CREATE TABLE ${KEPT} (
	booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	what TEXT NOT NULL CHECK (what IN ('pickup', 'return')),
	at TEXT NOT NULL,
	created_at TEXT NOT NULL,
	PRIMARY KEY (booking_id, what)
);`;
