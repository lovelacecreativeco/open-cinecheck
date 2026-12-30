// The steps a workflow can have: the ones that steer it, wait, work with values, tell people and reach other systems,
// and then every action and search the program itself has (its operations, a plugin's included), which are never written
// down twice: their boxes come from what each operation takes. Pure.
import type { Operation } from '../../lib/plugin-api.ts';
import { every, find, lost, type Arm, type Flow, type Step } from './flow.ts';
import { COMPARE, holesIn } from './values.ts';

/** How a box is drawn, and how what is typed in it is read. */
export type BoxType = 'text' | 'long' | 'number' | 'choice' | 'time' | 'day' | 'yesno' | 'json' | 'path' | 'staff' | 'flow' | 'step';
/** One box on a step. */
export interface Box {
	key: string; label: string; type: BoxType; required?: boolean; hint?: string; options?: Array<{ value: string; label: string }>;
	start?: string; when?: { key: string; is: string[] }
}
/** Something a step gives to the ones after it. `list`: there are several, for “For each”. */
export interface Gives { path: string; label: string; list?: boolean }
/** What a step is for, in one word on its card. */
export type Badge = 'Action' | 'Search' | 'Flow' | 'Wait' | 'Data' | 'Message';
export interface StepDef {
	kind: string; group: string; label: string; does: string; badge: Badge; icon: string; boxes: Box[]; gives: Gives[];
	/** The arms a new one starts with. */
	arms?: Arm[];
	/** It has conditions on each arm (Switch), or on itself, kept in the first arm (Condition, Repeat). */
	asks?: 'arm' | 'self';
	/** It reaches something outside the program, which can't be taken back with the database. */
	outside?: true;
	/** An operation that changes or removes something that was there. */
	undoes?: boolean;
	op?: string;
}

