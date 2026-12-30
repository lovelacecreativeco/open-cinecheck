// Approving hours: an administrator says a stretch of days is right for the pay run. A shift changed afterwards has to
// be approved again, so what was paid for and what stands here can't drift apart unseen.
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import { day, dayAt, parseDay } from '../kit.ts';
import { LONG_SHIFT_HOURS, S } from './shifts.ts';

/** What can be approved: over, not forgotten, not removed, and a very long one only once somebody explained it. Begun in these days. */
const READY = `removed_at IS NULL AND forgot_at IS NULL AND out_at IS NOT NULL AND in_at >= ? AND in_at < ?`;
interface One { id: number; staff_id: number; in_at: string; out_at: string; edit_reason: string }
const plural = (n: number) => `${n} ${n === 1 ? 'shift' : 'shifts'}`;

/**
 * Approves every finished shift that began in these days, for one person or everybody.
 * @param a `from` and `to` are days in the program's zone, both counted in; `staffId` narrows it to one person.
 * @returns Whether it was done, how many, and a line that also says what was left out.
 */
export async function approveHours(ctx: Ctx, a: { from: string; to: string; staffId: number | null }): Promise<{ ok: boolean; message: string; approved?: number }> {
	const from = parseDay(a.from, ctx.zone), last = parseDay(a.to, ctx.zone);
	if (!from || !last || last < from) return { ok: false, message: 'Choose both dates, the first one first.' };
	const end = dayAt(last, 1, 0, 0, ctx.zone).toISOString(), args = [from.toISOString(), end, ...(a.staffId ? [a.staffId] : [])], who = a.staffId ? ' AND staff_id = ?' : '';
	return ctx.core.transaction(async () => {
		const waiting = await ctx.db.all<One>(`SELECT id, staff_id, in_at, out_at, edit_reason FROM ${S} WHERE approved_at IS NULL AND ${READY}${who}`, ...args);
		const alone = ctx.staffId !== null && !(await ctx.db.get(`SELECT 1 AS x FROM staff WHERE role = 'admin' AND removed_at IS NULL AND id <> ?`, ctx.staffId));
		const long = (s: One) => !s.edit_reason && Date.parse(s.out_at) - Date.parse(s.in_at) > LONG_SHIFT_HOURS * 3_600_000, own = (s: One) => Number(s.staff_id) === ctx.staffId && !alone;
		const good = waiting.filter((s) => !long(s) && !own(s)), left = [
			...(waiting.some(own) ? ['Your own hours need another administrator.'] : []),
			...(waiting.some((s) => long(s) && !own(s)) ? [`${plural(waiting.filter((s) => long(s) && !own(s)).length)} over ${LONG_SHIFT_HOURS} hours: check and fix them first.`] : [])
		];
		if (!good.length) return { ok: false, message: left.join(' ') || 'Nothing waits for approval in these dates.' };
		for (const s of good) await ctx.db.run(`UPDATE ${S} SET approved_at = ?, approved_by = ? WHERE id = ? AND approved_at IS NULL`, ctx.now.toISOString(), ctx.staffId, s.id);
		// One line for each person, so a workflow can write to each of them.
		for (const id of new Set(good.map((s) => Number(s.staff_id)))) await ctx.core.audit('hours_approved', 'staff', id, {
			shifts: good.filter((s) => Number(s.staff_id) === id).length, from: a.from, to: a.to
		});
		const words = `${day(from, ctx.zone)} to ${day(last, ctx.zone)}`;
		return { ok: true, approved: good.length, message: `Approved: ${plural(good.length)}, ${words}.${left.length ? ` ${left.join(' ')}` : ''}` };
	});
}
/** Opens approved shifts of these days again, for one person or everybody. */
export async function reopenHours(ctx: Ctx, a: { from: string; to: string; staffId: number | null }): Promise<{ ok: boolean; message: string }> {
	const from = parseDay(a.from, ctx.zone), last = parseDay(a.to, ctx.zone);
	if (!from || !last || last < from) return { ok: false, message: 'Choose both dates, the first one first.' };
	const args = [from.toISOString(), dayAt(last, 1, 0, 0, ctx.zone).toISOString(), ...(a.staffId ? [a.staffId] : [])], who = a.staffId ? ' AND staff_id = ?' : '';
	return ctx.core.transaction(async () => {
		const had = await ctx.db.all<{ staff_id: number }>(`SELECT staff_id FROM ${S} WHERE approved_at IS NOT NULL AND ${READY}${who}`, ...args);
		if (!had.length) return { ok: false, message: 'Nothing is approved in these dates.' };
		await ctx.db.run(`UPDATE ${S} SET approved_at = NULL, approved_by = NULL WHERE approved_at IS NOT NULL AND ${READY}${who}`, ...args);
		for (const id of new Set(had.map((s) => Number(s.staff_id)))) await ctx.core.audit('hours_reopened', 'staff', id, {
			shifts: had.filter((s) => Number(s.staff_id) === id).length, from: a.from, to: a.to
		});
		return { ok: true, message: `Open again: ${plural(had.length)}.` };
	});
}
