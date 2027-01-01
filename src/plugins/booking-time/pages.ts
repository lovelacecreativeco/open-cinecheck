// Time on bookings: your timer and today's bookings, one booking with who did what, and what an hour of each person costs.
import type { Block, Cell, FieldBlock, HookContext, PageContext, PluginNotice, PluginPage } from '../../lib/plugin-api.ts';
import type { Posted } from '../../lib/types/plugin-context.ts';
import { formatMoney, moneyInputText, parseMoney } from '../../lib/money.ts';
import { cap, day, dayAt, inSiteWords, intOf, kept, notice, parseDay, refuse, str, timeOnly, toDay, when } from '../kit.ts';
import { howKnown, toCome, usual, worked } from './costs.ts';
import { costOf, timeWords } from './scans.ts';
import {
	add, bookingTime, change, HOME, ID, isWork, likely, LONG_DAY, mayChange, MOST_MINUTES, MOST_PAY, NOTE, oneSpent, RATE, remove, running, SEE_COST, setPay, settle, spentWhere, start, stop, TIME, timeOn, WORK, WORKS,
	type Spent, type Work
} from './store.ts';
import { today } from './today.ts';

/** May put anybody's time right: an administrator of this plugin, and a program's key, which is nobody and holds the right to write. */
const boss = (ctx: PageContext) => !ctx.staffId || (ctx.can?.(`${ID}.admin`) ?? ctx.staffRole === 'admin');
const seesCost = (ctx: PageContext) => ctx.can?.(SEE_COST) ?? ctx.staffRole === 'admin';
const cur = async (ctx: Pick<HookContext, 'core'>) => (await ctx.core.currency?.()) ?? 'USD';
const longField: FieldBlock = { name: 'long', label: 'Yes, it really was that long', type: 'checkbox', hint: `Needed over ${LONG_DAY} hours in one day.` };
const workOptions = WORKS.map((w) => ({ value: w, label: WORK[w].label }));
const tabs = (ctx: PageContext, current: 'mine' | 'costs'): Block[] => (seesCost(ctx) ? [{
	type: 'links', style: 'choices', label: 'Show', items: [{ label: 'My time', href: HOME, current: current === 'mine' }, { label: 'What staff cost', href: `${HOME}/costs`, current: current === 'costs' }]
}] : []);

/** How long, and how it is known. */
function length(t: Spent, c = ''): Cell {
	if (t.ended_at === null) return { text: 'Running', tone: 'info' };
	if (t.forgot_at) return { text: 'Not known', tone: 'warn', note: 'Nobody stopped the timer' };
	const note = [t.how === 'scan' ? 'Estimated from scans' : '', c && t.hour_cents !== null ? formatMoney(costOf(t.seconds ?? 0, t.hour_cents), c) : ''].filter(Boolean).join(', ');
	return { text: timeWords(t.seconds ?? 0), ...(note ? { note } : {}) };
}
const stopForm = (note = true): Block => ({
	type: 'form', id: 'stop', action: 'stop', submit: 'Stop my timer', inline: true, fields: note ? [{ name: 'note', label: 'A note', type: 'text', max: NOTE, hint: 'Only if there is something to say.' }] : []
});
const runningNotice = (t: Spent, zone: string): Block =>
	({ type: 'notice', tone: 'ok', title: `Your timer is running since ${timeOnly(t.started_at, zone)}`, text: `${WORK[t.work].label}, on #${t.booking_id}, ${t.borrower}.` });

