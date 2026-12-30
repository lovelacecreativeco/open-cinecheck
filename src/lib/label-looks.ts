// Ready-made looks for a label: pick one, switch its parts on and off, and it is laid out for any size of label. The
// same steps make the picture on the page, a design that is saved and the one that is printed.
import { DEFAULT_FONT } from './label-fonts.ts';
import { clamp, cleanTemplate, ITEMS_DEFAULTS, MIN_QR_IN, MIN_STRIPES, type El, type Part, type Size, type Template, type TextEl } from './label-template.ts';
import { round3 } from './label-grid.ts';

/** The looks, in the order they are offered. */
export const LOOKS = {
	classic: { name: 'Classic', about: 'The code to scan on one side, the words on the other.' },
	large: { name: 'Large code', about: 'As big a code to scan as fits. For a label read from a cart or a shelf.' },
	name: { name: 'Name first', about: 'What it is, in the largest letters. The code to scan is small.' },
	code: { name: 'Code only', about: 'The code to scan and its letters. For batteries, cables and other small gear.' },
	case: { name: 'Case', about: 'A kit’s name and a list of what is in it. For the lid of a case.' },
	stripes: { name: 'Stripes', about: 'A striped barcode, for older hand scanners.' }
} as const;
/** One of the looks. */
export type LookId = keyof typeof LOOKS;
/** Is this a look? */
export const isLook = (v: unknown): v is LookId => typeof v === 'string' && Object.hasOwn(LOOKS, v);

/** What can be switched on and off, with what the page calls it. */
export const SWITCHES = {
	logo: 'Your logo', name: 'Its name', code: 'Its code in letters', serial: 'Its serial number', kit: 'The kit it lives in', program: 'Your program’s name',
	qr: 'A QR code beside the stripes'
} as const;
/** One of the switches. */
export type Switch = keyof typeof SWITCHES;
/** Where the words stand next to the code to scan. */
export const PLACES = { auto: 'Best fit', right: 'Right of the code', left: 'Left of the code', under: 'Under the code' } as const;
/** One of the places. */
export type Place = keyof typeof PLACES;
/** How big the code to scan is. */
export const CODE_SIZES = { small: 'Small', medium: 'Medium', large: 'Large' } as const;
/** One of the sizes. */
export type CodeSize = keyof typeof CODE_SIZES;

/** A look with its switches: all that is needed to lay a label out again. */
export interface LookChoice {
	look: LookId;
	on: Record<Switch, boolean>;
	words: Place;
	size: CodeSize;
	/** Things were moved by hand since: the switches still work, the place and the size start the layout over. */
	hand?: boolean;
}

const START: Record<LookId, { on: Switch[]; size: CodeSize }> = {
	classic: { on: ['name', 'code', 'serial', 'kit', 'program'], size: 'medium' },
	large: { on: ['name', 'code'], size: 'large' },
	name: { on: ['name', 'code', 'serial'], size: 'small' },
	code: { on: ['code'], size: 'large' },
	case: { on: ['name', 'code', 'program'], size: 'medium' },
	stripes: { on: ['name', 'code', 'qr'], size: 'medium' }
};
/** The switches that mean something for a look: only stripes can have a QR code beside them. */
export const switchesOf = (look: LookId): Switch[] => (Object.keys(SWITCHES) as Switch[]).filter((k) => (k !== 'qr' || look === 'stripes') && (k !== 'kit' || look !== 'case'));
/** A look as it is before anybody changes a switch. */
export const startOf = (look: LookId): LookChoice => ({
	look, on: Object.fromEntries((Object.keys(SWITCHES) as Switch[]).map((k) => [k, START[look].on.includes(k)])) as Record<Switch, boolean>, words: 'auto', size: START[look].size
});
/** Reads a stored or posted choice. Null when it names no look. */
export function cleanChoice(raw: unknown): LookChoice | null {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LookChoice>;
	if (!isLook(r.look)) return null;
	const start = startOf(r.look), on = (r.on && typeof r.on === 'object' ? r.on : {}) as Record<string, unknown>;
	for (const k of Object.keys(start.on) as Switch[]) if (typeof on[k] === 'boolean') start.on[k] = on[k] as boolean;
	return {
		...start, words: typeof r.words === 'string' && Object.hasOwn(PLACES, r.words) ? r.words : 'auto',
		size: typeof r.size === 'string' && Object.hasOwn(CODE_SIZES, r.size) ? r.size : start.size, ...(r.hand === true ? { hand: true } : {})
	};
}

