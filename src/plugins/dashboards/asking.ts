// What a report or a dashboard is asked for, from its address: which days, what to hold them against, how to draw them and
// what to narrow them to. The whole question is in the address, so a link shows somebody else the same view. Pure; tested in
// tests/unit/report-pages.test.ts.
import type { ReportAsk } from '../../lib/plugin-api.ts';
import { EVERY, SPANS, WAS, type Every, type Was } from '../../lib/figures.ts';
import { readDates, type Named } from '../report-days.ts';

/** How a chart may be drawn. */
export const VIEWS = { area: 'Area', line: 'Line', bars: 'Columns' } as const;
/** One of them. */
export type View = keyof typeof VIEWS;

/** An address read. `span` is what the list of periods shows: a key of SPANS, `2026-08-24~2026-12-18` for days with a name,
 *  or `dates` for typed ones. */
export interface Asking {
	ask: ReportAsk; span: string; from: string; to: string; was: Was; every: Every | ''; view: View | ''; only: Record<string, string>;
	wrong: string; query: string
}

const has = <T extends object>(o: T, k: string): k is Extract<keyof T, string> => Object.hasOwn(o, k);
/** Days with a name as the list of periods writes them. */
export const spanOf = (n: Named) => `${n.from}~${n.to}`;

/**
 * Reads the question in an address.
 * @param q The address's own question.
 * @param named Days with a name (terms), the newest first.
 * @param usual What a dashboard starts from, when it isn't the last 30 days held against the 30 before.
 * @returns What to ask, and what is wrong with days typed by hand: the usual ones are shown then.
 */
export function readAsking(q: URLSearchParams, named: Named[] = [], usual: { span?: string; was?: string } = {}): Asking {
	const get = (k: string, max = 40) => (q.get(k) ?? '').trim().slice(0, max);
	const first = usual.span && has(SPANS, usual.span) ? usual.span : '30', firstWas = (usual.was && has(WAS, usual.was) ? usual.was : 'before') as Was;
	const was = (has(WAS, get('was')) ? get('was') : firstWas) as Was,
		every = (has(EVERY, get('every')) ? get('every') : '') as Every | '',
		view = (has(VIEWS, get('view')) ? get('view') : '') as View | '';
	const only: Record<string, string> = {};
	for (const [k, v] of q) if (/^only\.[a-z][a-z0-9_]{0,40}$/.test(k) && v && Object.keys(only).length < 6) only[k.slice(5)] = v.slice(0, 80);
	let span = get('span'), from = '', to = '', wrong = '';
	const pair = /^(\d{4}-\d\d-\d\d)~(\d{4}-\d\d-\d\d)$/.exec(span);
	if (pair && readDates(pair[1], pair[2]).ok) [, from, to] = pair;
	else if (span === 'dates' || (!span && (q.get('from') || q.get('to')))) {
		const r = readDates(get('from'), get('to'));
		if (r.ok) ({ from, to } = r); else wrong = r.message;
	}
	const i = named.findIndex((n) => n.from === from && n.to === to);
	if (from) span = i >= 0 ? spanOf(named[i]) : 'dates';
	else if (!has(SPANS, span)) span = wrong ? 'dates' : first;
	const before = i >= 0 ? named.slice(i + 1).find((n) => n.to < from) : undefined;
	const ask: ReportAsk = {
		...(from ? { from, to, ...(i >= 0 && named[i].name ? { name: named[i].name } : {}) } : { span: wrong ? first : span }), was,
		...(before ? { wasDays: { from: before.from, to: before.to, name: before.name ?? 'the one before' } } : {}),
		...(every ? { every } : {}), ...(Object.keys(only).length ? { only } : {}), ...(get('figure', 90) ? { figure: get('figure', 90) } : {})
	};
	const out = new URLSearchParams();
	if (from && span === 'dates') { out.set('from', from); out.set('to', to); } else if (!wrong && span !== first) out.set('span', span);
	if (was !== firstWas) out.set('was', was);
	if (every) out.set('every', every);
	if (view) out.set('view', view);
	if (ask.figure) out.set('figure', ask.figure);
	for (const [k, v] of Object.entries(only)) out.set(`only.${k}`, v);
	return { ask, span, from: from || get('from', 10), to: to || get('to', 10), was, every, view, only, wrong, query: out.toString() };
}

/** The periods to choose from, in groups: rolling ones, the calendar's, and days with a name. */
export const spanGroups = (named: Named[]) => [
	{ label: 'Up to now', options: ['1', '7', '30', '90', '365', 'this_month', 'this_quarter', 'this_year'].map((k) => ({ value: k, label: SPANS[k as keyof typeof SPANS] })) },
	{ label: 'Over', options: ['last_month', 'last_quarter', 'last_year'].map((k) => ({ value: k, label: SPANS[k as keyof typeof SPANS] })) },
	...(named.length ? [{ label: 'By name', options: named.slice(0, 12).map((n) => ({ value: spanOf(n), label: n.name ?? spanOf(n) })) }] : []),
	{ label: 'Other', options: [{ value: 'dates', label: 'Choose the dates' }] }
];