async function minePage(ctx: PageContext) {
	const me = ctx.staffId, mine = await running(ctx.db, me), from = dayAt(ctx.now, -13, 0, 0, ctx.zone).toISOString();
	const rows = await spentWhere(ctx.db, 't.staff_id = ? AND t.started_at >= ?', me, from), now = await today(ctx);
	// Somebody else's too for whoever may put them right.
	const forgot = await spentWhere(ctx.db, `t.forgot_at IS NOT NULL${boss(ctx) ? '' : ' AND t.staff_id = ?'}`, ...(boss(ctx) ? [] : [me]));
	return {
		title: 'My time', intro: 'What you work on, and how long. Start the timer on a booking and stop it when you are done, or write the minutes down after.',
		blocks: [
			...tabs(ctx, 'mine'),
			...(mine ? [runningNotice(mine, ctx.zone), stopForm()] : []),
			...(forgot.length ? [{
				type: 'table' as const, caption: 'Timers nobody stopped', columns: ['Booking', 'Who', 'Started'],
				rows: forgot.slice(0, 50).map((t) => ({ cells: [{ text: `#${t.booking_id}, ${t.borrower}`, href: `${bookingTime(t.booking_id)}&change=${t.id}`, note: 'Say how long it took' }, t.name, when(t.started_at, ctx.zone)] }))
			}] : []),
			{
				type: 'table', caption: 'Today and tomorrow', columns: ['Booking', 'When'], empty: 'Nothing goes out or comes back today or tomorrow.',
				rows: now.map((b) => ({
					cells: [{ text: `#${b.id}, ${b.name}`, href: bookingTime(b.id) }, b.why],
					actions: mine?.booking_id === b.id ? [] : [{ label: 'Start my timer', name: `Start my timer on #${b.id}`, action: 'start', values: { booking: b.id } }]
				}))
			},
			{
				type: 'table', caption: 'Your time, last 14 days', columns: ['Booking', 'Work', 'When', 'Time'], tags: [1], figures: [3], empty: 'None yet.',
				rows: rows.map((t) => ({ cells: [{ text: `#${t.booking_id}, ${t.borrower}`, href: bookingTime(t.booking_id) }, WORK[t.work].label, day(t.started_at, ctx.zone), length(t)] }))
			}
		] as Block[]
	};
}

/** The box to put one stretch right, opened from the table. */
function changeForm(t: Spent): Block {
	return {
		type: 'section', id: 'change', title: `Change ${t.name}’s time`, blocks: [{
			type: 'form', id: 'change', action: 'change', submit: 'Save', fields: [
				{ name: 'time', label: '', type: 'hidden', value: t.id },
				{ name: 'minutes', label: 'Minutes', type: 'number', min: 0, max: MOST_MINUTES, required: true, ...(t.seconds !== null && !t.forgot_at ? { value: t.seconds ? Math.max(1, Math.round(t.seconds / 60)) : 0 } : {}) },
				{ name: 'work', label: 'What it was', type: 'select', required: true, options: workOptions, value: t.work },
				{ name: 'note', label: 'A note', type: 'text', max: NOTE, value: t.note },
				longField
			]
		}]
	};
}

