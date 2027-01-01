// Checkout rules an administrator sets (opencinecheck.com/docs/settings/rules). Pure: what each rule is, which value counts for one line of
// one booking, and every rule a booking breaks, in words. The server (src/lib/server/rules.ts) reads the rows and the
// facts; nothing here touches the database.
//
// How a value is chosen: each rule has a default for everyone, and exceptions for a group, a category or a model. An
// exception that applies replaces the default. When several apply (the borrower's group and the gear's category), the
// strictest counts. No value means no limit.

import { calendarDays, plural } from './format.ts';
import { isNoEnd } from './no-end.ts';

/**
 * What a rule's value is for. An exception for a group, a category or a model wins over the value for everybody; where
 * several fit, the strictest one counts.
 */
export type Scope = 'all' | 'group' | 'category' | 'model';
/** The four scopes, from the widest to the closest. */
export const SCOPES: readonly Scope[] = ['all', 'group', 'category', 'model'];

/** A rule as Settings → Rules shows it. */
export interface RuleDef {
	key: string;
	label: string;
	/** What the number counts, said after it ("2 days"). Empty for an on/off rule. */
	unit: '' | 'days' | 'hours' | 'minutes' | 'items' | 'each';
	/** One plain sentence: what the rule does. */
	help: string;
	/** Which exceptions make sense for it (the default always does). */
	scopes: readonly Exclude<Scope, 'all'>[];
	/** An on/off rule (1 on, 0 or nothing off). */
	toggle?: boolean;
	/** The larger number is the stricter one (time to keep free), and blank means none, not no limit. */
	least?: boolean;
	/** The most the number may be. */
	max: number;
}

/** A checkout can never run longer than this, whatever the rules say. */
export const CEILING_DAYS = 366;

/** The rules there are. A plugin that needs one of its own uses `beforeBooking` instead. */
export const RULES: readonly RuleDef[] = [
	{
		key: 'longest', label: 'Longest checkout', unit: 'days',
		help: 'How long gear may be out, in calendar days from the pickup day to the return day: Monday to Wednesday is 2 days, whatever the times. A kit follows the gear inside it.',
		scopes: ['group', 'category', 'model'], max: CEILING_DAYS
	},
	{ key: 'notice', label: 'Notice before pickup', unit: 'hours', help: 'How long before the pickup a booking has to be made.', scopes: ['group', 'category', 'model'], max: 24 * 90 },
	{ key: 'ahead', label: 'How far ahead', unit: 'days', help: 'How far in the future a pickup may be booked.', scopes: ['group', 'category', 'model'], max: 3650 },
	{
		key: 'gap', label: 'Time between bookings', unit: 'minutes',
		help: 'How long gear stays free after it is due back, to check it, charge it or carry it back. It counts in what is free everywhere. A kit needs the most that anything inside it does.',
		scopes: ['category', 'model'], least: true, max: 60 * 24 * 14
	},
	{ key: 'items', label: 'Most items on one checkout', unit: 'items', help: 'How many things one checkout may hold in all. A kit counts as one.', scopes: ['group'], max: 10000 },
	{
		key: 'per_model', label: 'Most of one model', unit: 'each',
		help: 'How many of the same model (or kit) one checkout may hold. A kit gets the default, or the value for its borrower’s group.',
		scopes: ['group', 'category', 'model'], max: 10000
	},
	{
		key: 'counter_notice', label: 'Ask for notice at the counter too', unit: '',
		help: 'Off: notice is asked only of bookings borrowers make themselves, online. On: bookings staff make too.', scopes: [], toggle: true,
		max: 1
	}
];

/** The key of the question "who may borrow it", which is groups, not a number (opencinecheck.com/docs/settings/rules). */
export const LENT_ONLY = 'lent_only';

/** A rule by its key, or undefined. */
export const ruleDef = (key: string) => RULES.find((r) => r.key === key);

/** One stored row. value null: no limit (or off). */
export interface RuleRow { rule: string; scope: Scope; scopeId: number | null; value: number | null }

