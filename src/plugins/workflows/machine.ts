// Which step comes next. A run is a place in its workflow and a few counters, so it can be put down after any step
// (a wait, a restart) and picked up again. Pure: the engine does the steps and keeps the rows, this says where to go.
import { find, type Arm, type Flow, type Step } from './flow.ts';

/** Where a run stands. `at` is the step to do next, null at the end. `back` means its arm has just come to an end. */
export interface Spot {
	at: string | null;
	back?: true;
	/** For each step that repeats: which time it is on, from 0. Cleared when it is done with, so a later visit starts new. */
	turns: Record<string, number>;
	/** How often each “Go back” has gone back. Never cleared: it is what ends a loop made with one. */
	jumps: Record<string, number>;
}
/** Goes round and round: at most so many times, whatever its boxes say. */
export const EACH_MAX = 1000;
export const REPEAT_MAX = 100;

export const start = (f: Flow): Spot => ({ at: f.steps[0]?.id ?? null, turns: {}, jumps: {} });
const armOf = (s: Step, key: string): Arm | undefined => s.arms?.find((a) => a.key === key);
const without = (o: Record<string, number>, ids: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !ids.includes(k)));

/** After a step is done with: the one under it, or back to the step whose arm it was the last of. */
export function after(f: Flow, spot: Spot, id: string): Spot {
	const it = find(f, id);
	if (!it) return { ...spot, at: null, back: undefined };
	const turns = without(spot.turns, [id]), under = it.list[it.i + 1];
	if (under) return { at: under.id, turns, jumps: spot.jumps };
	const up = it.around.at(-1);
	return up ? { at: up.step.id, back: true, turns, jumps: spot.jumps } : { at: null, turns, jumps: spot.jumps };
}
/** Into one of a step's arms; an empty one is over at once. */
export function into(f: Flow, spot: Spot, id: string, key: string): Spot {
	const first = armOf(find(f, id)!.step, key)?.steps[0];
	return first ? { at: first.id, turns: spot.turns, jumps: spot.jumps } : { at: id, back: true, turns: spot.turns, jumps: spot.jumps };
}
/** Round again: the next time, into the arm. */
export const round = (f: Flow, spot: Spot, id: string, key: string, n: number): Spot => into(f, { ...spot, turns: { ...spot.turns, [id]: n } }, id, key);

/**
 * Up to an earlier step and on from there. The loops between the two start new.
 * @param from The “Go back” step.
 * @param to The step to go to: above it, in its own list or one around it.
 * @returns null when the step isn't there to go to.
 */
export function jump(f: Flow, spot: Spot, from: string, to: string): Spot | null {
	const a = find(f, from), b = find(f, to);
	if (!a || !b) return null;
	const own = [{ list: a.list, i: a.i }, ...a.around.map((x) => ({ list: x.list, i: x.i }))].find((x) => x.list === b.list);
	if (!own || b.i >= own.i) return null;
	const stay = new Set(b.around.map((x) => x.step.id));
	return { at: to, turns: Object.fromEntries(Object.entries(spot.turns).filter(([k]) => stay.has(k))), jumps: { ...spot.jumps, [from]: (spot.jumps[from] ?? 0) + 1 } };
}

/**
 * A step failed: the nearest “Try” it stands in (in its “Try this” arm) takes over.
 * @returns The Try's id and where the run goes on; null when there is none, and the run ends.
 */
export function caught(f: Flow, spot: Spot, id: string): { by: string; spot: Spot } | null {
	const around = find(f, id)?.around ?? [];
	for (let i = around.length - 1; i >= 0; i--) {
		const { step, arm } = around[i];
		if (step.kind !== 'try' || arm.key !== 'do') continue;
		const outside = new Set(around.slice(0, i).map((x) => x.step.id));
		return { by: step.id, spot: into(f, { ...spot, turns: Object.fromEntries(Object.entries(spot.turns).filter(([k]) => outside.has(k))) }, step.id, 'failed') };
	}
	return null;
}
