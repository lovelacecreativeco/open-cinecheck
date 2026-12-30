// A workflow as data: what starts it, then its steps from top to bottom. A step that chooses (a condition) or repeats
// holds its own steps in arms, and after the arms the line goes on with the step under it, so every branch comes back
// together. Changes are functions from one workflow to the next: the editor keeps each one, and undo is the one before.
import { holesIn, type Conds } from './values.ts';

/** One way out of a step that chooses: its own steps, and when it is taken. */
export interface Arm { key: string; label?: string; when?: Conds; steps: Step[] }
/** One step. `set` holds its boxes as they were typed; `id` never changes, so later steps can name it. */
export interface Step { id: string; kind: string; name?: string; note?: string; set: Record<string, string>; arms?: Arm[] }
/** What starts it. `only` has to hold as well, or nothing starts. */
export interface Trigger { kind: string; set: Record<string, string>; only?: Conds }
/** A whole workflow. */
export interface Flow { trigger: Trigger; steps: Step[]; next: number }
/** Where a step goes: first of all, right after a step, or first in one of its arms. */
export type Place = { at: 'start' } | { at: 'after'; id: string } | { at: 'in'; id: string; arm: string };

/** The most steps in one workflow, and the most levels of arms inside arms. */
export const STEPS_MAX = 100;
export const DEEP_MAX = 6;
export const EMPTY: Flow = { trigger: { kind: '', set: {} }, steps: [], next: 1 };

const copy = <T>(x: T): T => structuredClone(x);

/** Where a step stands: the list it is in, its place there, and the arms around it from the outside in. */
export interface Found { step: Step; list: Step[]; i: number; around: Array<{ step: Step; arm: Arm; list: Step[]; i: number }> }
export function find(f: Pick<Flow, 'steps'>, id: string): Found | null {
	const look = (list: Step[], around: Found['around']): Found | null => {
		for (let i = 0; i < list.length; i++) {
			if (list[i].id === id) return { step: list[i], list, i, around };
			for (const arm of list[i].arms ?? []) {
				const got = look(arm.steps, [...around, { step: list[i], arm, list, i }]);
				if (got) return got;
			}
		}
		return null;
	};
	return look(f.steps, []);
}

/** Every step, top to bottom, an arm's own before the step that follows it. */
export function every(steps: Step[]): Step[] {
	return steps.flatMap((s) => [s, ...(s.arms ?? []).flatMap((a) => every(a.steps))]);
}
const depth = (s: Step): number => 1 + Math.max(0, ...(s.arms ?? []).flatMap((a) => a.steps.map(depth)));

/** `after:s3`, `in:s3:yes` or `start`, as a link and a form write a place. */
export const placeKey = (p: Place): string => (p.at === 'start' ? 'start' : p.at === 'after' ? `after:${p.id}` : `in:${p.id}:${p.arm}`);
export function readPlace(v: string): Place | null {
	if (v === 'start') return { at: 'start' };
	const [at, id, ...arm] = v.split(':');
	return at === 'after' && id && !arm.length ? { at, id } : at === 'in' && id && arm.length === 1 && arm[0] ? { at, id, arm: arm[0] } : null;
}

function put(f: Flow, p: Place, step: Step): string | null {
	if (p.at === 'start') { f.steps.unshift(step); return null; }
	const to = find(f, p.id);
	if (!to) return 'That place isn’t in this workflow any more. Look again and choose one.';
	const inside = to.around.length + (p.at === 'in' ? 1 : 0);
	if (inside + depth(step) > DEEP_MAX) return `Steps can stand at most ${DEEP_MAX} deep. Put the rest in a workflow of its own and run it from here.`;
	if (p.at === 'after') { to.list.splice(to.i + 1, 0, step); return null; }
	const arm = to.step.arms?.find((a) => a.key === p.arm);
	if (!arm) return 'That branch isn’t there any more.';
	arm.steps.unshift(step);
	return null;
}
const settle = (step: Step, f: Flow): Step =>
	({ ...step, id: `s${f.next++}`, set: { ...step.set }, ...(step.arms ? { arms: step.arms.map((a) => ({ ...a, steps: a.steps.map((s) => settle(s, f)) })) } : {}) });

