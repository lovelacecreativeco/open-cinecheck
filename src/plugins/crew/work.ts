// What people do with crew: keep the list, say who a booking needs, ask somebody or put them on, and take an answer. Every
// write that puts somebody on a place looks for a clash inside the same transaction.
import { randomBytes } from 'node:crypto';
import type { HookContext } from '../../lib/plugin-api.ts';
import { formatMoney } from '../../lib/money.ts';
import { parts, wall } from '../../lib/wall.ts';
import { isDay, span, toDay } from '../kit.ts';
import { busyThen, clash, type Busy } from './busy.ts';
import {
	ASK, ASKS_MOST, asksWhere, AWAY, HOME, ID, isLive, KINDS, ofStaff, PEOPLE, PEOPLE_MOST, people, PER, personOf, PLACE, PLACES_MOST, placeOf, placesOn, placesWhere, stateOf, TOKEN,
	type Ask, type Kind, type Per, type Person, type Place
} from './store.ts';

export type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'staffId' | 'settings' | 'terms'>;
export type Done<T = object> = ({ ok: true; message: string } & T) | { ok: false; message: string; field?: string };
const no = (message: string, field?: string) => ({ ok: false as const, message, ...(field ? { field } : {}) });
const GONE = no('That place isn’t here any more. Somebody may have taken it off.'), NOBODY = no('Choose somebody from the crew list.', 'person');
const OVER = no('This booking is over, so its crew stays as it was.');
/** The first word of a name, for a sentence about them. */
export const first = (name: string) => name.split(' ')[0] || name;
const spanOf = (p: Pick<Place, 'start_at' | 'end_at'>, ctx: Pick<Ctx, 'zone'>) => span(p.start_at, p.end_at, ctx.zone);
const facts = (p: Place, personId = p.person_id) => ({ booking: p.booking_id, ...(personId ? { person: personId } : {}) });

// ---------- the list ----------