interface Box { x: number; y: number; w: number; h: number }
/** A line of words: `share` is how tall it wants to be beside the others, `rank` who goes first when there is no room (the highest). */
interface Line { part: Part; text: string; share: number; rank: number; weight: number; wrap?: boolean; most: number }
/** The least a line can be and still be read: about 5 points. */
const LEAST = 0.08;
const LINE_PT = 72 / 1.16;

const LINES: Record<Exclude<Switch, 'logo' | 'qr'>, Omit<Line, 'share'> & { share: Partial<Record<LookId, number>> & { any: number } }> = {
	program: { part: 'program', text: '{{program}}', share: { any: 0.8 }, rank: 5, weight: 600, most: 0.22 },
	name: { part: 'name', text: '{{name}}', share: { any: 2, name: 4, large: 1.6, case: 2, stripes: 1.6 }, rank: 2, weight: 700, wrap: true, most: 0.9 },
	code: { part: 'code', text: '{{code}}', share: { any: 1.6, name: 1.2, code: 2, case: 1.2 }, rank: 1, weight: 900, most: 0.42 },
	kit: { part: 'kit', text: 'in {{kit}}', share: { any: 0.9 }, rank: 4, weight: 400, most: 0.2 },
	serial: { part: 'serial', text: 'S/N {{serial}}', share: { any: 0.9 }, rank: 3, weight: 600, most: 0.2 }
};
/** The order the lines stand in, top to bottom. */
const ORDER: Record<LookId, Array<keyof typeof LINES>> = {
	classic: ['code', 'name', 'kit', 'serial', 'program'], large: ['code', 'name', 'kit', 'serial', 'program'], name: ['name', 'code', 'serial', 'kit', 'program'],
	code: ['code', 'name', 'serial', 'kit', 'program'], case: ['program', 'name', 'code', 'serial'], stripes: ['program', 'name', 'serial', 'kit']
};

/** Lines of words stacked in a box, the least needed ones left out until the rest can be read. */
function stack(box: Box, lines: Line[], align: TextEl['align'], big = 1): { els: El[]; left: Part[] } {
	const keep = [...lines], left: Part[] = [];
	const total = () => keep.reduce((n, l) => n + l.share, 0);
	const smallest = () => Math.min(...keep.map((l) => l.share));
	while (keep.length && (box.w < 0.2 || (box.h * smallest()) / total() < LEAST)) {
		if (keep.length === 1 && box.w >= 0.2 && box.h >= LEAST * 0.8) break;
		const go = keep.reduce((a, b) => (b.rank > a.rank ? b : a));
		keep.splice(keep.indexOf(go), 1);
		left.push(go.part);
	}
	const heights = keep.map((l) => Math.min(l.most * big, (box.h * l.share) / total()));
	let y = box.y + (box.h - heights.reduce((a, b) => a + b, 0)) / 2;
	const els = keep.map((l, i): El => {
		const h = heights[i], el: TextEl = {
			type: 'text', part: l.part, x: round3(box.x), y: round3(y), w: round3(box.w), h: round3(h), text: l.text, size: Math.floor(10 * clamp(Math.min(h * LINE_PT * (l.wrap && l.share < 4 ? 0.75 : 1), (l.wrap ? 15 : 20) * big), 4, 96)) / 10,
			font: DEFAULT_FONT, weight: l.weight, align, rot: 0, fit: l.wrap && h > 0.16 ? 'wrap' : 'shrink'
		};
		y += h;
		return el;
	});
	return { els, left };
}

const SHARE: Record<CodeSize, number> = { small: 0.55, medium: 0.84, large: 1 };

/** The QR code, and the room that is left for words. */
function codeAndRoom(size: Size, area: Box, choice: LookChoice, pad: number, words: boolean): { qr: El; room: Box; under: boolean } {
	const tall = area.h >= area.w * 1.2, side = Math.min(area.w, area.h);
	const place = choice.words === 'auto' ? (tall ? 'under' : 'right') : choice.words;
	const under = place === 'under', gap = Math.max(pad, 0.04);
	// Words need some room of their own, unless there are none: the code gives way, never under what scans.
	const most = !words ? side : under ? Math.min(area.w, area.h - 0.2 - gap) : Math.min(area.h, area.w - 0.3 - gap);
	const q = round3(clamp(Math.min(side * SHARE[choice.size] * (under && choice.size !== 'large' ? 0.8 : 1), most), Math.min(MIN_QR_IN, size.w, size.h), side));
	if (!words) return { qr: { type: 'qr', part: 'qr', x: round3(area.x + (area.w - q) / 2), y: round3(area.y + (area.h - q) / 2), size: q }, room: { ...area, w: 0 }, under };
	if (under) return {
		qr: { type: 'qr', part: 'qr', x: round3(area.x + (area.w - q) / 2), y: round3(area.y), size: q }, under,
		room: { x: area.x, y: area.y + q + gap, w: area.w, h: Math.max(0, area.h - q - gap) }
	};
	const x = place === 'left' ? area.x + area.w - q : area.x;
	return {
		qr: { type: 'qr', part: 'qr', x: round3(x), y: round3(area.y + (area.h - q) / 2), size: q }, under,
		room: { x: place === 'left' ? area.x : area.x + q + gap, y: area.y, w: Math.max(0, area.w - q - gap), h: area.h }
	};
}

