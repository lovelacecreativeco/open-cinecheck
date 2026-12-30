// Semesters: a school's terms, each with its first and last day, breaks, the last day gear goes out and the day
// everything must be back. A booking that starts in a term is refused, in words under the box it is about, when it
// would come back after the return-by day, start after the last day out, last longer than the term allows, or start
// or end in a break. Before the return-by day, everyone with gear out of that term is emailed once.
//
// Alone it does all of that. With partners it does more, and says so: Opening hours turns breaks into closures (one
// press), Class rosters lets a term admit only students in one of its classes, Holds and strikes holds someone still
// out after the term, and Training and certifications can make a certification good until the end of the term.
import type { Block, HookContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { day, intOf, kept, mig, parseDay, refuse, str, toDay, wall } from '../kit.ts';

const ID = 'semesters';
const T = 'p_semesters_terms';
const K = 'p_semesters_breaks';
const S = 'p_semesters_told';

export interface Term { id: number; name: string; first_day: string; last_day: string; last_out: string | null; return_by: string; longest_days: number | null; enrolled_only: number }
export interface Break { id: number; term_id: number; name: string; first_day: string; last_day: string }

const words = (d: string) => day(d + 'T12:00:00Z', 'UTC');
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000);

export const termsOf = (db: PluginDb) => db.all<Term>(`SELECT * FROM ${T} ORDER BY first_day`);
export const breaksOf = (db: PluginDb, termId?: number) =>
	(termId ? db.all<Break>(`SELECT * FROM ${K} WHERE term_id = ? ORDER BY first_day`, termId) : db.all<Break>(`SELECT * FROM ${K} ORDER BY first_day`));

/** The term a day falls in (first day to last day), or undefined between terms. */
export const termOn = (terms: Term[], d: string) => terms.find((t) => t.first_day <= d && d <= t.last_day);

/** What is wrong with a booking from `pickup` to `back` (days, "2026-12-01") in its term, or null. Pure: the rules
 *  in order, the first that fails answers, with the box it is about. */
export function termProblem(t: Term, breaks: Break[], pickup: string, back: string, opts: { breaksElsewhere?: boolean } = {}): { reason: string; field: 'pickup' | 'return' } | null {
	if (t.last_out && pickup > t.last_out) return { field: 'pickup', reason: `The last day gear goes out in ${t.name} is ${words(t.last_out)}.` };
	if (back > t.return_by) return { field: 'return', reason: `In ${t.name} everything is due back by ${words(t.return_by)}. Choose that day or earlier.` };
	if (t.longest_days && daysBetween(pickup, back) > t.longest_days) return {
		field: 'return',
		reason: `In ${t.name} a checkout lasts at most ${t.longest_days} day${t.longest_days === 1 ? '' : 's'}: bring it back by ${words(addDays(pickup, t.longest_days))}.`
	};
	// With Opening hours, breaks are its closures and it refuses those days itself, with the room's next open time.
	if (!opts.breaksElsewhere)
		for (const [d, field] of [[pickup, 'pickup'], [back, 'return']] as const) {
			const k = breaks.find((x) => x.term_id === t.id && x.first_day <= d && d <= x.last_day);
			if (k) return { field, reason: `${words(d)} is in ${k.name} (${words(k.first_day)} to ${words(k.last_day)}), when the room is closed.` };
		}
	return null;
}

/** Check a term as typed: dates in order, the return-by day and last day out inside sensible places. */
export function checkTerm(v: { name: string; first_day: string; last_day: string; last_out: string; return_by: string; longest: string }): { field: string; message: string } | null {
	if (!v.name) return { field: 'name', message: 'Name the term, like “Fall 2026”.' };
	const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
	if (!ok(v.first_day)) return { field: 'first_day', message: 'Choose its first day.' };
	if (!ok(v.last_day)) return { field: 'last_day', message: 'Choose its last day.' };
	if (v.last_day < v.first_day) return { field: 'last_day', message: 'The last day is before the first day.' };
	if (v.last_out && (!ok(v.last_out) || v.last_out < v.first_day || v.last_out > v.last_day)) return { field: 'last_out', message: 'The last day gear goes out is a day of the term.' };
	if (!ok(v.return_by)) return { field: 'return_by', message: 'Choose the day everything must be back.' };
	if (v.return_by < v.first_day) return { field: 'return_by', message: 'Everything is due back after the term starts.' };
	if (v.last_out && v.return_by < v.last_out) return { field: 'return_by', message: 'Everything is due back on or after the last day gear goes out.' };
	if (v.longest && !(/^\d+$/.test(v.longest) && Number(v.longest) >= 1 && Number(v.longest) <= 365)) return { field: 'longest', message: 'A whole number of days from 1 to 365, or leave it empty.' };
	return null;
}

