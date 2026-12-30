// One step of a run: its boxes filled, the thing done, and where the run goes next. What it does to the program or to the
// world goes through `Acts`, so a run and “Try it” walk the same way and only the hands differ. It keeps nothing itself.
import { parseDay, parts } from '../../lib/wall.ts';
import type { Conds, Data, Format } from './values.ts';
import { at, check, fill, holds, holesIn, isEmpty, moment, nameOf } from './values.ts';
import { find, type Flow } from './flow.ts';
import { after, EACH_MAX, into, jump, REPEAT_MAX, round, type Spot } from './machine.ts';
import { asked, type Box, type StepDef } from './steps.ts';
import { rowsOf } from './listed.ts';

/** A step that can't be done, said to people. It isn't tried again by itself: the same would happen. */
export class Failed extends Error { constructor(message: string) { super(message); this.name = 'Failed'; } }

/** The hands: everything a step does outside its own run. */
export interface Acts {
	operate(def: StepDef, args: Record<string, unknown>): Promise<unknown>;
	notify(who: string, title: string, href: string | null): Promise<number>;
	/** paper: what is printed and sent along, as papersOf names it, and whose. */
	email(to: string[], subject: string, body: string, paper: { what: string; id: number } | null, sheet: { header: string[]; rows: Array<Array<string | number>> } | null): Promise<boolean>;
	chat(text: string): Promise<string[]>;
	request(call: { method: string; url: string; headers: Record<string, string>; secret: string; body: string; tries: number }): Promise<{ status: number; body: unknown }>;
	run(flow: number, given: unknown): Promise<number>;
	signal(name: string, given: unknown): Promise<{ started: number; refused: string[] }>;
	/** Puts the question to them; the answer comes later. */
	ask(who: string, title: string, more: string): Promise<void>;
}
/** What a run knows about itself, beside its data. */
export interface Around { now: Date; format: Format; workflow: { id: number; name: string }; run: { id: number } }
/** After a step. `row` is what the run's page says about it; null when there is nothing new to say (a loop's next round). */
export interface Outcome {
	spot: Spot; data: Data;
	row: { input: Record<string, unknown>; output: unknown } | null;
	/** The run waits: until then, or (null) for somebody's answer without an end. */
	wait?: Date;
	asked?: true;
	end?: { status: 'done' | 'failed'; why: string };
}
/** The largest thing one step may give, and a run may hold, as JSON. */
export const GIVES_MAX = 256_000, DATA_MAX = 2_000_000;

const MS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000, weeks: 604_800_000 };
const SHIFT_MAX = 36_525 * MS.days;
/** That much later (or, below zero, earlier). Days and weeks keep the time on the clock when summer time changes. */
export function shift(d: Date, n: number, unit: string, zone: string): Date {
	if (!(Math.abs(n) * (MS[unit] ?? MS.days) <= SHIFT_MAX)) throw new Failed('That is more than a hundred years away.');
	if (unit !== 'days' && unit !== 'weeks') return new Date(d.getTime() + n * (MS[unit] ?? MS.days));
	const p = parts(d, zone), days = n * (unit === 'weeks' ? 7 : 1), whole = Math.trunc(days), day = new Date(Date.UTC(p.y, p.mo - 1, p.d + whole)).toISOString().slice(0, 10);
	const pad = (x: number) => String(x).padStart(2, '0'), to = moment(`${day}T${pad(p.h)}:${pad(p.mi)}`, zone)!;
	return new Date(to.getTime() + p.s * 1000 + (days - whole) * MS.days);
}

/** What the boxes can name: what the run gathered, and what is always there. */
export const known = (data: Data, a: Around): Data => ({ ...data, now: a.now.toISOString(), workflow: a.workflow, run: a.run });