/**
 * Lays a look out on a label of any size.
 * @param size The label.
 * @param choice The look, its switches, and where the words go.
 * @returns The design, and the parts that were switched on and have no room on a label this small.
 */
export function buildLook(size: Size, choice: LookChoice): { template: Template; left: Part[] } {
	const pad = round3(clamp(Math.min(size.w, size.h) * 0.07, 0.03, 0.12)), big = clamp(Math.sqrt(size.w * size.h) / 1.6, 1, 2.6), els: El[] = [], left: Part[] = [];
	let area: Box = { x: pad, y: pad, w: size.w - 2 * pad, h: size.h - 2 * pad };
	const on = (k: Switch) => choice.on[k] && switchesOf(choice.look).includes(k);
	const lines = ORDER[choice.look].filter((k) => on(k)).map((k): Line => ({ ...LINES[k], share: LINES[k].share[choice.look] ?? LINES[k].share.any }));

	if (choice.look === 'case' && area.w >= 0.9 && area.h >= 0.6) {
		caseLid(area, choice, lines, { pad, big }, els, left, on('logo'));
	} else if (choice.look === 'stripes' && area.w >= MIN_STRIPES.w && area.h >= MIN_STRIPES.h) {
		const letters = on('code') ? Math.min(0.2 * big, area.h * 0.2) : 0, high = round3(clamp(area.h * { small: 0.3, medium: 0.42, large: 0.6 }[choice.size], MIN_STRIPES.h, 1.2));
		// The white the stripes need on both sides is in their box, so it may run to the label's edge.
		els.push({ type: 'stripes', part: 'stripes', x: 0, y: round3(size.h - pad - letters - high), w: size.w, h: high, rot: 0, bar: 0 });
		if (letters) els.push(...stack({ x: area.x, y: size.h - pad - letters, w: area.w, h: letters }, [{ ...LINES.code, share: 1 }], 'center', big).els);
		area = { ...area, h: area.h - letters - high - pad * 0.6 };
		if (on('qr')) {
			const q = Math.min(area.h, 0.6, area.w * 0.4);
			if (q >= 0.3) {
				els.push({ type: 'qr', part: 'qr', x: round3(area.x), y: round3(area.y + (area.h - q) / 2), size: round3(q) });
				area = { ...area, x: area.x + q + pad, w: area.w - q - pad };
			} else left.push('qr');
		}
		if (on('logo')) area = withLogo(area, els, left, pad);
		const words = stack(area, lines, 'center', big);
		els.push(...words.els);
		left.push(...words.left);
	} else {
		if (choice.look === 'stripes') left.push('stripes');
		if (choice.look === 'case') left.push('contents');
		const { qr, room, under } = codeAndRoom(size, area, choice, pad, lines.length > 0 || on('logo'));
		const words = stack(on('logo') ? withLogo(room, els, left, pad) : room, lines, under ? 'center' : 'left', big);
		// No room for a single word: the code takes the whole label, so it scans the better.
		els.push(words.els.length || els.length ? qr : codeAndRoom(size, area, { ...choice, size: 'large' }, pad, false).qr, ...words.els);
		left.push(...words.left);
	}
	return { template: { ...cleanTemplate({ elements: els }, size), from: { ...choice, on: { ...choice.on }, hand: undefined } }, left: [...new Set(left)] };
}