async function bookingPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0, b = await ctx.core.booking(id), up = { label: 'Time on bookings', href: HOME };
	if (!b || b.status === 'draft') return { title: 'Staff time', up, blocks: [notice('info', 'No booking has that number')] };
	await settle(ctx, [id]);
	const rows = await spentWhere(ctx.db, 't.booking_id = ?', id), w = worked(rows), mine = await running(ctx.db, ctx.staffId), here = mine?.booking_id === id, admin = boss(ctx);
	const change = rows.find((t) => t.id === intOf(ctx.url.searchParams, 'change') && t.ended_at !== null && mayChange(t, ctx.staffId, admin)), costs = seesCost(ctx), c = costs ? await cur(ctx) : '';
	const pieces = Number((await ctx.db.get<{ n: number | null }>('SELECT sum(qty) AS n FROM booking_lines WHERE booking_id = ?', id))?.n ?? 0);
	const u = await usual(ctx), left = toCome({ status: b.status, pieces }, rows, u, Number(ctx.settings.guess_min) || 0);
	const staff = (await ctx.core.staff()).map((s) => ({ value: s.id, label: s.name }));
	return {
		title: `Staff time on #${id}`, up, intro: `${b.borrower}, ${when(b.pickup_at, ctx.zone)}.`,
		blocks: [
			{
				type: 'stats', items: [
					{ label: 'Staff time', value: w.seconds ? timeWords(w.seconds) : 'None yet', ...(w.guessed ? { hint: cap(howKnown(w).slice(2), '') } : {}) },
					...(costs && w.seconds ? [{ label: 'What it cost', value: w.unpriced.length ? `${formatMoney(w.cents, c)} so far` : formatMoney(w.cents, c), ...(w.unpriced.length ? { hint: 'Somebody’s cost isn’t known' } : {}) }] : []),
					...(left ? [{ label: 'Still to come, about', value: timeWords(left), hint: u.out === null && u.back === null ? 'From Settings' : 'From what others took' }] : [])
				]
			},
			...(change ? [changeForm(change)] : []),
			...(mine && here ? [runningNotice(mine, ctx.zone), stopForm()] : []),
			...(mine && !here ? [notice('info', `Your timer is running on #${mine.booking_id}`, 'Starting it here stops it there.')] : []),
			{
				type: 'form', id: 'start', action: 'start', submit: here ? 'Switch to this' : 'Start my timer', inline: true, tone: here ? 'quiet' : undefined, fields: [
					{ name: 'booking', label: '', type: 'hidden', value: id }, { name: 'work', label: 'What you are doing', type: 'select', required: true, options: workOptions, value: here ? mine!.work : likely(b.status, b.to_go) }
				]
			},
			{
				type: 'table', caption: 'Who did what', columns: ['Who', 'Work', 'When', 'Time'], tags: [1], figures: [3], empty: 'Nobody has time on it yet.',
				rows: rows.map((t) => ({
					cells: [{ text: t.name, ...(t.note ? { note: t.note } : {}) }, WORK[t.work].label,
						t.how === 'typed' ? day(t.started_at, ctx.zone) : when(t.started_at, ctx.zone), length(t, c)],
					actions: mayChange(t, ctx.staffId, admin) ? [...(t.ended_at === null ? [] : [{ label: 'Change', name: `Change ${t.name}’s ${WORK[t.work].label.toLowerCase()}`, action: 'open', values: { time: t.id } }]), { label: 'Take off', name: `Take off ${t.name}’s ${WORK[t.work].label.toLowerCase()}`, action: 'remove', values: { time: t.id }, confirm: 'Take this time off the booking?', tone: 'danger' as const }] : []
				}))
			},
			{
				type: 'fold', id: 'add', title: 'Write down time', note: 'Yours, or somebody’s who helped', blocks: [{
					type: 'form', id: 'add', action: 'add', submit: 'Write it down', fields: [
						{ name: 'booking', label: '', type: 'hidden', value: id },
						{ name: 'who', label: 'Who', type: 'select', options: staff, value: ctx.staffId, required: true },
						{ name: 'minutes', label: 'Minutes', type: 'number', min: 0, max: MOST_MINUTES, required: true, hint: 'Two people for half an hour is 30 for each of them. 0 says that it took no time.' },
						{ name: 'work', label: 'What it was', type: 'select', required: true, options: workOptions, value: likely(b.status, b.to_go) },
						{ name: 'day', label: 'Day', type: 'date', required: true, value: toDay(ctx.now, ctx.zone) },
						{ name: 'note', label: 'A note', type: 'text', max: NOTE },
						longField
					]
				}]
			},
			{ type: 'links', items: [{ label: 'Open the booking', href: `/bookings/${id}` }] }
		] as Block[]
	};
}