/** Is Opening hours on? Then breaks are its closures. */
const hoursOn = async (ctx: Pick<HookContext, 'core'>) => (await ctx.core.use?.('hours', 'week')) != null;

async function enrolledProblem(ctx: Pick<HookContext, 'core'>, t: Term, borrowerId: number): Promise<string | null> {
	if (!t.enrolled_only) return null;
	const classes = await ctx.core.use?.<Array<{ name: string; term: string }>>('rosters', 'classesOf', { borrowerId });
	// Without Class rosters there is nothing to check against: the term takes everyone.
	if (!classes) return null;
	if (classes.some((c) => c.term.trim().toLowerCase() === t.name.trim().toLowerCase())) return null;
	return `In ${t.name} only students in one of its classes can book. They aren’t in a ${t.name} class (Class rosters).`;
}

const termFields = (t?: Partial<Term>, values: Record<string, string> = {}) => [
	{ name: 'name', label: 'Name', type: 'text' as const, max: 60, required: true, value: values.name ?? t?.name, hint: 'As your school writes it, like “Fall 2026”. Class rosters match it to a class’s Term.' },
	{ name: 'first_day', label: 'First day', type: 'date' as const, required: true, value: values.first_day ?? t?.first_day },
	{ name: 'last_day', label: 'Last day', type: 'date' as const, required: true, value: values.last_day ?? t?.last_day },
	{ name: 'last_out', label: 'Last day gear goes out', type: 'date' as const, value: values.last_out ?? t?.last_out ?? '', hint: 'Leave it empty to lend until the end.' },
	{ name: 'return_by', label: 'Everything back by', type: 'date' as const, required: true, value: values.return_by ?? t?.return_by, hint: 'No checkout that starts in the term comes back later.' },
	{
		name: 'longest', label: 'Longest checkout, in days', type: 'number' as const, min: 1, max: 365,
		value: values.longest ?? (t?.longest_days ?? ''), hint: 'Leave it empty for no limit beyond the term.'
	},
	{ name: 'enrolled', label: 'Only students in one of its classes can book (with Class rosters)', type: 'checkbox' as const, value: values.enrolled ? values.enrolled === 'yes' : !!t?.enrolled_only }
];
const readTerm = (f: FormData) =>
	({
		name: str(f, 'name', 60), first_day: str(f, 'first_day', 10), last_day: str(f, 'last_day', 10), last_out: str(f, 'last_out', 10),
		return_by: str(f, 'return_by', 10), longest: str(f, 'longest', 4), enrolled: f.get('enrolled') === 'yes' ? 'yes' : ''
	});

/** Bookings that started in a term and still have gear out after its return-by day. */
const stillOut = (db: PluginDb, t: Term, zone: string) =>
	db.all<{ id: number; borrower_id: number; name: string; return_at: string; pickup_at: string }>(
		`SELECT b.id, b.borrower_id, br.name, b.return_at, b.pickup_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		 WHERE b.status = 'out' AND b.pickup_at >= ? AND b.pickup_at < ? ORDER BY b.return_at`,
		wall(...(t.first_day.split('-').map(Number) as [number, number, number]), 0, 0, zone).toISOString(),
		wall(...(addDays(t.last_day, 1).split('-').map(Number) as [number, number, number]), 0, 0, zone).toISOString()
	);

/** What another plugin still has open when a term ends, as its `endOfTerm` service answers: "2 incidents still open". */
export interface EndLine { count: number; label: string; href: string }
/** The page looks at the end from two weeks before everything is due back until six weeks after the last day. */
export const isEnding = (t: Term, today: string) => today >= addDays(t.return_by, -14) && today <= addDays(t.last_day > t.return_by ? t.last_day : t.return_by, 42);

