// What a visitor can narrow the shop to: words, kinds of gear, a day's price, and the program's own fields somebody ticked
// for it (Brand, Mount). Pure: a list in, what is left and what each choice would leave. The page and the API both use it.
import { formatMoney } from '../../lib/money.ts';

/** One thing as the filters see it. `says` is what it says in each of them: its kinds, its brand. */
export interface Thing { key: string; name: string; words: string; dayCents: number | null; says: Record<string, string[]> }
/** What was asked for. `pick` is by filter; several choices of one filter mean any of them, several filters mean all. */
export interface Asked { q: string; pick: Record<string, string[]>; free: boolean; sort: Sort }
export type Sort = '' | 'low' | 'high';
/** One filter to draw. `n`: how many things are left with this choice and everything else that is asked for. One that would leave nothing stays in its place, so the list of choices holds still while somebody presses them. */
export interface Filter { name: string; label: string; options: Array<{ value: string; label: string; n: number; on: boolean }> }

export const KIND = 'kind', PRICE = 'price', FREE = 'free', SORT = 'sort', WORDS = 'q';
/** A field's name in the address: `f_custom__mount` is `f_mount`. */
export const fieldParam = (name: string) => name.replace(/^f_custom__/, 'f_');
/** Everything the shop's list keeps in its address besides the dates. */
export const isFilter = (k: string) => [WORDS, KIND, PRICE, FREE, SORT].includes(k) || /^f_[\w-]{1,100}$/.test(k);

export const plainOf = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** A band of prices: cents from, and below (none: no end). */
const bandOf = (v: string) => {
	const m = /^(\d{1,7})-(\d{1,7})?$/.exec(v);
	return m && (!m[2] || Number(m[2]) > Number(m[1])) ? { from: Number(m[1]) * 100, below: m[2] ? Number(m[2]) * 100 : Infinity } : null;
};

/** What the address asks for, with what can't be meant left out. */
export function readAsked(q: URLSearchParams): Asked {
	const pick: Asked['pick'] = {};
	for (const k of new Set(q.keys())) {
		if (!isFilter(k) || k === WORDS || k === FREE || k === SORT) continue;
		const on = [...new Set(q.getAll(k).map((v) => v.slice(0, 200)).filter((v) => v && (k !== PRICE || bandOf(v))))].slice(0, 30);
		if (on.length) pick[k] = on;
	}
	const sort = q.get(SORT);
	return { q: (q.get(WORDS) ?? '').trim().slice(0, 80), pick, free: q.get(FREE) === '1', sort: sort === 'low' || sort === 'high' ? sort : '' };
}
/** Is anything asked for? The order isn't: everything is still there. */
export const narrowed = (a: Asked) => !!a.q || a.free || Object.keys(a.pick).length > 0;

/** A round number a person would pick: 1, 2, 2.5 or 5 and zeros. */
function round(n: number): number {
	const ten = 10 ** Math.floor(Math.log10(Math.max(1, n)));
	return [1, 2, 2.5, 5, 10].map((x) => Math.round(x * ten)).reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
}
/** Bands that split these prices into parts of about the same size, at most four. None when they are all alike. */
export function bands(cents: number[]): string[] {
	const all = [...cents].sort((x, y) => x - y);
	if (all.length < 4 || all[0] === all.at(-1)) return [];
	const at = [0.25, 0.5, 0.75].map((p) => round(all[Math.floor(p * all.length)] / 100));
	const cuts = [...new Set(at)].filter((c) => c > 0 && all[0] < c * 100 && all.at(-1)! >= c * 100);
	return cuts.length ? [0, ...cuts].map((c, i) => `${c}-${cuts[i] ?? ''}`) : [];
}
const bandWords = (v: string, currency: string) => {
	const b = bandOf(v)!, money = (c: number) => formatMoney(c, currency).replace(/[.,]00(?=\D*$)/, '');
	return !b.from ? `Under ${money(b.below)}` : b.below === Infinity ? `${money(b.from)} and up` : `${money(b.from)} to ${money(b.below)}`;
};

/** Does it say what this filter asks for? */
function fits(t: Thing, name: string, on: string[]): boolean {
	if (name === PRICE) return t.dayCents !== null && on.some((v) => { const b = bandOf(v); return !!b && t.dayCents! >= b.from && t.dayCents! < b.below; });
	return on.some((v) => t.says[name]?.includes(v));
}

/**
 * Narrows the shop's list.
 * @param all Everything on the list.
 * @param asked What was asked for. A filter that isn't in `labels` is passed over.
 * @param labels The filters there are, in their order, by name.
 * @param currency What prices are in, or null while there are none to see.
 * @returns What is left, in the order asked for, and the filters worth drawing: two choices or more, or one that is on.
 */
export function narrow(all: Thing[], asked: Asked, labels: Record<string, string>, currency: string | null): { found: Thing[]; filters: Filter[] } {
	const words = plainOf(asked.q).split(/\s+/).filter(Boolean);
	const said = all.filter((t) => words.every((w) => t.words.includes(w)));
	const names = [...Object.keys(labels), ...(currency ? [PRICE] : [])];
	const on = names.filter((n) => asked.pick[n]?.length);
	const but = (skip: string) => said.filter((t) => on.every((n) => n === skip || fits(t, n, asked.pick[n])));
	const filters = names.flatMap((name): Filter[] => {
		const left = but(name), picked = asked.pick[name] ?? [];
		const values = name === PRICE
			? bands(all.flatMap((t) => (t.dayCents === null ? [] : [t.dayCents])))
			: [...new Set(all.flatMap((t) => t.says[name] ?? []))].sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }));
		const options = [...values, ...picked.filter((v) => !values.includes(v) && (name === PRICE || values.length))]
			.map((value) => ({ value, label: name === PRICE ? bandWords(value, currency!) : value, n: left.filter((t) => fits(t, name, [value])).length, on: picked.includes(value) }));
		return (options.length > 1 && options.some((o) => o.n)) || options.some((o) => o.on) ? [{ name, label: labels[name] ?? 'Price a day', options }] : [];
	});
	const found = but('');
	const cents = (t: Thing) => t.dayCents ?? (asked.sort === 'low' ? Infinity : -1);
	if (asked.sort && currency) found.sort((x, y) => (asked.sort === 'low' ? cents(x) - cents(y) : cents(y) - cents(x)) || x.name.localeCompare(y.name));
	return { found, filters };
}
