// Staff time as a cost of a booking (the `bookingCosts` hook), and what is still to come, from what finished ones took. What
// isn't known is said and never left out: a booking without its hours would look better than it was.
import type { BookingSum, HookContext } from '../../lib/plugin-api.ts';
import { marks } from '../kit.ts';
import { costOf, timeWords } from './scans.ts';
import { average, bookingTime, RATE, SEE_COST, since, TIME, timeOn, type Spent } from './store.ts';

/** What Job profit lets a role see. */
const SEE_PROFIT = 'profit.use';

type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'settings' | 'zone'>;
/** Fewer finished bookings than this say nothing about the next one. */
export const ENOUGH = 5;
const DAY = 864e5;

/** What a piece of gear takes on each side, in seconds, from bookings that came back in the last half year; null while too few did. */
export interface Usual { out: number | null; back: number | null; /** What an hour of that work cost. */ hourCents: number | null; from: number }
export async function usual(ctx: Pick<HookContext, 'db' | 'now'>): Promise<Usual> {
	const rows = await ctx.db.all<{ side: string; n: number; seconds: number; pieces: number }>(
		`SELECT x.side, count(*) AS n, sum(x.seconds) AS seconds, sum(x.pieces) AS pieces FROM (
		   SELECT t.booking_id, t.side, sum(t.seconds) AS seconds, (SELECT sum(l.qty) FROM booking_lines l WHERE l.booking_id = t.booking_id) AS pieces
		   FROM ${TIME} t JOIN bookings b ON b.id = t.booking_id
		   WHERE b.status = 'returned' AND t.removed_at IS NULL AND t.forgot_at IS NULL AND t.seconds > 0 AND t.side <> '' AND t.started_at >= ? GROUP BY t.booking_id, t.side
		 ) x WHERE x.pieces > 0 GROUP BY x.side`, new Date(ctx.now.getTime() - 182 * DAY).toISOString()
	);
	const per = (side: string) => { const r = rows.find((x) => x.side === side); return r && Number(r.n) >= ENOUGH ? Number(r.seconds) / Number(r.pieces) : null; };
	const paid = await ctx.db.get<{ cost: number | null; seconds: number | null }>(
		`SELECT sum(1.0 * seconds * hour_cents) AS cost, sum(seconds) AS seconds FROM ${TIME} WHERE removed_at IS NULL AND hour_cents IS NOT NULL AND seconds > 0 AND started_at >= ?`,
		new Date(ctx.now.getTime() - 182 * DAY).toISOString()
	);
	return {
		out: per('out'), back: per('back'), from: Math.max(0, ...rows.map((r) => Number(r.n))),
		hourCents: Number(paid?.seconds) ? Math.round(Number(paid!.cost) / Number(paid!.seconds)) : await average(ctx.db)
	};
}

/** What the time on a booking comes to so far. */
export interface Worked { seconds: number; cents: number; /** Read from scans. */ guessed: number; running: Spent[]; forgot: Spent[]; unpriced: string[] }
export function worked(rows: Spent[]): Worked {
	const done = rows.filter((r) => r.ended_at !== null && !r.forgot_at && r.seconds);
	return {
		seconds: done.reduce((n, r) => n + r.seconds!, 0), cents: done.reduce((n, r) => n + (r.hour_cents === null ? 0 : costOf(r.seconds!, r.hour_cents)), 0),
		guessed: done.filter((r) => r.how === 'scan').reduce((n, r) => n + r.seconds!, 0), running: rows.filter((r) => r.ended_at === null), forgot: rows.filter((r) => r.forgot_at),
		unpriced: [...new Set(done.filter((r) => r.hour_cents === null).map((r) => r.name))].sort()
	};
}
const few = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and '));
/** “estimated from scans”, wherever a sum of time is said. */
export const howKnown = (w: Pick<Worked, 'seconds' | 'guessed'>) => (!w.guessed ? '' : w.guessed === w.seconds ? ', estimated from scans' : ', partly estimated from scans');