/** Bookings of a term that need a decision before it closes: never collected, or due back after its return-by day. */
async function unsettled(db: PluginDb, t: Term, zone: string, now: Date) {
	const at = (d: string) => wall(...(d.split('-').map(Number) as [number, number, number]), 0, 0, zone).toISOString();
	return db.all<{ id: number; borrower_id: number; name: string; pickup_at: string; return_at: string; missed: number }>(
		`SELECT b.id, b.borrower_id, br.name, b.pickup_at, b.return_at, CASE WHEN b.pickup_at < ? THEN 1 ELSE 0 END AS missed FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		 WHERE b.status = 'reserved' AND b.pickup_at >= ? AND b.pickup_at < ? AND (b.pickup_at < ? OR b.return_at >= ?) ORDER BY b.pickup_at, b.id`,
		new Date(now.getTime() - 3600_000).toISOString(), at(t.first_day), at(addDays(t.last_day, 1)), new Date(now.getTime() - 3600_000).toISOString(), at(addDays(t.return_by, 1))
	);
}

/** Every installed plugin's own lines about the end of a term. One that fails is left out: the page still opens. */
async function partnersAtEnd(ctx: Pick<HookContext, 'core'>, t: Term): Promise<EndLine[]> {
	const out: EndLine[] = [];
	for (const id of await ctx.core.installed()) {
		const lines = id === ID ? null : await ctx.core.use<EndLine[]>(id, 'endOfTerm', { from: t.first_day, to: t.last_day, returnBy: t.return_by }).catch(() => null);
		for (const l of Array.isArray(lines) ? lines.slice(0, 5) : []) if (Number(l?.count) > 0
			&& typeof l.label === 'string'
			&& String(l.href).startsWith('/')) out.push({ count: Number(l.count), label: l.label.slice(0, 160), href: String(l.href) });
	}
	return out;
}

const status = (t: Term, today: string) =>
	(today < t.first_day ? { text: 'Next', tone: 'info' as const } : today > t.last_day ? { text: 'Past', tone: 'info' as const } : { text: 'Now', tone: 'ok' as const });