/** What is written about one of the crew. Pay is left out by somebody who may not see it. */
export interface PersonInput { name: string; email: string; phone: string; does: string; notes: string; kind: Kind; pay?: { cents: number | null; per: Per } }
/** Adds somebody who isn't on staff, or a company. */
export async function addPerson(ctx: Ctx, i: PersonInput): Promise<Done<{ id: number }>> {
	if (!i.name) return no('Write their name.', 'name');
	if (i.kind === 'staff') return no('Somebody on staff is added from the list of staff.', 'kind');
	return ctx.core.transaction(async (): Promise<Done<{ id: number }>> => {
		if ((await people(ctx.db)).length >= PEOPLE_MOST) return no(`${PEOPLE_MOST} people are on the list already, the most there can be.`, 'name');
		const id = Number((await ctx.db.run(
			`INSERT INTO ${PEOPLE} (kind, name, email, phone, does, notes, rate_cents, per, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			i.kind, i.name, i.email, i.phone, i.does, i.notes, i.pay?.cents ?? null, i.pay?.per ?? 'day', ctx.now.toISOString()
		)).lastInsertRowid);
		await ctx.core.audit('crew_person_added', 'crew_member', id, { kind: i.kind });
		return { ok: true, message: `${i.name} is on the crew list.`, id };
	});
}
/** Puts somebody on staff on the list. Their name and email stay their account's. */
export async function addStaff(ctx: Ctx, staffId: number | null, does: string): Promise<Done<{ id: number }>> {
	const s = (await ctx.core.staff()).find((x) => x.id === staffId);
	if (!s) return no('Choose someone on staff.', 'staff');
	return ctx.core.transaction(async (): Promise<Done<{ id: number }>> => {
		const was = await ctx.db.get<{ id: number; removed_at: string | null }>(`SELECT id, removed_at FROM ${PEOPLE} WHERE staff_id = ?`, s.id);
		if (was && !was.removed_at) return no(`${s.name} is on the crew list already.`, 'staff');
		if (was) await ctx.db.run(`UPDATE ${PEOPLE} SET removed_at = NULL, does = ? WHERE id = ?`, does, was.id);
		const id = was
			? Number(was.id)
			: Number((await ctx.db.run(`INSERT INTO ${PEOPLE} (staff_id, kind, name, does, created_at) VALUES (?, 'staff', ?, ?, ?)`, s.id, s.name, does, ctx.now.toISOString())).lastInsertRowid);
		await ctx.core.audit('crew_person_added', 'crew_member', id, { kind: 'staff' });
		return { ok: true, message: `${s.name} is on the crew list.`, id };
	});
}
export async function changePerson(ctx: Ctx, id: number | null, i: PersonInput): Promise<Done> {
	const p = await personOf(ctx.db, id);
	if (!p || p.removed_at) return NOBODY;
	const staff = p.kind === 'staff';
	if (!staff && !i.name) return no('Write their name.', 'name');
	if (!staff && !Object.hasOwn(KINDS, i.kind)) return no('Choose what they are.', 'kind');
	if (!staff && i.kind === 'staff') return no('Somebody on staff is added from the list of staff.', 'kind');
	await ctx.db.run(
		`UPDATE ${PEOPLE} SET name = ?, email = ?, kind = ?, phone = ?, does = ?, notes = ?, rate_cents = ?, per = ? WHERE id = ?`,
		staff ? p.name : i.name, staff ? '' : i.email, staff ? 'staff' : i.kind, i.phone, i.does, i.notes, i.pay ? i.pay.cents : p.rate_cents, i.pay ? i.pay.per : p.per, p.id
	);
	await ctx.core.audit('crew_person_changed', 'crew_member', p.id, {});
	return { ok: true, message: 'Saved. What was agreed on a booking already stays as it was.' };
}
/** Takes somebody off the list. Jobs they were on keep their name; how to reach them, what they get and notes go. */
export async function removePerson(ctx: Ctx, id: number | null): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const p = await personOf(ctx.db, id);
		if (!p || p.removed_at) return NOBODY;
		const next = await toCome(ctx, p.id);
		if (next.length) return no(`${p.name} is on ${next.length === 1 ? 'a place' : `${next.length} places`} still to come, the first on #${next[0].booking_id}, ${spanOf(next[0], ctx)}. Take them off first.`);
		await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE person_id = ? AND answer = ''`, ctx.now.toISOString(), p.id);
		await ctx.db.run(`DELETE FROM ${AWAY} WHERE person_id = ?`, p.id);
		await ctx.db.run(`UPDATE ${ASK} SET words = '' WHERE person_id = ?`, p.id);
		await ctx.db.run(`UPDATE ${PEOPLE} SET removed_at = ?, name = ?, email = '', phone = '', notes = '', rate_cents = NULL WHERE id = ?`, ctx.now.toISOString(), p.name, p.id);
		await ctx.core.audit('crew_person_removed', 'crew_member', p.id, {});
		return { ok: true, message: `${p.name} is off the crew list. Bookings they worked on keep their name.` };
	});
}
/** Places somebody is on that aren't over, on bookings that go on. */
export const toCome = (ctx: Pick<Ctx, 'db' | 'now'>, personId: number): Promise<Place[]> =>
	placesWhere(ctx.db, `p.person_id = ? AND b.status IN ('reserved', 'out') AND p.end_at > ?`, personId, ctx.now.toISOString());

export async function addAway(ctx: Ctx, personId: number | null, from: string, to: string, note: string): Promise<Done> {
	const p = await personOf(ctx.db, personId), until = to || from;
	if (!p || p.removed_at) return NOBODY;
	if (!isDay(from)) return no('Choose the first day.', 'from');
	if (!isDay(until)) return no('Choose the last day.', 'to');
	if (until < from) return no('The last day is before the first.', 'to');
	const id = Number((await ctx.db.run(`INSERT INTO ${AWAY} (person_id, from_on, to_on, note) VALUES (?, ?, ?, ?)`, p.id, from, until, note)).lastInsertRowid);
	await ctx.core.audit('crew_away', 'crew_member', p.id, { away: id });
	const hit = (await toCome(ctx, p.id)).filter((x) => toDay(new Date(x.start_at), ctx.zone) <= until && toDay(new Date(Date.parse(x.end_at) - 1), ctx.zone) >= from);
	return { ok: true, message: hit.length ? `Saved. ${first(p.name)} is still on #${[...new Set(hit.map((x) => x.booking_id))].join(', #')} then: find somebody else, or leave it if they come anyway.` : 'Saved.' };
}
export async function dropAway(ctx: Ctx, id: number | null): Promise<Done<{ person: number }>> {
	const a = id ? await ctx.db.get<{ person_id: number }>(`SELECT person_id FROM ${AWAY} WHERE id = ?`, id) : undefined;
	if (!a) return no('Those days aren’t here any more.');
	await ctx.db.run(`DELETE FROM ${AWAY} WHERE id = ?`, id);
	await ctx.core.audit('crew_away', 'crew_member', Number(a.person_id), {});
	return { ok: true, message: 'Taken off.', person: Number(a.person_id) };
}

// ---------- places ----------

/** What a place costs and what the customer pays for it. `paid` is what it came to in the end; left out, that stays. */
export interface Money { cost: number | null; per: Per; hours: number | null; bill: number | null; billPer: Per; paid?: number | null }
/** What a place is. Money is left out by somebody who may not see it. */
export interface PlaceInput { role: string; start: Date | null; end: Date | null; where: string; note: string; money?: Money }
/** The longest one place may last. */
const LONGEST_DAYS = 366;
function readTimes(i: PlaceInput): { ok: true; start: string; end: string } | ReturnType<typeof no> {
	if (!i.role) return no('Say what they do, like “Grip” or “Driver”.', 'role');
	if (!i.start) return no('Choose when they start.', 'start');
	if (!i.end) return no('Choose when they are done.', 'end');
	if (i.end <= i.start) return no('They would be done before they start.', 'end');
	if (i.end.getTime() - i.start.getTime() > LONGEST_DAYS * 864e5) return no('At most a year at once.', 'end');
	return { ok: true, start: i.start.toISOString(), end: i.end.toISOString() };
}
/** Adds places for one or several people who do the same at the same time. */
export async function addPlaces(ctx: Ctx, bookingId: number | null, count: number, i: PlaceInput): Promise<Done<{ ids: number[] }>> {
	const t = readTimes(i);
	if (!t.ok) return t;
	if (!Number.isInteger(count) || count < 1 || count > 20) return no('Add from 1 to 20 at once.', 'count');
	return ctx.core.transaction(async (): Promise<Done<{ ids: number[] }>> => {
		const b = bookingId ? await ctx.core.booking(bookingId) : undefined;
		if (!b) return no('That booking isn’t here.', 'booking');
		if (b.status !== 'reserved' && b.status !== 'out') return OVER;
		if ((await placesOn(ctx.db, [b.id])).length + count > PLACES_MOST) return no(`At most ${PLACES_MOST} places on one booking.`, 'count');
		const ids: number[] = [], m = i.money;
		for (let n = 0; n < count; n++) {
			const id = Number((await ctx.db.run(
				`INSERT INTO ${PLACE} (booking_id, role, start_at, end_at, at_where, note, plan_cents, per, hours, bill_cents, bill_per, for_from, for_to, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				b.id, i.role, t.start, t.end, i.where, i.note, m?.cost ?? null, m?.per ?? 'day', m?.hours ?? null, m?.bill || null, m?.bill ? m.billPer : null, b.pickup_at, b.return_at, ctx.staffId, ctx.now.toISOString()
			)).lastInsertRowid);
			ids.push(id);
			await ctx.core.audit('crew_place_added', 'crew_place', id, { booking: b.id });
		}
		return { ok: true, message: count === 1 ? `A place for ${i.role} is on the booking. Find somebody for it.` : `${count} places for ${i.role} are on the booking. Find somebody for each.`, ids };
	});
}
/** Changes a place. Whoever is on it stays, unless they are on another booking at the new time; what they said yes to is kept beside it. */
export async function changePlace(ctx: Ctx, id: number | null, i: PlaceInput): Promise<Done> {
	const t = readTimes(i);
	if (!t.ok) return t;
	return ctx.core.transaction(async (): Promise<Done> => {
		const p = await placeOf(ctx.db, id);
		if (!p) return GONE;
		if (p.status === 'cancelled') return OVER;
		const who = await personOf(ctx.db, p.person_id), moved = t.start !== p.start_at || t.end !== p.end_at;
		if (who && moved) {
			const c = await clash(ctx, who, { ...p, start_at: t.start, end_at: t.end });
			if (c) return no(`${who.name} is on #${c.booking_id} then, as ${c.role}, ${spanOf(c, ctx)}. Take them off this place first, or choose other times.`, 'start');
		}
		await ctx.db.run(
			`UPDATE ${PLACE} SET role = ?, start_at = ?, end_at = ?, at_where = ?, note = ?, told_at = ?, for_from = ?, for_to = ? WHERE id = ?`,
			i.role, t.start, t.end, i.where, i.note, moved ? null : p.told_at, p.pickup_at, p.return_at, p.id
		);
		if (i.money) await writeMoney(ctx, p, i.money);
		// What somebody was asked is what they would say yes to: the old question can't be answered any more.
		if (moved) await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE place_id = ? AND answer = ''`, ctx.now.toISOString(), p.id);
		await ctx.core.audit('crew_place_changed', 'crew_place', p.id, facts(p));
		return { ok: true, message: moved && who ? `Saved. ${first(who.name)} said yes to the old times: tell them, and put them on again.` : moved && p.asked ? 'Saved. Whoever was asked was asked for the old times: ask them again.' : 'Saved.' };
	});
}
export async function removePlace(ctx: Ctx, id: number | null): Promise<Done<{ booking: number }>> {
	return ctx.core.transaction(async (): Promise<Done<{ booking: number }>> => {
		const p = await placeOf(ctx.db, id);
		if (!p) return GONE;
		if (p.status === 'returned' && p.person_id) return no('Somebody worked it, so it stays on the record. If nobody did, take them off it first.');
		if (p.person_id && isLive(p)) await tellOff(ctx, p, (await personOf(ctx.db, p.person_id))!);
		await ctx.db.run(`DELETE FROM ${PLACE} WHERE id = ?`, p.id);
		await ctx.core.audit('crew_place_removed', 'crew_place', p.id, facts(p));
		return { ok: true, message: `The place for ${p.role} is taken off.`, booking: p.booking_id };
	});
}
const writeMoney = (ctx: Ctx, p: Place, m: Money) =>
	ctx.db.run(
		`UPDATE ${PLACE} SET plan_cents = ?, per = ?, pay_cents = ?, pay_per = ?, hours = ?, bill_cents = ?, bill_per = ?, paid_cents = ? WHERE id = ?`,
		m.cost, m.per, p.person_id ? m.cost : null, p.person_id && m.cost !== null ? m.per : null, m.hours, m.bill || null, m.bill ? m.billPer : null, m.paid === undefined ? p.paid_cents : m.paid, p.id
	);
/** Writes what a place costs, what the customer pays for it, and what it came to. */
export async function saveMoney(ctx: Ctx, id: number | null, m: Money): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const p = await placeOf(ctx.db, id);
		if (!p) return GONE;
		await writeMoney(ctx, p, m);
		await ctx.core.audit('crew_cost_set', 'crew_place', p.id, facts(p));
		return { ok: true, message: p.asked && m.cost !== p.plan_cents ? 'Saved. Whoever is asked already was told the pay from before: take the question back and ask again to change it.' : 'Saved.' };
	});
}
/** Writes what somebody usually gets. What was agreed on a booking stays. */
export async function savePay(ctx: Ctx, id: number | null, cents: number | null, per: Per): Promise<Done> {
	const p = await personOf(ctx.db, id);
	if (!p || p.removed_at) return NOBODY;
	await ctx.db.run(`UPDATE ${PEOPLE} SET rate_cents = ?, per = ? WHERE id = ?`, cents, per, p.id);
	await ctx.core.audit('crew_pay_set', 'crew_member', p.id, {});
	return { ok: true, message: 'Saved. What was agreed on a booking already stays as it was.' };
}

/** Whether the booking has moved since a place was planned. */
export const bookingMoved = (p: Place) => isLive(p) && (p.for_from !== p.pickup_at || p.for_to !== p.return_at);
/** The clock on the wall of an instant, as a number to count with. */
const clock = (iso: string, zone: string) => { const x = parts(new Date(iso), zone); return Date.UTC(x.y, x.mo - 1, x.d, x.h, x.mi); };
/** Where a place goes when its booking moves: what began or ended with the booking still does, the rest moves as its start did. */
export function follow(p: Pick<Place, 'start_at' | 'end_at' | 'for_from' | 'for_to' | 'pickup_at' | 'return_at'>, zone: string): { start: string; end: string } {
	const by = clock(p.pickup_at, zone) - clock(p.for_from, zone);
	const move = (iso: string) => { const d = new Date(clock(iso, zone) + by); return wall(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), zone).toISOString(); };
	const start = p.start_at === p.for_from ? p.pickup_at : move(p.start_at), end = p.end_at === p.for_to ? p.return_at : move(p.end_at);
	return { start, end: end > start ? end : move(p.end_at) };
}
/** The booking moved: its crew moves along, or stays as planned. Somebody who is on another booking at the new time stops it, by name. */
export async function moveAlong(ctx: Ctx, bookingId: number | null, along: boolean): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const moved = (await placesOn(ctx.db, bookingId ? [bookingId] : [])).filter(bookingMoved);
		if (!moved.length) return no('Its crew is planned for the times it has now.');
		// Everybody is looked at before anything is written: a refusal leaves the whole crew where it was.
		const next: Array<{ p: Place; who: Person | undefined; t: { start: string; end: string } }> = [];
		for (const p of moved) {
			const t = along ? follow(p, ctx.zone) : { start: p.start_at, end: p.end_at }, who = await personOf(ctx.db, p.person_id);
			if (new Date(t.end).getTime() - new Date(t.start).getTime() > LONGEST_DAYS * 864e5) return no('This one has no end yet, so its crew can’t move along by itself. Change the times of each place.');
			const c = who && along ? await clash(ctx, who, { ...p, start_at: t.start, end_at: t.end }) : undefined;
			if (c) return no(`${who!.name} is on #${c.booking_id} then, as ${c.role}, ${spanOf(c, ctx)}. Take them off this one first, then move the rest.`);
			next.push({ p, who, t });
		}
		let told = 0;
		for (const { p, who, t } of next) {
			const other = t.start !== p.start_at || t.end !== p.end_at;
			await ctx.db.run(`UPDATE ${PLACE} SET start_at = ?, end_at = ?, for_from = ?, for_to = ?, told_at = ? WHERE id = ?`, t.start, t.end, p.pickup_at, p.return_at, other ? null : p.told_at, p.id);
			if (!other) continue;
			if (who) told++;
			await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE place_id = ? AND answer = ''`, ctx.now.toISOString(), p.id);
			await ctx.core.audit('crew_place_changed', 'crew_place', p.id, facts(p));
		}
		return { ok: true, message: !along ? 'The crew stays as planned.' : told ? `The crew moved along. ${told === 1 ? 'Somebody' : `${told} people`} said yes to the old times: ask them again, or put them on again once they know.` : 'The crew moved along.' };
	});
}

// ---------- asking and putting on ----------

/** The staff's own page of what they are asked and on, or the link of anybody else. '' when the program doesn't know its own address. */
export const askLink = (ctx: Pick<Ctx, 'core'>, a: Pick<Ask, 'token'>) => (ctx.core.origin() ? `${ctx.core.origin()}/pub/${ID}/ask/${a.token}` : '');
const payWords = async (ctx: Pick<Ctx, 'core'>, cents: number | null, per: Per | null) =>
	cents === null ? '' : `${formatMoney(cents, (await ctx.core.currency?.()) ?? 'USD')} ${PER[per ?? 'day']}`;
const wordsFor = async (ctx: Ctx, p: Place, who: Person, link: string, pay: string) => ({
	name: first(who.name), role: p.role, when: spanOf(p, ctx), where: p.at_where || 'We will tell you', pay: pay || 'As agreed', note: p.note, link
});

/** Asks people for a place. Whoever says yes first has it. Somebody asked already isn't asked twice. */
export async function ask(ctx: Ctx, placeId: number | null, personIds: number[]): Promise<Done<{ ids: number[] }>> {
	const made = await ctx.core.transaction(async (): Promise<Done<{ ids: number[]; emailed: string[]; links: string[] }>> => {
		const p = await placeOf(ctx.db, placeId);
		if (!p) return GONE;
		if (!isLive(p)) return OVER;
		if (new Date(p.end_at) <= ctx.now) return no('That time is over.');
		const again = stateOf(p) === 'changed';
		if (p.person_id && !again) return no(`${p.person} is on it already.`);
		const ids = [...new Set(personIds)], who = (await Promise.all(ids.map((id) => personOf(ctx.db, id)))).filter((x): x is Person => !!x && !x.removed_at);
		if (!who.length) return NOBODY;
		if (again && who.some((x) => x.id !== p.person_id)) return no(`${p.person} is still on it. Take them off before you ask somebody else.`);
		const open = await asksWhere(ctx.db, `a.place_id = ? AND a.answer = ''`, p.id), fresh = who.filter((x) => !open.some((a) => a.person_id === x.id));
		if (!fresh.length) return no(who.length === 1 ? `${who[0].name} is asked already.` : 'They are all asked already.');
		if (open.length + fresh.length > ASKS_MOST) return no(`At most ${ASKS_MOST} people asked at once.`);
		const out: number[] = [], emailed: string[] = [], links: string[] = [];
		// All of them are looked at first: a refusal asks nobody.
		for (const x of fresh) {
			const c = await clash(ctx, x, p);
			if (c) return no(`${x.name} is on #${c.booking_id} then, as ${c.role}, ${spanOf(c, ctx)}.`, 'person');
		}
		for (const x of fresh) {
			const token = randomBytes(24).toString('hex'), agreed = again && p.pay_cents !== null;
			const cents = agreed ? p.pay_cents : p.plan_cents ?? x.rate_cents, per = agreed ? p.pay_per : p.plan_cents !== null ? p.per : x.per;
			const id = Number((await ctx.db.run(
				`INSERT INTO ${ASK} (place_id, person_id, token, start_at, end_at, pay_cents, pay_per, asked_at, asked_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				p.id, x.id, token, p.start_at, p.end_at, cents, cents === null ? null : per, ctx.now.toISOString(), ctx.staffId
			)).lastInsertRowid);
			out.push(id);
			await ctx.core.audit('crew_asked', 'crew_place', p.id, facts(p, x.id));
			const r = await ctx.core.autoEmail(`${ID}.asked`, {
				to: x.email, once: `ask:${id}`, about: { entity: 'crew_place', id: p.id }, bookingId: p.booking_id, data: facts(p, x.id), until: new Date(p.start_at),
				values: await wordsFor(ctx, p, x, askLink(ctx, { token }), await payWords(ctx, cents, per))
			});
			if (x.staff_id) await ctx.core.notify?.({ staffIds: [x.staff_id], title: `Can you do ${p.role}, ${spanOf(p, ctx)}?`.slice(0, 140), href: `${HOME}/mine`, kind: `${ID}.asked` });
			if (r.did === 'queued' || r.did === 'taken') emailed.push(first(x.name)); else if (!x.staff_id) links.push(first(x.name));
		}
		return { ok: true, message: '', ids: out, emailed, links };
	});
	if (!made.ok) return made;
	const names = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(', ')} and ${x.at(-1)}` : x[0]);
	return {
		ok: true, ids: made.ids,
		message: made.links.length
			? `Asked. No email went to ${names(made.links)}: send ${made.links.length === 1 ? 'them the link below' : 'each their link below'}.`
			: made.emailed.length ? `Asked, by email to ${names(made.emailed)}. You hear when they answer.` : 'Asked. They see it on their own page, under Your jobs.'
	};
}
/** Takes a question back. */
export async function stopAsk(ctx: Ctx, id: number | null): Promise<Done<{ place: number }>> {
	return ctx.core.transaction(async (): Promise<Done<{ place: number }>> => {
		const a = id ? (await asksWhere(ctx.db, 'a.id = ?', id))[0] : undefined;
		if (!a) return no('That isn’t here any more.');
		const r = await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE id = ? AND answer = ''`, ctx.now.toISOString(), a.id);
		if (!r.changes) return no(`${first(a.person)} has answered already.`);
		await ctx.core.audit('crew_ask_stopped', 'crew_place', a.place_id, { person: a.person_id });
		return { ok: true, message: `${first(a.person)} isn’t asked any more. Their link says so.`, place: a.place_id };
	});
}
/** What stands in the way of putting somebody on a place: away, or something another plugin knows. Nothing about this booking itself. */
const inTheWay = async (ctx: Ctx, who: Person, p: Place): Promise<Busy[]> =>
	who.kind === 'company' ? [] : (await busyThen(ctx, [who], new Date(p.start_at), new Date(p.end_at))).filter((b) => b.bookingId !== p.booking_id);
const wayWords = (b: Busy, ctx: Pick<Ctx, 'zone'>) => (b.off ? `${b.what.toLowerCase()} then` : `${b.what}, ${span(b.start, b.end, ctx.zone)}`);

/** Writes somebody on a place. Inside a transaction, and only after `clash` said nothing. */
async function seat(ctx: Ctx, p: Place, who: Person, pay: { cents: number | null; per: Per | null }): Promise<void> {
	const at = ctx.now.toISOString();
	await ctx.db.run(
		`UPDATE ${PLACE} SET person_id = ?, agreed_start = start_at, agreed_end = end_at, pay_cents = ?, pay_per = ?, told_at = NULL WHERE id = ?`,
		who.id, pay.cents, pay.cents === null ? null : pay.per, p.id
	);
	await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE place_id = ? AND answer = '' AND person_id <> ?`, at, p.id, who.id);
}
/** Staff put somebody on: their own people, or somebody who said yes on the phone. `anyway` is for a day they are away. */
export async function putOn(ctx: Ctx, placeId: number | null, personId: number | null, anyway: boolean): Promise<Done & { away?: true }> {
	return ctx.core.transaction(async (): Promise<Done & { away?: true }> => {
		const p = await placeOf(ctx.db, placeId), who = await personOf(ctx.db, personId);
		if (!p) return GONE;
		if (p.status === 'cancelled') return OVER;
		if (!who || who.removed_at) return NOBODY;
		const same = p.person_id === who.id;
		if (p.person_id && !same) return no(`${p.person} is on it. Take them off first.`);
		if (same && stateOf(p) === 'on') return no(`${who.name} is on it already.`);
		const c = await clash(ctx, who, p);
		if (c) return no(`${who.name} is on #${c.booking_id} then, as ${c.role}, ${spanOf(c, ctx)}.`, 'person');
		const way = await inTheWay(ctx, who, p), off = way.find((b) => b.off);
		if (off && !anyway) return { ...no(`${who.name} is ${wayWords(off, ctx)}. Put them on anyway if they come all the same.`, 'person'), away: true };
		const pay = same ? { cents: p.pay_cents, per: p.pay_per } : p.plan_cents !== null ? { cents: p.plan_cents, per: p.per } : { cents: who.rate_cents, per: who.per };
		await seat(ctx, p, who, pay);
		// Somebody who was asked and then said yes on the phone has said yes.
		await ctx.db.run(`UPDATE ${ASK} SET answer = 'yes', answered_at = ? WHERE place_id = ? AND person_id = ? AND answer = ''`, ctx.now.toISOString(), p.id, who.id);
		await ctx.core.audit('crew_put_on', 'crew_place', p.id, facts(p, who.id));
		if (who.staff_id && who.staff_id !== ctx.staffId) await ctx.core.notify?.({ staffIds: [who.staff_id], title: `You are on: ${p.role}, ${spanOf(p, ctx)}`.slice(0, 140), href: `${HOME}/mine`, kind: `${ID}.on` });
		const rest = way.filter((b) => !b.off);
		return { ok: true, message: `${who.name} is on it.${rest.length ? ` Look at their day: ${rest.slice(0, 2).map((b) => wayWords(b, ctx)).join('; ')}.` : ''}` };
	});
}
/** Tells somebody that a place isn't theirs any more: the event, an email while it is on, and the bell for staff. */
async function tellOff(ctx: Ctx, p: Place, who: Person): Promise<void> {
	await ctx.core.audit('crew_off', 'crew_place', p.id, facts(p, who.id));
	if (new Date(p.end_at) <= ctx.now) return;
	await ctx.core.autoEmail(`${ID}.off`, {
		to: who.email, about: { entity: 'crew_place', id: p.id }, bookingId: p.booking_id, data: facts(p, who.id), until: new Date(p.end_at), values: { name: first(who.name), role: p.role, when: spanOf(p, ctx) }
	});
	if (who.staff_id && who.staff_id !== ctx.staffId) await ctx.core.notify?.({ staffIds: [who.staff_id], title: `Not needed any more: ${p.role}, ${spanOf(p, ctx)}`.slice(0, 140), href: `${HOME}/mine`, kind: `${ID}.on` });
}
const FREE = 'person_id = NULL, agreed_start = NULL, agreed_end = NULL, pay_cents = NULL, pay_per = NULL, paid_cents = NULL, told_at = NULL';
/** Staff take somebody off a place, and it is open again. */
export async function takeOff(ctx: Ctx, placeId: number | null): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const p = await placeOf(ctx.db, placeId), who = await personOf(ctx.db, p?.person_id ?? null);
		if (!p) return GONE;
		if (!who) return no('Nobody is on it.');
		await ctx.db.run(`UPDATE ${PLACE} SET ${FREE} WHERE id = ?`, p.id);
		await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE place_id = ? AND person_id = ? AND answer IN ('', 'yes')`, ctx.now.toISOString(), p.id, who.id);
		await tellOff(ctx, p, who);
		const told = isLive(p) && new Date(p.end_at) > ctx.now && !(await ctx.core.autoEmailReady(`${ID}.off`)) && !who.staff_id;
		return { ok: true, message: `${who.name} is off it.${told ? ' No email goes for that: tell them yourself.' : ''}` };
	});
}

/** What somebody may still say to a question. */
export type AskState = 'open' | 'on' | 'taken' | 'said_no' | 'stopped' | 'off' | 'over' | 'moved';
export function askState(a: Ask, p: Place | undefined, now: Date): AskState {
	if (!p || !isLive(p)) return p?.status === 'returned' ? 'over' : 'off';
	if (new Date(p.end_at) <= now) return 'over';
	if (a.answer === 'yes' && p.person_id === a.person_id) return p.start_at === a.start_at && p.end_at === a.end_at ? 'on' : 'moved';
	if (a.answer === 'no' || a.answer === 'out') return 'said_no';
	if (a.answer === 'late' || (p.person_id && p.person_id !== a.person_id)) return 'taken';
	return a.answer === '' ? 'open' : 'stopped';
}
/** The question behind a link, with its place. */
export async function askByToken(ctx: Pick<Ctx, 'db'>, token: string): Promise<{ a: Ask; p: Place } | undefined> {
	const a = TOKEN.test(token) ? (await asksWhere(ctx.db, 'a.token = ?', token))[0] : undefined, p = a && (await placeOf(ctx.db, a.place_id));
	return a && p ? { a, p } : undefined;
}
type Heard = Done<{ p?: Place; who?: Person; by?: number | null; kind?: 'yes' | 'no' | 'out' }>;
/** Takes somebody off a place at their own word, before it has begun. */
async function off(ctx: Ctx, p: Place, who: Person, by: number | null, words: string): Promise<Heard> {
	if (new Date(p.start_at) <= ctx.now) return no('It has begun already. Call the people who asked you.');
	await ctx.db.run(`UPDATE ${PLACE} SET ${FREE} WHERE id = ?`, p.id);
	await ctx.db.run(`UPDATE ${ASK} SET answer = 'out', answered_at = ?, words = ? WHERE place_id = ? AND person_id = ? AND answer = 'yes'`, ctx.now.toISOString(), words, p.id, who.id);
	await ctx.core.audit('crew_backed_out', 'crew_place', p.id, facts(p, who.id));
	return { ok: true, message: 'You are off it, and they know. Thank you for saying so.', p, who, by, kind: 'out' };
}
/** Somebody on staff can't come after all, on a place they were put on or said yes to. */
export async function backOut(ctx: Ctx, placeId: number | null, words: string): Promise<Done> {
	return tell(ctx, words, await ctx.core.transaction(async (): Promise<Heard> => {
		const p = await placeOf(ctx.db, placeId), who = await ofStaff(ctx.db, ctx.staffId);
		if (!p || !who || p.person_id !== who.id || !isLive(p)) return no('You aren’t on this one.');
		return off(ctx, p, who, p.created_by, words);
	}));
}
/** Whoever is asked answers for themselves: yes or no, once; and a yes taken back while the work hasn't begun. */
export async function answer(ctx: Ctx, askId: number, say: 'yes' | 'no' | 'out', words: string): Promise<Done> {
	return tell(ctx, words, await ctx.core.transaction(async (): Promise<Heard> => {
		const a = (await asksWhere(ctx.db, 'a.id = ?', askId))[0], p = a && (await placeOf(ctx.db, a.place_id)), who = a && (await personOf(ctx.db, a.person_id));
		if (!a || !p || !who) return no('This isn’t here any more.');
		const st = askState(a, p, ctx.now), at = ctx.now.toISOString();
		const write = (what: string) => ctx.db.run(`UPDATE ${ASK} SET answer = ?, answered_at = ?, words = ? WHERE id = ?`, what, at, words, a.id);
		if (say === 'out') {
			if (st !== 'on' && st !== 'moved') return no('You aren’t on this one.');
			return off(ctx, p, who, a.asked_by, words);
		}
		if (st === 'taken') { if (say === 'yes' && a.answer === '') await write('late'); return say === 'yes' ? no('Somebody else said yes first. Thank you for answering.') : { ok: true, message: 'Thank you for answering.' }; }
		if (st !== 'open') return no(st === 'on' ? 'You said yes already.' : st === 'said_no' ? 'You said no already. Call the people who asked you if that has changed.' : 'This can’t be answered any more.');
		if (say === 'no') {
			// Asked again because the times changed: a no to the new ones takes them off.
			if (p.person_id === who.id) { await write('no'); return off(ctx, p, who, a.asked_by, words); }
			await write('no');
			await ctx.core.audit('crew_no', 'crew_place', p.id, facts(p, who.id));
			return { ok: true, message: 'Thank you for saying so. They ask somebody else.', p, who, by: a.asked_by, kind: 'no' };
		}
		if (await clash(ctx, who, p)) return no('You are on another job of ours at that time. Call the people who asked you, and one of the two can be changed.');
		await write('yes');
		await seat(ctx, p, who, { cents: a.pay_cents, per: a.pay_per });
		await ctx.core.audit('crew_yes', 'crew_place', p.id, facts(p, who.id));
		return { ok: true, message: 'You are on it. Thank you!', p, who, by: a.asked_by, kind: 'yes' };
	}));
}
/** Passes an answer on to whoever asked, once it is written. */
async function tell(ctx: Ctx, words: string, r: Heard): Promise<Done> {
	if (!r.ok) return r;
	if (r.kind && r.p && r.who) await heard(ctx, r.p, r.who, r.by ?? r.p.created_by, r.kind, words);
	return { ok: true, message: r.message };
}
const SAID = { yes: 'said yes', no: 'said no', out: 'can’t come after all' } as const;
/** Whoever asked hears the answer. */
async function heard(ctx: Ctx, p: Place, who: Person, asker: number | null, kind: keyof typeof SAID, words: string): Promise<void> {
	const s = asker ? await ctx.db.get<{ email: string; name: string }>('SELECT email, name FROM staff WHERE id = ? AND removed_at IS NULL', asker) : undefined;
	const said = `${who.name} ${SAID[kind]}`;
	await ctx.core.autoEmail(`${ID}.answered`, {
		to: s?.email ?? '', about: { entity: 'crew_place', id: p.id }, bookingId: p.booking_id, data: { ...facts(p, who.id), answer: kind },
		values: { person: who.name, answer: SAID[kind], role: p.role, when: spanOf(p, ctx), words, link: ctx.core.origin() ? `${ctx.core.origin()}/admin${HOME}/booking?id=${p.booking_id}` : '' }
	});
	await ctx.core.notify?.({ ...(s && asker ? { staffIds: [asker] } : { role: 'admin' as const }), title: `${said}: ${p.role}, ${spanOf(p, ctx)}`.slice(0, 140), href: `${HOME}/place?id=${p.id}`, kind: `${ID}.answered` });
}

// ---------- what follows by itself ----------

/** A booking was cancelled: everybody on it is told, and nothing they were asked can be answered. They stay on the record. */
export async function bookingOff(ctx: Ctx, bookingId: number): Promise<void> {
	await ctx.core.transaction(async () => {
		for (const p of await placesOn(ctx.db, [bookingId])) {
			await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE place_id = ? AND answer = ''`, ctx.now.toISOString(), p.id);
			const who = await personOf(ctx.db, p.person_id);
			if (!who) continue;
			await tellOff(ctx, p, who);
			// They were told that it is off: if it comes back, their yes is an old one.
			await ctx.db.run(`UPDATE ${PLACE} SET agreed_start = NULL, agreed_end = NULL WHERE id = ?`, p.id);
		}
	});
}
/** A cancelled booking came back: whoever is on another one by now is taken off this one. */
export async function bookingBack(ctx: Ctx, bookingId: number): Promise<number> {
	return ctx.core.transaction(async () => {
		let n = 0;
		for (const p of await placesOn(ctx.db, [bookingId])) {
			const who = await personOf(ctx.db, p.person_id);
			if (!who || !(await clash(ctx, who, p))) continue;
			await ctx.db.run(`UPDATE ${PLACE} SET ${FREE} WHERE id = ?`, p.id);
			await ctx.core.audit('crew_off', 'crew_place', p.id, facts(p, who.id));
			n++;
		}
		return n;
	});
}
/** Places that begin soon with nobody on them: said once for each booking, to whoever is named in the settings and under the bell. */
export async function warnShort(ctx: Ctx): Promise<number> {
	const days = Number(ctx.settings.warn_days ?? 3);
	if (!(days > 0)) return 0;
	const soon = new Date(ctx.now.getTime() + days * 864e5).toISOString();
	const open = await placesWhere(ctx.db, `p.person_id IS NULL AND p.told_at IS NULL AND b.status IN ('reserved', 'out') AND p.start_at <= ? AND p.end_at > ?`, soon, ctx.now.toISOString());
	const to = String(ctx.settings.tell ?? '').split(/[,;\s]+/).filter(Boolean);
	let said = 0;
	for (const booking of new Set(open.map((p) => p.booking_id))) {
		const mine = open.filter((p) => p.booking_id === booking), names = [...new Set(mine.map((p) => p.role))].join(', '), when = spanOf(mine[0], ctx);
		await ctx.core.transaction(async () => {
			for (const p of mine) await ctx.db.run(`UPDATE ${PLACE} SET told_at = ? WHERE id = ?`, ctx.now.toISOString(), p.id);
			await ctx.core.autoEmail(`${ID}.short`, {
				to, about: { entity: 'booking', id: booking }, bookingId: booking, data: { places: mine.length },
				values: { booking: `#${booking}`, count: String(mine.length), roles: names, when, link: ctx.core.origin() ? `${ctx.core.origin()}/admin${HOME}/booking?id=${booking}` : '' }
			});
			await ctx.core.notify?.({ role: 'admin', title: `#${booking} has nobody yet for ${names}, ${when}`.slice(0, 140), href: `${HOME}/booking?id=${booking}`, kind: `${ID}.short` });
		});
		said++;
	}
	return said;
}
/** Somebody leaves the staff: their places to come go to somebody else on the crew list who is free then, or are open again. */
export async function giveOn(ctx: Ctx, staffId: number, to: { id: number; name: string } | null): Promise<string[]> {
	return ctx.core.transaction(async () => {
		const from = await ofStaff(ctx.db, staffId), next = to ? await ofStaff(ctx.db, to.id) : undefined;
		if (!from) return [];
		let given = 0;
		const open: Place[] = [], mine = await toCome(ctx, from.id);
		for (const p of mine) {
			if (next && !(await clash(ctx, next, p))) { await seat(ctx, p, next, { cents: next.rate_cents, per: next.per }); given++; } else { await ctx.db.run(`UPDATE ${PLACE} SET ${FREE} WHERE id = ?`, p.id); open.push(p); }
			await ctx.core.audit(next && !open.includes(p) ? 'crew_put_on' : 'crew_off', 'crew_place', p.id, facts(p, open.includes(p) ? from.id : next!.id));
		}
		await ctx.db.run(`UPDATE ${ASK} SET answer = 'stopped', answered_at = ? WHERE person_id = ? AND answer = ''`, ctx.now.toISOString(), from.id);
		await ctx.db.run(`UPDATE ${PEOPLE} SET removed_at = ?, name = ? WHERE id = ?`, ctx.now.toISOString(), from.name, from.id);
		const say: string[] = [];
		if (given) say.push(`${to!.name} is on ${given === 1 ? '1 crew place' : `${given} crew places`} now. Tell them.`);
		if (open.length) say.push(`Nobody yet: ${open.slice(0, 5).map((p) => `${p.role} on #${p.booking_id}, ${spanOf(p, ctx)}`).join('; ')}${open.length > 5 ? `; and ${open.length - 5} more` : ''}.`);
		return say;
	});
}
