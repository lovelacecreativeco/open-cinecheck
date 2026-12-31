// What the crew of a booking costs and what the customer pays for it. A cost nobody wrote is said, and never counted as zero.
import type { BookingCost, ExtraCharge, HookContext } from '../../lib/plugin-api.ts';
import { countOf, countWords, HOLDS, HOME, PEOPLE, placesOn, SEE_COST, stateOf, sumFor, type Place } from './store.ts';

type Ctx = Pick<HookContext, 'db' | 'core' | 'zone'>;
export const crewOf = (booking: number) => `${HOME}/booking?id=${booking}` as const;
const HELD = HOLDS.replace(/[()' ]/g, '').split(',');

/** What a place costs: what it came to, what the person on it gets, or what was planned. `cents` null when nobody can say. */
export function costOf(p: Place, zone: string): { cents: number | null; why: 'rate' | 'hours' | null; how: string } {
	if (p.paid_cents !== null) return { cents: p.paid_cents, why: null, how: '' };
	const cents = p.person_id ? p.pay_cents : p.plan_cents, per = p.person_id ? p.pay_per ?? 'day' : p.per;
	if (cents === null) return { cents: null, why: 'rate', how: '' };
	const sum = sumFor(p, cents, per, zone);
	return sum === null ? { cents: null, why: 'hours', how: '' } : { cents: sum, why: null, how: countWords(countOf(p, per, zone)!, per) };
}

/** Places whose cost is counted here. What staff cost comes from Time on bookings when that is on: never from both. */
export async function countedHere(ctx: Pick<HookContext, 'db' | 'core'>, places: Place[]): Promise<Place[]> {
	if (!places.some((p) => p.person_id) || !(await ctx.core.installed()).includes('booking-time')) return places;
	const staff = new Set((await ctx.db.all<{ id: number }>(`SELECT id FROM ${PEOPLE} WHERE kind = 'staff'`)).map((r) => Number(r.id)));
	return places.filter((p) => !p.person_id || !staff.has(p.person_id) || p.paid_cents !== null);
}

/** The `bookingCosts` hook: a line for each place. Staff are left to Time on bookings when it is on: never counted twice. */
export async function bookingSums(ctx: Ctx, ids: number[]): Promise<BookingCost[]> {
	const places = await countedHere(ctx, (await placesOn(ctx.db, ids)).filter((p) => HELD.includes(p.status)));
	if (!places.length) return [];
	const permission = (await ctx.core.installed()).includes('profit') ? 'profit.use' : SEE_COST;
	return places.flatMap((p): BookingCost[] => {
		// A place nobody was on by the time the job was over cost nothing.
		if (!p.person_id && p.paid_cents === null && p.status === 'returned') return [];
		const c = costOf(p, ctx.zone), it = { bookingId: p.booking_id, href: crewOf(p.booking_id), permission }, who = p.person ? `${p.role}, ${p.person}` : p.role;
		if (c.cents === null) return [{ ...it, label: c.why === 'hours' ? `How many hours: ${who}` : `What ${p.person ? `${p.person} gets as ${p.role}` : `a place for crew costs: ${p.role}`}`, cents: 0, missing: true }];
		const s = stateOf(p);
		return [{ ...it, label: `Crew: ${who}${c.how ? ` (${c.how})` : ''}`, cents: c.cents, stage: p.paid_cents !== null ? 'final' : s === 'on' || s === 'changed' ? 'agreed' : 'planned' }];
	});
}

/** The `extraCharges` hook: what the customer pays for the crew, places alike on one line. */
export async function charges(ctx: Ctx, bookingId: number): Promise<ExtraCharge[]> {
	const lines = new Map<string, ExtraCharge>();
	for (const p of await placesOn(ctx.db, [bookingId])) {
		if (!p.bill_cents) continue;
		const per = p.bill_per ?? 'day', n = countOf(p, per, ctx.zone);
		// Hours nobody can count from the times are billed once somebody writes them; the booking's crew page says so.
		if (n === null) continue;
		const how = countWords(n, per), label = `${p.role}${how ? `, ${how}` : ''}`, unitCents = Math.round((p.bill_cents * n) / 100), key = `${label}|${unitCents}`;
		const had = lines.get(key);
		if (had) had.qty++; else lines.set(key, { label, qty: 1, unitCents });
	}
	return [...lines.values()];
}