// JSON with holes in it. The text is read as JSON first, with a mark for each hole, and the values go in after: what a
// borrower typed as their name can't close a quote and add a field of its own.
function json(text: string, data: Data, f: Format, empty: string[]): unknown {
	const holes = holesIn(text), values = holes.map((h) => { const r = fill(h.raw, data, f); empty.push(...r.empty); return r.value; });
	if (holes.length === 1 && holes[0].raw === text.trim()) return values[0];
	let out = '', quoted = false, n = 0;
	for (let i = 0; i < text.length; ) {
		if (n < holes.length && text.startsWith(holes[n].raw, i)) { out += quoted ? `\\u0000${n}\\u0000` : `"\\u0001${n}"`; i += holes[n++].raw.length; continue; }
		if (text[i] === '\\' && quoted) { out += text.slice(i, i + 2); i += 2; continue; }
		if (text[i] === '"') quoted = !quoted;
		out += text[i++];
	}
	const put = (v: unknown): unknown => {
		if (typeof v === 'string') return v.startsWith('\u0001') ? values[Number(v.slice(1))] : v.replace(/\u0000(\d+)\u0000/g, (_, k) => nameOf(values[Number(k)]));
		if (Array.isArray(v)) return v.map(put);
		return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/\u0000(\d+)\u0000/g, (_, i) => nameOf(values[Number(i)])), put(x)])) : v;
	};
	return put(JSON.parse(out));
}

/**
 * What a box says once it is filled, as its kind of value.
 * @returns undefined when it is empty and may be.
 * @throws {Failed} When it has to say something and doesn't, or says the wrong kind of thing.
 */