export type Changed = { ok: true; flow: Flow; id?: string } | { ok: false; message: string };
const no = (message: string): Changed => ({ ok: false, message });

/** Adds a step. Its number is new, never one that was used before in this workflow. */
export function add(was: Flow, p: Place, step: Omit<Step, 'id'>): Changed {
	const f = copy(was);
	if (every(f.steps).length >= STEPS_MAX) return no(`A workflow has at most ${STEPS_MAX} steps.`);
	const made = settle(copy({ ...step, id: '' }), f), wrong = put(f, p, made);
	return wrong ? no(wrong) : { ok: true, flow: f, id: made.id };
}
/** Takes a step out, and everything inside it. */
export function remove(was: Flow, id: string): Changed {
	const f = copy(was), it = find(f, id);
	if (!it) return no('That step isn’t here any more.');
	it.list.splice(it.i, 1);
	return { ok: true, flow: f };
}
/** Moves a step, and what is inside it, somewhere else. */
export function move(was: Flow, id: string, p: Place): Changed {
	const f = copy(was), it = find(f, id);
	if (!it) return no('That step isn’t here any more.');
	if (p.at !== 'start' && (p.id === id || every([it.step]).some((s) => s.id === p.id))) return no('A step can’t go inside itself.');
	it.list.splice(it.i, 1);
	const wrong = put(f, p, it.step);
	return wrong ? no(wrong) : { ok: true, flow: f, id };
}
/** One place up or down in its own list. */
export function nudge(was: Flow, id: string, by: -1 | 1): Changed {
	const f = copy(was), it = find(f, id);
	if (!it) return no('That step isn’t here any more.');
	const to = it.i + by;
	if (to < 0 || to >= it.list.length) return no(by < 0 ? 'It is the first one here already.' : 'It is the last one here already.');
	[it.list[it.i], it.list[to]] = [it.list[to], it.list[it.i]];
	return { ok: true, flow: f, id };
}
/** A copy under the step, with numbers of its own. */
export function twin(was: Flow, id: string): Changed {
	const it = find(was, id);
	if (!it) return no('That step isn’t here any more.');
	if (every(was.steps).length + every([it.step]).length > STEPS_MAX) return no(`A workflow has at most ${STEPS_MAX} steps.`);
	return add(was, { at: 'after', id }, it.step);
}
/** Changes a step's own parts: its name, note, boxes, or its arms' names and conditions. */
export function edit(was: Flow, id: string, part: Partial<Pick<Step, 'kind' | 'name' | 'note' | 'set' | 'arms'>>): Changed {
	const f = copy(was), it = find(f, id);
	if (!it) return no('That step isn’t here any more.');
	Object.assign(it.step, copy(part));
	return { ok: true, flow: f, id };
}

/** The steps that have surely run when this one begins: those above it, and above each arm it stands in. What stands in
 *  another arm may not have run, so it isn't offered; a value set there is (it has a name of its own). */
export function before(f: Flow, id: string): Step[] {
	const it = find(f, id);
	return it ? [...it.around.flatMap((a) => [...a.list.slice(0, a.i), a.step]), ...it.list.slice(0, it.i)] : [];
}

/**
 * Names a step's boxes use that nothing gives: a step that was removed or stands below, or words that can't be read.
 * @param f The workflow.
 * @param id The step.
 * @returns Each one as it was typed.
 */