/** Seconds still to come on a booking, or null when nobody can say. */
export function toCome(b: { status: string; pieces: number }, rows: Spent[], u: Pick<Usual, 'out' | 'back'>, guessMinutes: number): number | null {
	if (b.status !== 'reserved' && b.status !== 'out') return 0;
	const did = (side: string) => rows.filter((r) => r.side === side && r.seconds).reduce((n, r) => n + r.seconds!, 0);
	let left = 0;
	// Gear that is out was got ready already, whatever that took.
	for (const side of b.status === 'reserved' ? (['out', 'back'] as const) : (['back'] as const)) {
		const all = u[side] !== null ? u[side] * b.pieces : guessMinutes > 0 ? guessMinutes * 30 : null;
		if (all === null) return null;
		left += Math.max(0, all - did(side));
	}
	return Math.round(left);
}

/** The `bookingCosts` hook. Nobody is named beside a sum. With Job profit installed whoever sees what bookings earn sees it, there,
 *  on a project and on an order alike; without it, whoever sees what staff cost. */
export async function bookingSums(ctx: Ctx, ids: number[]): Promise<BookingSum[]> {
	if (!ids.length) return [];
	const from = await since(ctx);
	const q = marks(ids.length), rows = await timeOn(ctx, ids);
	const bookings = await ctx.db.all<{ id: number; status: string; pieces: number; back_at: string | null }>(
		`SELECT b.id, b.status, coalesce((SELECT sum(l.qty) FROM booking_lines l WHERE l.booking_id = b.id), 0) AS pieces,
		   (SELECT max(x.at) FROM (SELECT booking_id, coalesce(in_recorded_at, in_at) AS at FROM assignments UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind <> 'out') x WHERE x.booking_id = b.id) AS back_at
		 FROM bookings b WHERE b.id IN (${q}) AND b.status <> 'draft'`, ...ids
	);
	const paid = !!(await ctx.db.get(`SELECT 1 AS x FROM ${RATE} LIMIT 1`)), live = bookings.some((b) => b.status === 'reserved' || b.status === 'out');
	const u = live ? await usual(ctx) : { out: null, back: null, hourCents: null, from: 0 }, guess = Math.max(0, Number(ctx.settings.guess_min) || 0);
	const out: BookingSum[] = [], permission = (await ctx.core.installed()).includes('profit') ? SEE_PROFIT : SEE_COST;
	for (const b of bookings) {
		const mine = rows.filter((r) => r.booking_id === Number(b.id)), w = worked(mine), over = b.status === 'returned' || b.status === 'cancelled';
		// It was over before this was put to use: its margin stays what it was, unless somebody writes time on it now.
		if (!mine.length && ((b.status === 'returned' && (b.back_at ?? '') < from) || b.status === 'cancelled')) continue;
		const it = { bookingId: Number(b.id), href: bookingTime(Number(b.id)), permission }, gap = (label: string) => out.push({ ...it, label, cents: 0, missing: true });
		if (!paid && !mine.some((r) => r.hour_cents !== null)) { gap('What an hour of staff time costs'); continue; }
		if (w.seconds && w.unpriced.length < new Set(mine.filter((r) => r.seconds).map((r) => r.name)).size) out.push({
			...it, label: `Staff time: ${timeWords(w.seconds)}${howKnown(w)}`, cents: w.cents, stage: over && !w.running.length ? 'final' : 'agreed'
		});
		if (w.unpriced.length) gap(`What an hour of ${few(w.unpriced)} costs`);
		if (w.running.length) gap('Staff time that is still running');
		if (w.forgot.length) gap(`How long a timer nobody stopped really took`);
		if (b.status === 'returned' && !mine.length) gap('Staff time: none was written down');
		const left = toCome({ status: b.status, pieces: Number(b.pieces) }, mine, u, guess);
		if (left === null) gap('How much staff time it will take');
		else if (left >= 30) {
			if (u.hourCents === null) gap('What an hour of staff time costs');
			else out.push({ ...it, label: `Staff time still to come: about ${timeWords(left)}`, cents: costOf(left, u.hourCents), stage: 'planned' });
		}
	}
	return out;
}
