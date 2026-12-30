// The shared clock: one screen where everybody clocks in and out with a number and a PIN of their own, so nobody has
// to sign in to the app on a counter computer. The numbers are handed out in order and are no secret; the PIN is, and
// is kept only as a salted scrypt hash. Five wrong PINs shut a number for five minutes.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { PageContext } from '../../lib/plugin-api.ts';
import { timeOnly, when } from '../kit.ts';
import { clock, closeForgotten, S } from './shifts.ts';

/** Everybody's number and PIN. */
export const N = 'p_time_tracking_numbers';
/** The first number given out. */
const FIRST = 101;
const TRIES = 5;
const WAIT_MIN = 5;
/** Two presses this close are one press. */
const TWICE_MS = 60_000;

type Ctx = Pick<PageContext, 'db' | 'core' | 'staffId' | 'now' | 'zone' | 'settings'>;
interface Num { staff_id: number; number: number; pin: string; tries: number; wait_until: string | null; name: string }

const derive = (pin: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(pin, salt, 32, (e, k) => (e ? no(e) : ok(k))));
const hash = async (pin: string) => {
	const salt = randomBytes(16);
	return `${salt.toString('base64')}$${(await derive(pin, salt)).toString('base64')}`;
};
/** Is it the PIN? A number nobody has takes as long as a wrong PIN. */
async function right(pin: string, kept: string | undefined): Promise<boolean> {
	const [salt, key] = (kept ?? '').split('$');
	const got = await derive(pin, salt ? Buffer.from(salt, 'base64') : randomBytes(16));
	const want = key ? Buffer.from(key, 'base64') : null;
	return !!want && want.length === got.length && timingSafeEqual(want, got);
}

/**
 * What is wrong with a PIN somebody chose, in words.
 * @param pin What they typed.
 * @param again What they typed the second time.
 * @returns A sentence, or null when it will do.
 */
export function pinProblem(pin: string, again = pin): string | null {
	if (!/^\d{4,8}$/.test(pin)) return 'Use 4 to 8 digits.';
	if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) return 'That one is too easy to guess. Choose digits that aren’t all the same or in a row.';
	return pin === again ? null : 'The two aren’t the same. Type it twice.';
}

/**
 * Somebody's number, or null while they have none.
 * @param ctx What the page was given.
 * @param who Their staff id.
 * @returns The number.
 */
export async function numberOf(ctx: Pick<Ctx, 'db'>, who: number): Promise<number | null> {
	const r = await ctx.db.get<{ number: number }>(`SELECT number FROM ${N} WHERE staff_id = ?`, who);
	return r ? Number(r.number) : null;
}

/**
 * Sets somebody's PIN, and gives them the next number when they have none. A new PIN opens a number that was shut.
 * @param ctx What the page was given.
 * @param who Their staff id.
 * @param pin The PIN, checked with `pinProblem` first.
 * @returns Their number.
 */
export async function setPin(ctx: Pick<Ctx, 'db' | 'core' | 'now'>, who: number, pin: string): Promise<number> {
	const kept = await hash(pin);
	return await ctx.core.transaction(async () => {
		const at = ctx.now.toISOString();
		let number = await numberOf(ctx, who);
		if (number === null) {
			// A number is never given twice: old time cards and habits point at it.
			number = Number((await ctx.db.get<{ n: number }>(`SELECT coalesce(max(number), ${FIRST - 1}) + 1 AS n FROM ${N}`))!.n);
			await ctx.db.run(`INSERT INTO ${N} (staff_id, number, pin, set_at) VALUES (?, ?, ?, ?)`, who, number, kept, at);
		} else await ctx.db.run(`UPDATE ${N} SET pin = ?, set_at = ?, tries = 0, wait_until = NULL WHERE staff_id = ?`, kept, at, who);
		await ctx.core.audit('clock_pin_set', 'staff', who);
		return number;
	});
}

/**
 * Takes somebody's PIN away. They keep their number and choose a new PIN.
 * @param ctx What the page was given.
 * @param who Their staff id.
 * @returns Whether they had one.
 */
