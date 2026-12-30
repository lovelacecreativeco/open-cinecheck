// Which design each label gets, what doesn't fit on it, and the file to print. Everything that prints labels goes through
// here (the Labels page, plugins, the API, workflows), so all of them print the same and say the same about what is lost.
import { nearestWeight, type FontKey } from '../label-fonts.ts';
import { piecesIn, fieldValue, type LabelField } from '../label-fields.ts';
import { labelLayout, perPage, type LabelStock } from '../label-grid.ts';
import type { LabelKind } from '../label-kinds.ts';
import { buildLook, isLook, looksFor, startOf, type LookId, type Switch } from '../label-looks.ts';
import { stripesWide } from '../label-stripes.ts';
import { layout, MIN_TEXT_PT, trimIn, type El, type Fit, type KitLine, type LabelData, type Part, type Size, type Template } from '../label-template.ts';
import type { Store } from './db.ts';
import { dataFor, designPdf, kitContents } from './label-design.ts';
import { designById, designsFor } from './label-designs.ts';
import { labelFaces, type Faces } from './label-faces.ts';
import type { FormatChoice } from './label-formats.ts';
import { BUILT_IN_GRIDS, gridOf, sizeOf } from './label-grids.ts';
import { fillPieces, labelFields } from './label-pieces.ts';
import { readSettings } from './settings.ts';
import { builtInFaces, builtInLayout, labelsPdf, type Label, type LabelFormat } from './labels.ts';

/** What to print with: each kind's own default (`usual`), a saved design, a ready-made look, or a drawing used once. `fit` makes the letters smaller or narrower where something would be cut. */
export interface PrintChoice { design: 'usual' | { id: number } | { look: LookId } | { template: Template }; fit: boolean }
/** Reads a choice as addresses and forms carry it: nothing or `usual`, a design's number, or `look:classic`; `.fit` at the end makes things fit. Null for anything else. */
export function readChoice(v: string | null | undefined): PrintChoice | null {
	const m = /^(usual|\d{1,9}|look:([a-z]+))?(\.fit)?$/.exec(v ?? '');
	if (!m) return null;
	const fit = !!m[3];
	if (m[2]) return isLook(m[2]) ? { design: { look: m[2] }, fit } : null;
	return { design: m[1] && m[1] !== 'usual' ? { id: Number(m[1]) } : 'usual', fit };
}

/** Something a label loses: which label, what of it, and whether that makes the label useless or only shorter. */
export interface Loss { code: string; name: string; what: string; bad: boolean }
/** Everything there is to know before printing: the labels with their words, the design of each, and what is lost. */
export interface PrintPlan {
	labels: Label[];
	/** The design of a label; null prints the built-in layout. */
	of(l: Label): Template | null;
	data(l: Label): LabelData;
	losses: Loss[];
	/** With `fit`, how many labels lose something fewer. */
	helps: number;
	/** Why it can't be printed at all, in words: nothing on some label could be scanned. */
	refused: string | null;
	file(opts?: { skip?: number; outline?: boolean }): Promise<Uint8Array>;
	/** Whether any label prints a design, for the activity log. */
	designed: boolean;
}

const NAMES: Record<string, string> = { name: 'its name', code: 'its code', serial: 'its serial number', kit: 'its kit’s name' };
const lostWords = (key: string, fields: readonly LabelField[], how: 'end' | 'letters') => {
	const what = NAMES[key] ?? `“${fields.find((f) => f.key === key)?.label ?? key}”`;
	return how === 'end' ? `the end of ${what}` : `letters of ${what} that the font doesn’t have`;
};
/** Without its code or serial number whole, a label sends somebody to the wrong piece. */
const BAD = new Set(['code', 'serial']);

/** Text tried only at the smallest size: enough to know whether it fits, and quick for thousands of labels. */
const smallest = (t: Template): Template => ({ elements: t.elements.map((e) => (e.type === 'text' ? { ...e, size: MIN_TEXT_PT } : e)) });

