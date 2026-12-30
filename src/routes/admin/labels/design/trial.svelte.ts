// How a design does with real gear: the labels it is tried with, what shrinks and what doesn't fit, in words.
import { layout, MIN_TEXT_PT, type El, type Fit, type LabelData, type Measure } from '$lib/label-template';
import { withNames, type LabelField } from '$lib/label-fields';
import type { DesignKind } from '$lib/label-kinds';

/** A label to try a design with. */
export type Sample = LabelData & { label: string; made?: true };
/** Letters this big are read at arm's length, in points. */
const READABLE = 6;
const RANK = { ok: 0, shrunk: 1, over: 2 } as const;
const worse = (a: Fit, b: Fit) => RANK[a.state] > RANK[b.state] || (a.state === b.state && ((a.more ?? 0) > (b.more ?? 0) || a.size < b.size));
const pt = (n: number) => String(Math.round(n * 10) / 10);
/** What doesn't fit, in words. Empty when it does. */
export function fitWords(f: Fit | undefined): string {
	if (!f || f.state === 'ok') return '';
	if (f.stripes) return f.stripes === 'never' ? 'Can’t say this code' : `Too thin to scan: make it ${Math.ceil((f.want / f.size) * 100 - 100)}% wider`;
	if (f.more) return `${f.more} ${f.more === 1 ? 'item doesn’t' : 'items don’t'} fit: ends “+${f.more} more”`;
	return f.state === 'over' ? `Too long: cut even at ${MIN_TEXT_PT} pt` : `Shrinks to ${pt(f.size)} pt to fit`;
}
/** What a part is, in a list. */
export const describe = (e: El, fields: readonly LabelField[]): string =>
	e.type === 'qr' ? 'QR code' : e.type === 'stripes' ? 'Stripes' : e.type === 'box' ? (!e.fill ? 'Box' : Math.min(e.w, e.h) < 0.03 ? 'Line' : 'Filled box') : e.type === 'items' ? 'Items in the kit' : e.type === 'image' ? 'Logo' : `Text: ${withNames(e.text, fields) || '(empty)'}`;

/** A design tried with every sample. Everything follows what is on the label. */
export class Trial {
	asked = $state(0);
	/** Show the fields' names in place of real words. */
	names = $state(false);
	/** `laid`: a ready-made look as it came. It makes its letters as big as they go, so smaller ones are no news. */
	private readonly of: () => { els: El[]; samples: Sample[]; measure: Measure; fields: readonly LabelField[]; laid: boolean; kind: DesignKind };
	constructor(of: Trial['of'], asked: number) {
		this.of = of;
		this.asked = asked;
	}
	private data(i: number): LabelData { return { ...this.of().samples[i], url: '' }; }
	private fitsOf(i: number): Fit[] {
		const list: Fit[] = [], { els, measure, laid } = this.of();
		layout({ elements: els }, this.data(i), measure, list);
		return laid ? list.map((f) => (f.state === 'shrunk' && f.size >= READABLE ? { ...f, state: 'ok' } : f)) : list;
	}
	/** A design for kits, or one that lists a kit's items, is tried with kits only; one for anything else but every label never with a kit. */
	readonly forKits = $derived.by(() => this.of().kind === 'kit' || this.of().els.some((e) => e.type === 'items'));
	readonly pool = $derived.by(() => { const all = this.of().samples.map((s, i) => ({ s, i })), kits = all.filter(({ s }) => s.contents), others = all.filter(({ s }) => !s.contents), any = this.of().kind === 'any'; return (this.forKits && kits.length ? kits : !any && others.length ? others : all).map(({ i }) => i); });
	/** The sample showing: the one asked for, or the first that fits this label. */
	readonly sample = $derived.by(() => (this.pool.length && !this.pool.includes(this.asked) ? this.pool[0] : this.asked));
	readonly ops = $derived.by(() => {
		const { els, measure, fields } = this.of();
		const shown = this.names ? els.map(({ when: _w, ...e }) => (e.type === 'text' ? { ...e, text: withNames(e.text, fields) } : e) as El) : els;
		return layout({ elements: shown }, this.data(this.sample), measure);
	});
	/** For each part: how it does with the sample showing. */
	readonly now = $derived.by(() => new Map(this.fitsOf(this.sample).map((f) => [f.i, f])));
	/** For each part: the worst it does over your own gear, and with which. Made-up labels count only while there is no gear. */
	readonly worst = $derived.by(() => {
		const m = new Map<number, { f: Fit; s: number }>(), real = this.pool.filter((i) => !this.of().samples[i].made);
		for (const s of real.length ? real : this.pool) for (const f of this.fitsOf(s)) { const w = m.get(f.i); if (!w || worse(f, w.f)) m.set(f.i, { f, s }); }
		return m;
	});
	/** Parts that do worse with another sample than the one showing. */
	readonly elsewhere = $derived.by(() => [...this.worst].filter(([i, w]) => w.s !== this.sample && w.f.state !== 'ok' && (!this.now.get(i) || worse(w.f, this.now.get(i)!))).map(([i, w]) => ({ i, s: w.s })));
	count(state: Fit['state']) { return [...this.now.values()].filter((f) => f.state === state).length; }
	fit(i: number) { return this.worst.get(i)?.f; }
	flag(i: number) { return fitWords(this.fit(i)); }
	/** Which sample a flag is about, when it isn't the one showing. */
	flagWith(i: number) { const w = this.worst.get(i); return w && w.s !== this.sample && w.f.state !== 'ok' ? this.of().samples[w.s].label.replace(/^(The|An?|To) /, (x) => x.toLowerCase()) : ''; }
	/** Shows a kit, for the list of what is in it. */
	showKit() { this.asked = Math.max(0, this.of().samples.findIndex((s) => s.contents)); }
}
