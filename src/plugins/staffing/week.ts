// Shifts in a week: who can work, who is needed where, putting a shift, telling the team, and how busy it gets.
import type { Block, FieldBlock, PageContext } from '../../lib/plugin-api.ts';
import { toWall } from '../kit.ts';
import {
	CELLS, DAY_NAMES, DAY_SHORT, STEP, cellKey, checkShift, clock, daysFor, demandOf, hoursWords, len, printOf, suggest, type Need,
	type Person, type Shift
} from './schedule.ts';
import { MIN_DAYS, handoverAverages, hourly, needsFromBusy, presenceAverages, type Busy, type LocalTime } from './busy.ts';

export const PEOPLE = 'p_staffing_people';
export const AV = 'p_staffing_avail';
export const NEEDS = 'p_staffing_needs';
export const SH = 'p_staffing_shifts';
export const LOOKBACK_DAYS = 365;
/** A lab visit nobody checked out of counts for at most this long. */
const VISIT_CAP_MIN = 4 * 60;

export type Ctx = Pick<PageContext, 'db' | 'core' | 'settings' | 'staffId' | 'now' | 'zone'>;
export interface Place { key: string; name: string; kind: 'counter' | 'lab' }
export interface ShiftRow { id: number; staff_id: number; place: string; weekday: number; start_min: number; end_min: number; published: number; name: string }
const minuteOf = (hhmm: unknown, fallback: number) => {
	const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const days = (ctx: Pick<Ctx, 'settings'>) => daysFor(ctx.settings.days);
export const openHours = (ctx: Pick<Ctx, 'settings'>) => ({ from: minuteOf(ctx.settings.openFrom, 9 * 60), until: minuteOf(ctx.settings.openUntil, 17 * 60) });
export const defaultMax = (ctx: Pick<Ctx, 'settings'>) => Math.round(Number(ctx.settings.defaultMax ?? 20) * 60);

/** The counter always; each open lab while Lab check in and out is installed. */
export async function places(ctx: Pick<Ctx, 'db' | 'core'>): Promise<Place[]> {
	const out: Place[] = [{ key: 'counter', name: 'The counter', kind: 'counter' }];
	if ((await ctx.core.installed()).includes('lab-checkin'))
		for (const l of await ctx.db.all<{ id: number; name: string }>(
			`SELECT id, name FROM p_lab_checkin_labs WHERE active = 1 ORDER BY lower(name)`
		)) out.push({ key: `lab:${l.id}`, name: l.name, kind: 'lab' });
	return out;
}
export const placeName = (ps: Place[], key: string) => ps.find((p) => p.key === key)?.name ?? 'A place no longer here';

/** Everyone on staff as the scheduler sees them: availability, the most a week and the hours they'd like. */
export async function people(ctx: Ctx): Promise<Person[]> {
	const staff = await ctx.core.staff();
	const rows = await ctx.db.all<{ staff_id: number; max_minutes: number | null; wish_minutes: number | null }>(`SELECT staff_id, max_minutes, wish_minutes FROM ${PEOPLE}`);
	const avail = await ctx.db.all<{ staff_id: number; weekday: number; minute: number }>(`SELECT staff_id, weekday, minute FROM ${AV}`);
	return staff.map((s) => {
		const r = rows.find((x) => x.staff_id === s.id);
		return {
			id: s.id, name: s.name, max: r?.max_minutes ?? defaultMax(ctx), wish: r?.wish_minutes ?? 0,
			avail: new Set(avail.filter((a) => a.staff_id === s.id).map((a) => cellKey(a.weekday, a.minute)))
		};
	});
}

/** The shifts of people on the staff now: one who left covers nothing, so the schedule shows the gap. */
export const shiftRows = (ctx: Pick<Ctx, 'db'>, staffId?: number) =>
	ctx.db.all<ShiftRow>(
		`SELECT s.id, s.staff_id, s.place, s.weekday, s.start_min, s.end_min, s.published, st.name FROM ${SH} s JOIN staff st ON st.id = s.staff_id WHERE st.removed_at IS NULL${staffId ? ' AND s.staff_id = ?' : ''} ORDER BY s.weekday, s.start_min, lower(st.name)`,
		...(staffId ? [staffId] : [])
	);
export const asShift = (r: ShiftRow): Shift => ({ personId: r.staff_id, place: r.place, weekday: r.weekday, start: r.start_min, end: r.end_min });
export const needRows = (ctx: Pick<Ctx, 'db'>) =>
	ctx.db.all<{ id: number; place: string; weekday: number; start_min: number; end_min: number; people: number }>(
		`SELECT id, place, weekday, start_min, end_min, people FROM ${NEEDS} ORDER BY weekday, start_min, place`
	);
const asNeed = (n: { place: string; weekday: number; start_min: number; end_min: number; people: number }): Need =>
	({ place: n.place, weekday: n.weekday, start: n.start_min, end: n.end_min, people: n.people });

/** Needs at places that exist now, on days the program schedules. */
export async function liveNeeds(ctx: Ctx): Promise<Need[]> {
	const ps = await places(ctx);
	const d = days(ctx);
	return (await needRows(ctx)).map(asNeed).filter((n) => ps.some((p) => p.key === n.place) && d.includes(n.weekday));
}

/** Save someone's availability (the ticked half hours on the program's days) and the hours they'd like. */
export async function saveAvailability(ctx: Ctx, who: number, cells: Array<{ weekday: number; minute: number }>, wish: number | null): Promise<{ ok: boolean; message: string }> {
	if (!(await ctx.core.staff()).some((s) => s.id === who)) return { ok: false, message: 'Choose someone on staff.' };
	const d = days(ctx);
	const keep = cells.filter((c) => d.includes(c.weekday) && CELLS.includes(c.minute));
	await ctx.core.transaction(async () => {
		await ctx.db.run(`DELETE FROM ${AV} WHERE staff_id = ? AND weekday IN (${d.map(() => '?').join(', ')})`, who, ...d);
		for (const c of keep) await ctx.db.run(`INSERT INTO ${AV} (staff_id, weekday, minute) VALUES (?, ?, ?)`, who, c.weekday, c.minute);
		await upsertPerson(ctx, who, { wish_minutes: wish });
	});
	await ctx.core.audit('staffing_availability_saved', 'staff', who, { cells: keep.length });
	return { ok: true, message: keep.length ? `Saved: ${hoursWords(keep.length * STEP)} a week you can work.` : 'Saved: no times ticked, so no shifts are suggested for you.' };
}

async function upsertPerson(ctx: Pick<Ctx, 'db' | 'now'>, who: number, v: { wish_minutes?: number | null; max_minutes?: number | null }) {
	const has = await ctx.db.get(`SELECT 1 AS x FROM ${PEOPLE} WHERE staff_id = ?`, who);
	if (!has) await ctx.db.run(`INSERT INTO ${PEOPLE} (staff_id, max_minutes, wish_minutes, updated_at) VALUES (?, ?, ?, ?)`, who, v.max_minutes ?? null, v.wish_minutes ?? null, ctx.now.toISOString());
	else
		for (const [k, x] of Object.entries(v)) if (k === 'wish_minutes' || k === 'max_minutes') await ctx.db.run(
			`UPDATE ${PEOPLE} SET ${k} = ?, updated_at = ? WHERE staff_id = ?`, x, ctx.now.toISOString(), who
		);
}

/** Set someone's weekly most (null: back to the default). Refused below what they're already scheduled for. */
export async function setMax(ctx: Ctx, who: number, minutes: number | null): Promise<{ ok: boolean; message: string }> {
	if (!(await ctx.core.staff()).some((s) => s.id === who)) return { ok: false, message: 'Choose someone on staff.' };
	if (minutes !== null && (!Number.isFinite(minutes) || minutes < 0 || minutes > 80 * 60)) return { ok: false, message: 'Hours a week: a number from 0 to 80.' };
	const r = await ctx.core.transaction(async () => {
		const on = (await shiftRows(ctx, who)).reduce((n, s) => n + (s.end_min - s.start_min), 0);
		const eff = minutes ?? defaultMax(ctx);
		if (on > eff) return { ok: false, message: `They’re scheduled for ${hoursWords(on)} a week. Remove shifts first, or set at least that.` };
		await upsertPerson(ctx, who, { max_minutes: minutes });
		return { ok: true, message: minutes === null ? `Back to the default, ${hoursWords(eff)} a week.` : `Saved: at most ${hoursWords(minutes)} a week.` };
	});
	if (r.ok) await ctx.core.audit('staffing_max_set', 'staff', who, { minutes: minutes ?? -1 });
	return r;
}

/** Put a shift on the schedule, checked under the write lock against everything there now. `strict`: refused
 *  outside their availability too (accepting a suggestion); by hand it is allowed and said. */
export async function putShift(ctx: Ctx, s: Shift, strict: boolean): Promise<{ ok: boolean; message: string; id?: number }> {
	const ps = await places(ctx);
	if (!ps.some((p) => p.key === s.place)) return { ok: false, message: 'Choose a place.' };
	if (!days(ctx).includes(s.weekday)) return { ok: false, message: 'Choose one of the days the program schedules.' };
	const r = await ctx.core.transaction(async () => {
		const person = (await people(ctx)).find((p) => p.id === s.personId);
		if (!person) return { ok: false, message: 'Choose someone on staff.' };
		const c = checkShift(s, person, (await shiftRows(ctx)).map(asShift), strict);
		if (!c.ok) return { ok: false, message: c.problems.map((p) => p.words).join(' ') };
		const id = (await ctx.db.run(
			`INSERT INTO ${SH} (staff_id, place, weekday, start_min, end_min, published, created_by, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
			s.personId, s.place, s.weekday, s.start, s.end, ctx.staffId, ctx.now.toISOString()
		)).lastInsertRowid;
		return {
			ok: true, id,
			message: `Added: ${person.name}, ${DAY_NAMES[s.weekday]} ${clock(s.start)} to ${clock(s.end)}, ${placeName(ps, s.place)}.${c.warnings.length ? ' ' + c.warnings.join(' ') : ''}`
		};
	});
	if (r.ok && r.id) await ctx.core.audit('staffing_shift_added', 'staffing_shift', r.id, { minutes: len(s), suggested: strict });
	return r;
}

/** Give a shift to somebody else, checked against everything they have. Both are told when it was published. */
export async function moveShift(ctx: Ctx, id: number, who: number): Promise<{ ok: boolean; message: string }> {
	const r = await ctx.core.transaction(async () => {
		const all = await shiftRows(ctx), s = all.find((x) => x.id === id), p = (await people(ctx)).find((x) => x.id === who);
		if (!s) return { ok: false as const, message: 'That shift isn’t here.' };
		if (!p) return { ok: false as const, message: 'Choose someone on staff.' };
		if (s.staff_id === who) return { ok: false as const, message: `It is ${p.name}’s already.` };
		const c = checkShift({ ...asShift(s), personId: who }, p, all.filter((x) => x.id !== id).map(asShift), false);
		if (!c.ok) return { ok: false as const, message: c.problems.map((x) => x.words).join(' ') };
		await ctx.db.run(`UPDATE ${SH} SET staff_id = ? WHERE id = ?`, who, id);
		await ctx.core.audit('staffing_shift_moved', 'staffing_shift', id, { from: s.staff_id, to: who });
		return {
			ok: true as const, s,
			message: `${p.name} works ${DAY_NAMES[s.weekday]} ${clock(s.start_min)} to ${clock(s.end_min)} now, not ${s.name}.${c.warnings.length ? ` ${c.warnings.join(' ')}` : ''}`
		};
	});
	if (r.ok && Number(r.s.published)) { await tellShifts(ctx, r.s.staff_id, 'shift_gone', r.s); await tellShifts(ctx, who, 'your_shifts'); }
	return { ok: r.ok, message: r.message };
}

export async function suggestion(ctx: Ctx) {
	const ps = people(ctx);
	return suggest(await ps, await liveNeeds(ctx), (await shiftRows(ctx)).map(asShift), await busyWeights(ctx));
}

/** Accept every shift of the suggestion the page showed (`seen`), each checked again; a changed suggestion is refused. */
export async function acceptAll(ctx: Ctx, seen: string): Promise<{ ok: boolean; message: string }> {
	const { shifts } = await suggestion(ctx);
	if (printOf(shifts) !== seen) return { ok: false, message: 'The suggestion changed since the page was shown (someone changed shifts, needs or availability). Look at it again.' };
	let added = 0;
	const refused: string[] = [];
	for (const s of shifts) {
		const r = await putShift(ctx, s, true);
		if (r.ok) added++;
		else refused.push(r.message);
	}
	return {
		ok: refused.length === 0,
		message: `Accepted ${added} ${added === 1 ? 'shift' : 'shifts'}.${refused.length ? ` ${refused.length} refused: ${refused.join(' ')}` : ''} Publish the week when it’s ready.`
	};
}

/** Tell one person on staff about their shifts: under the bell, and by email when that is on. Not whoever pressed. */
export async function tellShifts(ctx: Ctx, who: number, key: 'your_shifts' | 'shift_gone', shift?: ShiftRow): Promise<void> {
	if (who === ctx.staffId) return;
	const p = await ctx.db.get<{ name: string; email: string }>('SELECT name, email FROM staff WHERE id = ? AND removed_at IS NULL', who);
	if (!p) return;
	const ps = await places(ctx), words = (s: ShiftRow) => `${DAY_NAMES[s.weekday]} ${clock(s.start_min)} to ${clock(s.end_min)}, ${placeName(ps, s.place)}`;
	const list = (await shiftRows(ctx, who)).filter((s) => s.published).map((s) => `- ${words(s)}`).join('\n') || 'No shifts now.';
	await ctx.core.autoEmail(`staffing.${key}`, {
		to: p.email, about: { entity: 'staff', id: who },
		values: { name: p.name.split(' ')[0] || p.name, shifts: list, shift: shift ? words(shift) : '', link: ctx.core.origin() ? `${ctx.core.origin()}/admin/p/staffing` : '' }
	});
	await ctx.core.notify?.({
		staffIds: [who], title: shift ? `Your shift was taken off: ${words(shift)}`.slice(0, 140) : 'Your shifts for the week changed',
		href: '/p/staffing', kind: 'staffing.shifts'
	});
}

export async function publish(ctx: Ctx): Promise<{ ok: boolean; message: string }> {
	const r = await ctx.core.transaction(async () => {
		const who = await ctx.db.all<{ staff_id: number }>(`SELECT DISTINCT staff_id FROM ${SH} WHERE published = 0 ORDER BY staff_id`);
		const n = await ctx.db.run(`UPDATE ${SH} SET published = 1 WHERE published = 0`);
		await ctx.core.audit('staffing_published', 'staffing_shift', null, { shifts: n.changes });
		for (const w of who) await tellShifts(ctx, Number(w.staff_id), 'your_shifts');
		return n;
	});
	return { ok: true, message: r.changes ? `Published. ${r.changes} new ${r.changes === 1 ? 'shift is' : 'shifts are'} on their “Your shifts” now.` : 'Nothing new to publish.' };
}

// ---- Busy times ----

const weekdayOf = (date: string) => {
	const [y, m, d] = date.split('-').map(Number);
	const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return wd === 0 ? 7 : wd;
};
export function local(iso: string | Date, zone: string): LocalTime {
	const w = toWall(new Date(iso), zone);
	return { date: w.slice(0, 10), weekday: weekdayOf(w.slice(0, 10)), minute: Number(w.slice(11, 13)) * 60 + Number(w.slice(14, 16)) };
}

/** A booking's handovers for busy times: the real first-out and last-in times, or the booked ones for a booking out
 *  or returned with no custody recorded; nothing for one nobody collected. */
export function handoverTimes(
	b: { status: string; pickup_at: string; return_at: string; first_out: string | null; last_in: string | null; n: number | string; open_n: number | string | null }
): string[] {
	if (Number(b.n) > 0) return [b.first_out!, ...(Number(b.open_n ?? 0) === 0 && b.last_in ? [b.last_in] : [])];
	return b.status === 'out' || b.status === 'returned' ? [b.pickup_at, b.return_at] : [];
}

/** How busy each place has been over the last year: the counter's pick-ups and returns, each lab's visits. With `only`,
 *  one place, reading nothing of the others. */
export async function busyFor(ctx: Ctx, only?: string): Promise<Map<string, Busy>> {
	const from = new Date(ctx.now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString(), now = ctx.now.toISOString();
	const events: LocalTime[] = [];
	// When gear really changed hands: each booking's first item out and, once everything is back, its last item in.
	// Only a booking out or returned with nothing recorded (made before custody was kept) falls back to its booked
	// times; one nobody collected (still reserved, nothing handed over) counts for nothing.
	const since = new Date(ctx.now.getTime() - (LOOKBACK_DAYS + 90) * 86_400_000).toISOString();
	if (!only || only === 'counter') for (const b of await ctx.db.all<{
		status: string; pickup_at: string; return_at: string; first_out: string | null; last_in: string | null; n: number; open_n: number
	}>(
		`SELECT b.status, b.pickup_at, b.return_at, MIN(a.out_at) AS first_out, MAX(a.in_at) AS last_in, COUNT(a.id) AS n,
			SUM(CASE WHEN a.id IS NOT NULL AND a.in_at IS NULL THEN 1 ELSE 0 END) AS open_n
		FROM bookings b LEFT JOIN assignments a ON a.booking_id = b.id
		WHERE b.status NOT IN ('cancelled', 'draft') AND b.pickup_at >= ? AND b.pickup_at <= ?
		GROUP BY b.id, b.status, b.pickup_at, b.return_at LIMIT 100000`,
		since,
		now
	))
		for (const t of handoverTimes(b)) if (t >= from && t <= now) events.push(local(t, ctx.zone));
	const out = new Map<string, Busy>([['counter', handoverAverages(events)]]);
	for (const p of await places(ctx)) {
		if (p.kind !== 'lab' || (only && only !== p.key)) continue;
		const visits = await ctx.db.all<{ in_at: string; out_at: string | null }>(
			`SELECT in_at, out_at FROM p_lab_checkin_visits WHERE lab_id = ? AND in_at >= ? AND in_at <= ? LIMIT 100000`, Number(p.key.slice(4)),
			from, now
		);
		out.set(
			p.key,
			presenceAverages(
				visits.map((v) => {
					const a = local(v.in_at, ctx.zone);
					const endMs = Math.min(v.out_at ? new Date(v.out_at).getTime() : Infinity, new Date(v.in_at).getTime() + VISIT_CAP_MIN * 60_000);
					const b = local(new Date(endMs), ctx.zone);
					return { from: a, toMinute: b.date === a.date ? Math.max(b.minute, a.minute + 1) : 24 * 60 };
				})
			)
		);
	}
	return out;
}

/** How busy each half hour has been, as the suggester reads it (`${place}|${weekday}|${minute}`): the counter's
 *  handovers in that clock hour, a lab's people present. Busy half hours are filled first. */
export async function busyWeights(ctx: Ctx, busy?: Map<string, Busy>): Promise<Map<string, number>> {
	const b = busy ?? (await busyFor(ctx));
	const out = new Map<string, number>();
	for (const [place, x] of b)
		for (const wd of days(ctx))
			for (const m of CELLS) {
				const v = place === 'counter' ? hourly(x, wd, m) : (x.avg.get(cellKey(wd, m)) ?? 0);
				if (v > 0) out.set(`${place}|${wd}|${m}`, v);
			}
	return out;
}

/** Replace the needs with what busy times suggest, per place. */
export async function setNeedsFromBusy(ctx: Ctx): Promise<{ ok: boolean; message: string }> {
	const ps = await places(ctx);
	const busy = await busyFor(ctx);
	const open = openHours(ctx);
	const made: Need[] = [];
	for (const p of ps) made.push(
		...needsFromBusy(p.key, p.kind, busy.get(p.key)!, days(ctx), open, Number((p.kind === 'counter' ? ctx.settings.perPerson : ctx.settings.labPerPerson) ?? (p.kind === 'counter' ? 6 : 20)))
	);
	await ctx.core.transaction(async () => {
		await ctx.db.run(`DELETE FROM ${NEEDS}`);
		for (const n of made) await ctx.db.run(
			`INSERT INTO ${NEEDS} (place, weekday, start_min, end_min, people, created_at, from_busy) VALUES (?, ?, ?, ?, ?, ?, 1)`, n.place,
			n.weekday, n.start, n.end, n.people, ctx.now.toISOString()
		);
	});
	await ctx.core.audit('staffing_needs_from_busy', 'staffing_need', null, { needs: made.length });
	return { ok: true, message: `The needs are set from busy times: ${made.length} ${made.length === 1 ? 'stretch' : 'stretches'} of time.` };
}

// ---- Pages ----

export const fromBusyTick = (ctx: Pick<Ctx, 'settings'>, open: { from: number; until: number }): FieldBlock =>
	({
		name: 'sure', label: 'Replace every need I have now', type: 'checkbox', required: true,
		hint: `The counter gets at least one person from ${clock(open.from)} to ${clock(open.until)}, and one more for each ${ctx.settings.perPerson ?? 6} pick-ups and returns an hour. A weekday with fewer than ${MIN_DAYS} days of history keeps the one person.`
	});

/** Half hours needed and half hours covered (up to the number asked for), in minutes. */
export function coverage(needs: Need[], shifts: Shift[]) {
	const demand = demandOf(needs);
	let need = 0, covered = 0;
	for (const [k, n] of demand) {
		const [place, wd, m] = k.split('|');
		const on = shifts.filter((s) => s.place === place && s.weekday === Number(wd) && s.start <= Number(m) && s.end > Number(m)).length;
		need += n * STEP;
		covered += Math.min(n, on) * STEP;
	}
	return { need, covered };
}
/** A place's name as an address can hold it. */
export const busyId = (key: string) => `busy-${key.replace(/[^a-z0-9]+/gi, '-')}`;

/** One place's two charts (its week, and one day hour by hour), from one read of its own history. */
export async function busyCharts(ctx: PageContext, id: string): Promise<Block[] | null> {
	const p = (await places(ctx)).find((x) => busyId(x.key) === id);
	if (!p) return null;
	const d = days(ctx);
	const open = openHours(ctx);
	const asked = Number(ctx.url.searchParams.get('day') ?? NaN);
	const one = (n: number) => Math.round(n * 10) / 10, two = (n: number) => Math.round(n * 100) / 100;
	const b = (await busyFor(ctx, p.key)).get(p.key)!;
	const thin = d.filter((wd) => (b.days.get(wd) ?? 0) < MIN_DAYS);
	// Whole hours, from the first with anything (or opening) to the last (or closing), with none left out between.
	const live = CELLS.filter((m) => (m >= open.from && m < open.until) || d.some((wd) => (b.avg.get(cellKey(wd, m)) ?? 0) > 0));
	const hours: number[] = [];
	for (let h = Math.floor(Math.min(...live) / 60) * 60; h <= Math.max(...live); h += 60) hours.push(h);
	// A day's figure: all its handovers at the counter; at a lab, the most people there at once.
	const of = (wd: number) => CELLS.map((m) => b.avg.get(cellKey(wd, m)) ?? 0);
	const perDay = d.map((wd) => one(p.kind === 'counter' ? of(wd).reduce((n, v) => n + v, 0) : Math.max(...of(wd))));
	const day = d.includes(asked) ? asked : d[perDay.indexOf(Math.max(...perDay))];
	const unit = p.kind === 'counter' ? 'pick-ups and returns' : 'people';
	const none = perDay.every((v) => !v);
	return [{
		type: 'section', title: p.name,
		blocks: [
			...(thin.length
				? [{
					type: 'notice' as const, tone: 'info' as const, title: 'Little data yet',
					text: `Fewer than ${MIN_DAYS} weeks of history for ${thin.map((wd) => `${DAY_NAMES[wd]} (${b.days.get(wd) ?? 0} ${(b.days.get(wd) ?? 0) === 1 ? 'day' : 'days'})`).join(', ')}. “Set needs from busy times” leaves ${thin.length === 1 ? 'it' : 'them'} at one person in the open hours (none for a lab) until ${thin.length === 1 ? 'it has' : 'each has'} ${MIN_DAYS} days.`
				}]
				: []),
			{
				type: 'bars', over: 'time', title: p.kind === 'counter' ? 'Pick-ups and returns, by day' : 'Most people there, by day', unit,
				items: d.map((wd, i) => ({ label: DAY_SHORT[wd], say: DAY_NAMES[wd], value: perDay[i] }))
			},
			...(none
				? []
				: [{
					type: 'links' as const, style: 'choices' as const, label: 'Day',
					items: d.map((wd) =>
						({
							label: DAY_SHORT[wd],
							href: `/p/staffing/busy?${ctx.url.searchParams.has('place') ? `place=${encodeURIComponent(p.key)}&` : ''}day=${wd}${ctx.url.searchParams.get('charts') === 'all' ? '&charts=all' : ''}#${busyId(p.key)}`,
							current: wd === day
						}))
				}]),
			...(none
				? []
				: [{
					type: 'bars' as const, over: 'time' as const, title: `Through a ${DAY_NAMES[day]}`,
					unit: p.kind === 'counter' ? `${unit} an hour` : unit,
					items: hours.map((h) =>
						({
							label: clock(h).replace(':00', ''), say: `${clock(h)} to ${clock(h + 60)}`,
							value: two(p.kind === 'counter' ? hourly(b, day, h) : Math.max(b.avg.get(cellKey(day, h)) ?? 0, b.avg.get(cellKey(day, h + 30)) ?? 0))
						}))
				}])
		]
	}];
}