const UNITS = ['minutes', 'hours', 'days', 'weeks'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const arm = (key: string, label: string): Arm => ({ key, label, steps: [] });
const FLOW = 'Flow control', WAIT = 'Wait', DATA = 'Work with values', TELL = 'Tell people', OUT = 'Other systems', FLOWS = 'Workflows';

/** The program's own steps. */
export const OWN: StepDef[] = [
	{
		kind: 'if', group: FLOW, label: 'Condition', does: 'Goes one way when something is so, the other way when it isn’t.', badge: 'Flow',
		icon: 'branch', boxes: [], gives: [{ path: 'yes', label: 'Which way it went' }], asks: 'self',
		arms: [arm('yes', 'Yes'), arm('no', 'No')]
	},
	{
		kind: 'switch', group: FLOW, label: 'Switch', does: 'Takes the first branch whose conditions hold, or “Otherwise” when none do.',
		badge: 'Flow', icon: 'branch', boxes: [], gives: [{ path: 'way', label: 'The branch it took' }], asks: 'arm',
		arms: [arm('a', 'Case 1'), arm('b', 'Case 2'), arm('otherwise', 'Otherwise')]
	},
	{
		kind: 'each', group: FLOW, label: 'For each', does: 'Does the steps inside once for every one in a list.', badge: 'Flow', icon: 'loop',
		boxes: [{ key: 'list', label: 'The list', type: 'path', required: true }, { key: 'most', label: 'At most', type: 'number', start: '100', hint: 'It stops there, up to 1,000.' }],
		gives: [{ path: 'item', label: 'The one it is on' }, { path: 'number', label: 'Which one it is on (1, 2, 3)' }, { path: 'count', label: 'How many there are' }],
		arms: [arm('each', 'For each one')]
	},
	{
		kind: 'repeat', group: FLOW, label: 'Repeat until', does: 'Does the steps inside, then again, until something is so.', badge: 'Flow',
		icon: 'loop',
		boxes: [{ key: 'most', label: 'At most this many times', type: 'number', start: '10', required: true, hint: '1 to 100. Then the workflow goes on.' }],
		gives: [{ path: 'number', label: 'Which time it is (1, 2, 3)' }, { path: 'met', label: 'Whether it came to be so' }], asks: 'self',
		arms: [arm('again', 'Each time')]
	},
	{
		kind: 'try', group: FLOW, label: 'Try',
		does: 'When a step inside fails, goes on with the steps under “If it fails” instead of stopping.', badge: 'Flow', icon: 'shield',
		boxes: [], gives: [{ path: 'failed', label: 'Whether it failed' }, { path: 'message', label: 'What went wrong' }],
		arms: [arm('do', 'Try this'), arm('failed', 'If it fails')]
	},
	{
		kind: 'jump', group: FLOW, label: 'Go back to a step', does: 'Goes up to an earlier step and on from there again.', badge: 'Flow',
		icon: 'back',
		boxes: [
			{ key: 'to', label: 'The step', type: 'step', required: true },
			{ key: 'most', label: 'At most this many times', type: 'number', start: '10', required: true, hint: '1 to 100. After that it goes on with the next step.' }
		],
		gives: [{ path: 'times', label: 'How often it went back' }]
	},
	{
		kind: 'stop', group: FLOW, label: 'Stop here', does: 'Ends this run. What is under it isn’t done.', badge: 'Flow', icon: 'stop',
		boxes: [
			{ key: 'as', label: 'It counts as', type: 'choice', start: 'done', options: [{ value: 'done', label: 'Completed' }, { value: 'failed', label: 'Failed' }] },
			{ key: 'why', label: 'Why, for the run’s page', type: 'text' }
		],
		gives: []
	},
	{
		kind: 'wait', group: WAIT, label: 'Wait', does: 'Waits for some time, then goes on.', badge: 'Wait', icon: 'clock',
		boxes: [{ key: 'n', label: 'How long', type: 'number', required: true, start: '1' }, { key: 'unit', label: 'Of what', type: 'choice', required: true, start: 'days', options: UNITS }],
		gives: [{ path: 'until', label: 'When it went on' }]
	},
	{
		kind: 'wait_until', group: WAIT, label: 'Wait until', does: 'Waits until a day and time, or some time before or after one.',
		badge: 'Wait', icon: 'clock',
		boxes: [
			{ key: 'at', label: 'The day and time', type: 'time', required: true, hint: 'Put in one from the trigger, or type one like 2026-12-24T09:00.' },
			{ key: 'side', label: 'Go on', type: 'choice', start: 'at', options: [{ value: 'at', label: 'At that time' }, { value: 'before', label: 'Before it' }, { value: 'after', label: 'After it' }] },
			{ key: 'n', label: 'By how much', type: 'number', start: '1', when: { key: 'side', is: ['before', 'after'] } },
			{ key: 'unit', label: 'Of what', type: 'choice', start: 'days', options: UNITS, when: { key: 'side', is: ['before', 'after'] } },
			{ key: 'past', label: 'If that time has passed', type: 'choice', start: 'go', options: [{ value: 'go', label: 'Go on at once' }, { value: 'stop', label: 'Stop this run' }] }
		],
		gives: [{ path: 'until', label: 'When it went on' }]
	},
	{
		kind: 'value', group: DATA, label: 'Set a value', does: 'Keeps something under a name, for any step after it, inside a branch or not.',
		badge: 'Data', icon: 'tag',
		boxes: [{ key: 'name', label: 'Name', type: 'text', required: true, hint: 'Letters, digits and _, like late_count.' }, { key: 'value', label: 'What it is', type: 'long' }],
		gives: [{ path: 'value', label: 'The value' }]
	},
	{
		kind: 'date', group: DATA, label: 'Move a date', does: 'Works out a day and time some time before or after another.', badge: 'Data',
		icon: 'calendar',
		boxes: [
			{ key: 'at', label: 'From', type: 'time', required: true, start: '{{now}}' },
			{ key: 'side', label: 'Which way', type: 'choice', start: 'after', options: [{ value: 'after', label: 'After it' }, { value: 'before', label: 'Before it' }] },
			{ key: 'n', label: 'By how much', type: 'number', required: true, start: '1' },
			{ key: 'unit', label: 'Of what', type: 'choice', start: 'days', options: UNITS }
		],
		gives: [{ path: 'date', label: 'The date' }]
	},
	{
		kind: 'sum', group: DATA, label: 'Add up a list', does: 'Counts a list, or adds up one figure in it.', badge: 'Data', icon: 'sum',
		boxes: [{ key: 'list', label: 'The list', type: 'path', required: true }, { key: 'of', label: 'Which figure in it', type: 'text', hint: 'Like total_cents. Leave it out to count.' }],
		gives: [
			{ path: 'count', label: 'How many' }, { path: 'sum', label: 'All together' }, { path: 'average', label: 'The average' },
			{ path: 'least', label: 'The smallest' }, { path: 'most', label: 'The largest' }
		]
	},
	{
		kind: 'filter', group: DATA, label: 'Filter a list', does: 'Keeps the ones in a list where something is so.', badge: 'Data',
		icon: 'filter',
		boxes: [
			{ key: 'list', label: 'The list', type: 'path', required: true },
			{ key: 'of', label: 'Which part of each', type: 'text', required: true, hint: 'Like status, or borrower.name.' },
			{ key: 'op', label: 'Keep it when it', type: 'choice', required: true, start: 'is', options: COMPARE.map((c) => ({ value: c.key, label: c.label })) },
			{ key: 'with', label: 'This', type: 'text' }
		],
		gives: [{ path: 'list', label: 'The ones kept', list: true }, { path: 'count', label: 'How many' }]
	},
	{
		kind: 'find', group: DATA, label: 'Find in a list', does: 'Takes the first one in a list where something is so.', badge: 'Data',
		icon: 'search',
		boxes: [
			{ key: 'list', label: 'The list', type: 'path', required: true },
			{ key: 'of', label: 'Which part of each', type: 'text', required: true, hint: 'Like code, or borrower.name.' },
			{ key: 'op', label: 'Take it when it', type: 'choice', required: true, start: 'is', options: COMPARE.map((c) => ({ value: c.key, label: c.label })) },
			{ key: 'with', label: 'This', type: 'text' }
		],
		gives: [{ path: 'item', label: 'The one found' }, { path: 'found', label: 'Whether there was one' }]
	},
	{
		kind: 'notify', group: TELL, label: 'Notify staff', does: 'Puts a notice under the bell of the people you choose.', badge: 'Message',
		icon: 'bell',
		boxes: [
			{ key: 'who', label: 'Who', type: 'staff', required: true, start: 'admins' },
			{ key: 'title', label: 'What it says', type: 'text', required: true },
			{ key: 'href', label: 'Page it opens', type: 'text', hint: 'An address here, like /admin/bookings/12.' }
		],
		gives: [{ path: 'delivered', label: 'How many got it' }]
	},
	{
		kind: 'email', group: TELL, label: 'Send an email',
		does: 'Sends an email from the program’s own address, through the same queue as its other mail.', badge: 'Message', icon: 'mail',
		boxes: [
			{ key: 'to', label: 'To', type: 'text', required: true, hint: 'One address, or several with commas.' },
			{ key: 'subject', label: 'Subject', type: 'text', required: true },
			{ key: 'body', label: 'What it says', type: 'long', required: true },
			{ key: 'paper', label: 'A paper with it', type: 'choice', options: [], hint: 'Printed at that moment and sent along as a PDF.' },
			{ key: 'paper_id', label: 'Whose paper (a number)', type: 'number', hint: 'The number of the booking or the document, like {{trigger.id}}.' },
			{ key: 'sheet', label: 'A list with it, as a spreadsheet', type: 'path', hint: 'What an earlier step found, as an Excel file.' },
			{ key: 'cols', label: 'Which columns', type: 'text', hint: 'With commas, like name, status, borrower.name. Left empty: all of them.' }
		],
		gives: [{ path: 'queued', label: 'Whether it was sent' }]
	},
	{
		kind: 'ask', group: TELL, label: 'Ask a person', does: 'Asks somebody on the staff a yes or no question, and waits for the answer.',
		badge: 'Wait', icon: 'hand',
		boxes: [
			{ key: 'who', label: 'Who', type: 'staff', required: true, start: 'admins', hint: 'The first one to answer decides.' },
			{ key: 'title', label: 'The question', type: 'text', required: true }, { key: 'more', label: 'What they need to know', type: 'long' },
			{ key: 'n', label: 'Wait at most', type: 'number', start: '2', required: true },
			{ key: 'unit', label: 'Of what', type: 'choice', start: 'days', required: true, options: UNITS }
		],
		gives: [{ path: 'answer', label: 'Yes, no or late' }, { path: 'by', label: 'Who answered' }, { path: 'note', label: 'What they wrote with it' }],
		arms: [arm('yes', 'Yes'), arm('no', 'No'), arm('late', 'No answer in time')]
	},
	{
		kind: 'chat', group: TELL, label: 'Post in a chat', does: 'Posts a line in the Slack or Teams channel that is set up here.',
		badge: 'Message', icon: 'chat', boxes: [{ key: 'text', label: 'What it says', type: 'long', required: true }],
		gives: [{ path: 'posted', label: 'Where it was posted' }]
	},
	{
		kind: 'request', group: OUT, label: 'Send a web request', does: 'Calls another system’s address and reads what it answers.',
		badge: 'Action', icon: 'plug',
		boxes: [
			{ key: 'method', label: 'Method', type: 'choice', required: true, start: 'POST', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((v) => ({ value: v, label: v })) },
			{ key: 'url', label: 'Address', type: 'text', required: true, hint: 'It starts with https://' },
			{ key: 'headers', label: 'Headers', type: 'long', hint: 'One a line, like Accept: application/json' },
			{ key: 'secret', label: 'Secret header', type: 'text', hint: 'One header that is kept locked and never shown again, like Authorization: Bearer …' },
			{ key: 'body', label: 'What to send', type: 'long', hint: 'Usually JSON. Left empty for GET.' },
			{ key: 'tries', label: 'Tries', type: 'number', start: '3', hint: '1 to 5, a minute apart, and only while it is sure that nothing got there.' }
		],
		gives: [{ path: 'status', label: 'The status it answered' }, { path: 'body', label: 'What it answered' }], outside: true
	},
	{
		kind: 'run', group: FLOWS, label: 'Run a workflow', does: 'Starts another workflow and hands it something.', badge: 'Action',
		icon: 'flow',
		boxes: [
			{ key: 'flow', label: 'Which', type: 'flow', required: true, hint: 'Those that “Another workflow runs it” starts.' },
			{ key: 'with', label: 'What to hand it', type: 'long', hint: 'It finds this as {{trigger.given}}.' }
		],
		gives: [{ path: 'run', label: 'The run’s number' }]
	},
	{ kind: 'signal', group: FLOWS, label: 'Raise a signal', does: 'Starts every workflow that waits for a signal of this name.', badge: 'Action', icon: 'flow', boxes: [
		{ key: 'name', label: 'Its name', type: 'text', required: true, hint: 'Like gear_checked.' },
		{ key: 'with', label: 'What goes with it', type: 'long', hint: 'They find this as {{trigger.given}}.' }
	],
		gives: [{ path: 'started', label: 'How many it started' }, { path: 'refused', label: 'The ones it may not start', list: true }] }
];

/** Operations that make no sense as a step: about the connection itself, or a file to upload. */
const NOT_STEPS = new Set(['about', 'openapi', 'connect', 'signOut', 'getMe', 'getSetup', 'getSetupQuestions', 'suggestSetup', 'getSetupSuggestion']);

/** As much of a JSON schema as is needed here. */
export type Schema = { type?: string | string[]; description?: string; enum?: unknown[]; properties?: Record<string, Schema>; items?: Schema; required?: string[]; format?: string };
const typeOf = (s: Schema) => (Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type) ?? 'string';
/** A field of an answer in words: “Return time”, “Borrower’s number”. */
export const named = (key: string): string =>
	key === 'id'
		? 'Its number'
		: key === 'data'
			? 'The list'
			: key === 'created_at'
				? 'When it was made'
				: key === 'updated_at' ? 'When it last changed' : /_id$/.test(key) ? `${said(key)}’s number` : /_at$/.test(key) ? `${said(key.slice(0, -3))} time` : said(key);
export const said = (key: string) => { const w = key.replace(/_id$/, '').replace(/_ids$/, ' numbers').replace(/_/g, ' '); return w[0].toUpperCase() + w.slice(1); };
/** What a box is called on the page. */
const boxName = (key: string): string => LABELS[key] ?? (/_id$/.test(key) ? `${said(key)} (its number)` : said(key));
const LABELS: Record<string, string> = {
	id: 'Which one (its number)', q: 'Words to find', after: 'After number', before: 'Before number', limit: 'How many at most',
	qty: 'How many', updated_since: 'Changed since', code: 'Label code'
};
const HINTS: Record<string, string> = {
	after: 'Only ones with a number above this. For reading on where an earlier step stopped.',
	before: 'Only ones with a number below this. For reading on where an earlier step stopped.'
};
/**
 * What the API's documentation says, for somebody who builds a workflow: without the sentences that are about
 * calling an address (codes, keys, other addresses), and with fields called what their boxes are called.
 *
 * @param text - A description from the API.
 * @returns The sentences that are left, or nothing.
 */
export function plainly(text: string): string {
	const about = /\b(?:404|409|422|429|JSON|API)\b|`\/|`(?:GET|POST|PATCH|PUT|DELETE) |`[a-z-]+:[a-z]+`|`error\.|Idempotency|next_after|A key is |signed in from an app|^Its id\.$|^The .{1,20}’s id\.$|\bplugin \(|addresses\.$|^Empty (?:leaves|takes) /;
	return text.split(/(?<=\.)\s+(?=[A-Z`“])/).filter((x) => !about.test(x)).join(' ')
		.replace(/`(true|false|null)`/g, (_, v: string) => ({ true: 'yes', false: 'no', null: 'empty' })[v]!)
		.replace(/`([a-z_]+)`/g, (_, k: string) => `“${boxName(k)}”`).replace(/`([^`]*)`/g, '“$1”')
		.replace(/\b(?:kit_)?model_id\b/g, (k) => `“${boxName(k)}”`).replace(/\ban id\b/g, 'a number').replace(/\bids?\b/g, (w) => (w === 'id' ? 'number' : 'numbers')).replace(/\bis null\b/g, 'is empty')
		.replace(/^True(?=:? )/, 'Yes').replace(/ False: /, ' No: ').replace('Only the fields sent change.', 'Only the boxes you fill in change.').replace('the one in the address', 'this one');
}
function boxOf(key: string, s: Schema, required: boolean): Box {
	const hint = HINTS[key] ?? plainly(s.description ?? '');
	const t = typeOf(s), base = { key, label: boxName(key), required, ...(hint ? { hint } : {}) };
	if (s.enum?.length) return { ...base, type: 'choice', options: s.enum.filter((v) => v !== null).map((v) => ({ value: String(v), label: said(String(v)) })) };
	if (t === 'boolean') return { ...base, type: 'yesno' };
	if (t === 'integer' || t === 'number') return { ...base, type: 'number' };
	if (t === 'array' || t === 'object') return { ...base, type: 'json' };
	return { ...base, type: s.format === 'date' ? 'day' : s.format === 'date-time' ? 'time' : /note|description|body|text/.test(key) ? 'long' : 'text' };
}
/** What an answer of this shape gives, two levels in: enough to choose from, not everything there is. */
export function givesOf(s: Schema | undefined, at = '', deep = 0): Gives[] {
	if (!s?.properties || deep > 2) return [];
	return Object.entries(s.properties).flatMap(([k, p]) => {
		const path = at ? `${at}.${k}` : k, t = typeOf(p);
		return t === 'array' ? [{ path, label: named(k), list: true }] : t === 'object' ? [{ path, label: named(k) }, ...givesOf(p, path, deep + 1)] : [{ path, label: named(k) }];
	});
}
/** An operation as a step. */
export function stepOf(o: Operation): StepDef {
	const input = o.input as Schema, need = new Set(input.required ?? []);
	return {
		kind: `op:${o.op}`, op: o.op, group: o.area, label: o.summary, does: plainly(o.description ?? '') || `${o.summary}.`,
		badge: o.writes ? 'Action' : 'Search', icon: o.writes ? 'action' : 'search', undoes: o.undoes,
		...(o.outside ? { outside: true as const } : {}),
		boxes: Object.entries(input.properties ?? {}).map(([k, s]) => boxOf(k, s, need.has(k))).sort((a, b) => Number(!!b.required) - Number(!!a.required)),
		gives: givesOf(o.output as Schema)
	};
}
const LIST_NAMES: Record<string, string> = { pull: 'The pull list of a booking', out: 'The checkout list of a booking', due: 'The still-out list of a booking', booked: 'Everything on a booking' };
/** The papers an email can carry: each address that answers with one, and a booking's printed lists. */
export function papersOf(ops: Operation[]): Array<{ value: string; label: string; /** It is about everything, so no number goes with it. */ whole?: true }> {
	return ops.flatMap((o) => {
		const out = (o.output as Schema).properties ?? {}, kinds = (o.input as Schema).properties?.kind?.enum;
		const sheets = (o.input as Schema).properties?.sheet?.enum;
		return !o.writes && out.base64 && sheets
			? sheets.map((k) => ({ value: `${o.op}:${k}`, label: `All ${String(k).replace('_', ' ')}, as a spreadsheet`, whole: true as const }))
			: !o.writes && out.base64 && out.filename
			? [{ value: o.op, label: o.summary.replace(/’s PDF$/, '') }]
			: !o.writes && out.pdf && kinds ? kinds.map((k) => ({ value: `${o.op}:${k}`, label: LIST_NAMES[String(k)] ?? `${o.summary}: ${k}` })) : [];
	});
}
/** Every step there is now: the program's own, then each operation. */
export function stepsNow(ops: Operation[]): StepDef[] {
	const papers = papersOf(ops),
		own = OWN.map((d) =>
			(d.kind !== 'email'
				? d
				: {
					...d,
					boxes: d.boxes.map((b) =>
						(b.key === 'paper' ? { ...b, options: papers } : b.key === 'paper_id' ? { ...b, when: { key: 'paper', is: papers.filter((p) => !p.whole).map((p) => p.value) } } : b))
				}));
	return [...own, ...operations(ops)];
}
const operations = (ops: Operation[]): StepDef[] => [ ...ops.filter((o) => !NOT_STEPS.has(o.op) && (o.plugin !== 'workflows' || o.op === 'listWorkflows')).map(stepOf)];
/** The list by kind. */
export const byKind = (defs: StepDef[]): Map<string, StepDef> => new Map(defs.map((d) => [d.kind, d]));

/** A new step of this kind, its boxes as they start. */
export const fresh = (d: StepDef): Omit<Step, 'id'> =>
	({ kind: d.kind, set: Object.fromEntries(d.boxes.filter((b) => b.start !== undefined).map((b) => [b.key, b.start!])), ...(d.arms ? { arms: structuredClone(d.arms) } : {}) });
/** Whether a box is asked at all, as the others stand. */
export const asked = (b: Box, set: Record<string, string>): boolean => !b.when || b.when.is.includes(set[b.when.key] ?? '');
/** What a step is called: its own name, else what it is. */
export const titleOf = (s: Pick<Step, 'kind' | 'name'>, defs: Map<string, StepDef>): string => s.name || defs.get(s.kind)?.label || 'A step that isn’t here now';

/** What is still to do on one step before it can run, in words; empty when it is ready. */
export function unfinished(f: Flow, step: Step, defs: Map<string, StepDef>): string[] {
	const d = defs.get(step.kind);
	if (!d) return ['Its plugin isn’t installed now. Install it, or take this step out.'];
	const out = d.boxes.filter((b) => b.required && asked(b, step.set) && !(step.set[b.key] ?? '').trim()).map((b) => `“${b.label}” is empty.`);
	if (step.kind === 'email' && (step.set.paper ?? '') && asked(d.boxes.find((b) => b.key === 'paper_id')!, step.set) && !(step.set.paper_id ?? '').trim()) out.push('“Whose paper” is empty.');
	for (const b of d.boxes) {
		const v = (step.set[b.key] ?? '').trim();
		if (!v || !asked(b, step.set)) continue;
		// The name of the other system is typed out: a value there could send what is in the request anywhere.
		if (step.kind === 'request' && b.key === 'url' && !/^https?:\/\/[^/?#{}\s@]+(?:[/?#]|$)/i.test(v)) out.push('“Address” starts with https:// and the name of the other system, typed out.');
		if (holesIn(v).length) continue;
		if (b.type === 'number' && !/^-?\d+(?:\.\d+)?$/.test(v)) out.push(`“${b.label}” is a number.`);
		if (b.type === 'path') out.push(`“${b.label}” takes something put in, like {{s1.data}}.`);
	}
	if (step.kind === 'value' && step.set.name && !/^[a-z][a-z0-9_]{0,39}$/i.test(step.set.name)) out.push('“Name” takes letters, digits and _, and starts with a letter.');
	if (step.kind === 'jump' && step.set.to) {
		const me = find(f, step.id)!, lists = [me.list.slice(0, me.i), ...me.around.map((a) => a.list.slice(0, a.i))];
		if (!lists.some((l) => l.some((s) => s.id === step.set.to))) out.push('“The step” has to stand above this one, not inside another branch.');
	}
	const cases = d.asks === 'self' ? (step.arms ?? []).slice(0, 1) : d.asks === 'arm' ? (step.arms ?? []).filter((a) => a.key !== 'otherwise') : [];
	for (const a of cases) {
		const said = d.asks === 'arm' ? `“${a.label || a.key}” ` : 'It ';
		if (!a.when?.list.length) out.push(`${said}has no condition yet.`);
		else if (a.when.list.some((c) => !c.left.trim() || !(COMPARE.find((x) => x.key === c.op)?.bare || (c.right ?? '').trim()))) out.push(`${said}has a condition with an empty box.`);
	}
	out.push(...lost(f, step.id).map((h) => `${h} points at nothing: that step is gone, stands below, or may not have run.`));
	return out;
}
/** Every step that isn't ready, with what is missing. */
export const allUnfinished = (f: Flow, defs: Map<string, StepDef>): Array<{ id: string; title: string; why: string[] }> =>
	every(f.steps).map((s) => ({ id: s.id, title: titleOf(s, defs), why: unfinished(f, s, defs) })).filter((x) => x.why.length);
