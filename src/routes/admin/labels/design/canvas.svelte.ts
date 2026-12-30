// The label being drawn: what is on it, what is picked, and every way to move it (the pointer, the arrow keys, the
// buttons), with what can be undone. The page draws it; the server checks it again when it is saved.
import { cleanRot, cleanTemplate, elBox, MIN_QR_IN, MIN_STRIPES, turn, clamp, ROT_STEP, type El, type Size, type Template } from '$lib/label-template';
import { applyChoice, type LookChoice } from '$lib/label-looks';
import { round3 as r3 } from '$lib/label-grid';

/** An upright box in inches. */
export interface Box { x: number; y: number; w: number; h: number }
/** Where to line things up. */
export type Edge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
type Drag = { mode: 'move' | 'size' | 'around'; i: number; px: number; py: number; box: Box; from: Array<{ i: number; x: number; y: number }>; moved: boolean; toggle: boolean };

/** The box of a part before it is turned: what its outline and its handle are drawn from. */
export const flat = (e: El): Box => (e.type === 'qr' ? { x: e.x, y: e.y, w: e.size, h: e.size } : { x: e.x, y: e.y, w: e.w, h: e.h });
/** The middle of a part. */
export const mid = (e: El) => { const b = flat(e); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
/** How far a text is turned. Everything else is upright. */
export const rotOf = (e: El) => (e.type === 'text' ? e.rot : 0);
const around = (boxes: Box[]): Box => {
	const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
	return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** One label on the page, and what can be done to it. */
export class Canvas {
	els = $state<El[]>([]);
	/** The look and switches it was made with, when it was made with one. */
	from = $state<LookChoice | undefined>();
	/** What is picked, the last one picked at the end. */
	picked = $state<number[]>([]);
	dirty = $state(false);
	/** Every press adds to what is picked, for a finger that has no Shift key. */
	several = $state(false);
	snap = $state(1 / 32);
	zoom = $state(100);
	guides = $state<{ x: number | null; y: number | null }>({ x: null, y: null });
	/** The rectangle being drawn around things to pick them. */
	marquee = $state<Box | null>(null);
	private hist = $state<string[]>([]);
	private at = $state(0);
	private drag: Drag | null = null;
	private readonly stock: () => Size;

	constructor(stock: () => Size, start: Template, dirty = false) {
		this.stock = stock;
		this.els = structuredClone(start.elements);
		this.from = start.from && structuredClone(start.from);
		this.hist = [this.text()];
		this.dirty = dirty;
	}

	/** The one whose settings show: the last picked, when only one is. */
	get sel() { return this.picked.length === 1 ? this.picked[0] : -1; }
	get cur(): El | undefined { return this.els[this.sel]; }
	get canUndo() { return this.at > 0; }
	get canRedo() { return this.at < this.hist.length - 1; }
	/** The design as it is saved and printed. */
	get template(): Template { return { elements: $state.snapshot(this.els) as El[], ...(this.from ? { from: $state.snapshot(this.from) as LookChoice } : {}) }; }
	private text() { return JSON.stringify(this.template); }

	/** Ends a change: it can be undone, and is not saved yet. */
	private keep() {
		const now = this.text();
		if (now === this.hist[this.at]) return;
		this.hist = [...this.hist.slice(0, this.at + 1), now].slice(-100);
		this.at = this.hist.length - 1;
		this.dirty = true;
	}
	/** Ends a change made by hand: from here on the look's place and size would start the layout over. */
	commit() {
		if (this.from && !this.from.hand && this.text() !== this.hist[this.at]) this.from.hand = true;
		this.keep();
	}
	step(by: number) {
		const to = this.at + by;
		if (to < 0 || to >= this.hist.length) return;
		this.at = to;
		const t = JSON.parse(this.hist[to]) as Template;
		this.els = t.elements;
		this.from = t.from;
		this.picked = this.picked.filter((i) => i < this.els.length);
		this.dirty = true;
	}
	/** Another look, or other switches of this one. */
	choose(choice: LookChoice) {
		const t = applyChoice(this.template, this.stock(), choice);
		this.els = t.elements;
		this.from = t.from;
		this.picked = [];
		this.keep();
	}
	/** Another design in place of this one. */
	use(t: Template) {
		this.els = structuredClone(t.elements);
		this.from = t.from && structuredClone(t.from);
		this.picked = [];
		this.keep();
	}
	/** Puts everything back on the label, as the server will when it is saved. */
	tidy() {
		this.els = cleanTemplate({ elements: $state.snapshot(this.els) }, this.stock()).elements;
		this.picked = this.picked.filter((i) => i < this.els.length);
		this.commit();
	}

	pick(i: number, more = false) {
		this.picked = !more ? [i] : this.picked.includes(i) ? this.picked.filter((x) => x !== i) : [...this.picked, i];
	}

	/** Snaps one edge position: to the label's edges and middle and other parts' edges first, then to the grid. */
	private snapTo(v: number, size: number, axis: 'x' | 'y', skip: readonly number[], edgesOnly = false): { v: number; guide: number | null } {
		const max = axis === 'x' ? this.stock().w : this.stock().h, near = 6 / this.zoom, lines = [0, max / 2, max];
		this.els.forEach((e, i) => {
			if (skip.includes(i)) return;
			const b = elBox(e);
			lines.push(axis === 'x' ? b.x : b.y, axis === 'x' ? b.x + b.w : b.y + b.h);
		});
		let best: { d: number; v: number; g: number } | null = null;
		for (const l of lines)
			for (const off of edgesOnly ? [0] : [0, size / 2, size]) {
				const d = Math.abs(v + off - l);
				if (d < near && (!best || d < best.d)) best = { d, v: l - off, g: l };
			}
		if (best) return { v: best.v, guide: best.g };
		return { v: this.snap ? Math.round(v / this.snap) * this.snap : v, guide: null };
	}
	/** Moves these so the room they take up together starts at x, y (kept on the label). */
	private place(which: readonly number[], x: number, y: number) {
		const s = this.stock(), b = around(which.map((i) => elBox(this.els[i])));
		const dx = (b.w >= s.w ? (s.w - b.w) / 2 : clamp(x, 0, s.w - b.w)) - b.x, dy = (b.h >= s.h ? (s.h - b.h) / 2 : clamp(y, 0, s.h - b.h)) - b.y;
		for (const i of which) {
			this.els[i].x = r3(this.els[i].x + dx);
			this.els[i].y = r3(this.els[i].y + dy);
		}
		this.dirty = true;
	}
	/** Resizes one. Turned text grows along its own length and thickness, and its top left corner stays put. */
	private size(i: number, w: number, h: number) {
		const e = this.els[i], s = this.stock();
		if (e.type === 'qr') e.size = r3(clamp(Math.max(w, h), MIN_QR_IN, Math.min(s.w - e.x, s.h - e.y)));
		else if (e.type === 'text' && e.rot) {
			const long = Math.max(s.w, s.h), nw = clamp(w, 0.05, long), nh = clamp(h, 0.05, long), c = mid(e);
			// The middle moves half of what was added, along the turned box's own directions.
			const [mx, my] = turn(c.x + (nw - e.w) / 2, c.y + (nh - e.h) / 2, c.x, c.y, e.rot);
			e.w = r3(nw);
			e.h = r3(nh);
			e.x = r3(mx - nw / 2);
			e.y = r3(my - nh / 2);
		} else {
			const least = e.type === 'box' ? [0.01, 0.01] : e.type === 'stripes' ? (e.rot ? [MIN_STRIPES.h, MIN_STRIPES.w] : [MIN_STRIPES.w, MIN_STRIPES.h]) : [0.05, 0.05];
			e.w = r3(clamp(w, least[0], s.w - e.x));
			e.h = r3(clamp(h, least[1], s.h - e.y));
		}
		this.dirty = true;
	}
	turnBy(i: number, by: number) {
		const e = this.els[i];
		if (e?.type !== 'text') return;
		e.rot = cleanRot(e.rot + by);
		this.tidy();
	}

	// ── The pointer ──
	down(e: PointerEvent, i: number, mode: 'move' | 'size') {
		if (e.button !== 0) return;
		const more = this.several || e.shiftKey || e.ctrlKey || e.metaKey, was = this.picked.includes(i);
		if (mode === 'move' && !was) this.pick(i, more);
		const which = mode === 'size' ? [i] : this.picked;
		this.drag = {
			mode, i, px: e.clientX, py: e.clientY, box: mode === 'size' ? flat(this.els[i]) : around(which.map((k) => elBox(this.els[k]))),
			from: which.map((k) => ({ i: k, x: this.els[k].x, y: this.els[k].y })), moved: false, toggle: was && mode === 'move' ? more : false
		};
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		e.preventDefault();
		(e.currentTarget as SVGElement).focus?.();
	}
	/** A press beside everything: a rectangle around what to pick. */
	downOutside(e: PointerEvent, x: number, y: number) {
		if (e.button !== 0 || e.pointerType === 'touch') { this.picked = []; return; }
		if (!e.shiftKey) this.picked = [];
		this.drag = { mode: 'around', i: -1, px: e.clientX, py: e.clientY, box: { x, y, w: 0, h: 0 }, from: [], moved: false, toggle: false };
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
	}
	move(e: PointerEvent) {
		const d = this.drag;
		if (!d) return;
		if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 3) return;
		d.moved = true;
		const dx = (e.clientX - d.px) / this.zoom, dy = (e.clientY - d.py) / this.zoom;
		if (d.mode === 'around') this.marquee = { x: Math.min(d.box.x, d.box.x + dx), y: Math.min(d.box.y, d.box.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
		else if (d.mode === 'move') {
			const which = d.from.map((f) => f.i), sx = this.snapTo(d.box.x + dx, d.box.w, 'x', which), sy = this.snapTo(d.box.y + dy, d.box.h, 'y', which);
			this.place(which, sx.v, sy.v);
			this.guides = { x: sx.guide, y: sy.guide };
		} else if (rotOf(this.els[d.i])) {
			// Turned: the drag is read along the box's own length and thickness, and lands on grid-sized steps.
			const [lx, ly] = turn(dx, dy, 0, 0, -rotOf(this.els[d.i])), g = (v: number) => (this.snap ? Math.round(v / this.snap) * this.snap : v);
			this.size(d.i, g(d.box.w + lx), g(d.box.h + ly));
		} else {
			const sx = this.snapTo(d.box.x + d.box.w + dx, 0, 'x', [d.i], true), sy = this.snapTo(d.box.y + d.box.h + dy, 0, 'y', [d.i], true);
			this.size(d.i, sx.v - d.box.x, sy.v - d.box.y);
			this.guides = { x: sx.guide, y: sy.guide };
		}
	}
	up() {
		const d = this.drag;
		if (d?.mode === 'around' && this.marquee) {
			const m = this.marquee, inside = this.els.map((e, i) => ({ i, b: elBox(e) })).filter(({ b }) => b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y).map(({ i }) => i);
			this.picked = [...new Set([...this.picked, ...inside])];
		} else if (d?.moved) this.commit();
		else if (d?.toggle) this.pick(d.i, true);
		this.drag = null;
		this.marquee = null;
		this.guides = { x: null, y: null };
	}

	// ── The keyboard ──
	/** A key pressed on part `i`. True when it was one of ours. */
	key(e: KeyboardEvent, i: number): boolean {
		const step = this.snap || 1 / 64;
		const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
		if (d) {
			if (!this.picked.includes(i)) this.pick(i);
			const all = this.picked, b = around(all.map((k) => elBox(this.els[k]))), f = flat(this.els[i]);
			// One step lands on the next grid line that way, so a thing that's off the grid gets back on it.
			const next = (v: number, dir: number) => (dir > 0 ? Math.floor(v / step + 1e-6) + 1 : dir < 0 ? Math.ceil(v / step - 1e-6) - 1 : v / step) * step;
			if (!e.shiftKey) this.place(all, next(b.x, d[0]), next(b.y, d[1]));
			else if (rotOf(this.els[i])) this.size(i, f.w + d[0] * step, f.h + d[1] * step);
			else this.size(i, next(f.x + f.w, d[0]) - f.x, next(f.y + f.h, d[1]) - f.y);
			this.commit();
		} else if (e.key === '[' || e.key === ']') this.turnBy(i, e.key === '[' ? ROT_STEP : -ROT_STEP);
		else if (e.key === 'Delete' || e.key === 'Backspace') this.remove(this.picked.includes(i) ? this.picked : [i]);
		else if (e.key === ' ') this.pick(i, e.shiftKey || e.ctrlKey);
		else if (e.key === 'Escape') this.picked = [];
		else return false;
		e.preventDefault();
		return true;
	}
	/** Undo, redo, duplicate and pick everything, from anywhere on the page but a text box. */
	hotkeys(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null, k = e.key.toLowerCase();
		if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
		// Delete works right after a button such as Duplicate too, not only with the thing itself in focus.
		if ((k === 'delete' || k === 'backspace') && this.picked.length && !e.defaultPrevented) { e.preventDefault(); this.remove(this.picked); return; }
		if (!(e.ctrlKey || e.metaKey) || !['z', 'y', 'd', 'a'].includes(k)) return;
		e.preventDefault();
		if (k === 'd') this.duplicate();
		else if (k === 'a') this.picked = this.els.map((_, i) => i);
		else this.step(k === 'y' || e.shiftKey ? 1 : -1);
	}

	// ── What is on it ──
	add(e: El) {
		this.els.push(e);
		this.tidy();
		this.picked = [this.els.length - 1];
	}
	/** Copies of what is picked, a little lower and to the right. A label has one list of what is in the kit, so that isn't copied. */
	duplicate() {
		const copies = this.picked.map((i) => $state.snapshot(this.els[i]) as El).filter((e) => e.type !== 'items').map((e) => ({ ...e, x: r3(e.x + 0.06), y: r3(e.y + 0.06), part: undefined }));
		if (!copies.length) return;
		const first = this.els.length;
		this.els.push(...copies);
		this.tidy();
		this.picked = this.els.map((_, i) => i).filter((i) => i >= first);
	}
	remove(which: readonly number[]) {
		const gone = new Set(which);
		this.els = this.els.filter((_, i) => !gone.has(i));
		this.picked = [];
		this.commit();
	}
	/** Moves a part to another place in the list: later ones print over earlier ones. `more`: the row is still being dragged. */
	order(from: number, to: number, more = false) {
		if (from === to || to < 0 || to >= this.els.length) return;
		const [e] = this.els.splice(from, 1);
		this.els.splice(to, 0, e);
		this.picked = [to];
		if (!more) this.commit();
	}

	/** Lines up what is picked: one thing with the label, several with each other. */
	align(edge: Edge) {
		const s = this.stock(), all = this.picked, b = all.length > 1 ? around(all.map((i) => elBox(this.els[i]))) : { x: 0, y: 0, w: s.w, h: s.h };
		for (const i of all) {
			const o = elBox(this.els[i]);
			const x = edge === 'left' ? b.x : edge === 'center' ? b.x + (b.w - o.w) / 2 : edge === 'right' ? b.x + b.w - o.w : o.x;
			const y = edge === 'top' ? b.y : edge === 'middle' ? b.y + (b.h - o.h) / 2 : edge === 'bottom' ? b.y + b.h - o.h : o.y;
			this.place([i], x, y);
		}
		this.commit();
	}
	/** Spreads three or more with the same room between them. */
	spread(axis: 'x' | 'y') {
		const len = axis === 'x' ? 'w' : 'h', all = this.picked.map((i) => ({ i, b: elBox(this.els[i]) })).sort((p, q) => p.b[axis] - q.b[axis]);
		if (all.length < 3) return;
		const whole = around(all.map((a) => a.b)), gap = (whole[len] - all.reduce((n, a) => n + a.b[len], 0)) / (all.length - 1);
		let at = whole[axis];
		for (const a of all) {
			this.place([a.i], axis === 'x' ? at : a.b.x, axis === 'y' ? at : a.b.y);
			at += a.b[len] + gap;
		}
		this.commit();
	}
	/** Makes everything that is picked as wide, or as high, as the one picked last. */
	same(what: 'w' | 'h') {
		const as = flat(this.els[this.picked[this.picked.length - 1]]);
		for (const i of this.picked) { const f = flat(this.els[i]); this.size(i, what === 'w' ? as.w : f.w, what === 'h' ? as.h : f.h); }
		this.commit();
	}
}