export function boxValue(b: Box, typed: string, data: Data, f: Format): unknown {
	const label = `“${b.label}”`, empty: string[] = [];
	const none = () => {
		if (!b.required) return undefined;
		throw new Failed(empty.length ? `${label} came out empty: there was nothing in ${empty[0].startsWith('{{') ? empty[0] : `{{${empty[0]}}}`}.` : `${label} is empty.`);
	};
	if (!typed.trim()) return none();
	if (b.type === 'json') {
		let v: unknown;
		try { v = json(typed, data, f, empty); } catch {
			// Not JSON: a plain list, with commas or a line each.
			if (/^\s*[[{]/.test(typed)) throw new Failed(`${label} can’t be read: check its brackets, commas and quotes.`);
			const words = fill(typed, data, f);
			empty.push(...words.empty);
			v = String(words.value).split(/[,\n]/).map((x) => x.trim()).filter(Boolean).map((x) => (/^\d{1,9}$/.test(x) ? Number(x) : x));
		}
		return isEmpty(v) ? none() : v;
	}
	const got = fill(typed, data, f);
	empty.push(...got.empty);
	const v = got.value;
	// A list with nothing in it is a list: there is nothing to go through, and that is no mistake.
	if (b.type === 'path' && Array.isArray(v)) return v;
	if (isEmpty(v)) return none();
	const said = nameOf(v).trim();
	switch (b.type) {
		case 'number': {
			const n = typeof v === 'number' ? v : /^-?\d+(?:\.\d+)?$/.test(said) ? Number(said) : NaN;
			if (!Number.isFinite(n)) throw new Failed(`${label} takes a number, and this says “${said.slice(0, 80)}”.`);
			return n;
		}
		case 'yesno': {
			if (v === true || /^(yes|true|1|on)$/i.test(said)) return true;
			if (v === false || /^(no|false|0|off)$/i.test(said)) return false;
			throw new Failed(`${label} takes yes or no, and this says “${said.slice(0, 80)}”.`);
		}
		case 'time': case 'day': {
			const t = moment(v, f.zone);
			if (!t) throw new Failed(`${label} takes a ${b.type === 'day' ? 'day' : 'day and time'}, and this says “${said.slice(0, 80)}”.`);
			if (b.type === 'time') return t.toISOString();
			const p = parts(t, f.zone);
			return parseDay(said, f.zone) ? said : `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
		}
		case 'path': return v;
		default: return typeof v === 'string' ? v : nameOf(v);
	}
}

/** An address whose machine is written out: what is put into it can only stand after that, so a secret can't be led away. */
export const ADDRESS = /^https?:\/\/[^/?#{}\s@]+(?:[/?#]|$)/i;
/** What a web request sends. A value put in the address is made safe for one, a header is one line, and in a body that is
 *  JSON a value can't close its quotes. */
function requestOf(def: StepDef, set: Record<string, string>, data: Data, f: Format): { url: string; headers: Record<string, string>; body: string } {
	const box = (k: string) => def.boxes.find((b) => b.key === k)!, one = (raw: string) => nameOf(fill(raw, data, f).value), typed = (set.url ?? '').trim();
	if (!typed) throw new Failed('“Address” is empty.');
	if (!ADDRESS.test(typed)) throw new Failed('“Address” starts with https:// and the name of the other system, typed out.');
	const url = holesIn(typed).reduce((t, h) => t.replace(h.raw, () => encodeURIComponent(one(h.raw))), typed);
	const headers = Object.fromEntries((set.headers ?? '').split('\n').map((x) => /^\s*([A-Za-z0-9-]{1,80})\s*:\s*(.*?)\s*$/.exec(x)).filter((m) => m !== null).slice(0, 30).map((m) =>
		[m[1].toLowerCase(), one(m[2]).replace(/[^\t\x20-\x7e]+/g, ' ').slice(0, 2000)]));
	const text = set.body ?? '', isJson = /^\s*[[{](?!\{)/.test(text);
	const body = isJson ? boxValue({ ...box('body'), type: 'json' }, text, data, f) : fill(text, data, f).value;
	return { url, headers, body: isEmpty(body) ? '' : typeof body === 'string' ? body : JSON.stringify(body) };
}

const listOf = (v: unknown, label: string): unknown[] => {
	if (Array.isArray(v)) return v;
	// A search answers with its list under `data`.
	const inner = v && typeof v === 'object' ? (v as { data?: unknown }).data : undefined;
	if (Array.isArray(inner)) return inner;
	if (isEmpty(v)) return [];
	throw new Failed(`“${label}” isn’t a list.`);
};
const between = (v: unknown, low: number, high: number, start: number) => Math.min(high, Math.max(low, Math.trunc(typeof v === 'number' ? v : start)));

/** Which time round a step is on, for each loop it stands in: "2", or "2.1" inside another. */
export const turnOf = (f: Flow, spot: Spot, id: string): string => (find(f, id)?.around ?? []).filter((x) => spot.turns[x.step.id] !== undefined).map((x) => spot.turns[x.step.id] + 1).join('.');

/**
 * Does the step the run stands at.
 * @param st The workflow's version, where the run stands in it, and what it knows.
 * @param defs Every kind of step there is now.
 * @param acts What it does things with.
 * @param a The moment, the program's zone, and which run this is.
 * @returns Where it goes from here. The caller keeps it.
 * @throws {Failed} When the step can't be done. Nothing that it did through `acts` may stay.
 */
export async function doStep(st: { flow: Flow; spot: Spot; data: Data }, defs: Map<string, StepDef>, acts: Acts, a: Around): Promise<Outcome> {
	const { flow, spot } = st, id = spot.at!, step = find(flow, id)!.step, def = defs.get(step.kind), f = a.format, data: Data = { ...st.data };
	if (!def) throw new Failed('This step’s plugin isn’t installed now.');
	const all = known(data, a), input: Record<string, unknown> = {};
	const give = (output: unknown) => { data[id] = output; };
	const next = (output: unknown, more: Partial<Outcome> = {}): Outcome => { give(output); return { spot: after(flow, spot, id), data, row: { input, output }, ...more }; };
	const go = (key: string, output: unknown, note: unknown = output): Outcome => { give(output); return { spot: into(flow, spot, id, key), data, row: { input, output: note } }; };
	const over = (): Outcome => ({ spot: after(flow, spot, id), data, row: null });
	const conds = (c: Conds | undefined) => check(c, all, f);
	const arms = step.arms ?? [], turn = spot.turns[id];

	// Back at a step whose arm came to its end: a loop goes round again, the others are over.
	if (spot.back) {
		if (step.kind === 'each') {
			const list = (data._lists as Record<string, unknown[]>)?.[id] ?? [], n = (turn ?? 0) + 1;
			if (n < list.length) { data[id] = { item: list[n], number: n + 1, count: list.length }; return { spot: round(flow, spot, id, 'each', n), data, row: null }; }
			const { [id]: _, ...rest } = data._lists as Record<string, unknown[]>;
			data._lists = rest;
		}
		if (step.kind === 'repeat') {
			const n = (turn ?? 0) + 1, met = conds(arms[0]?.when);
			data[id] = { number: n, met: met.ok };
			if (!met.ok && n < between(boxValue(def.boxes[0], step.set.most ?? '', all, f), 1, REPEAT_MAX, 10)) {
				data[id] = { number: n + 1, met: false };
				return { spot: round(flow, spot, id, 'again', n), data, row: null };
			}
			return { ...over(), row: { input: {}, output: { times: n, met: met.ok, why: met.why } } };
		}
		return over();
	}

	const box: Record<string, unknown> = {};
	for (const b of def.boxes) {
		if (!asked(b, step.set)) continue;
		// A header that is a secret goes to the request as it was kept, and never into the run's page.
		if (step.kind === 'request' && b.key === 'secret') { if (step.set.secret) input.secret = 'kept out of here'; continue; }
		if (step.kind === 'request' && ['url', 'headers', 'body'].includes(b.key)) continue;
		const v = boxValue(b, step.set[b.key] ?? '', all, f);
		if (v !== undefined) { box[b.key] = v; input[b.key] = v; }
	}
	const s = (k: string) => (box[k] === undefined ? '' : String(box[k]));
	if (def.op) return next(await acts.operate(def, box));

	switch (step.kind) {
		case 'if': { const c = conds(arms[0]?.when); return go(c.ok ? 'yes' : 'no', { yes: c.ok }, { way: c.ok ? 'Yes' : 'No', why: c.why }); }
		case 'switch': {
			const seen: string[] = [];
			for (const x of arms.filter((y) => y.key !== 'otherwise')) {
				const c = conds(x.when);
				seen.push(...c.why.map((w) => `${x.label || x.key}: ${w}`));
				if (c.ok) return go(x.key, { way: x.label || x.key }, { way: x.label || x.key, why: seen });
			}
			return arms.some((x) => x.key === 'otherwise') ? go('otherwise', { way: 'Otherwise' }, { way: 'Otherwise', why: seen }) : next({ way: '' });
		}
		case 'each': {
			const list = listOf(box.list, 'The list').slice(0, between(box.most, 1, EACH_MAX, 100));
			input.list = `${list.length} in it`;
			if (!list.length) return next({ item: null, number: 0, count: 0 });
			data._lists = { ...(data._lists as object | undefined), [id]: list };
			data[id] = { item: list[0], number: 1, count: list.length };
			return { spot: round(flow, spot, id, 'each', 0), data, row: { input, output: { count: list.length } } };
		}
		case 'repeat': data[id] = { number: 1, met: false }; return { spot: round(flow, spot, id, 'again', 0), data, row: null };
		case 'try': return go('do', { failed: false, message: '' });
		case 'jump': {
			const times = spot.jumps[id] ?? 0, to = times < between(box.most, 1, REPEAT_MAX, 10) ? jump(flow, spot, id, s('to')) : null;
			if (!to) return next({ times, went: false });
			data[id] = { times: times + 1 };
			return { spot: to, data, row: { input, output: { times: times + 1, went: true } } };
		}
		case 'stop': return { ...next({}), spot: { ...spot, at: null }, end: { status: s('as') === 'failed' ? 'failed' : 'done', why: s('why') } };
		case 'wait': {
			const until = shift(a.now, box.n as number, s('unit'), f.zone);
			// Below zero it would be over before it began.
			if ((box.n as number) < 0 || until.getTime() > a.now.getTime() + 366 * MS.days) throw new Failed('A wait is at most a year.');
			return next({ until: until.toISOString() }, { wait: until });
		}
		case 'wait_until': {
			const t = new Date(s('at')),
				until = s('side') === 'before' ? shift(t, -(box.n as number ?? 0), s('unit'), f.zone) : s('side') === 'after' ? shift(t, box.n as number ?? 0, s('unit'), f.zone) : t;
			if (until.getTime() > a.now.getTime() + 731 * MS.days) throw new Failed('That is more than two years from now.');
			if (until <= a.now) return s('past') === 'stop'
				? { ...next({ until: until.toISOString() }), spot: { ...spot, at: null }, end: { status: 'done', why: 'The time it waits for had passed.' } }
				: next({ until: until.toISOString() });
			return next({ until: until.toISOString() }, { wait: until });
		}
		case 'value': data.values = { ...(data.values as object | undefined), [s('name')]: box.value ?? '' }; return next({ value: box.value ?? '' });
		case 'date': return next({ date: shift(new Date(s('at')), (s('side') === 'before' ? -1 : 1) * (box.n as number), s('unit'), f.zone).toISOString() });
		case 'sum': {
			const list = listOf(box.list, 'The list'), n = s('of') ? list.map((x) => Number(at(x, s('of')))).filter(Number.isFinite) : [], sum = n.reduce((x, y) => x + y, 0);
			input.list = `${list.length} in it`;
			return next({
				count: list.length, sum, average: n.length ? sum / n.length : 0, least: n.length ? n.reduce((x, y) => Math.min(x, y)) : 0,
				most: n.length ? n.reduce((x, y) => Math.max(x, y)) : 0
			});
		}
		case 'filter': case 'find': {
			const list = listOf(box.list, 'The list'), kept = list.filter((x) => holds({ left: at(x, s('of')), op: s('op'), right: box.with ?? '' }, f.zone));
			input.list = `${list.length} in it`;
			return next(step.kind === 'filter' ? { list: kept, count: kept.length } : { item: kept[0] ?? null, found: kept.length > 0 });
		}
		case 'notify': return next({ delivered: await acts.notify(s('who'), s('title'), s('href') || null) });
		case 'email':
			if (box.sheet) input.sheet = `${listOf(box.sheet, 'The list').length} in it`;
			return next({
			queued: await acts.email(
				[...new Set(s('to').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))], s('subject'), s('body'),
				s('paper') ? { what: s('paper'), id: Number(box.paper_id) || 0 } : null,
				box.sheet === undefined ? null : rowsOf(listOf(box.sheet, 'The list'), s('cols'), f.zone)
			)
		});
		case 'chat': return next({ posted: await acts.chat(s('text')) });
		case 'request': {
			const call = requestOf(def, step.set, all, f);
			Object.assign(input, { url: call.url, ...(step.set.headers ? { headers: call.headers } : {}), ...(call.body ? { body: call.body } : {}) });
			return next(await acts.request({ ...call, method: s('method'), secret: step.set.secret ?? '', tries: between(box.tries, 1, 5, 3) }));
		}
		case 'run': return next({ run: await acts.run(Number(s('flow')), box.with ?? null) });
		case 'signal': return next({ ...(await acts.signal(s('name'), box.with ?? null)) });
		case 'ask': {
			await acts.ask(s('who'), s('title'), s('more'));
			data[id] = { open: true };
			return { spot, data, row: { input, output: null }, asked: true, wait: shift(a.now, Math.max(0, box.n as number), s('unit'), f.zone) };
		}
	}
	throw new Failed('This step isn’t known here.');
}

