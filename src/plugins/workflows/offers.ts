// What a step's boxes can be filled with: what started the workflow, and what each step before it gave. From what the
// program says its answers look like, with a real example beside each when one is known. Pure.
import type { Operation } from '../../lib/plugin-api.ts';
import { when } from '../kit.ts';
import { before, every, find, type Flow, type Step } from './flow.ts';
import { givesOf, said, titleOf, type Schema, type StepDef } from './steps.ts';
import { readForm, recordOf, several, triggerOf } from './triggers.ts';
import { at, holesIn, isEmpty, nameOf, type Data } from './values.ts';

/** One value to put in. `list`: there are several, for “For each”. */
export interface Offer { path: string; label: string; list?: boolean; example?: string }
/** The values of one step, or of what started it. */
export interface Offers { key: string; title: string; offers: Offer[] }
/** What can happen, as `core.events` lists it. */
export interface EventNow { type: string; label: string; plugin?: string; part?: string; about?: string; permission?: string; gives?: Array<{ key: string; label: string }> }

const outOf = (ops: Operation[], name: string): Schema | undefined => ops.find((o) => o.op === name)?.output as Schema | undefined;
/** Kinds of record the program's own log calls something else than the address that reads them. */
const READ_AS: Record<string, string> = { bill: 'supplier_bill', crm_company: 'company', crm_contact: 'contact', crm_deal: 'deal' };
/** The operation that reads one record of a kind: `booking` → `getBooking`. */
export const readerName = (kind: string): string => `get${(READ_AS[kind] ?? kind).split('_').map((x) => (x[0] ?? '').toUpperCase() + x.slice(1)).join('')}`;
/** What stands at a path of an answer. */
export function schemaAt(s: Schema | undefined, path: string): Schema | undefined {
	let now = s;
	for (const k of path.split('.').filter(Boolean)) now = /^\d+$/.test(k) || (k === 'last' && now?.type === 'array') ? now?.items : now?.properties?.[k];
	return now;
}
const under = (s: Schema | undefined, path: string, label = ''): Offer[] =>
	givesOf(s).map((g) => ({ path: `${path}.${g.path}`, label: label ? `${label}: ${g.label[0].toLowerCase()}${g.label.slice(1)}` : g.label, ...(g.list ? { list: true } : {}) }));

/** What the chosen events tell beside their record, each once. One that only some of them tell is empty for the others. */
function toldBy(f: Flow, events: EventNow[]): Offer[] {
	if (f.trigger.kind !== 'event') return [];
	const got = several(f.trigger.set.events).flatMap((e) => events.find((x) => x.type === e)?.gives ?? []);
	return [...new Map(got.map((g) => [g.key, g])).values()].map((g) => ({ path: `trigger.data.${g.key}`, label: g.label }));
}
/** The records a trigger brings along: `booking` for a booking's events. */
export function kindsOf(f: Flow, events: EventNow[]): string[] {
	const t = f.trigger;
	if (t.kind === 'event') { const got = several(t.set.events).map((e) => events.find((x) => x.type === e)?.about ?? ''); return [...new Set(got)].filter(Boolean); }
	if (t.kind === 'hand' && recordOf(t.set.on)) return [recordOf(t.set.on)];
	return t.kind === 'email' ? ['booking'] : [];
}

/** The kind of thing in a list a step names, like `{{s1.data}}`. */
function itemOf(f: Flow, text: string, defs: Map<string, StepDef>, ops: Operation[], events: EventNow[], deep = 0): Schema | undefined {
	const path = holesIn(text)[0]?.path;
	if (!path || deep > 6) return undefined;
	const [root, ...rest] = path.split('.'), tail = rest.join('.');
	if (root === 'trigger') { const kind = rest[0]; return kindsOf(f, events).includes(kind) ? schemaAt(outOf(ops, readerName(kind)), rest.slice(1).join('.'))?.items : undefined; }
	const s = find(f, root)?.step;
	if (!s) return undefined;
	const d = defs.get(s.kind);
	if (d?.op) { const x = schemaAt(outOf(ops, d.op), tail); return x?.items ?? x?.properties?.data?.items; }
	if (s.kind === 'filter') return itemOf(f, s.set.list ?? '', defs, ops, events, deep + 1);
	if ((s.kind === 'each' || s.kind === 'find') && rest[0] === 'item') return schemaAt(itemOf(f, s.set.list ?? '', defs, ops, events, deep + 1), rest.slice(1).join('.'))?.items;
	return undefined;
}

function ofStep(f: Flow, s: Step, defs: Map<string, StepDef>, ops: Operation[], events: EventNow[]): Offer[] {
	const d = defs.get(s.kind);
	if (!d) return [];
	const own = d.gives.map((g) => ({ path: `${s.id}.${g.path}`, label: g.label, ...(g.list ? { list: true } : {}) }));
	if (s.kind === 'each' || s.kind === 'find') return [...own, ...under(itemOf(f, s.set.list ?? '', defs, ops, events), `${s.id}.item`, s.kind === 'each' ? 'Each one' : 'The one it found')];
	return own;
}