/** What a line is, for choosing its value: the borrower's group, the gear's category and model (a kit has neither). */
export interface LineFacts { groupId: number | null; categoryId: number | null; modelId: number | null }

/** Where the value that counts came from, so the page can say why. */
export interface Resolved {
	value: number | null; from: Scope; scopeId: number | null; lost?: Array<{ scope: Scope; scopeId: number | null; value: number | null }>
}

const stricter = (a: number | null, b: number | null, least = false) => (a === null ? b : b === null ? a : least ? Math.max(a, b) : Math.min(a, b));

/**
 * The value that counts for one rule and one line.
 * @param rows Every rule as set in Settings → Rules.
 * @param rule The rule's key.
 * @param f The model, its category and the borrower's group, which decide which exceptions count.
 * @returns The strictest exception that counts, whose it is, and in `lost` the ones it beats, so the page can say why.
 *   The value for everyone when there is none.
 */
export function resolve(rows: readonly RuleRow[], rule: string, f: LineFacts): Resolved {
	const mine = rows.filter((r) => r.rule === rule);
	const hits = mine.filter(
		(r) => (r.scope === 'group' && f.groupId !== null && r.scopeId === f.groupId)
			|| (r.scope === 'category' && f.categoryId !== null && r.scopeId === f.categoryId)
			|| (r.scope === 'model' && f.modelId !== null && r.scopeId === f.modelId)
	);
	if (hits.length) {
		// The strictest exception; on a tie the most specific (model, then category, then group) is named.
		const order: Scope[] = ['model', 'category', 'group'];
		let best = hits[0];
		for (const h of hits.slice(1)) {
			const v = stricter(best.value, h.value, ruleDef(rule)?.least);
			if (v !== best.value || (h.value === best.value && order.indexOf(h.scope) < order.indexOf(best.scope))) best = h;
		}
		const lost = hits.filter((h) => h !== best).map((h) => ({ scope: h.scope, scopeId: h.scopeId, value: h.value }));
		return { value: best.value, from: best.scope, scopeId: best.scopeId, lost };
	}
	const d = mine.find((r) => r.scope === 'all');
	return { value: d ? d.value : null, from: 'all', scopeId: null };
}

/** Is this on/off rule switched on for everybody? */
export const isOn = (rows: readonly RuleRow[], rule: string) => resolve(rows, rule, { groupId: null, categoryId: null, modelId: null }).value === 1;

/** Who gear is lent to: the groups named for its model, or else for its category. */
export interface LentOnly { scope: 'model' | 'category'; scopeId: number; groups: ReadonlyArray<{ id: number; name: string }> }
/** One line of a booking being checked. */
export interface CheckLine extends LineFacts { name: string; qty: number; /** Lent only to these groups. None: to everyone. */ only?: LentOnly | null }

/** "Seniors", "Seniors and Staff", "Juniors, Seniors and Staff". */
export const namesIn = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? ''));

/** A booking as the rules look at it. Only facts, so the same check runs for the counter, the shop and the API. */
export interface BookingFacts {
	pickupAt: Date;
	returnAt: Date;
	now: Date;
	/** Made by staff at the counter (notice is asked only when counter_notice is on). */
	byStaff: boolean;
	lines: readonly CheckLine[];
	groupId: number | null;
	/** A change that adds gear: only the added lines are asked the time rules (longest, how far ahead); default all. */
	timeLines?: readonly CheckLine[];
	/** The program's time zone, for counting calendar days (default: the zone set for this request). */
	zone?: string;
}

/** One rule a booking breaks: the rule, what it says, and where the limit came from. */
export interface Broken { rule: string; label: string; message: string; field?: 'pickup' | 'return' | 'gear'; from: Scope; scopeId: number | null }

const HOUR = 3_600_000;

/** Names for where a value came from ("for Seniors"), given by the server. */
export type Namer = (scope: Scope, id: number | null) => string;

