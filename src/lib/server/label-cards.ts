// What the Labels page offers to print with: a picture for each way, drawn from the labels that were chosen, and what
// each way would lose.
import { DESIGN_KINDS, kindWords, type LabelKind } from '../label-kinds.ts';
import { LOOKS, looksFor, PART_WORD } from '../label-looks.ts';
import { layout, type Op } from '../label-template.ts';
import type { Store } from './db.ts';
import { labelFaces } from './label-faces.ts';
import type { FormatChoice } from './label-formats.ts';
import { designsFor } from './label-designs.ts';
import { gridOf, sizeOf } from './label-grids.ts';
import { lossLines, planPrint, readChoice, smallLayout, type PrintPlan } from './label-print.ts';
import type { Label } from './labels.ts';
import { qrPath } from './qr.ts';

/** One label drawn: from a design (`ops`), or the built-in layout, which has a picture of its own. */
export interface Drawn { code: string; ops: Op[] | null; qr: { path: string; n: number } | null }
/** One way to print. */
export interface LabelCard {
	/** What the button sends (`design` in the address). */
	value: string;
	name: string;
	about: string;
	pictures: Drawn[];
	/** How many labels lose something, and the first few in words. */
	lost: { n: number; bad: boolean; lines: Array<{ code: string; words: string; bad: boolean }> };
	/** How many labels lose something once letters are made smaller or narrower; null when that helps none. */
	fitted: { value: string; left: number } | null;
	refused: string | null;
	/** The saved designs it prints with, for links to change them. */
	designs: Array<{ id: number; name: string }>;
}

/** How many lines of what is lost a card shows. */
const SHOWN = 3;
/** The label each kind of gear is shown by: the first of it. A picture that would show the same words twice is left out. */
const firsts = (labels: Label[], kinds: LabelKind[]) => kinds.map((k) => labels.find((l) => (l.kind ?? 'item') === k)).filter((l): l is Label => !!l);

async function drawn(plan: PrintPlan, kinds: LabelKind[]): Promise<Drawn[]> {
	const { measure } = await labelFaces();
	return firsts(plan.labels, kinds).slice(0, 2).map((l) => {
		const t = plan.of(l), ops = t ? layout(t, plan.data(l), measure) : null;
		return { code: l.code, ops, qr: ops?.some((o) => o.op === 'qr') ? qrPath(l.code) : null };
	});
}

/**
 * The ways to print these labels: what prints by itself, the saved designs, then the ready-made looks. Two that would
 * print every kind here the same are one card.
 * @param labels The labels that were chosen.
 * @param f The label stock.
 * @param program The program's name.
 * @returns A card for each. Nothing is printed.
 */
export async function labelCards(labels: Label[], f: FormatChoice, program: string, s?: Store): Promise<LabelCard[]> {
	const g = gridOf(f.id, f.stock);
	if (!g || !labels.length) return [];
	const kinds = [...new Set(labels.map((l) => l.kind ?? 'item'))], designs = await designsFor(f.id, g, s), out: LabelCard[] = [];
	const own = designs.filter((d) => d.isDefault && d.template && (d.kind === 'any' || kinds.includes(d.kind)));
	const seen = new Set<string>(), everyKind = firsts(labels, kinds);
	const add = async (value: string, name: string, about: string, shows: LabelKind[], designs: LabelCard['designs'] = []) => {
		// One label of each kind says whether this is a card already.
		const some = await planPrint(everyKind, f, readChoice(value)!, program, s);
		if (!some) return;
		const same = JSON.stringify(some.labels.map((l) => some.of(l)?.elements.map((e) => Object.entries(e).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) ?? null));
		if (seen.has(same)) return;
		seen.add(same);
		const plan = (await planPrint(labels, f, readChoice(value)!, program, s))!;
		const lines = lossLines(plan.losses);
		const after = plan.helps ? await planPrint(labels, f, readChoice(`${value}.fit`)!, program, s) : null;
		out.push({
			value, name, about, designs, refused: plan.refused, pictures: await drawn(plan, shows), lost: { n: lines.length, bad: lines.some((l) => l.bad), lines: lines.slice(0, SHOWN) },
			fitted: after ? { value: `${value}.fit`, left: lossLines(after.losses).length } : null
		});
	};
	const small = smallLayout(g);
	await add('usual', 'The usual', own.length ? `Prints by itself: ${own.map((d) => (own.length > 1 || d.kind !== 'any' ? `${d.name} for ${kindWords(d.kind)}` : d.name)).join(', ')}` : small ? `Laid out for a small label.${small.left.length ? ` No room for ${small.left.map((p) => PART_WORD[p]).join(', ')}.` : ''}` : 'The built-in layout', kinds, own.map((d) => ({ id: d.id, name: d.name })));
	for (const d of designs) {
		if (!d.template || (d.kind !== 'any' && !kinds.includes(d.kind))) continue;
		await add(String(d.id), d.name, d.kind === 'any' ? 'Your design' : `Your design for ${DESIGN_KINDS[d.kind].toLowerCase()}`, d.kind === 'any' ? kinds : [d.kind], [{ id: d.id, name: d.name }]);
	}
	const size = sizeOf(g), best = kinds.includes('kit') && kinds.length === 1 ? 'kit' : kinds.length === 1 ? kinds[0] : 'any';
	const looks = looksFor(size, best);
	if (kinds.includes('kit') && !looks.includes('case') && looksFor(size, 'kit').includes('case')) looks.unshift('case');
	// Without a design of one's own, Classic is the built-in layout over again: one card less to choose between.
	for (const l of looks) if (l !== 'classic' || own.length || small) await add(`look:${l}`, LOOKS[l].name, l === 'case' && kinds.length > 1 ? `${LOOKS[l].about} The other labels print the usual way.` : LOOKS[l].about, l === 'case' ? ['kit'] : kinds);
	return out;
}