/** What one label loses in a design, by the part that does. */
function lossesIn(t: Template, small: Template, d: LabelData, faces: Faces, fields: readonly LabelField[]): Array<{ i: number; what: string; bad: boolean }> {
	const fits: Fit[] = [], out: Array<{ i: number; what: string; bad: boolean }> = [];
	layout(small, d, faces.measure, fits);
	const over = new Map(fits.filter((f) => f.state === 'over').map((f) => [f.i, f]));
	t.elements.forEach((e, i) => {
		const f = over.get(i);
		if (e.type === 'stripes' && f) out.push({ i, what: f.stripes === 'never' ? 'its stripes: they can’t say this code' : 'its stripes: they would be too thin to scan', bad: true });
		if (e.type === 'items' && f) out.push({ i, what: f.more ? `${f.more} of the pieces inside` : 'the end of a code in its list', bad: false });
		if (e.type !== 'text') return;
		const used = piecesIn(e.text).filter((k) => k !== 'program' && fieldValue(k, d).trim());
		if (f && used.length) out.push({ i, what: lostWords(used.find((k) => BAD.has(k)) ?? used[0], fields, 'end'), bad: used.some((k) => BAD.has(k)) });
		else if (!f) for (const k of used) if (!faces.draws(e.font, e.weight, fieldValue(k, d))) { out.push({ i, what: lostWords(k, fields, 'letters'), bad: BAD.has(k) }); break; }
	});
	return out;
}

const NARROW: FontKey = 'barlow-condensed';
/** The same design with one part changed so its words fit: a narrower font, more lines, or both, whichever does it first. */
function fitted(t: Template, d: LabelData, faces: Faces, fields: readonly LabelField[]): Template {
	const bad = new Set(lossesIn(t, smallest(t), d, faces, fields).map((x) => x.i));
	if (!bad.size) return t;
	const narrow = <E extends El>(e: E): E => (e.type === 'text' ? { ...e, font: NARROW, weight: nearestWeight(NARROW, e.weight) } : e.type === 'items' ? { ...e, font: NARROW, weight: 400, codeWeight: 700, fit: 'shrink' } : e);
	const wrap = <E extends El>(e: E): E => (e.type === 'text' ? { ...e, fit: 'wrap' } : e);
	return {
		...t, elements: t.elements.map((e, i) => {
			if (!bad.has(i) || (e.type !== 'text' && e.type !== 'items')) return e;
			const alone = (x: El): Template => ({ elements: [x] });
			for (const x of [narrow(e), wrap(e), wrap(narrow(e))]) if (!lossesIn(alone(x), smallest(alone(x)), d, faces, fields).length) return x;
			return e;
		})
	};
}

/** The labels a choice is drawn on: a design made for kits leaves the items to their own. */
const isFor = (kind: string, l: Label) => kind === 'any' || kind === (l.kind ?? 'item');
/** Which kinds a look makes sense for: a list of what is inside is for kits. */
export const lookFits = (look: LookId, kind: LabelKind) => look !== 'case' || kind === 'kit';

/** Beside a QR code, words in less room than this (inches) come out cut: a small label is laid out like a look instead. */
const ROOM = 0.6;
/**
 * The built-in layout for a label too small to have its words beside the code in one line each: what the stock prints,
 * wrapped and sized to fit.
 * @returns It, and what has no room at all; null when the plain layout does.
 */
export function smallLayout(g: LabelStock): { template: Template; left: Part[] } | null {
	const text = labelLayout(g).text;
	if (!text || text.w >= ROOM) return null;
	const from = startOf('name'), on = Object.fromEntries(Object.keys(from.on).map((k) => [k, (g.lines as string[]).includes(k)])) as Record<Switch, boolean>;
	return buildLook(sizeOf(g), { ...from, on, size: 'large' });
}

