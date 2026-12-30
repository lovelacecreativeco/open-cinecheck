// A workflow as it is drawn: cards with a name and one line that says what the step does here, branches side by side,
// loops as a frame around what they repeat. Plain data for Drawing.svelte, the same for the editor, a run and a template.
import type { Arm, Flow, Step } from './flow.ts';
import { reads, type EventNow, type Offers } from './offers.ts';
import { titleOf, type StepDef } from './steps.ts';
import { cronOf, several, triggerOf } from './triggers.ts';
import { COMPARE, type Conds } from './values.ts';

/** How a step went in a run: for the color and word on its card. */
export type Went = 'done' | 'failed' | 'waiting' | 'asked' | 'begun' | 'would';
/** One card. */
export interface Card {
	id: string; icon: string; title: string; kind: string; badge: string; line: string; /** The line with the values in it apart, when there are any. */ parts?: Array<{ text: string; value?: true }>; bad?: string[]; went?: Went; times?: number;
	note?: string
}
/** A step with its branches. */
export interface DrawnStep extends Card { arms?: Array<{ key: string; label: string; line: string; steps: DrawnStep[]; took?: boolean }>; loop?: true; back?: { to: string; title: string } }
/** The whole of it. */
export interface Drawn { trigger: Card; steps: DrawnStep[] }

const short = (v: string, n = 90) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v);
/** Around a value inside a line that is being put together, so the drawing can set it apart. */
const FROM = '\uE000', TO = '\uE001';
const bare = (v: string) => v.replace(/[\uE000\uE001]/g, '');
/** A box's words with its values by name, on one line. */
export const plainly = (text: string, offers: Offers[]): string => bare(marked(text, offers));
const marked = (text: string, offers: Offers[]): string =>
	reads(text, offers).map((p) => (p.value ? `${FROM}${bare(p.text).trim()}${TO}` : bare(p.text))).join('').replace(/\s+/g, ' ').trim();
/** A line cut to what a card holds, its values apart. */
function parted(line: string, most = 110): Card['parts'] {
	const out: NonNullable<Card['parts']> = [];
	let left = most;
	for (const p of line.split(/(\uE000[^\uE001]*\uE001)/)) {
		if (!p || left <= 0) continue;
		const value = p[0] === FROM, text = bare(p);
		out.push({ text: text.length > left ? `${text.slice(0, left - 1).trimEnd()}…` : text, ...(value ? { value: true as const } : {}) });
		left -= text.length;
	}
	if (left <= 0 && !out.at(-1)!.text.endsWith('…')) out.push({ text: '…' });
	return out.some((p) => p.value) ? out : undefined;
}
/** Conditions as a sentence: “Status is late, and Email has something in it”. */
export const condsLine = (c: Conds | undefined, offers: Offers[]): string => bare(condsMarked(c, offers));
function condsMarked(c: Conds | undefined, offers: Offers[]): string {
	return (c?.list ?? []).map((x) => {
		const how = COMPARE.find((w) => w.key === x.op);
		return `${marked(x.left, offers) || '…'} ${how?.label ?? x.op}${how?.bare ? '' : ` ${marked(x.right ?? '', offers) || '…'}`}`;
	}).join(c?.join === 'any' ? ', or ' : ', and ');
}
const UNIT: Record<string, [string, string]> = { minutes: ['minute', 'minutes'], hours: ['hour', 'hours'], days: ['day', 'days'], weeks: ['week', 'weeks'] };
const some = (n: string | undefined, unit: string | undefined, offers: Offers[]) => {
	const u = UNIT[unit ?? 'days'] ?? UNIT.days, v = marked(n ?? '', offers) || '…';
	return `${v} ${v === '1' ? u[0] : u[1]}`;
};
const chosen = (d: StepDef | undefined, key: string, v: string | undefined) => d?.boxes.find((b) => b.key === key)?.options?.find((o) => o.value === v)?.label ?? v ?? '';

/** The names a drawing needs that aren't in the workflow itself. */
export interface Names { staff: Map<number, string>; flows: Map<number, string>; events: EventNow[]; emails: Map<string, string>; pages?: Map<string, string> }
/** Who a notice or a question goes to, in words. */
export function whoSaid(who: string | undefined, names: Names): string {
	if (who === 'admins') return 'the administrators';
	if (who === 'staff') return 'everybody on the staff';
	if (who === 'maker') return 'whoever published it';
	const got = several(who).map((v) => names.staff.get(Number(v)) ?? 'somebody who left');
	return got.length > 3 ? `${got.slice(0, 2).join(', ')} and ${got.length - 2} more` : got.join(', ');
}