/** The lid of a case: the kit's name across the top, the code to scan under it, and what is inside in the room that is left. */
function caseLid(area: Box, choice: LookChoice, lines: Line[], m: { pad: number; big: number }, els: El[], left: Part[], logo: boolean) {
	const of = (...parts: Part[]) => lines.filter((l) => parts.includes(l.part)), wide = area.w > area.h * 1.2;
	const head = of('name').length ? area.h * (wide ? 0.24 : 0.15) : 0;
	if (head) els.push(...stack({ ...area, h: head }, of('name'), 'left', m.big).els);
	const under: Box = { ...area, y: area.y + head + (head ? m.pad * 0.5 : 0), h: area.h - head - (head ? m.pad * 0.5 : 0) };
	const q = round3(clamp((wide ? Math.min(under.h * 0.78, area.w * 0.36) : Math.min(under.h * 0.4, area.w * 0.45)) * { small: 0.75, medium: 0.9, large: 1 }[choice.size], 0.3, 4));
	els.push({ type: 'qr', part: 'qr', x: round3(under.x), y: round3(under.y), size: q });
	const beside: Box = wide ? { x: under.x, y: under.y + q, w: q, h: under.h - q } : { x: under.x + q + m.pad, y: under.y, w: under.w - q - m.pad, h: q };
	const words = stack(logo ? withLogo(beside, els, left, m.pad) : beside, of('code', 'serial', 'program'), wide ? 'center' : 'left', m.big);
	els.push(...words.els);
	left.push(...words.left);
	const box: Box = wide ? { x: under.x + q + m.pad, y: under.y, w: under.w - q - m.pad, h: under.h } : { x: under.x, y: under.y + q + m.pad, w: under.w, h: under.h - q - m.pad };
	if (box.w < 0.4 || box.h < 0.2) { left.push('contents'); return; }
	els.push({
		type: 'items', part: 'contents', x: round3(box.x), y: round3(box.y), w: round3(box.w), h: round3(box.h), size: round3(clamp(box.h * 6, 5, 10)),
		font: DEFAULT_FONT, weight: 400, codeWeight: 700, indent: ITEMS_DEFAULTS.indent, spacing: ITEMS_DEFAULTS.spacing, fit: 'shrink'
	});
}

/** Puts the logo at the top of the words, when they still have enough room under it. */
function withLogo(room: Box, els: El[], left: Part[], pad: number): Box {
	const h = Math.min(room.h * 0.28, 0.5);
	if (h < 0.12 || room.w < 0.2) {
		left.push('logo');
		return room;
	}
	els.push({ type: 'image', part: 'logo', x: round3(room.x), y: round3(room.y), w: round3(room.w), h: round3(h) });
	return { ...room, y: room.y + h + pad * 0.4, h: room.h - h - pad * 0.4 };
}

/**
 * Turns one part of a design on or off. A look as it came is laid out again; one that was moved by hand keeps
 * everything where it is, and only that part goes or comes back.
 */
export function switchPart(t: Template, size: Size, part: Switch, on: boolean): Template {
	if (!t.from) return t;
	const from: LookChoice = { ...t.from, on: { ...t.from.on, [part]: on } }, fresh = buildLook(size, from).template;
	if (!t.from.hand) return fresh;
	const rest = t.elements.filter((e) => e.part !== part);
	return { elements: on ? [...rest, ...fresh.elements.filter((e) => e.part === part)] : rest, from };
}

/** The looks that make sense on a label of this size for this kind of gear, best first. */
export function looksFor(size: Size, kind: 'any' | 'item' | 'kit' | 'counted' | 'blank'): LookId[] {
	const small = size.w * size.h < 1, all: LookId[] = kind === 'kit' ? ['case', 'classic', 'name', 'large', 'code', 'stripes'] : small ? ['code', 'large', 'classic', 'name', 'stripes'] : ['classic', 'large', 'name', 'code', 'stripes'];
	// A blank label is on nothing yet: it has no name to put first, and nothing in it.
	return all.filter((l) => (kind !== 'blank' || (l !== 'name' && l !== 'case')) && (l !== 'stripes' || (size.w >= 1 && size.h >= 0.4)) && (l !== 'case' || (size.w >= 1 && size.h >= 0.7)));
}
/** What a part is called when it has no room. */
export const PART_WORD: Record<Part, string> = {
	qr: 'the QR code', stripes: 'the stripes', name: 'its name', code: 'its code in letters', serial: 'its serial number', kit: 'its kit', program: 'your program’s name', logo: 'your logo', contents: 'what is in the kit'
};

/**
 * A design with other switches, places or sizes chosen. A different look, place or size lays the label out again; a
 * switch alone leaves what was moved by hand where it is.
 * @param t The design as it is.
 * @param size The label.
 * @param choice What is chosen now.
 */
export function applyChoice(t: Template, size: Size, choice: LookChoice): Template {
	const was = t.from;
	if (!was?.hand || was.look !== choice.look || was.words !== choice.words || was.size !== choice.size) return buildLook(size, { ...choice, hand: undefined }).template;
	return switchesOf(choice.look).reduce((now, k) => (now.from!.on[k] === choice.on[k] ? now : switchPart(now, size, k, choice.on[k])), t);
}