export async function clearPin(ctx: Pick<Ctx, 'db' | 'core'>, who: number): Promise<boolean> {
	const had = (await ctx.db.run(`UPDATE ${N} SET pin = '', tries = 0, wait_until = NULL WHERE staff_id = ? AND pin <> ''`, who)).changes > 0;
	if (had) await ctx.core.audit('clock_pin_cleared', 'staff', who);
	return had;
}

/** What the clock answered. `name` only once the PIN was right. */
export type Answer = { ok: false; message: string; why: 'pin' | 'wait' | 'twice' } | { ok: true; name: string; way: 'in' | 'out'; message: string; note: string };

const NO = { ok: false as const, why: 'pin' as const, message: 'That number and PIN don’t go together. Check both, or ask an administrator.' };

/**
 * Clocks somebody in, or out when they are in.
 * @param ctx What the page was given; `staffId` is whoever signed the screen in, not the person at it.
 * @param number The number they typed.
 * @param pin The PIN they typed.
 * @returns What to say to them.
 */
export async function clockByPin(ctx: Ctx, number: number | null, pin: string): Promise<Answer> {
	const row = number === null
		? undefined
		: await ctx.db.get<Num>(`SELECT n.staff_id, n.number, n.pin, n.tries, n.wait_until, st.name FROM ${N} n JOIN staff st ON st.id = n.staff_id WHERE n.number = ? AND st.removed_at IS NULL`, number);
	if (!row || !row.pin) {
		await right(pin, undefined);
		return NO;
	}
	const now = ctx.now.toISOString(), who = Number(row.staff_id);
	if (row.wait_until && row.wait_until <= now) await ctx.db.run(`UPDATE ${N} SET tries = 0, wait_until = NULL WHERE staff_id = ? AND wait_until = ?`, who, row.wait_until);
	// The try is taken before the PIN is looked at, so many at once are counted too.
	const until = new Date(ctx.now.getTime() + WAIT_MIN * 60_000).toISOString();
	const took = await ctx.db.run(`UPDATE ${N} SET tries = tries + 1, wait_until = CASE WHEN tries + 1 >= ${TRIES} THEN ? ELSE NULL END WHERE staff_id = ? AND tries < ${TRIES}`, until, who);
	if (!took.changes) return { ok: false, why: 'wait', message: `Too many wrong PINs for that number. Try again in ${WAIT_MIN} minutes, or ask an administrator.` };
	if (!(await right(pin, row.pin))) {
		const t = await ctx.db.get<{ tries: number }>(`SELECT tries FROM ${N} WHERE staff_id = ?`, who);
		if (Number(t?.tries) >= TRIES && row.tries < TRIES) await ctx.core.audit('clock_number_shut', 'staff', who, { minutes: WAIT_MIN });
		return NO;
	}
	await ctx.db.run(`UPDATE ${N} SET tries = 0, wait_until = NULL WHERE staff_id = ?`, who);
	await closeForgotten(ctx);
	const last = await ctx.db.get<{ in_at: string; out_at: string | null; forgot_at: string | null }>(
		`SELECT in_at, out_at, forgot_at FROM ${S} WHERE staff_id = ? AND removed_at IS NULL ORDER BY in_at DESC, id DESC LIMIT 1`, who
	);
	const since = last ? ctx.now.getTime() - new Date(last.out_at ?? last.in_at).getTime() : Infinity;
	if (last && !last.forgot_at && since < TWICE_MS) return { ok: false, why: 'twice', message: `${row.name}, you clocked ${last.out_at ? 'out' : 'in'} a moment ago. Nothing changed.` };
	const way = last && !last.out_at ? 'out' : 'in';
	const r = await clock({ ...ctx, staffId: who }, way, '', true);
	if (!r.ok) return { ok: false, why: 'twice', message: `${row.name}: ${r.message}` };
	const note = way === 'in' && last?.forgot_at ? `You didn’t clock out of your shift from ${when(last.in_at, ctx.zone)}. It isn’t counted until an administrator puts in when you left.` : '';
	return { ok: true, name: row.name, way, message: way === 'in' ? `Clocked in at ${timeOnly(now, ctx.zone)}.` : r.message, note };
}