const big = (w: string) => w.replace(/^./, (x) => x.toUpperCase());
/** What a step does here, in one line. */
export const lineOf = (s: Step, d: StepDef | undefined, offers: Offers[], names: Names, flow: Flow, defs: Map<string, StepDef>): string => bare(lineMarked(s, d, offers, names, flow, defs));
function lineMarked(s: Step, d: StepDef | undefined, offers: Offers[], names: Names, flow: Flow, defs: Map<string, StepDef>): string {
	const p = (k: string) => marked(s.set[k] ?? '', offers), v = s.set;
	const where = (id: string | undefined) => {
		const look = (l: Step[]): Step | undefined => { for (const x of l) { if (x.id === id) return x; for (const a of x.arms ?? []) { const y = look(a.steps); if (y) return y; } } };
		const x = look(flow.steps);
		return x ? titleOf(x, defs) : '…';
	};
	switch (s.kind) {
		case 'if': return condsMarked(s.arms?.[0]?.when, offers) || 'No condition yet';
		case 'switch': return `${(s.arms ?? []).filter((a) => a.key !== 'otherwise').length} cases, else “Otherwise”`;
		case 'each': return p('list') ? `Every one of ${p('list')}` : 'No list yet';
		case 'repeat': return `Until ${condsMarked(s.arms?.[0]?.when, offers) || '…'}, at most ${v.most || '…'} times`;
		case 'try': return 'Goes on another way when a step inside fails';
		case 'jump': return `Back to “${where(v.to)}”, at most ${v.most || '…'} times`;
		case 'stop': return `${v.as === 'failed' ? 'Counts as failed' : 'Counts as completed'}${p('why') ? `: ${p('why')}` : ''}`;
		case 'wait': return `Waits ${some(v.n, v.unit, offers)}`;
		case 'wait_until': return v.side === 'at' || !v.side ? `Until ${p('at') || '…'}` : `Until ${some(v.n, v.unit, offers)} ${v.side} ${p('at') || '…'}`;
		case 'value': return `${v.name || '…'} is ${p('value') || 'empty'}`;
		case 'date': return `${some(v.n, v.unit, offers)} ${v.side === 'before' ? 'before' : 'after'} ${p('at') || '…'}`;
		case 'sum': return v.of ? `${v.of} of ${p('list') || '…'}, added up` : `Counts ${p('list') || '…'}`;
		case 'filter': case 'find': return `${v.of || '…'} ${chosen(d, 'op', v.op)} ${p('with')}`.trim();
		case 'notify': case 'ask': return `${big(whoSaid(v.who, names)) || '…'}: “${p('title') || '…'}”`;
		case 'email': return `To ${p('to') || '…'}: “${p('subject') || '…'}”`;
		case 'chat': return p('text') || 'Nothing to say yet';
		case 'request': return `${v.method || 'POST'} ${v.url || '…'}`;
		case 'run': return v.flow ? `“${names.flows.get(Number(v.flow)) ?? 'A workflow that isn’t here'}”` : 'None chosen yet';
		case 'signal': return v.name || 'No name yet';
	}
	const said = (d?.boxes ?? []).filter((b) => (v[b.key] ?? '').trim()).slice(0, 2).map((b) =>
		`${b.key === 'id' ? 'Which one' : b.label}: ${/\{\{/.test(v[b.key]) ? marked(v[b.key], offers) : chosen(d, b.key, v[b.key])}`);
	return said.join(', ') || (d ? d.does.split(/(?<=\.)\s/)[0] : 'Its plugin isn’t installed now');
}
/** What starts it, in one line. */
export function triggerLine(f: Flow, names: Names): string {
	const t = f.trigger, v = t.set, d = triggerOf(t.kind);
	if (t.kind === 'event') {
		const got = several(v.events).map((e) =>
			names.events.find((x) => x.type === e)?.label.replace(/ \([^)]*plugin\)$/i, '')
				?? `${e.split('.').at(-1)!.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())} (its plugin isn’t installed)`);
		return got.length ? `${got.slice(0, 2).join(', or ')}${got.length > 2 ? `, or ${got.length - 2} more` : ''}` : 'Nothing chosen yet';
	}
	if (t.kind === 'schedule') {
		const how = d!.boxes[0].options!.find((o) => o.value === v.every)?.label ?? '…';
		if (v.every === 'own') return cronOf(v).ok ? `By the line ${v.cron}` : 'The cron line can’t be read';
		const on = v.every === 'week'
			? ` on ${d!.boxes[2].options!.find((o) => o.value === v.weekday)?.label ?? '…'}`
			: v.every === 'month' ? ` on day ${v.monthday === 'L' ? 'the last' : v.monthday}` : '';
		return `${how}${on}${['day', 'weekdays', 'week', 'month'].includes(v.every) ? ` at ${v.at || '…'}` : ''}`;
	}
	if (t.kind === 'hand') return v.on ? `A button on ${names.pages?.get(v.on) ?? 'a page'}` : 'From the list of workflows';
	if (t.kind === 'email') {
		const got = several(v.emails).map((e) => names.emails.get(e) ?? e);
		return `${got.slice(0, 2).join(', or ') || 'None chosen yet'}${got.length > 2 ? `, or ${got.length - 2} more` : ''}${v.instead === 'yes' ? '. In its place' : ''}`;
	}
	if (t.kind === 'signal') return v.name ? `When “${v.name}” is raised` : 'No name yet';
	return d?.does ?? 'Choose what starts it';
}

