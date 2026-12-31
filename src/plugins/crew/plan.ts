// The plan: who is where, day by day, and the places nobody is on yet.
import { moreOf } from '../../lib/more.ts';
import type { PageContext } from '../../lib/plugin-api.ts';
import { dayAt, isDay, parseDay, span, timeOnly, toDay } from '../kit.ts';
import { busyThen, onThen, type Busy } from './busy.ts';
import { crewOf } from './costs.ts';
import { HOME, KINDS, people, placesWhere, roles, stateOf, type Person, type Place } from './store.ts';

/** How many days it may show. */
const LONG = [7, 14, 28];
/** Open places listed beside it, the soonest first. */
const OPEN_MOST = 40;
/** What stands in one day of one person. */
export interface Chip { text: string; time: string; tone: 'on' | 'changed' | 'busy' | 'off'; href: string | null; full: string }
export interface Open { id: number; role: string; who: string; booking: string; href: string; when: string; where: string; asked: number; start: number; end: number }

const midnight = (ymd: string, zone: string) => parseDay(ymd, zone)!;
export async function planLoad(ctx: PageContext) {
	const q = ctx.url.searchParams, today = toDay(ctx.now, ctx.zone), asked = q.get('from') ?? '', from = isDay(asked) ? asked : today;
	const n = LONG.includes(Number(q.get('days'))) ? Number(q.get('days')) : LONG[0], first = midnight(from, ctx.zone), days = Array.from({ length: n + 1 }, (_, i) => dayAt(first, i, 0, 0, ctx.zone)), last = days[n];
	const all = await people(ctx.db), every = [...new Map(all.flatMap((p) => roles(p.does)).map((r) => [r.toLowerCase(), r])).values()].sort((a, b) => a.localeCompare(b));
	const role = every.find((r) => r.toLowerCase() === (q.get('does') ?? '').toLowerCase()) ?? '', words = (q.get('q') ?? '').trim().slice(0, 80).toLowerCase();
	const fits = all.filter((p) => (!role || roles(p.does).some((r) => r.toLowerCase() === role.toLowerCase())) && (!words || `${p.name} ${p.does}`.toLowerCase().includes(words)));
	const more = moreOf(ctx.url, fits.length, 'more', undefined, ctx.rowsAtATime), shown = fits.slice(0, more.shown);
	const jobs = await onThen(ctx, shown.map((p) => p.id), first, last), busy = await busyThen(ctx, shown, first, last);
	const open = await placesWhere(ctx.db, `p.person_id IS NULL AND b.status IN ('reserved', 'out') AND p.start_at < ? AND p.end_at > ?`, last.toISOString(), (first > ctx.now ? first : ctx.now).toISOString());
	const inDay = (a: Date, b: Date, i: number) => a < days[i + 1] && b > days[i];
	/** What a chip says of its hours on that day: nothing when it fills the day. */
	const hours = (a: Date, b: Date, i: number) => (a > days[i] ? (b < days[i + 1] ? `${timeOnly(a, ctx.zone)} to ${timeOnly(b, ctx.zone)}` : `from ${timeOnly(a, ctx.zone)}`) : b < days[i + 1] ? `until ${timeOnly(b, ctx.zone)}` : '');
	const job = (p: Place, i: number): Chip => {
		const s = stateOf(p), a = new Date(p.start_at), b = new Date(p.end_at);
		return { text: `${p.role} #${p.booking_id}`, time: hours(a, b, i), tone: s === 'changed' ? 'changed' : 'on', href: crewOf(p.booking_id), full: `${p.role} for ${p.borrower}, ${span(a, b, ctx.zone)}${s === 'changed' ? ', said yes to other times' : ''}` };
	};
	const other = (b: Busy, i: number): Chip => ({ text: b.what, time: hours(b.start, b.end, i), tone: b.off ? 'off' : 'busy', href: b.href, full: `${b.what}, ${span(b.start, b.end, ctx.zone)}` });
	const row = (p: Person) => {
		const mine = jobs.filter((x) => x.person_id === p.id), rest = busy.filter((x) => x.personId === p.id);
		return {
			id: p.id, name: p.name, does: p.does, kind: p.kind === 'staff' ? '' : KINDS[p.kind], many: p.kind === 'company',
			cells: Array.from({ length: n }, (_, i) => [...rest.filter((b) => b.off && inDay(b.start, b.end, i)).map((b) => other(b, i)), ...mine.filter((x) => inDay(new Date(x.start_at), new Date(x.end_at), i)).map((x) => job(x, i)), ...rest.filter((b) => !b.off && inDay(b.start, b.end, i)).map((b) => other(b, i))]),
			// What the page needs to say who is free while a place is held; the server has the last word.
			taken: mine.map((x) => [Date.parse(x.start_at), Date.parse(x.end_at), x.booking_id]), away: rest.filter((b) => b.off).map((b) => [b.start.getTime(), b.end.getTime()])
		};
	};
	const word = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', { ...o, timeZone: ctx.zone });
	const keep = (o: Record<string, string | number>) => {
		const u = new URLSearchParams();
		for (const [k, v] of Object.entries({ from: from === today ? '' : from, days: n === LONG[0] ? '' : n, does: role, q: words, ...o })) if (v) u.set(k, String(v));
		return u.size ? `${HOME}?${u}` : HOME;
	};
	return {
		rows: shown.map(row), more, any: all.length > 0, role, words, from: from === today ? '' : from, days: n, plan: ctx.staffRole === 'admin',
		open: open.slice(0, OPEN_MOST).map((p): Open => ({ id: p.id, role: p.role, who: p.borrower, booking: `#${p.booking_id}`, href: `${HOME}/place?id=${p.id}`, when: span(p.start_at, p.end_at, ctx.zone), where: p.at_where, asked: p.asked, start: Date.parse(p.start_at), end: Date.parse(p.end_at) })),
		openMany: open.length, bookingOf: Object.fromEntries(open.slice(0, OPEN_MOST).map((p) => [p.id, p.booking_id])),
		heads: days.slice(0, n).map((d) => { const noon = new Date(d.getTime() + 432e5); return { word: word(noon, { weekday: 'short' }), n: Number(word(noon, { day: 'numeric' })), full: word(noon, { weekday: 'long', month: 'long', day: 'numeric' }), today: toDay(noon, ctx.zone) === today }; }),
		title: `${word(new Date(first.getTime() + 432e5), { month: 'long', day: 'numeric' })} to ${word(new Date(last.getTime() - 432e5), { month: 'long', day: 'numeric', year: 'numeric' })}`,
		go: { back: keep({ from: toDay(dayAt(first, -n, 12, 0, ctx.zone), ctx.zone) }), today: keep({ from: '' }), on: keep({ from: toDay(dayAt(first, n, 12, 0, ctx.zone), ctx.zone) }) },
		longs: LONG.map((x) => ({ label: x === 7 ? '1 week' : `${x / 7} weeks`, href: keep({ days: x === LONG[0] ? '' : x }), current: x === n })),
		does: every.length > 1 ? [{ label: 'Everybody', href: keep({ does: '' }), current: !role }, ...every.slice(0, 12).map((r) => ({ label: r, href: keep({ does: r }), current: r === role }))] : []
	};
}