/** Every rule this booking breaks (empty: it may be made). `what` says which checks: all; a later return or an earlier
 *  pickup ('return': longest); or a change that adds gear or changes who it is for ('lines': longest and how far ahead
 *  for the lines in `timeLines`, then items and per_model for the whole booking). Notice is asked only of a new booking. */
/** A rule turned off on Settings → Rules: its numbers are kept, and it is not asked. Stored as `<rule>_off` = 1. */
export const isOff = (rows: readonly RuleRow[], rule: string) => rows.some((r) => r.rule === `${rule}_off` && r.scope === 'all' && r.value === 1);

/**
 * Every rule this booking breaks, each with its reason in words. An empty list means it may be made.
 * @param allRows Every rule as set.
 * @param b Who, when and what, as it would be.
 * @param name Says which model or group a value came from, for the reason.
 * @param what Only part of the rules, when only part of the booking changes: a new return time, or new gear.
 * @returns The reasons, ready to show.
 */
export function checkBooking(allRows: readonly RuleRow[], b: BookingFacts, name: Namer = () => '', what: 'all' | 'return' | 'lines' = 'all'): Broken[] {
	const rows = allRows.filter((r) => !isOff(allRows, r.rule));
	const out: Broken[] = [];
	const lines = b.lines.length ? b.lines : [{ name: '', qty: 0, groupId: b.groupId, categoryId: null, modelId: null }];
	const timed = what === 'lines' && b.timeLines ? b.timeLines : lines;
	const tail = (r: Resolved) => (r.from === 'all' ? '' : ` ${name(r.from, r.scopeId)}`.trimEnd());
	// The strictest line's value is the one that refuses, so it is the one named.
	const worst = (rule: string, set: readonly CheckLine[] = lines) => {
		let w: { r: Resolved; line: CheckLine } | null = null;
		for (const line of set) {
			const r = resolve(rows, rule, line);
			if (r.value === null) continue;
			if (!w || r.value < w.r.value!) w = { r, line };
		}
		return w;
	};
	if (timed.length) {
		// Calendar days in the program's zone: Monday 9 AM to Wednesday 3 PM is 2 days, whatever the times.
		const days = calendarDays(b.pickupAt, b.returnAt, b.zone);
		const w = worst('longest', timed);
		const limit = Math.min(w?.r.value ?? CEILING_DAYS, CEILING_DAYS);
		// No end date: only a rule somebody set stands in its way, not the most a dated booking may run.
		if (isNoEnd(b.returnAt)) {
			if (w) out.push({
				rule: 'longest', label: 'Longest checkout',
				message: `A checkout can run for at most ${plural(limit, 'day')}${tail(w.r)}, so this one needs a return time.`, field: 'return',
				from: w.r.from, scopeId: w.r.scopeId
			});
		} else if (days > limit) {
			const who = w && w.r.from !== 'all' && w.line.name && w.r.from !== 'group' ? `${w.line.name} can go out` : 'A checkout can run';
			out.push({
				rule: 'longest', label: 'Longest checkout',
				message: `${who} for at most ${plural(limit, 'day')}${w ? tail(w.r) : ''}. Choose an earlier return time.`, field: 'return',
				from: w?.r.from ?? 'all', scopeId: w?.r.scopeId ?? null
			});
		}
	}
	if (what === 'all') {
		if (!b.byStaff || isOn(rows, 'counter_notice')) {
			const w = worst('notice');
			if (w && b.pickupAt.getTime() - b.now.getTime() < w.r.value! * HOUR) {
				const who = w.r.from === 'category' || w.r.from === 'model' ? `${w.line.name} needs` : 'A booking needs';
				out.push({
					rule: 'notice', label: 'Notice before pickup',
					message: `${who} ${plural(w.r.value!, 'hour')} of notice before the pickup${tail(w.r)}. Choose a later pickup time.`,
					field: 'pickup', from: w.r.from, scopeId: w.r.scopeId
				});
			}
		}
	}
	if (what === 'all' || what === 'lines') {
		const a = worst('ahead', timed);
		if (a && calendarDays(b.now, b.pickupAt, b.zone) > a.r.value!) {
			const who = a.r.from === 'category' || a.r.from === 'model' ? `${a.line.name} can be booked` : 'Bookings can be made';
			out.push({
				rule: 'ahead', label: 'How far ahead',
				message: `${who} at most ${plural(a.r.value!, 'day')} ahead${tail(a.r)}. Choose an earlier pickup.`, field: 'pickup',
				from: a.r.from, scopeId: a.r.scopeId
			});
		}
	}
	// Gear lent only to some groups: asked of what is being added, or of everything when it is for somebody else now.
	if (what === 'all' || what === 'lines')
		for (const line of timed)
			if (line.only && !line.only.groups.some((g) => g.id === line.groupId))
				out.push({
					rule: LENT_ONLY, label: 'Who may borrow it',
					message: `${line.name} is lent only to ${namesIn(line.only.groups.map((g) => g.name))}.`, field: 'gear', from: line.only.scope,
					scopeId: line.only.scopeId
				});
	if (what === 'all' || what === 'lines') {
		const total = b.lines.reduce((n, l) => n + l.qty, 0);
		const it = resolve(rows, 'items', { groupId: b.groupId, categoryId: null, modelId: null });
		if (it.value !== null && total > it.value)
			out.push({
				rule: 'items', label: 'Most items on one checkout',
				message: `One checkout may hold at most ${plural(it.value, 'item')}${tail(it)}; this one has ${total}. Take some off.`,
				field: 'gear', from: it.from, scopeId: it.scopeId
			});
		for (const line of b.lines) {
			const r = resolve(rows, 'per_model', line);
			if (r.value !== null && line.qty > r.value)
				out.push({
					rule: 'per_model', label: 'Most of one model',
					message: `At most ${r.value} of ${line.name} on one checkout${tail(r)}; this one has ${line.qty}.`, field: 'gear', from: r.from,
					scopeId: r.scopeId
				});
		}
	}
	return out;
}

