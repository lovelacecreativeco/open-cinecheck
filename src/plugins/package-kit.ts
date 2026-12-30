// Packages, the pure parts the Packages, Pricing, Storefront and customer portal plugins share
// (tests/unit/packages.test.ts). A package is one line to the customer and, on the booking, ordinary gear lines: a line of
// 5 C-stands may be 3 from a package and 2 added beside it. These say which are which. No database, no core.

/** One kind of gear in a package: a model (any option, or one), or a kit model. */
export interface PackagePart { modelId: number | null; optionId: number | null; kitModelId: number | null; qty: number; name: string }
/** A package on a booking, as it was when it was booked: changing the package later never changes it. */
export interface BookedPackage { id: number; name: string; dayCents: number | null; qty: number; parts: PackagePart[] }

/** 'm12' (any option), 'm12o3' (one option) or 'k4': what a booking line is for. */
export const partKey = (p: { modelId?: number | null; optionId?: number | null; kitModelId?: number | null }) =>
	(p.modelId ? `m${p.modelId}${p.optionId ? `o${p.optionId}` : ''}` : `k${p.kitModelId}`);
export function readPart(v: unknown): { modelId: number | null; optionId: number | null; kitModelId: number | null } | null {
	const m = /^(?:m([1-9]\d{0,8})(?:o([1-9]\d{0,8}))?|k([1-9]\d{0,8}))$/.exec(String(v ?? ''));
	return m ? { modelId: m[1] ? Number(m[1]) : null, optionId: m[2] ? Number(m[2]) : null, kitModelId: m[3] ? Number(m[3]) : null } : null;
}

/** How many of each kind these packages hold together, by `partKey`. */
export function heldBy(on: Array<{ qty: number; parts: PackagePart[] }>): Map<string, number> {
	const out = new Map<string, number>();
	for (const p of on) for (const x of p.parts) out.set(partKey(x), (out.get(partKey(x)) ?? 0) + x.qty * p.qty);
	return out;
}

/** A booking's lines apart: what came with a package (`inside`) and what was added beside it (`extra`). They add up to the
 *  line, whatever became of it since. */
export function apart<L extends { key: string; qty: number }>(lines: L[], on: Array<{ qty: number; parts: PackagePart[] }>): Array<L & { inside: number; extra: number }> {
	const held = heldBy(on);
	return lines.map((l) => {
		const inside = Math.min(Math.max(0, l.qty), held.get(l.key) ?? 0);
		return { ...l, inside, extra: Math.max(0, l.qty) - inside };
	});
}

/** What a list of things (gear, packages) asks of the stock, by `partKey`. One option of a model also asks for the model
 *  itself, so "any lamp" and "the blue lamp" can't both be given the last lamp. */
export function asks(list: Array<{ qty: number; parts: PackagePart[] }>): Map<string, number> {
	const out = new Map<string, number>();
	for (const [k, n] of heldBy(list)) for (const x of k.includes('o') ? [k, k.slice(0, k.indexOf('o'))] : [k]) out.set(x, (out.get(x) ?? 0) + n);
	return out;
}
/** How many whole ones of a thing made of `parts` fit in what is free, beside what `others` already ask for. */
export function roomLeft(parts: PackagePart[], free: ReadonlyMap<string, number>, others: ReadonlyMap<string, number> = new Map()): number {
	const one = asks([{ qty: 1, parts }]);
	if (!one.size) return 0;
	return Math.max(0, Math.min(...[...one].map(([k, n]) => Math.floor(((free.get(k) ?? 0) - (others.get(k) ?? 0)) / n))));
}

/** Whole cents shared out by weight, adding up to exactly `cents` (the largest remainders get the odd cents); evenly when
 *  nothing weighs anything. */
export function shareOut(cents: number, weights: number[]): number[] {
	if (!weights.length) return [];
	const w = weights.some((x) => x > 0) ? weights.map((x) => Math.max(0, x)) : weights.map(() => 1);
	const all = w.reduce((n, x) => n + x, 0);
	const exact = w.map((x) => (cents * x) / all);
	const out = exact.map(Math.floor);
	let left = cents - out.reduce((n, x) => n + x, 0);
	for (const i of [...exact.keys()].sort((a, z) => exact[z] - out[z] - (exact[a] - out[a]) || a - z)) {
		if (left <= 0) break;
		out[i]++;
		left--;
	}
	return out;
}

/** "24 pieces of 9 kinds". */
export function sizeWords(parts: PackagePart[]): string {
	const n = parts.reduce((a, p) => a + p.qty, 0);
	return `${n} ${n === 1 ? 'piece' : 'pieces'}${parts.length > 1 ? ` of ${parts.length} kinds` : ''}`;
}
/** The gear in a package, a line each: "4 × C-stand". */
export const partWords = (parts: PackagePart[], times = 1) => parts.map((p) => `${p.qty * times} × ${p.name}`);
