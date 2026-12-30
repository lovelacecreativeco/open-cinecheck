// Clocking in and out: the one place a shift starts and ends, for a person's own page, the shared clock and the API.
import type { HookContext, PageContext } from '../../lib/plugin-api.ts';
import { hoursText, tooShort } from './hours.ts';

/** Longer than this, a shift is saved only when "Yes, it really was that long" is ticked. */
export const LONG_SHIFT_HOURS = 16;
/** The table of shifts. */
export const S = 'p_time_tracking_shifts';

/**
 * Ends the shifts nobody clocked out of, once they have run for the hours in the settings (0 never ends one). When
 * they left is not known, so such a shift ends as it began: it counts nothing until an administrator fixes it.
 * @param ctx What the page or the minute job was given.
 * @returns How many were ended.
 */
export async function closeForgotten(ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'settings'>): Promise<number> {
	const hours = Number(ctx.settings.forgot_hours ?? LONG_SHIFT_HOURS);
	if (!(hours > 0)) return 0;
	let n = 0;
	for (const s of await ctx.db.all<{ id: number; staff_id: number }>(
		`SELECT id, staff_id FROM ${S} WHERE out_at IS NULL AND removed_at IS NULL AND in_at < ? LIMIT 200`,
		new Date(ctx.now.getTime() - hours * 3_600_000).toISOString()
	)) {
		if (!(await ctx.db.run(`UPDATE ${S} SET out_at = in_at, forgot_at = ? WHERE id = ? AND out_at IS NULL`, ctx.now.toISOString(), s.id)).changes) continue;
		await ctx.core.audit('shift_forgotten', 'staff', Number(s.staff_id), { shift: Number(s.id) });
		n++;
	}
	return n;
}

/** For other plugins: finished shifts that began in these days, the ones that count. */
export async function worked(ctx: Pick<HookContext, 'db'>, args: unknown): Promise<Array<{ staffId: number; in: string; out: string }>> {
	const { from, to } = (args ?? {}) as { from?: string; to?: string };
	if (typeof from !== 'string' || typeof to !== 'string') return [];
	const rows = await ctx.db.all<{ staff_id: number; in_at: string; out_at: string }>(
		`SELECT staff_id, in_at, out_at FROM ${S} WHERE removed_at IS NULL AND out_at IS NOT NULL AND forgot_at IS NULL AND in_at >= ? AND in_at < ?`, from, to
	);
	return rows.filter((r) => !tooShort({ ...r, staff_id: Number(r.staff_id) })).map((r) => ({ staffId: Number(r.staff_id), in: r.in_at, out: r.out_at }));
}
/** For other plugins: when each of these people, at work at `at`, clocked out after it. Somebody who hasn't, or wasn't clocked in, is left out. */
export async function clockedOut(ctx: Pick<HookContext, 'db'>, args: unknown): Promise<Array<{ staffId: number; at: string }>> {
	const asked = (args as { shifts?: unknown } | null)?.shifts, out: Array<{ staffId: number; at: string }> = [];
	for (const x of (Array.isArray(asked) ? asked : []).slice(0, 500) as Array<{ staffId?: unknown; at?: unknown }>) {
		if (!Number.isInteger(x?.staffId) || typeof x.at !== 'string') continue;
		const r = await ctx.db.get<{ out_at: string }>(
			`SELECT out_at FROM ${S} WHERE staff_id = ? AND removed_at IS NULL AND forgot_at IS NULL AND in_at <= ? AND out_at >= ? ORDER BY in_at DESC LIMIT 1`, x.staffId, x.at, x.at
		);
		if (r) out.push({ staffId: x.staffId as number, at: r.out_at });
	}
	return out;
}

/**
 * Clocks in or out. One open shift per person (an index holds it, so two presses at once can't make two).
 * @param ctx What the page was given; `staffId` is whose shift it is.
 * @param dir In or out.
 * @param note A line on the shift, kept at clock-out.
 * @param shared Whether it was done at the shared clock.
 * @returns What to say.
 */
export async function clock(ctx: Pick<PageContext, 'db' | 'core' | 'staffId' | 'now'>, dir: 'in' | 'out', note = '', shared = false): Promise<{ ok: boolean; message: string }> {
	return await ctx.core.transaction(async () => {
		const open = await ctx.db.get<{ id: number; in_at: string }>(`SELECT id, in_at FROM ${S} WHERE staff_id = ? AND out_at IS NULL`, ctx.staffId);
		if (dir === 'in') {
			if (open) return { ok: false, message: 'You’re already clocked in.' };
			await ctx.db.run(`INSERT INTO ${S} (staff_id, in_at, note) VALUES (?, ?, ?)`, ctx.staffId, ctx.now.toISOString(), note);
			await ctx.core.audit('clocked_in', 'staff', ctx.staffId, { shared: shared ? 1 : 0 });
			return { ok: true, message: 'Clocked in.' };
		}
		if (!open) return { ok: false, message: 'You aren’t clocked in.' };
		await ctx.db.run(`UPDATE ${S} SET out_at = ?, note = CASE WHEN ? = '' THEN note ELSE ? END WHERE id = ? AND out_at IS NULL`, ctx.now.toISOString(), note, note, open.id);
		await ctx.core.audit('clocked_out', 'staff', ctx.staffId, { shared: shared ? 1 : 0 });
		const ms = ctx.now.getTime() - new Date(open.in_at).getTime();
		// A shift under a minute isn't counted, and the answer says so.
		if (ms > LONG_SHIFT_HOURS * 3_600_000) return {
			ok: true,
			message: `Clocked out after ${hoursText(ms / 3_600_000)}. That’s over ${LONG_SHIFT_HOURS} hours: if you forgot to clock out, ask an administrator to fix the shift. It’s marked on the hours until then.`
		};
		return { ok: true, message: ms < 60_000 ? 'Clocked out after under a minute, so it isn’t counted.' : `Clocked out after ${hoursText(ms / 3_600_000)}.` };
	});
}