export const semesters: Plugin = {
	id: ID,
	name: 'Semesters',
	description: 'Your school’s terms: first and last days, breaks, the last day gear goes out and the day everything must be back. A checkout that would run past the term, or longer than it allows, is refused in words; everyone with gear out is reminded before the end.',
	version: 1,
	category: 'Checkout',
	bestFor: ['education', 'high-school', 'higher-ed'],
	worksWith: [
		{ id: 'calendar', line: 'term days and breaks show on the week' },
		{ id: 'hours', line: 'one press closes the room on every break day' },
		{ id: 'rosters', line: 'a term can take only students in one of its classes' },
		{ id: 'holds', line: 'anyone with gear still out after the term can be held' }
	],
	icon: 'calendar',
	adds: [
		'A Semesters page: each term with its dates and breaks',
		'Checkouts refused past the term’s return-by day, after its last day out, longer than its longest checkout, or in a break',
		'One “everything back by” email to each person with gear out, a few days before', 'Who still has gear out after the term',
		'Near the end, a list of what is left to close: gear out, bookings nobody collected, and what other plugins still have open'
	],
	settings: [
		{ key: 'remindDays', label: 'Remind people this many days before everything is due back', type: 'number', default: 3, min: 0, max: 30, hint: '0 sends no reminder.' },
		{
			key: 'holdAfter', label: 'Hold anyone still out after the term (with Holds and strikes)', type: 'boolean', default: false,
			hint: 'They can’t book or take gear out until it is back and the hold is lifted.'
		}
	],
	events: [
		{ type: 'added', label: 'A term is added (Semesters plugin)', actions: ['term_added'] },
		{ type: 'changed', label: 'A term’s dates or name change (Semesters plugin)', actions: ['term_changed'] }
	],
	migrations: [
		mig(
			'001_semesters',
			`CREATE TABLE ${T} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL, last_out TEXT, return_by TEXT NOT NULL, longest_days INTEGER, enrolled_only INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX ${T}_name ON ${T}(lower(name));
CREATE TABLE ${K} (id INTEGER PRIMARY KEY, term_id INTEGER NOT NULL REFERENCES ${T}(id) ON DELETE CASCADE, name TEXT NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE ${S} (term_id INTEGER NOT NULL, borrower_id INTEGER NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (term_id, borrower_id, kind))`
		),
		// Who was reminded moved to the one list of automatic emails; the table keeps who was put on hold.
		{ name: '002_automatic_emails', sql: `INSERT INTO auto_email_runs (id, once_key, told_at, queued_at) SELECT '${ID}.back_by', term_id || ':' || borrower_id, at, at FROM ${S} WHERE kind = 'remind';
DELETE FROM ${S} WHERE kind = 'remind';` }
	],
	autoEmails: [{
		key: 'back_by', label: 'Semester ends', when: 'The day everything must be back is near', to: 'Each person with gear out',
		subject: '{{semester}} ends: everything back by {{back_by}}', body: 'Hi {{borrower}},\n\n{{semester}} is ending. Everything you have out is due back by {{back_by}}.\n\n{{business}}',
		placeholders: [{ key: 'borrower', label: 'their name' }, { key: 'semester', label: 'the semester’s name' }, { key: 'back_by', label: 'the day everything is due back' }]
	}],
	menu: [{ label: 'Semesters', href: `/p/${ID}`, group: 'planning', icon: 'calendar' }],
	// Other plugins ask: Certifications' "until the end of the term", a page that names the term now.
	provides: {
		/** Calendar's week: a term's first and last day, last day out, back-by day, and its break days. */
		calendar: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { from?: unknown; to?: unknown };
			const from = String(a.from ?? ''), to = String(a.to ?? '');
			if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
			const out: Array<{ day: string; what: string; who: string; href: string }> = [];
			const inWeek = (d: string | null) => !!d && d >= from && d < to;
			for (const t of await termsOf(ctx.db)) {
				const href = `/p/${ID}/term?id=${t.id}`;
				for (const [d, what] of [
					[t.first_day, 'First day'], [t.last_out, 'Last day gear goes out'], [t.return_by, 'Everything back by'], [t.last_day, 'Last day']
				] as const) if (inWeek(d)) out.push({ day: d!, what, who: t.name, href });
				for (const k of await breaksOf(ctx.db, t.id)) for (let d = k.first_day > from ? k.first_day : from; d <= k.last_day && d < to; d = addDays(d, 1)) out.push({
					day: d, what: k.name, who: t.name, href
				});
			}
			return out;
		},
		/** Days with a name that a report can count (Dashboards): the terms that have begun, the newest first. */
		periods: async (ctx) => (await termsOf(ctx.db)).filter((t) => t.first_day <= toDay(ctx.now, ctx.zone)).reverse().map((t) => ({ name: t.name, from: t.first_day, to: t.last_day })),
		/** A term by its name, as a class's Term column writes it ("Fall 2026", any case). */
		termNamed: async (ctx, args) => {
			const n = String((args as { name?: unknown })?.name ?? '').trim().toLowerCase();
			const t = n ? (await termsOf(ctx.db)).find((x) => x.name.trim().toLowerCase() === n) : undefined;
			return t ? { name: t.name, firstDay: t.first_day, lastDay: t.last_day, returnBy: t.return_by } : null;
		},
		termOn: async (ctx, args) => {
			const d = String((args as { day?: unknown })?.day ?? '');
			if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
			const t = termOn(await termsOf(ctx.db), d);
			return t ? { name: t.name, firstDay: t.first_day, lastDay: t.last_day, returnBy: t.return_by } : null;
		}
	},
	pages: {
		'': {
			async load(ctx) {
				const today = toDay(ctx.now, ctx.zone);
				const terms = await termsOf(ctx.db);
				const now = termOn(terms, today);
				const blocks: Block[] = [];
				if (now) blocks.push({
					type: 'facts',
					items: [
						{ label: 'Now', value: now.name }, { label: 'Last day out', value: now.last_out ? words(now.last_out) : 'Until the end' },
						{ label: 'Everything back by', value: words(now.return_by) },
						{ label: 'Longest checkout', value: now.longest_days ? `${now.longest_days} days` : 'The term' }
					]
				});
				else if (terms.length) blocks.push({ type: 'notice', tone: 'info', title: 'Between terms', text: 'A checkout that starts today has no term limits.' });
				// No terms yet is the list's own empty line, not a notice above it.
				blocks.push({
					type: 'table', caption: 'Terms', columns: ['Term', 'Dates', 'Back by', 'Longest', ''],
					empty: 'No terms yet. Add your first one below; until then, nothing is limited.',
					rows: terms.map((t) =>
						({ cells: [
							{ text: t.name, href: `/p/${ID}/term?id=${t.id}` }, `${words(t.first_day)} to ${words(t.last_day)}`, words(t.return_by),
							t.longest_days ? `${t.longest_days} days` : '—', status(t, today)
						] }))
				});
				if (ctx.staffRole === 'admin') blocks.push({ type: 'form', id: 'add', title: 'Add a term', action: 'add', submit: 'Add the term', fields: termFields() });
				return { title: 'Semesters', intro: 'Each term’s dates bound the checkouts that start in it.', blocks };
			},
			adminActions: ['add'],
			actions: {
				async add(ctx) {
					const v = readTerm(ctx.form);
					const bad = checkTerm(v);
					if (bad) return refuse(bad.message, bad.field, v);
					if (await ctx.db.get(`SELECT 1 AS x FROM ${T} WHERE lower(name) = lower(?)`, v.name)) return refuse('A term has that name already.', 'name', v);
					const clash = (await termsOf(ctx.db)).find((t) => t.first_day <= v.last_day && v.first_day <= t.last_day);
					if (clash) return refuse(`It overlaps ${clash.name} (${words(clash.first_day)} to ${words(clash.last_day)}).`, 'first_day', v);
					const id = Number((await ctx.db.run(
						`INSERT INTO ${T} (name, first_day, last_day, last_out, return_by, longest_days, enrolled_only, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
						v.name, v.first_day, v.last_day, v.last_out || null, v.return_by, v.longest ? Number(v.longest) : null, v.enrolled ? 1 : 0,
						ctx.now.toISOString()
					)).lastInsertRowid);
					await ctx.core.audit('term_added', 'plugin', id, {});
					return { redirect: `/p/${ID}/term?id=${id}&added=1` };
				}
			}
		},
		term: {
			async load(ctx) {
				const t = await ctx.db.get<Term>(`SELECT * FROM ${T} WHERE id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!t) return { title: 'No such term', blocks: [{ type: 'notice', tone: 'error', title: 'That term isn’t here.', action: { label: 'Semesters', href: `/p/${ID}` } }] };
				const breaks = await breaksOf(ctx.db, t.id);
				const hours = await hoursOn(ctx);
				const out = await stillOut(ctx.db, t, ctx.zone);
				const today = toDay(ctx.now, ctx.zone);
				const ending = isEnding(t, today), open = ending ? await unsettled(ctx.db, t, ctx.zone, ctx.now) : [];
				const late = out.filter((b) => toDay(new Date(b.return_at), ctx.zone) > t.return_by || today > t.return_by);
				const admin = ctx.staffRole === 'admin';
				const blocks: Block[] = [];
				if (ctx.url.searchParams.get('added')) blocks.push({ type: 'notice', tone: 'ok', title: `${t.name} is added.`, text: 'Add its breaks below.' });
				blocks.push({
					type: 'facts',
					items: [
						{ label: 'Dates', value: `${words(t.first_day)} to ${words(t.last_day)}` },
						{ label: 'Last day out', value: t.last_out ? words(t.last_out) : 'Until the end' },
						{ label: 'Everything back by', value: words(t.return_by) },
						{ label: 'Longest checkout', value: t.longest_days ? `${t.longest_days} days` : 'The term' },
						{ label: 'Who can book', value: t.enrolled_only ? 'Students in one of its classes' : 'Everyone' }
					]
				});
				if (ending) {
					const left = (n: number) => (n ? { text: `${n} left`, tone: 'warn' as const } : { text: 'Done', tone: 'ok' as const });
					const missed = open.filter((b) => Number(b.missed)).length, next = (await termsOf(ctx.db)).find((x) => x.first_day > t.last_day), partners = await partnersAtEnd(ctx, t);
					blocks.push({
						type: 'table', caption: 'Closing the term', columns: ['What', 'Where it stands'],
						rows: [
							{ cells: ['Gear still out, listed below', left(out.length)] },
							{ cells: ['Bookings nobody collected, listed below', left(missed)] },
							{ cells: [`Bookings due back after ${words(t.return_by)}, listed below`, left(open.length - missed)] },
							...partners.map((l) => ({ cells: [{ text: l.label, href: l.href }, left(l.count)] })),
							{ cells: ['The next term', next ? { text: next.name, href: `/p/${ID}/term?id=${next.id}` } : { text: 'Not added yet', href: `/p/${ID}#add` }] }
						]
					});
				}
				blocks.push({
					type: 'table', caption: 'Breaks', columns: ['Break', 'Dates'], empty: 'No breaks.',
					rows: breaks.map((k) =>
						({
							cells: [k.name, `${words(k.first_day)} to ${words(k.last_day)}`],
							actions: admin ? [{ label: 'Remove', action: 'removeBreak', values: { id: k.id, term: t.id }, tone: 'danger' as const, name: `Remove ${k.name}` }] : []
						}))
				});
				if (breaks.length) blocks.push(
					hours
						? { type: 'text', muted: true, text: 'Opening hours is on: close the room for each break there, and it refuses those days with the next open time.' }
						: { type: 'text', muted: true, text: 'A checkout can’t start or end in a break. With Opening hours, breaks become the room’s closures.' }
				);
				if (admin && hours && breaks.length) blocks.push({
					type: 'form', id: 'close', action: 'closeBreaks', submit: 'Close the room on every break day', tone: 'quiet',
					fields: [{ name: 'id', label: '', type: 'hidden', value: t.id }]
				});
				if (admin) blocks.push({
					type: 'fold', id: 'add-break', title: 'Add a break',
					blocks: [{
						type: 'form', id: 'break-form', action: 'addBreak', submit: 'Add the break',
						fields: [
							{ name: 'id', label: '', type: 'hidden', value: t.id },
							{ name: 'name', label: 'Name', type: 'text', max: 60, required: true, hint: 'Like “Winter break”.' },
							{ name: 'first_day', label: 'First day', type: 'date', required: true },
							{ name: 'last_day', label: 'Last day', type: 'date', required: true }
						]
					}]
				});
				blocks.push({
					type: 'table', caption: today > t.return_by ? 'Still out after the term' : 'Out now from this term',
					columns: ['Who', 'Checkout', 'Due back'], empty: 'Nothing out.',
					rows: out.map((b) =>
						({ cells: [
							{ text: b.name, href: `/borrowers/${b.borrower_id}` }, { text: `#${b.id}`, href: `/bookings/${b.id}` },
							late.includes(b) ? { text: day(b.return_at, ctx.zone), tone: 'warn' as const } : day(b.return_at, ctx.zone)
						] }))
				});
				if (open.length) blocks.push({
					type: 'table', caption: 'Bookings to settle', columns: ['Who', 'Checkout', 'What is wrong'],
					rows: open.map((b) =>
						({ cells: [
							{ text: b.name, href: `/borrowers/${b.borrower_id}` }, { text: `#${b.id}`, href: `/bookings/${b.id}` },
							Number(b.missed) ? `Nobody collected it on ${day(b.pickup_at, ctx.zone)}` : isNoEnd(b.return_at) ? 'No end date' : `Due back ${day(b.return_at, ctx.zone)}`
						] }))
				});
				if (admin) {
					blocks.push({
						type: 'fold', id: 'edit', title: 'Change the term',
						blocks: [{ type: 'form', id: 'edit-form', action: 'edit', submit: 'Save the term', fields: [{ name: 'id', label: '', type: 'hidden', value: t.id }, ...termFields(t)] }]
					});
					blocks.push({
						type: 'fold', id: 'remove', title: 'Remove the term', note: 'Checkouts keep their dates',
						blocks: [{
							type: 'form', id: 'remove-form', action: 'remove', submit: 'Remove the term', tone: 'danger',
							fields: [{ name: 'id', label: '', type: 'hidden', value: t.id }, { name: 'sure', label: `Yes, remove ${t.name} and its breaks`, type: 'checkbox', required: true }]
						}]
					});
				}
				return { title: t.name, intro: `${words(t.first_day)} to ${words(t.last_day)}`, blocks };
			},
			adminActions: ['edit', 'remove', 'addBreak', 'removeBreak', 'closeBreaks'],
			actions: {
				async edit(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const v = readTerm(ctx.form);
					const bad = checkTerm(v);
					if (bad) return refuse(bad.message, bad.field, v);
					if (await ctx.db.get(`SELECT 1 AS x FROM ${T} WHERE lower(name) = lower(?) AND id <> ?`, v.name, id)) return refuse('A term has that name already.', 'name', v);
					const clash = (await termsOf(ctx.db)).find((t) => t.id !== id && t.first_day <= v.last_day && v.first_day <= t.last_day);
					if (clash) return refuse(`It overlaps ${clash.name}.`, 'first_day', v);
					const r = await ctx.db.run(
						`UPDATE ${T} SET name = ?, first_day = ?, last_day = ?, last_out = ?, return_by = ?, longest_days = ?, enrolled_only = ? WHERE id = ?`,
						v.name, v.first_day, v.last_day, v.last_out || null, v.return_by, v.longest ? Number(v.longest) : null, v.enrolled ? 1 : 0, id
					);
					if (r.changes) await ctx.core.audit('term_changed', 'plugin', id, {});
					return r.changes
						? { ok: true, message: 'Saved. Checkouts already made keep their dates; a change to them is checked against the new dates.' }
						: { ok: false, message: 'That term isn’t here.' };
				},
				async remove(ctx) {
					if (ctx.form.get('sure') !== 'yes') return refuse('Tick that you want to remove it.', 'sure');
					const id = intOf(ctx.form, 'id') ?? 0;
					await ctx.db.run(`DELETE FROM ${K} WHERE term_id = ?`, id);
					await ctx.db.run(`DELETE FROM ${S} WHERE term_id = ?`, id);
					const r = await ctx.db.run(`DELETE FROM ${T} WHERE id = ?`, id);
					if (r.changes) await ctx.core.audit('term_removed', 'plugin', id, {});
					return { redirect: `/p/${ID}` };
				},
				async addBreak(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const t = await ctx.db.get<Term>(`SELECT * FROM ${T} WHERE id = ?`, id);
					if (!t) return { ok: false, message: 'That term isn’t here.' };
					const values = kept(ctx.form, ['name', 'first_day', 'last_day']);
					const name = str(ctx.form, 'name', 60), a = str(ctx.form, 'first_day', 10), b = str(ctx.form, 'last_day', 10);
					if (!name) return refuse('Name the break.', 'name', values);
					if (!parseDay(a, ctx.zone)) return refuse('Choose its first day.', 'first_day', values);
					if (!parseDay(b, ctx.zone)) return refuse('Choose its last day.', 'last_day', values);
					if (b < a) return refuse('The last day is before the first day.', 'last_day', values);
					if (a < t.first_day || b > t.last_day) return refuse(`A break is inside the term: ${words(t.first_day)} to ${words(t.last_day)}.`, a < t.first_day ? 'first_day' : 'last_day', values);
					await ctx.db.run(`INSERT INTO ${K} (term_id, name, first_day, last_day, created_at) VALUES (?, ?, ?, ?, ?)`, id, name, a, b, ctx.now.toISOString());
					return { ok: true, message: `${name} added.` };
				},
				async removeBreak(ctx) {
					const r = await ctx.db.run(`DELETE FROM ${K} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
					return r.changes ? { ok: true, message: 'Removed.' } : { ok: false, message: 'That break was already gone.' };
				},
				async closeBreaks(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const days: Array<{ day: string; name: string }> = [];
					const today = toDay(ctx.now, ctx.zone);
					for (const k of await breaksOf(ctx.db, id)) for (let d = k.first_day; d <= k.last_day; d = addDays(d, 1)) if (d >= today) days.push({ day: d, name: k.name });
					const r = await ctx.core.use<{ added: number; moved: number; left?: number }>('hours', 'closeDays', { days });
					if (!r) return { ok: false, message: 'Opening hours isn’t on. Breaks still refuse checkouts by themselves.' };
					return {
						ok: true,
						message: `${r.added} day${r.added === 1 ? '' : 's'} closed in Opening hours.${r.moved ? ` ${r.moved} return${r.moved === 1 ? '' : 's'} moved to the next open day.` : ''}${r.left ? ` ${r.left} pick-up${r.left === 1 ? '' : 's'} or return${r.left === 1 ? '' : 's'} on those days need${r.left === 1 ? 's' : ''} a look: see Opening hours.` : ''}`
					};
				}
			}
		}
	},
	hooks: {
		// Once everything is due back, Home says what is left; the term's page lists it.
		async waiting(ctx) {
			const today = toDay(ctx.now, ctx.zone), t = (await termsOf(ctx.db)).filter((x) => today > x.return_by && isEnding(x, today)).at(-1);
			if (!t) return null;
			const n = (await stillOut(ctx.db, t, ctx.zone)).length + (await unsettled(ctx.db, t, ctx.zone, ctx.now)).length;
			return n ? { count: n, label: `to settle from ${t.name}`, href: `/p/${ID}/term?id=${t.id}` } : null;
		},
		async beforeBooking(ctx, e) {
			const pickup = toDay(e.pickupAt, ctx.zone), back = toDay(e.returnAt, ctx.zone);
			const terms = await termsOf(ctx.db);
			const t = termOn(terms, pickup);
			if (!t) {
				// Starting between terms is open, but a checkout that runs into a term still comes back by its day.
				const into = terms.filter((x) => x.first_day > pickup && x.first_day <= back).sort((a, b) => (a.first_day < b.first_day ? -1 : 1))[0];
				if (into && back > into.return_by) return {
					ok: false, field: 'return',
					reason: `This runs into ${into.name}, when everything is due back by ${words(into.return_by)}. Choose that day or earlier.`
				};
				return { ok: true };
			}
			const p = termProblem(t, await breaksOf(ctx.db, t.id), pickup, back, { breaksElsewhere: await hoursOn(ctx) });
			if (p) return { ok: false, reason: p.reason, field: p.field };
			const en = await enrolledProblem(ctx, t, e.borrowerId);
			return en ? { ok: false, reason: en } : { ok: true };
		},
		async latestReturn(ctx, e) {
			const b = await ctx.core.booking(e.bookingId);
			if (!b) return null;
			const t = termOn(await termsOf(ctx.db), toDay(new Date(b.pickup_at), ctx.zone));
			if (!t) return null;
			const lastOk = t.longest_days ? [t.return_by, addDays(toDay(new Date(b.pickup_at), ctx.zone), t.longest_days)].sort()[0] : t.return_by;
			const [y, m, d] = lastOk.split('-').map(Number);
			return {
				at: wall(y, m, d, 23, 59, ctx.zone).toISOString(),
				reason: lastOk === t.return_by ? `In ${t.name} everything is due back by ${words(t.return_by)}.` : `In ${t.name} a checkout lasts at most ${t.longest_days} days: back by ${words(lastOk)}.`
			};
		},
		async bookingNotices(ctx, e) {
			const b = await ctx.core.booking(e.bookingId);
			if (!b || !['reserved', 'out', 'draft'].includes(b.status)) return [];
			const t = termOn(await termsOf(ctx.db), toDay(new Date(b.pickup_at), ctx.zone));
			return t ? [{ tone: 'info', title: `${t.name}: everything back by ${words(t.return_by)}`, action: { label: 'Semesters', href: `/p/${ID}/term?id=${t.id}` } }] : [];
		},
		// Once a day's worth: the "everything back by" email to each person with gear out, a few days before, once per
		// term; after the term, a hold for anyone still out (with Holds and strikes and the setting on).
		async tick(ctx) {
			const today = toDay(ctx.now, ctx.zone);
			const remind = Math.max(0, Math.min(30, Number(ctx.settings.remindDays ?? 3)));
			for (const t of await termsOf(ctx.db)) {
				if (remind && today >= addDays(t.return_by, -remind) && today <= t.return_by) {
					for (const b of await stillOut(ctx.db, t, ctx.zone)) {
						const who = await ctx.db.get<{ email: string; name: string }>(`SELECT email, name FROM borrowers WHERE id = ?`, b.borrower_id);
						if (who) await ctx.core.autoEmail(`${ID}.back_by`, {
							to: who.email, once: `${t.id}:${b.borrower_id}`, kind: 'semester_reminder', bookingId: b.id,
							data: { term: t.id, borrower: b.borrower_id }, values: { borrower: who.name, semester: t.name, back_by: words(t.return_by) }
						});
					}
				}
				if (ctx.settings.holdAfter === true && today > t.return_by) {
					for (const b of await stillOut(ctx.db, t, ctx.zone)) {
						const done = await ctx.db.run(
							`INSERT INTO ${S} (term_id, borrower_id, kind, at) VALUES (?, ?, 'hold', ?) ON CONFLICT (term_id, borrower_id, kind) DO NOTHING`,
							t.id, b.borrower_id, ctx.now.toISOString()
						);
						if (done.changes) await ctx.core.use('holds', 'place', { borrowerId: b.borrower_id, note: `Gear still out after ${t.name}` });
					}
				}
			}
		}
	}
};