/** Minutes as people say them ("45 minutes", "2 hours", "1 hour 30 minutes", "3 days"). */
export function minutesWords(n: number): string {
	if (n >= 1440 && n % 1440 === 0) return plural(n / 1440, 'day');
	const h = Math.floor(n / 60), m = n % 60;
	return [h ? plural(h, 'hour') : '', m || !h ? plural(m, 'minute') : ''].filter(Boolean).join(' ');
}

/** A value typed on the Rules page: a whole number in range, blank for no limit. */
export function parseValue(def: RuleDef, raw: string): { ok: true; value: number | null } | { ok: false; message: string } {
	const t = raw.trim();
	if (def.toggle) return { ok: true, value: t === '1' || t === 'on' ? 1 : 0 };
	if (t === '') return { ok: true, value: null };
	if (!/^\d+$/.test(t)) return { ok: false, message: `Enter a whole number, or leave it blank for ${def.least ? 'none' : 'no limit'}.` };
	const n = Number(t);
	if (n > def.max) return { ok: false, message: `Enter at most ${def.max}.` };
	if (n === 0 && (def.key === 'longest' || def.key === 'items' || def.key === 'per_model')) return { ok: false, message: `Enter 1 or more, or leave it blank for no limit.` };
	return { ok: true, value: n };
}

/** A value in words, for the page ("2 days", "No limit", "On"). */
export function valueWords(def: RuleDef, v: number | null): string {
	if (def.toggle) return v === 1 ? 'On' : 'Off';
	if (def.least && !v) return 'None';
	if (v === null) return def.key === 'longest' ? `No limit (the most is ${CEILING_DAYS} days)` : 'No limit';
	if (def.unit === 'days') return plural(v, 'day');
	if (def.unit === 'hours') return plural(v, 'hour');
	if (def.unit === 'minutes') return minutesWords(v);
	if (def.unit === 'items') return plural(v, 'item');
	return String(v);
}