/**
 * Everything the boxes of one step can name.
 * @param id The step; the trigger's own “Only when” with `trigger`.
 * @param sample What a real run would know, for the examples.
 * @param zone The program's zone, for the times among them.
 * @returns What started it first, then the steps before this one from the nearest up, then what is always there.
 */
export function offersFor(f: Flow, id: string, defs: Map<string, StepDef>, ops: Operation[], events: EventNow[], sample: Data = {}, zone = 'UTC'): Offers[] {
	const t = triggerOf(f.trigger.kind), out: Offers[] = [];
	if (t) {
		const form = readForm(f.trigger.set.form), kinds = kindsOf(f, events);
		out.push({ key: 'trigger', title: 'What started it', offers: [
			...t.gives.filter((g) => g.path !== 'form').map((g) => ({ path: `trigger.${g.path}`, label: g.label, ...(g.list ? { list: true } : {}) })),
			...toldBy(f, events),
			...(f.trigger.kind === 'hand' && form.ok ? form.asks.map((a) => ({ path: `trigger.form.${a.key}`, label: a.label })) : []),
			...kinds.flatMap((k) => [{ path: `trigger.${k}.id`, label: `${said(k)}: number` }, ...under(outOf(ops, readerName(k)), `trigger.${k}`, said(k)).filter((o) => o.path !== `trigger.${k}.id`)])
		] });
	}
	if (id !== 'trigger') {
		const it = find(f, id);
		const from = [...before(f, id)].reverse();
		// “Repeat until” asks after a time round: about itself and what it just did.
		if (it?.step.kind === 'repeat') from.unshift(it.step, ...(it.step.arms ?? []).flatMap((a) => a.steps));
		for (const s of from) { const offers = ofStep(f, s, defs, ops, events); if (offers.length) out.push({ key: s.id, title: titleOf(s, defs), offers }); }
		const names = [...new Set(every(f.steps).filter((s) => s.kind === 'value' && s.id !== id && s.set.name).map((s) => s.set.name))];
		if (names.length) out.push({ key: 'values', title: 'Values you set', offers: names.map((n) => ({ path: `values.${n}`, label: n })) });
		if (it?.around.some((a) => a.step.kind === 'try' && a.arm.key === 'failed')) out.push({
			key: 'error', title: 'What went wrong', offers: [{ path: 'error.message', label: 'What went wrong, in words' }]
		});
	}
	out.push({
		key: 'always', title: 'Always there',
		offers: [{ path: 'now', label: 'The time now' }, { path: 'workflow.name', label: 'This workflow’s name' }, { path: 'run.id', label: 'The run’s number' }]
	});
	for (const g of out) for (const o of g.offers) {
		const v = at(sample, o.path);
		if (!isEmpty(v) && v !== undefined) o.example = (Array.isArray(v)
			? `${v.length} in it`
			: typeof v === 'object' ? nameOf(v) : /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(String(v)) ? when(String(v), zone) : String(v)).slice(0, 60);
	}
	return out.filter((g) => g.offers.length);
}

/** What a way of writing a list gives, in words. */
const AS: Record<string, string> = { count: 'how many', names: 'the names' };
/** A box as a person reads it: “Hi ⟨Booking: borrower: name⟩”. In parts, so a page can draw the values apart from the words. */
export function reads(text: string, offers: Offers[]): Array<{ text: string; value?: true; lost?: true }> {
	const names = new Map(
		offers.flatMap((g) =>
			g.offers.map((o) =>
				[o.path, g.key === 'trigger' || g.key === 'always' || g.key === 'values' || /^s\d+\.item\./.test(o.path) ? o.label : `${g.title}: ${o.label[0].toLowerCase()}${o.label.slice(1)}`]))
	),
		out: Array<{ text: string; value?: true; lost?: true }> = [];
	let rest = text;
	for (const h of holesIn(text)) {
		const i = rest.indexOf(h.raw);
		if (i > 0) out.push({ text: rest.slice(0, i) });
		const name = names.get(h.path), root = h.path.split('.')[0], known = offers.some((g) => g.key === root) || ['now', 'workflow', 'run'].includes(root);
		// How many there are, or their names: two of one list side by side are told apart.
		const way = h.way && h.way in AS ? h.way : '', said = name && way ? `${name.replace(/(: |^)(the )?list$/i, (_, a) => a)}${/(: |^)(the )?list$/i.test(name) ? '' : ', '}${AS[way]}` : name;
		out.push({ text: said ?? (h.path || h.raw), value: true, ...(h.path && (name || known) ? {} : { lost: true }) });
		rest = rest.slice(i + h.raw.length);
	}
	if (rest) out.push({ text: rest });
	return out;
}
