// What keeps somebody: other bookings, days away, and whatever the other plugins that are on know of (the service `busy`).
import type { BusyTime, HookContext } from '../../lib/plugin-api.ts';
import { dayAt, marks, parseDay } from '../kit.ts';
import { awayIn, HOLDS, HOME, ID, placesWhere, type Person, type Place } from './store.ts';

type Ctx = Pick<HookContext, 'db' | 'core' | 'zone'>;
/** One thing that keeps one of the crew. `off`: they are away, so putting them on takes an "anyway". */
export interface Busy { personId: number; start: Date; end: Date; what: string; off: boolean; bookingId: number | null; href: string | null }

/** Two spans that share a moment. One that ends as the other begins doesn't. */
export const meets = (a: { start: Date; end: Date }, b: { start: Date; end: Date }) => a.start < b.end && b.start < a.end;

/** Places these people are on between two times, on bookings that hold them. */
export const onThen = async (ctx: Pick<Ctx, 'db'>, ids: number[], from: Date, to: Date): Promise<Place[]> =>
	ids.length ? placesWhere(ctx.db, `p.person_id IN (${marks(ids.length)}) AND b.status IN ${HOLDS} AND p.start_at < ? AND p.end_at > ?`, ...ids, to.toISOString(), from.toISOString()) : [];

/** The other booking somebody is on at that time, or undefined. A company sends as many as it is asked for. */
export async function clash(ctx: Pick<Ctx, 'db'>, who: Pick<Person, 'id' | 'kind'>, p: Pick<Place, 'booking_id' | 'start_at' | 'end_at'>): Promise<Place | undefined> {
	if (who.kind === 'company') return undefined;
	return (await onThen(ctx, [who.id], new Date(p.start_at), new Date(p.end_at))).find((x) => x.booking_id !== p.booking_id);
}

/** Days away and what other plugins say, for these people between two times. A plugin that fails to answer is left out. */
export async function busyThen(ctx: Ctx, who: Person[], from: Date, to: Date): Promise<Busy[]> {
	const out: Busy[] = (await awayIn(ctx, who.map((p) => p.id), from, to)).map((a) => ({
		personId: a.person_id, start: parseDay(a.from_on, ctx.zone)!, end: dayAt(parseDay(a.to_on, ctx.zone)!, 1, 0, 0, ctx.zone), what: 'Away', off: true, bookingId: null, href: `${HOME}/person?id=${a.person_id}`
	}));
	const staff = new Map(who.filter((p) => p.staff_id).map((p) => [p.staff_id!, p.id]));
	if (!staff.size) return out;
	for (const id of await ctx.core.installed()) {
		if (id === ID) continue;
		const said = await ctx.core.use<BusyTime[]>(id, 'busy', { from: from.toISOString(), to: to.toISOString() }).catch(() => null);
		for (const b of said ?? []) {
			const personId = staff.get(Number(b.staffId)), span = { start: new Date(b.start), end: new Date(b.end) };
			if (personId && meets(span, { start: from, end: to })) out.push({ personId, ...span, what: b.what, off: !!b.off, bookingId: b.bookingId ?? null, href: b.href ?? null });
		}
	}
	return out;
}
