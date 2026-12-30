// What starts a workflow, and when a schedule is due next. Pure: the engine looks at the clock and the activity record,
// this says what they mean.
import { parts, wall } from '../../lib/wall.ts';
import { asked, type Box, type Gives } from './steps.ts';
import type { Trigger } from './flow.ts';

/** One way to start. */
export interface TriggerDef { kind: string; label: string; does: string; icon: string; boxes: Box[]; gives: Gives[] }

const pick = (list: string[][]) => list.map(([value, label]) => ({ value, label }));
const DAYS = pick([['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']]);
/** The pages a button to start one can stand on: every kind of record that has a page here now. */
export const recordChoices = (pages: Array<{ kind: string; name: string }>, others: Array<{ label: string; href: string }> = []) =>
	pick([
		['', 'No page: only from the list of workflows'],
		...pages.map((p) => [p.kind, p.name.includes('’s') ? `The page of ${p.name[0].toLowerCase()}${p.name.slice(1)}` : `${p.name}’s page`]),
		...others.map((p) => [`${PAGE}${p.href}`, `The page ${p.label}`])
	]);
/** Before the address of a page that shows no one record, in the box that says where the button stands. */
export const PAGE = 'page:';
/** The kind of record a button stands on, or '' when it is about none. */
export const recordOf = (on: string | undefined): string => (on && !on.startsWith(PAGE) ? on : '');

/** Every way to start. Which events and emails there are comes from the program itself, and which records have a page, so those boxes have no list here. */
export const TRIGGERS: TriggerDef[] = [
	{
		kind: 'event', label: 'Something happens', does: 'Starts each time one of the things you choose happens in the program.', icon: 'bolt',
		boxes: [
			{ key: 'events', label: 'What', type: 'choice', required: true, hint: 'Any one of these starts it.' },
			{
				key: 'once', label: 'For the same record', type: 'choice', start: 'each',
				options: pick([['each', 'Every time it happens'], ['once', 'Only the first time']]),
				hint: 'Gear going out happens once for each thing that is scanned. Only the first time starts it once for the booking.'
			}
		],
		gives: [
			{ path: 'event', label: 'What happened' }, { path: 'at', label: 'When' }, { path: 'by', label: 'Who did it' },
			{ path: 'id', label: 'Number' }, { path: 'data', label: 'What the activity record says' }
		]
	},
	{ kind: 'schedule', label: 'On a schedule', does: 'Starts at times you choose, in the program’s own time zone.', icon: 'clock', boxes: [
		{
			key: 'every', label: 'How often', type: 'choice', required: true, start: 'day',
			options: pick([
				['5', 'Every 5 minutes'], ['15', 'Every 15 minutes'], ['30', 'Every 30 minutes'], ['hour', 'Every hour'], ['day', 'Every day'],
				['weekdays', 'Monday to Friday'], ['week', 'Once a week'], ['month', 'Once a month'], ['own', 'In my own way (a cron line)']
			])
		},
		{ key: 'at', label: 'At', type: 'text', required: true, start: '08:00', hint: 'On a 24-hour clock, like 08:00 or 17:30.', when: { key: 'every', is: ['day', 'weekdays', 'week', 'month'] } },
		{ key: 'weekday', label: 'On', type: 'choice', required: true, start: 'mon', options: DAYS, when: { key: 'every', is: ['week'] } },
		{
			key: 'monthday', label: 'On day', type: 'choice', required: true, start: '1',
			options: [...Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })), { value: 'L', label: 'The last one' }],
			when: { key: 'every', is: ['month'] }
		},
		{
			key: 'cron', label: 'The cron line', type: 'text', required: true, start: '0 8 * * 1-5',
			hint: 'Minute, hour, day, month, weekday. At least 5 minutes apart.', when: { key: 'every', is: ['own'] }
		}
	], gives: [{ path: 'at', label: 'The time it was due' }] },
	{
		kind: 'hand', label: 'By hand', does: 'Starts when somebody presses its button. It can ask them a few things first.', icon: 'hand',
		boxes: [
			{ key: 'on', label: 'The button also stands on', type: 'choice', start: '' },
			{
				key: 'who', label: 'Who may start it', type: 'choice', required: true, start: 'staff',
				options: pick([['staff', 'Everybody who may use workflows'], ['admins', 'Only those who may publish them']])
			},
			{
				key: 'form', label: 'What to ask first', type: 'long',
				hint: 'One a line: the question, then what kind of answer, then “needed” if it has to be filled in. Like: Reason | text | needed. The kinds are text, number, day and yes or no.'
			}
		],
		gives: [{ path: 'by', label: 'Who started it' }, { path: 'form', label: 'What they answered' }]
	},
	{
		kind: 'email', label: 'An automatic email is due',
		does: 'Starts when the program is about to send one of its automatic emails. It can also take the email’s place.', icon: 'mail',
		boxes: [
			{ key: 'emails', label: 'Which', type: 'choice', required: true, hint: 'Any one of these starts it.' },
			{
				key: 'instead', label: 'The email itself', type: 'choice', required: true, start: 'no',
				options: pick([['no', 'Still goes, if it is switched on'], ['yes', 'Isn’t sent: this workflow does it instead']])
			}
		],
		gives: [{ path: 'email', label: 'Which email' }, { path: 'to', label: 'Who it is for' }, { path: 'subject', label: 'Its subject' }, { path: 'text', label: 'Its words' }]
	},
	{
		kind: 'web', label: 'Another system calls', does: 'Starts when another program posts to an address of its own, with a secret.',
		icon: 'plug', boxes: [], gives: [{ path: 'given', label: 'What it sent' }]
	},
	{ kind: 'signal', label: 'A signal', does: 'Starts when another workflow raises a signal of this name.', icon: 'flow', boxes: [{
		key: 'name', label: 'Its name', type: 'text', required: true, hint: 'Like gear_checked.'
	}, {
		key: 'who', label: 'Who may raise it', type: 'choice', start: 'same', hint: 'It does everything as you.',
		options: pick([['same', 'Workflows of yours, or of somebody who may do all it does'], ['any', 'Every workflow here']])
	}], gives: [{ path: 'given', label: 'What came with it' }, { path: 'from', label: 'The workflow that raised it' }] },
	{ kind: 'called', label: 'Another workflow runs it', does: 'Starts only from a “Run a workflow” step.', icon: 'flow', boxes: [{
		key: 'who', label: 'Who may run it', type: 'choice', start: 'same', hint: 'It does everything as you.',
		options: pick([['same', 'Workflows of yours, or of somebody who may do all it does'], ['any', 'Every workflow here']])
	}], gives: [{ path: 'given', label: 'What it was handed' }, { path: 'from', label: 'The workflow that ran it' }] }
];
export const triggerOf = (kind: string): TriggerDef | undefined => TRIGGERS.find((t) => t.kind === kind);
/** A box that holds several, with commas. */
export const several = (v: string | undefined): string[] => [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))];