interface PayRow { id: number; name: string; removed_at: string | null; per: 'hour' | 'year' | null; pay_cents: number | null; year_hours: number | null; extra_pct: number | null; hour_cents: number | null; open: number }
async function costsPage(ctx: PageContext) {
	const c = await cur(ctx), who = intOf(ctx.url.searchParams, 'who');
	// Somebody who left is listed while time of theirs has no cost.
	const rows = await ctx.db.all<PayRow>(
		`SELECT * FROM (SELECT s.id, s.name, s.removed_at, r.per, r.pay_cents, r.year_hours, r.extra_pct, r.hour_cents,
		   (SELECT count(*) FROM ${TIME} t WHERE t.staff_id = s.id AND t.removed_at IS NULL AND t.seconds > 0 AND t.hour_cents IS NULL) AS open
		 FROM staff s LEFT JOIN ${RATE} r ON r.staff_id = s.id) x WHERE x.removed_at IS NULL OR x.open > 0 ORDER BY lower(x.name), x.id`
	);
	// Whose cost is missed most first: somebody with time that is in no margin yet.
	const one = rows.find((r) => Number(r.id) === who) ?? rows.find((r) => r.hour_cents === null && Number(r.open)) ?? rows.find((r) => r.hour_cents === null) ?? rows[0];
	const how = (r: PayRow) => {
		const extra = Number(r.extra_pct) ? `, and ${Number(r.extra_pct)}% on top` : '';
		return r.per === 'year' ? `${formatMoney(Number(r.pay_cents), c)} a year for ${Number(r.year_hours).toLocaleString('en-US')} hours${extra}` : `${formatMoney(Number(r.pay_cents), c)} an hour${extra}`;
	};
	return {
		title: 'What staff cost', up: { label: 'Time on bookings', href: HOME },
		intro: 'What an hour of each person costs you: their pay and what comes on top of it. Time on bookings is charged at it. Only people with the right “See and set what staff cost” see this page.',
		blocks: [
			...tabs(ctx, 'costs'),
			...(ctx.settings.average === true ? [notice('info', 'Everybody counts at the average', 'New time takes the average of the costs below, whoever worked. Change it under Settings, Plugins.')] : []),
			{
				type: 'table', caption: 'An hour of each person', columns: ['Who', 'An hour costs'], figures: [1], empty: 'Nobody is on the staff yet.',
				rows: rows.map((r) => ({ cells: [
					{ text: r.name, href: `${HOME}/costs?who=${r.id}#pay`, note: r.hour_cents === null ? (Number(r.open) ? 'Their time isn’t in any margin yet' : undefined) : how(r) },
					r.hour_cents === null ? { text: 'Not said', ...(Number(r.open) ? { tone: 'warn' as const } : {}) } : formatMoney(Number(r.hour_cents), c)
				] }))
			},
			...(one ? [{
				type: 'section' as const, id: 'pay', title: 'Say what somebody costs', blocks: [{
					type: 'form' as const, id: 'pay', action: 'pay', submit: 'Save', fields: [
						{ name: 'who', label: 'Who', type: 'select' as const, options: rows.map((r) => ({ value: Number(r.id), label: r.name })), value: Number(one.id), required: true },
						{ name: 'per', label: 'They are paid', type: 'select' as const, required: true, options: [{ value: 'hour', label: 'By the hour' }, { value: 'year', label: 'By the year' }], value: one.per ?? 'hour' },
						{ name: 'pay', label: `Pay (${c})`, type: 'text' as const, max: 20, value: moneyInputText(one.pay_cents === null ? null : Number(one.pay_cents)), hint: 'For an hour or for a year. Leave it blank to take their cost away.' },
						{ name: 'extra', label: 'On top, percent', type: 'number' as const, min: 0, max: 300, value: Number(one.extra_pct ?? 0), hint: 'Payroll taxes, insurance, paid days off. Your payroll knows it.' },
						{ name: 'hours', label: 'Hours they work in a year', type: 'number' as const, min: 1, max: 8784, ...(one.year_hours ? { value: Number(one.year_hours) } : {}), showWhen: { field: 'per', value: 'year' }, hint: 'For pay by the year: hours really worked, without vacation. 40 a week for 47 weeks is 1,880.' },
						{ name: 'past', label: 'Their time from before takes it too', type: 'checkbox' as const, hint: 'Only for a cost that was written down wrong. Otherwise old time keeps the cost it had, and old margins stay true.' }
					]
				}]
			}] : [])
		] as Block[]
	};
}

/** A page's answer after a button: the booking's own page when it was pressed there. */
function after(ctx: Posted, r: Awaited<ReturnType<typeof start>>, keep: string[] = []) {
	if (!r.ok) return refuse(r.message, r.field, kept(ctx.form, keep));
	const back = intOf(ctx.form, 'back');
	return back ? { ok: true, redirect: `/bookings/${back}?pressed=${ID}` } : { ...r, made: r.id };
}
/** Who it is about: themselves, or, for an administrator of this plugin and for a program, whoever is named. */
const whose = (ctx: Posted) => { const who = intOf(ctx.form, 'who'); return who && (who === ctx.staffId || boss(ctx)) ? who : who ? null : ctx.staffId ?? null; };
const workOf = (ctx: Posted, usually: Work): Work | null => { const w = str(ctx.form, 'work', 20); return w ? (isWork(w) ? w : null) : usually; };

const ticked = (ctx: Posted, box: string) => ['yes', 'on'].includes(String(ctx.form.get(box) ?? ''));

const timer = {
	async start(ctx: Posted) {
		const id = intOf(ctx.form, 'booking') ?? 0, who = whose(ctx), b = await ctx.core.booking(id), work = workOf(ctx, likely(b?.status ?? '', b?.to_go));
		if (!who) return refuse(ctx.staffId ? 'Only an administrator starts somebody else’s timer.' : 'Say whose timer it is.', 'who');
		if (!work) return refuse('Choose what it is from the list.', 'work');
		return after(ctx, await start(ctx, id, who, work));
	},
	async stop(ctx: Posted) {
		const who = whose(ctx);
		return who ? after(ctx, await stop(ctx, who, str(ctx.form, 'note', NOTE))) : refuse(ctx.staffId ? 'Only an administrator stops somebody else’s timer.' : 'Say whose timer it is.', 'who');
	}
};