export function lost(f: Flow, id: string): string[] {
	const it = find(f, id);
	if (!it) return [];
	// “Repeat until” asks after a time round, so it may ask about itself and what is inside it.
	const own = it.step.kind === 'repeat' ? [id, ...(it.step.arms ?? []).flatMap((a) => a.steps.map((s) => s.id))] : [];
	const has = new Set(['trigger', 'values', 'error', 'now', 'workflow', 'run', ...own, ...before(f, id).map((s) => s.id)]);
	const said = [...Object.values(it.step.set), ...(it.step.arms ?? []).flatMap((a) => a.when?.list.flatMap((c) => [c.left, c.right ?? '']) ?? [])];
	return [...new Set(said.flatMap(holesIn).filter((h) => !h.path || !has.has(h.path.split('.')[0])).map((h) => h.raw))];
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const conds = (v: unknown): Conds | undefined => {
	const o = v as Conds | undefined;
	return o && Array.isArray(o.list)
		? {
			join: o.join === 'any' ? 'any' : 'all',
			list: o.list.slice(0, 20).map((c) => ({ left: text(c?.left, 500), op: text(c?.op, 20), ...(typeof c?.right === 'string' ? { right: text(c.right, 500) } : {}) }))
		}
		: undefined;
};
const boxes = (v: unknown): Record<string, string> =>
	Object.fromEntries(
		Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {}).slice(0, 60).filter(([k]) => /^[a-z][\w]{0,59}$/i.test(k)).map(([k, x]) =>
			[k, typeof x === 'string' ? x.slice(0, 20_000) : x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x).slice(0, 20_000) : String(x)])
	);

/**
 * A workflow read from outside (a file, the API, the database): only what it knows, every number once, or why not.
 * @param v Anything.
 * @returns The workflow with nothing in it that isn't part of one.
 */
export function readFlow(v: unknown): { ok: true; flow: Flow } | { ok: false; message: string } {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, message: 'That isn’t a workflow.' };
	const o = v as Record<string, unknown>, used = new Set<string>();
	let n = 0, bad = '';
	const read = (list: unknown, deep: number): Step[] => {
		if (list !== undefined && !Array.isArray(list)) bad ||= '`steps` is a list.';
		if (deep > DEEP_MAX && Array.isArray(list) && list.length) bad ||= `Steps can stand at most ${DEEP_MAX} deep.`;
		if (bad) return [];
		return ((list ?? []) as unknown[]).map((x) => {
			const s = (x ?? {}) as Record<string, unknown>, id = text(s.id, 12), kind = text(s.kind, 80);
			if (++n > STEPS_MAX) bad ||= `A workflow has at most ${STEPS_MAX} steps.`;
			if (!/^s[1-9]\d{0,5}$/.test(id)) bad ||= 'Each step has an `id` like s1.';
			else if (used.has(id)) bad ||= `Two steps are called ${id}.`;
			if (!kind) bad ||= `${id || 'A step'} has no \`kind\`.`;
			used.add(id);
			const arms = Array.isArray(s.arms)
				? s.arms.slice(0, 12).map((a: Record<string, unknown>) => {
					const when = conds(a?.when), label = text(a?.label, 80);
					return { key: text(a?.key, 20).replace(/[^a-z0-9]/gi, '') || 'way', ...(label ? { label } : {}), ...(when ? { when } : {}), steps: read(a?.steps, deep + 1) };
				})
				: undefined;
			if (arms && new Set(arms.map((a) => a.key)).size !== arms.length) bad ||= `Two branches of ${id} have the same key.`;
			const name = text(s.name, 120), note = text(s.note, 1000);
			return { id, kind, ...(name ? { name } : {}), ...(note ? { note } : {}), set: boxes(s.set), ...(arms ? { arms } : {}) };
		});
	};
	const t = (o.trigger && typeof o.trigger === 'object' ? o.trigger : {}) as Record<string, unknown>, only = conds(t.only);
	const flow: Flow = { trigger: { kind: text(t.kind, 80), set: boxes(t.set), ...(only?.list.length ? { only } : {}) }, steps: read(o.steps, 1), next: 1 };
	if (bad) return { ok: false, message: bad };
	flow.next = Math.max(Number.isInteger(o.next) ? (o.next as number) : 1, 1 + Math.max(0, ...[...used].map((x) => Number(x.slice(1)))));
	return { ok: true, flow };
}