/** The design each kind of label gets when nobody picks one. */
async function usualOf(format: string, g: LabelStock, plain: Template | null, s?: Store): Promise<(l: Label) => Template | null> {
	const by = new Map((await designsFor(format, g, s)).filter((d) => d.isDefault && d.template).map((d) => [d.kind, d.template!]));
	return (l) => by.get(l.kind ?? 'item') ?? by.get('any') ?? plain;
}

/**
 * Works out how these labels print.
 * @param labels The labels.
 * @param f The label stock.
 * @param choice What to print with.
 * @param program The program's name.
 * @returns The plan; null when the design that was picked is gone, or is for another size.
 */
export async function planPrint(labels: Label[], f: Pick<FormatChoice, 'id' | 'stock'>, choice: PrintChoice, program: string, s?: Store): Promise<PrintPlan | null> {
	const g = gridOf(f.id, f.stock);
	if (!g) return null;
	const size = sizeOf(g), plain = smallLayout(g)?.template ?? null, usual = await usualOf(f.id, g, plain, s);
	let pick = usual, refused: string | null = null;
	if (choice.design !== 'usual') {
		if ('id' in choice.design) {
			const d = await designById(choice.design.id, g, s);
			if (!d || d.format !== f.id) return null;
			pick = (l) => (isFor(d.kind, l) && d.template ? d.template : usual(l));
		} else {
			const look = 'look' in choice.design ? choice.design.look : null, t = 'template' in choice.design ? choice.design.template : buildLook(size, startOf(choice.design.look)).template;
			if (look === 'case' && !looksFor(size, 'kit').includes('case') && labels.some((l) => l.kind === 'kit')) refused = 'A list of what is in a kit needs a label at least 1 in wide and 0.7 in high. Pick another look, or use a larger label.';
			pick = (l) => (!look || lookFits(look, l.kind ?? 'item') ? t : usual(l));
		}
	}
	const plan = await finish(labels, f, g, size, pick, choice.fit, program, s);
	return { ...plan, refused: plan.refused ?? refused, designed: labels.some((l) => { const t = pick(l); return t !== null && t !== plain; }) };
}

async function finish(raw: Label[], f: Pick<FormatChoice, 'id' | 'stock'>, g: LabelStock, size: Size, pick: (l: Label) => Template | null, fit: boolean, program: string, s?: Store): Promise<Omit<PrintPlan, 'designed'>> {
	const used = [...new Set(raw.map(pick))].filter((t): t is Template => t !== null);
	const labels = await fillPieces(raw, used.flatMap((t) => t.elements.flatMap((e) => [...(e.type === 'text' ? piecesIn(e.text) : []), ...(e.when ? [e.when] : [])])), new Date(), s);
	const kits: Map<string, KitLine[]> = used.some((t) => t.elements.some((e) => e.type === 'items' || e.when === 'contents')) ? await kitContents(raw.filter((l) => (l.kind ?? 'kit') === 'kit').map((l) => l.code), s) : new Map();
	const data = (l: Label) => dataFor(l, program, kits.get(l.code));
	const [faces, plain, fields] = await Promise.all([labelFaces(), builtInFaces(), used.length ? labelFields(s) : []]);
	const small = new Map(used.map((t) => [t, smallest(t)]));
	const builtIn = (f.stock ?? f.id) as LabelFormat | LabelStock;
	const designs = new Map<Label, Template | null>(), losses: Loss[] = [], dead: Label[] = [];
	let helps = 0;
	for (const l of labels) {
		let t = pick(l);
		if (!t) {
			const cut = (shrink: boolean) => builtInLayout(l, builtIn, program, plain, shrink).lines.filter((x) => x.lost && x.field !== 'program');
			const plainly = cut(false), shrunk = plainly.length ? cut(true) : [], lost = fit ? shrunk : plainly;
			if (shrunk.length < plainly.length) helps++;
			for (const x of lost) losses.push({ code: l.code, name: l.name, what: lostWords(x.field, fields, x.lost!), bad: BAD.has(x.field) });
			designs.set(l, null);
			continue;
		}
		const d = data(l);
		let lost = lossesIn(t, small.get(t)!, d, faces, fields);
		if (lost.length) {
			const better = fitted(t, d, faces, fields), after = lossesIn(better, smallest(better), d, faces, fields);
			if (after.length < lost.length) helps++;
			if (fit) [t, lost] = [better, after];
		}
		// Stripes nobody can scan are left off: a code beside them does the work, and without one the label is refused.
		const thin = new Set(lost.filter((x) => t!.elements[x.i].type === 'stripes').map((x) => x.i));
		if (thin.size) {
			if (!t.elements.some((e) => e.type === 'qr')) dead.push(l);
			t = { ...t, elements: t.elements.filter((_, i) => !thin.has(i)) };
		}
		for (const x of lost) losses.push({ code: l.code, name: l.name, what: x.what, bad: x.bad });
		designs.set(l, t);
	}
	return {
		labels, of: (l) => designs.get(l) ?? null, data, losses, helps,
		refused: dead.length ? tooSmall(dead, size) : null,
		file: async (o = {}) =>
			used.length || fit || o.outline
				? designPdf(labels, g, (l) => designs.get(l) ?? null, { program, kits, builtIn, shrink: fit, ...o })
				: labelsPdf(labels, builtIn, { program, skip: o.skip })
	};
}