export const pages: Record<string, PluginPage> = inSiteWords({
	'': { load: minePage, actions: timer },
	booking: {
		load: bookingPage,
		actions: {
			...timer,
			async add(ctx) {
				const d = parseDay(str(ctx.form, 'day', 10), ctx.zone), noon = d ? dayAt(d, 0, 12, 0, ctx.zone) : null, work = workOf(ctx, 'other');
				if (!work) return refuse('Choose what it is from the list.', 'work');
				// Noon of that day stands for it; today it is now, when noon is still to come.
				const at = noon && noon > ctx.now && toDay(noon, ctx.zone) === toDay(ctx.now, ctx.zone) ? ctx.now : noon;
				return after(ctx, await add(ctx, {
					bookingId: intOf(ctx.form, 'booking') ?? 0, staffId: intOf(ctx.form, 'who') ?? ctx.staffId ?? 0, work, minutes: intOf(ctx.form, 'minutes'), at, note: str(ctx.form, 'note', NOTE), long: ticked(ctx, 'long')
				}), ['who', 'minutes', 'work', 'day', 'note']);
			},
			/** The box to change it is on the booking's page. */
			async open(ctx) { const t = await oneSpent(ctx.db, intOf(ctx.form, 'time') ?? 0); return t ? { ok: true, redirect: `${bookingTime(t.booking_id)}&change=${t.id}#change` } : refuse('That time isn’t here any more.'); },
			async change(ctx) {
				const id = intOf(ctx.form, 'time') ?? 0, t = await oneSpent(ctx.db, id), work = workOf(ctx, t?.work ?? 'other');
				if (!work) return refuse('Choose what it is from the list.', 'work');
				const r = await change(ctx, id, { minutes: intOf(ctx.form, 'minutes'), work, note: str(ctx.form, 'note', NOTE), long: ticked(ctx, 'long') }, boss(ctx));
				return r.ok ? { ...r, redirect: bookingTime(t!.booking_id) } : refuse(r.message, r.field, kept(ctx.form, ['minutes', 'work', 'note']));
			},
			async remove(ctx) { const r = await remove(ctx, intOf(ctx.form, 'time') ?? 0, boss(ctx)); return r.ok ? r : refuse(r.message); }
		}
	},
	costs: {
		load: costsPage, permission: SEE_COST,
		actions: {
			async pay(ctx) {
				const typed = str(ctx.form, 'pay', 20), pay = typed ? parseMoney(typed, MOST_PAY) : null, keys = ['who', 'per', 'pay', 'extra', 'hours'];
				if (typed && pay === null) return refuse('Write an amount, like 24.00.', 'pay', kept(ctx.form, keys));
				const r = await setPay(ctx, {
					staffId: intOf(ctx.form, 'who') ?? 0, per: str(ctx.form, 'per', 10) === 'year' ? 'year' : 'hour', payCents: pay, yearHours: intOf(ctx.form, 'hours'), extraPct: str(ctx.form, 'extra', 5) ? intOf(ctx.form, 'extra') ?? -1 : 0
				}, ticked(ctx, 'past'));
				return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, keys));
			}
		}
	}
});

/** The strip on a booking's page: how long it took so far, and one button that starts or stops the timer of whoever looks. */
export async function bookingNotice(ctx: HookContext, e: { bookingId: number; status: string; viewer?: number | null }): Promise<PluginNotice[]> {
	if (e.status === 'draft') return [];
	const rows = await timeOn(ctx, [e.bookingId]), w = worked(rows), mine = w.running.find((t) => t.staff_id === e.viewer);
	const others = w.running.filter((t) => t !== mine), since = (t: Spent) => timeOnly(t.started_at, ctx.zone);
	const note = [mine ? `${WORK[mine.work].label}, yours since ${since(mine)}` : '', ...others.slice(0, 2).map((t) => `${t.name} since ${since(t)}`), !w.running.length && w.guessed ? cap(howKnown(w).slice(2), '') : ''].filter(Boolean).join(', ');
	return [{
		permission: `${ID}.use`, tone: w.forgot.length ? 'warn' : 'info', title: 'Staff time', fact: { label: 'Staff time', value: w.seconds ? timeWords(w.seconds) : w.running.length ? 'Running' : 'None yet', ...(note ? { note } : {}) },
		action: { label: 'Who did what', href: bookingTime(e.bookingId) },
		...(e.viewer ? { press: mine
			? { label: 'Stop my timer', page: '', action: 'stop', values: { back: e.bookingId } }
			: { label: 'Start my timer', page: '', action: 'start', values: { booking: e.bookingId, back: e.bookingId } } } : {})
	}];
}