/**
 * The drawing.
 * @param o.offers What each step can name, for its line (`offersFor`).
 * @param o.bad What isn't ready, by step (`trigger` for what starts it).
 * @param o.went How each step went in a run, and which branch it took.
 */
export function drawn(
	f: Flow, defs: Map<string, StepDef>, names: Names,
	o: { offers(id: string): Offers[]; bad?: Map<string, string[]>; went?: Map<string, { how: Went; times: number; way?: string }> }
): Drawn {
	const card = (id: string, c: Omit<Card, 'id' | 'bad' | 'went' | 'times'>): Card => {
		const w = o.went?.get(id), bad = o.bad?.get(id);
		const parts = parted(c.line);
		return { id, ...c, line: short(bare(c.line)), ...(parts ? { parts } : {}), ...(bad?.length ? { bad } : {}), ...(w ? { went: w.how, ...(w.times > 1 ? { times: w.times } : {}) } : {}) };
	};
	const way = (a: Arm) =>
		a.label || ({ each: 'For each one', again: 'Each time', otherwise: 'Otherwise', do: 'Try this', failed: 'If it fails', yes: 'Yes', no: 'No', late: 'No answer' }[a.key] ?? a.key);
	const steps = (list: Step[]): DrawnStep[] => list.map((s) => {
		const d = defs.get(s.kind), offers = o.offers(s.id), loop = s.kind === 'each' || s.kind === 'repeat', took = o.went?.get(s.id)?.way;
		const c = card(s.id, {
			icon: d?.icon ?? 'plug', title: titleOf(s, defs), kind: d?.label ?? s.kind, badge: d?.badge ?? 'Action',
			line: s.note || lineMarked(s, d, offers, names, f, defs), ...(s.note ? { note: s.note } : {})
		});
		return {
			...c, ...(loop ? { loop: true as const } : {}), ...(s.kind === 'jump' && s.set.to ? { back: { to: s.set.to, title: lineOf(s, d, offers, names, f, defs) } } : {}),
			...(s.arms
				? { arms: s.arms.map((a: Arm) =>
					({ key: a.key, label: way(a), line: s.kind === 'switch' ? short(condsLine(a.when, offers)) : '', steps: steps(a.steps), ...(took === a.key ? { took: true } : {}) })) }
				: {})
		};
	});
	const d = triggerOf(f.trigger.kind);
	return {
		trigger: card('trigger', {
			icon: d?.icon ?? 'bolt', title: d?.label ?? 'Choose what starts it', kind: 'Trigger', badge: 'Trigger',
			line: `${triggerLine(f, names)}${f.trigger.only?.list.length ? `. Only when ${condsMarked(f.trigger.only, o.offers('trigger'))}` : ''}`
		}),
		steps: steps(f.steps)
	};
}