// ---------- schedules ----------

/** A cron line, read: which minutes, hours, days, months and weekdays (0 is Sunday). */
export interface Cron { minutes: number[]; hours: number[]; days: Set<number>; last: boolean; months: Set<number>; weekdays: Set<number>; anyDay: boolean; anyWeekday: boolean; allHours: boolean }
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function field(text: string, low: number, high: number, names: string[] = []): number[] | null {
	const out = new Set<number>(), one = (v: string) => { const i = names.indexOf(v.toLowerCase().slice(0, 3)); return i >= 0 && /^[a-z]+$/i.test(v) ? i + low : /^\d{1,2}$/.test(v) ? Number(v) : NaN; };
	for (const part of text.split(',')) {
		const [span, by, more] = part.split('/'), step = by === undefined ? 1 : Number(by);
		if (more !== undefined || !Number.isInteger(step) || step < 1) return null;
		const [a, b, c] = span === '*' ? [String(low), String(high)] : span.split('-');
		const from = one(a), to = b !== undefined ? one(b) : by !== undefined ? high : from;
		if (c !== undefined || !(from >= low && to <= high && from <= to)) return null;
		for (let i = from; i <= to; i += step) out.add(i);
	}
	return [...out].sort((x, y) => x - y);
}
/**
 * Reads a cron line: minute, hour, day of the month (or L for the last), month, weekday.
 * @returns What is wrong with it, in words, when it can't be read or would go more often than every 5 minutes.
 */
export function readCron(line: string): { ok: true; cron: Cron } | { ok: false; message: string } {
	const f = line.trim().split(/\s+/), no = (message: string) => ({ ok: false as const, message });
	if (f.length !== 5) return no('A cron line has five parts: minute, hour, day, month, weekday.');
	const last = /^l$/i.test(f[2]), minutes = field(f[0], 0, 59), hours = field(f[1], 0, 23), days = last ? [] : field(f[2], 1, 31), months = field(f[3], 1, 12, MONTHS), week = field(f[4], 0, 7, WEEK);
	const wrong = [[minutes, 'minute'], [hours, 'hour'], [days, 'day'], [months, 'month'], [week, 'weekday']].find(([v]) => !v);
	if (wrong) return no(`The ${wrong[1]} in that cron line can’t be read.`);
	if (minutes!.some((m, i) => (i + 1 < minutes!.length ? minutes![i + 1] : minutes![0] + 60) - m < 5)) return no('A workflow starts at most every 5 minutes.');
	return {
		ok: true,
		cron: {
			minutes: minutes!, hours: hours!, days: new Set(days), last, months: new Set(months), weekdays: new Set(week!.map((d) => d % 7)),
			anyDay: f[2] === '*', anyWeekday: f[4] === '*', allHours: hours!.length === 24
		}
	};
}
/** The cron line a schedule's boxes stand for, or what is wrong with them. */
export function cronOf(set: Record<string, string>): { ok: true; cron: Cron } | { ok: false; message: string } {
	const every = set.every ?? '';
	if (every === 'own') return readCron(set.cron ?? '');
	if (['5', '15', '30'].includes(every)) return readCron(`*/${every} * * * *`);
	if (every === 'hour') return readCron('0 * * * *');
	const t = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((set.at ?? '').trim());
	if (!t) return { ok: false, message: '“At” is a time on a 24-hour clock, like 08:00.' };
	const at = `${Number(t[2])} ${Number(t[1])}`;
	if (every === 'day') return readCron(`${at} * * *`);
	if (every === 'weekdays') return readCron(`${at} * * 1-5`);
	if (every === 'week') return readCron(`${at} * * ${set.weekday || 'mon'}`);
	if (every === 'month') return readCron(`${at} ${set.monthday || '1'} * *`);
	return { ok: false, message: 'Choose how often.' };
}
const QUARTER = 15 * 60_000;
/**
 * When a schedule is due next, on the wall clock of the program's zone. A time the clocks skip goes to the next one there
 * is; a time that comes twice that night counts once, unless it goes every hour.
 * @param after The moment it has to be later than.
 * @returns null when it never comes (February 30).
 */