/** Why stripes can't be printed for these, and the smallest label that would do. */
function tooSmall(dead: Label[], size: Size): string {
	const need = Math.max(0, ...dead.map((l) => (stripesWide(l.code) ?? 0) * (size.bar ?? 0))), who = `${dead[0].code}${dead.length > 1 ? ` and ${dead.length - 1} more` : ''}`;
	return need
		? `Stripes for ${who} need a label at least ${trimIn(Math.ceil(need * 20) / 20)} in wide: any thinner and a printer can’t draw them. Print a QR code instead, or use a wider label.`
		: `Stripes can’t say the code of ${who}. Print a QR code instead.`;
}

/** What is lost, in a line for each label: the ones that matter most first. */
export function lossLines(losses: readonly Loss[]): Array<{ code: string; words: string; bad: boolean }> {
	const by = new Map<string, Loss[]>();
	for (const x of losses) by.set(x.code, [...(by.get(x.code) ?? []), x]);
	return [...by].map(([code, xs]) => ({ code, words: xs.map((x) => x.what).join(', and '), bad: xs.some((x) => x.bad) })).sort((a, b) => Number(b.bad) - Number(a.bad));
}

/**
 * One page of made-up labels as they print now, each outlined, to hold against the real sheet or roll. The codes are
 * TEST-1, TEST-2…, never in the catalog.
 * @param format The label stock.
 * @param g That stock as a grid.
 * @param design How they look, as an address says it (`readChoice`).
 * @returns The page; null when that design is gone.
 */
export async function testPage(format: string, g: LabelStock, design: string | null = null, s?: Store): Promise<Uint8Array | null> {
	const choice = readChoice(design);
	if (!choice) return null;
	const d = typeof choice.design === 'object' && 'id' in choice.design ? await designById(choice.design.id, g, s) : null, look = typeof choice.design === 'object' && 'look' in choice.design ? choice.design.look : null;
	const kind: LabelKind = look === 'case' ? 'kit' : d && d.kind !== 'any' ? d.kind : 'item';
	const labels = Array.from({ length: g.rollW ? 2 * perPage(g) : perPage(g) }, (_, i): Label => ({ kind, code: `TEST-${i + 1}`, name: 'Sample item name', serial: '0000-1234', kit: kind === 'item' ? 'Sample kit' : '' }));
	return (await planPrint(labels, { id: format, stock: format in BUILT_IN_GRIDS ? null : g }, choice, (await readSettings(s)).name, s))?.file({ outline: true }) ?? null;
}
