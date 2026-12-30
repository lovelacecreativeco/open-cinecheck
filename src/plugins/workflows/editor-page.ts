// What the editor's page is given (editor.ts makes it), and the addresses its links and forms go to.
import type { Drawn } from './draw.ts';
import type { BoxView, CondView } from './editor.ts';

/** One step as its panel shows it. */
export type StepView = {
	id: string; kind: string; title: string; label: string; does: string; badge: string; icon: string; name: string; note: string;
	undoes: boolean; gone: boolean; boxes: BoxView[]; cases: CondView[]; ask: string; more: boolean; up: boolean; down: boolean;
	places: Array<{ value: string; label: string }>; inside: number; bad: string[]
};
/** What starts the workflow, as its panel shows it. */
export type TriggerView = { kind: string; label: string; does: string; icon: string; boxes: BoxView[]; only: CondView; address?: string; secret?: boolean };
/** The workflow itself: how it stands and what may be done with it. */
export type EditorView = {
	id: number; name: string; about: string; status: string; tell: string; pausedWhy: string; changed: boolean; rev: number; may: boolean;
	mail: boolean; live: { number: number; at: string; by: string } | null; star: boolean;
	bad: Array<{ id: string; title: string; why: string[] }>; heed: Array<{ id: string; title: string; why: string }>; panel: string;
	undo: string | null; redo: string | null; empty: boolean; drawing: Drawn; next: string; clock: boolean; press: string; ways: Array<{ key: string; label: string }>;
	compare: Array<{ key: string; label: string; bare?: true }>
};

/** Links and forms of the workflow with this number. */
export const addresses = (id: number) => {
	const link = (more: Record<string, string> = {}) => `?${new URLSearchParams({ id: String(id), ...more })}`;
	return {
		link,
		/** Beside the drawing. On a phone, where the panel stands in the drawing's place, the page lands on it. */
		open: (more: Record<string, string>) => `${link(more)}#beside`,
		/** Where a form posts, so the page it comes back to is this one. */
		post: (name: string, more: Record<string, string> = {}) => `?/${name}&${new URLSearchParams({ id: String(id), ...more })}`
	};
};