export function nextTime(c: Cron, after: Date, zone: string): Date | null {
	const p = parts(after, zone);
	// Four years and a day hold every date there is, February 29 included.
	for (let i = 0; i < 1462; i++) {
		const d = new Date(Date.UTC(p.y, p.mo - 1, p.d + i)), y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, dd = d.getUTCDate();
		if (!c.months.has(mo)) continue;
		const byDay = c.last ? dd === new Date(Date.UTC(y, mo, 0)).getUTCDate() : c.days.has(dd), byWeek = c.weekdays.has(d.getUTCDay());
		// As cron has it: with both a day and a weekday given, either will do.
		if (!(c.anyDay ? byWeek : c.anyWeekday ? byDay : byDay || byWeek)) continue;
		if (!c.allHours) {
			const t = c.hours.flatMap((h) => c.minutes.map((m) => wall(y, mo, dd, h, m, zone).getTime())).sort((a, b) => a - b).find((x) => x > after.getTime());
			if (t !== undefined) return new Date(t);
			continue;
		}
		// Every hour: walk the day itself, so the hour that comes twice counts twice and the skipped one not at all.
		const from = wall(y, mo, dd, 0, 0, zone).getTime(), next = new Date(Date.UTC(y, mo - 1, dd + 1)), to = wall(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, zone).getTime();
		for (let q = from; q < to; q += QUARTER) {
			if (q + QUARTER <= after.getTime()) continue;
			const at = parts(new Date(q), zone).mi;
			for (let m = 0; m < 15; m++) { const t = q + m * 60_000; if (t > after.getTime() && c.minutes.includes((at + m) % 60)) return new Date(t); }
		}
	}
	return null;
}

// ---------- what a person is asked first ----------

/** One question on the form of a workflow started by hand. */
export interface Ask { key: string; label: string; type: 'text' | 'number' | 'day' | 'yesno'; required: boolean }
const KINDS: Record<string, Ask['type']> = { '': 'text', text: 'text', number: 'number', day: 'day', date: 'day', 'yes or no': 'yesno', yesno: 'yesno' };
/** The questions, one a line: "Reason | text | needed". */
export function readForm(text: string | undefined): { ok: true; asks: Ask[] } | { ok: false; message: string } {
	const asks: Ask[] = [];
	for (const line of (text ?? '').split('\n').map((x) => x.trim()).filter(Boolean)) {
		const [label, kind = '', needed = ''] = line.split('|').map((x) => x.trim()), type = KINDS[kind.toLowerCase()];
		if (!label || label.length > 80) return { ok: false, message: 'Each question has words, at most 80 characters.' };
		if (!type) return { ok: false, message: `“${kind}” isn’t a kind of answer. Use text, number, day, or yes or no.` };
		let key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'answer';
		if (/^\d/.test(key)) key = `q_${key}`;
		while (asks.some((a) => a.key === key)) key += '_2';
		asks.push({ key, label, type, required: /^(needed|required)$/i.test(needed) });
	}
	return asks.length > 12 ? { ok: false, message: 'Ask at most 12 things.' } : { ok: true, asks };
}

/** What is still to do on what starts it, in words; empty when it is ready. */
export function unfinishedTrigger(t: Trigger): string[] {
	const d = triggerOf(t.kind);
	if (!d) return ['Choose what starts it.'];
	const out = d.boxes.filter((b) => b.required && asked(b, t.set) && !(t.set[b.key] ?? '').trim()).map((b) => `“${b.label}” is empty.`);
	if (t.kind === 'schedule' && !out.length) { const c = cronOf(t.set); if (!c.ok) out.push(c.message); }
	if (t.kind === 'hand') { const f = readForm(t.set.form); if (!f.ok) out.push(f.message); }
	if (t.kind === 'signal' && t.set.name && !/^[a-z][a-z0-9_]{0,39}$/i.test(t.set.name)) out.push('A signal’s name takes letters, digits and _, and starts with a letter.');
	if (t.only?.list.some((c) => !c.left.trim())) out.push('“Only when” has a condition with an empty box.');
	return out;
}
