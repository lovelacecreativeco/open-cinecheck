// What a line on an invoice, quote or contract says, and in what order. A line is one thing: its name, under it in
// small print the codes that went out and what differs from the rest, then how many, how many days, the price a day
// and the total. What is true of the whole paper (the dates, the price list) is said once above the lines (`About`).
//
// Lines stand in the groups the program lists its gear in (core.gearGroups), A to Z in each, then everything that isn't
// gear. A draft is grouped as the setting is now; once an invoice is issued or a quote sent, its lines keep their codes
// and groups (`fixParts`) and never change. Lines written before this have no name of their own: they print the label
// they were written with, as before.
import type { DocumentTable, HookContext, Block, Cell } from '../../lib/plugin-api.ts';
import { byName, inGroups, type GearGroup } from '../../lib/gear-order.ts';
import { paperWhen, span } from '../kit.ts';
import { bpPercent } from './totals.ts';
import { rateName } from './lists.ts';
import { money } from './price.ts';

type Db = HookContext['db'];
type Core = Partial<Pick<HookContext['core'], 'gearGroups'>>;

/** The columns of 015_line_parts, on invoice lines and quote lines alike. */
export interface LineParts { name?: string | null; detail?: string | null; /** A JSON list. */ codes?: string | null; grp?: string | null; grp_sort?: number | null }
/** A stored line of either table. A quote's has its rate a day; an invoice's is worked out from what one costs. */
export interface StoredLine extends LineParts {
	kind: string; label: string; qty: number; unit_cents?: number; rate_cents?: number; amount_cents: number; days?: number | null;
	by_day?: number | null
}
/** A line as it is shown. */
export interface ShownLine {
	kind: string; name: string; codes: string[]; detail: string; qty: number; days: number; rate: number; amount: number; group: GearGroup
}

/** The heading of what isn't gear, under the groups. */
export const OTHER_CHARGES = 'Charges and discounts';
/** Packages stand first, under their own heading: one price for gear of several groups. */
const PACKAGES: GearGroup = { name: 'Packages', sort: -1 };
const NOTHING: GearGroup = { name: '', sort: 0 };

const strings = (raw: unknown): string[] => {
	if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string');
	if (typeof raw !== 'string' || !raw) return [];
	try {
		const v = JSON.parse(raw);
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	} catch {
		return [];
	}
};

/** Charged by the day: gear always, and a line typed by hand that says so (a lens hired in). A quote's line from before
 *  that was asked: when it is for more than one day. On an invoice any other charge, a late fee, is one price whatever its
 *  days say, and a line by hand has days only when it is charged by them. */
export function byTheDay(r: Pick<StoredLine, 'kind' | 'days' | 'rate_cents' | 'by_day'>): boolean {
	const days = Number(r.days ?? 0), quoted = r.rate_cents !== undefined;
	if (days < 1 || (r.kind !== 'rental' && r.kind !== 'other' && !quoted)) return false;
	if (r.kind === 'rental') return true;
	return quoted ? (r.by_day === null || r.by_day === undefined ? days > 1 : Number(r.by_day) === 1) : true;
}

/** A stored line as it is shown. */
export function shownLine(r: StoredLine): ShownLine {
	const days = byTheDay(r) ? Number(r.days) : 0;
	return {
		kind: r.kind,
		name: r.name || r.label,
		codes: strings(r.codes),
		detail: r.detail ?? '',
		qty: Number(r.qty),
		days,
		rate: r.rate_cents !== undefined ? Number(r.rate_cents) : days ? Math.round(Number(r.unit_cents ?? 0) / days) : Number(r.unit_cents ?? 0),
		amount: Number(r.amount_cents),
		group: r.grp && (r.kind === 'rental' || r.kind === 'other') ? { name: r.grp, sort: Number(r.grp_sort ?? 0) } : NOTHING
	};
}

/** Lines that stand together, with what they come to. An empty heading: nothing is said over them. */
export interface LineSection<T> { heading: string; amount: number; rows: T[] }
/** What a section comes to, beside its heading. A section of one line has it too, so the sums add up to the subtotal. */
/** An amount on a paper: what is taken off has a minus sign, not a hyphen. */
const figure = (c: number, currency: string) => money(c, currency).replace('-', '−');
/** How many: nothing beside a discount, which is one sum. */
const howMany = (l: ShownLine) => (l.kind === 'discount' && l.qty === 1 ? '' : l.qty);
const sumOf = (s: LineSection<unknown>, m: (c: number) => string) => ({ value: m(s.amount) });
/**
 * Lines in the order they are shown: the groups of gear, then what isn't gear in the order it was written.
 * @param rows The lines, each with how it is shown.
 * @returns With one section only, no heading: the total under it already says it.
 */
export function sectionsOf<T extends { shown: ShownLine; fixed?: boolean }>(rows: T[]): Array<LineSection<T>> {
	const gear = rows.filter((r) => r.shown.group.name), rest = rows.filter((r) => !r.shown.group.name);
	const out = inGroups(gear.map((r) => ({ r, name: r.shown.name, group: r.shown.group }))).map((g) => ({ heading: g.group, rows: g.rows.map((x) => x.r) }));
	// Without groups the gear is one list, A to Z, and the other charges follow in their own order.
	const plain = rest.filter((r) => r.shown.kind === 'rental' && !r.fixed).sort((a, b) => byName(a.shown.name, b.shown.name));
	const tail = [...plain, ...rest.filter((r) => !plain.includes(r))];
	if (tail.length) out.push({ heading: out.length ? OTHER_CHARGES : '', rows: tail });
	return out.map((s) => ({ heading: out.length > 1 ? s.heading : '', rows: s.rows, amount: s.rows.reduce((n, r) => n + r.shown.amount, 0) }));
}

/** The small lines under a name: the codes, then what differs. While only some of the pieces have gone out, how many
 *  more there are is said beside the codes there are, so two cameras with one code never read as one. */
export function underName(l: Pick<ShownLine, 'codes' | 'detail' | 'qty'>): string[] {
	const more = l.codes.length && !/never went out/i.test(l.detail) ? l.qty - l.codes.length : 0;
	return [l.codes.join(', ') + (more > 0 ? `; ${more} not handed over yet` : ''), l.detail].filter(Boolean);
}
/** The columns of every paper with prices on it, and which of them hold figures. */
export const LINE_COLUMNS = ['Item', 'Qty', 'Days', 'Per day', 'Total'];
export const LINE_FIGURES = [1, 2, 3, 4];

/** The lines as a PDF's table. */
export function linesTable(rows: StoredLine[], currency: string, totals: DocumentTable['totals']): DocumentTable {
	const m = (c: number) => figure(c, currency);
	return {
		columns: [
			{ label: LINE_COLUMNS[0], width: 4.8 },
			{ label: LINE_COLUMNS[1], align: 'right', width: 0.6 },
			{ label: LINE_COLUMNS[2], align: 'right', width: 0.7 },
			{ label: LINE_COLUMNS[3], align: 'right', width: 1.4 },
			{ label: LINE_COLUMNS[4], align: 'right', width: 1.6 }
		],
		rows: sectionsOf(rows.map((r) => ({ shown: shownLine(r) }))).flatMap((s) => [
			...(s.heading ? [{ group: s.heading, ...sumOf(s, m) }] : []),
			...s.rows.map(({ shown: l }) => ({ cells: [l.name, String(howMany(l)), l.days ? String(l.days) : '', l.days || l.qty !== 1 ? m(l.rate) : '', m(l.amount)], sub: underName(l) }))
		]),
		totals
	};
}

type TableRow = Extract<Block, { type: 'table' }>['rows'][number];
/** The lines as a page's table rows, under the same headings as on paper.
 * @param extra What a row has beside its line: buttons, a mark on its name. */
export function linesRows<T extends StoredLine>(rows: T[], currency: string, extra: (r: T) => { cells?: Cell[]; mark?: string; actions?: TableRow['actions'] } = () => ({})): TableRow[] {
	const m = (c: number) => figure(c, currency);
	return sectionsOf(rows.map((r) => ({ row: r, shown: shownLine(r) }))).flatMap((s) => [
		...(s.heading ? [{ cells: [], heading: { text: s.heading, ...sumOf(s, m) } }] : []),
		...s.rows.map(({ row, shown: l }): TableRow => {
			const x = extra(row);
			const note = [x.mark ?? '', ...underName(l)].filter(Boolean).join('\n');
			return {
				cells: x.cells ?? [note ? { text: l.name, note } : l.name, howMany(l), l.days || '', l.days || l.qty !== 1 ? m(l.rate) : '', m(l.amount)],
				...(x.actions ? { actions: x.actions } : {})
			};
		})
	]);
}

/** A line as another record keeps it (a contract): its label, how many and what it comes to, then how it is shown. */
export interface KeptLine extends LineParts { label: string; qty: number; amount: number; kind?: string; days?: number | null; rate?: number; by_day?: number }
export const keepLine = (r: StoredLine): KeptLine => {
	const l = shownLine(r);
	return {
		label: r.label, qty: l.qty, amount: l.amount, kind: r.kind, name: l.name, days: l.days, by_day: l.days ? 1 : 0, rate: l.rate,
		...(l.detail ? { detail: l.detail } : {}), ...(r.codes ? { codes: r.codes } : {}),
		...(l.group.name ? { grp: l.group.name, grp_sort: l.group.sort } : {})
	};
};
/** Back to a stored line. A record from before lines were short has only labels: `null`, and it is shown as it was. */
export const keptLines = (ls: KeptLine[]): StoredLine[] | null =>
	(ls.length && ls.every((l) => l.name !== undefined) ? ls.map((l) => ({ ...l, kind: l.kind ?? 'other', amount_cents: l.amount, rate_cents: l.rate ?? 0 })) : null);

/** The lines in an email: one to a line, under the same headings. */
export function linesText(rows: StoredLine[], currency: string): string {
	const m = (c: number) => money(c, currency);
	const say = (l: ShownLine) => `- ${l.qty > 1 ? `${l.qty} × ` : ''}${l.name}${l.days ? `, ${l.days} ${l.days === 1 ? 'day' : 'days'} at ${m(l.rate)} a day` : ''}: ${m(l.amount)}`;
	return sectionsOf(rows.map((r) => ({ shown: shownLine(r) }))).map((s) => [...(s.heading ? [s.heading] : []), ...s.rows.map((r) => say(r.shown))].join('\n')).join('\n\n');
}

// ---------- what is written on a line ----------

/** What one line of a priced booking says under its name: only what isn't true of the rest. */
export function lineDetail(l: { qty: number; day_cents: number | null; off_bp?: number; was_cents?: number | null }, o: { never: number; currency: string; usual: number }): string {
	const out: string[] = [];
	if (l.day_cents === null) out.push('No day rate yet');
	else if ((l.off_bp ?? 0) !== o.usual) out.push(l.off_bp ? `${bpPercent(l.off_bp)} off ${money(l.was_cents ?? 0, o.currency)} a day` : 'At the full day rate');
	if (o.never) out.push(o.never >= l.qty ? 'Never went out' : `${o.never} of ${l.qty} never went out`);
	return out.join('. ');
}
/** The percent most of the lines have off: said once above them. 0 without a price list. */
export function usualOff(ls: Array<{ day_cents: number | null; off_bp?: number }>): number {
	const n = new Map<number, number>();
	for (const l of ls) if (l.day_cents !== null) n.set(l.off_bp ?? 0, (n.get(l.off_bp ?? 0) ?? 0) + 1);
	return [...n].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
}

/** What is true of the whole paper, said once above its lines. Kept on the invoice or quote as JSON (`about`). */
export interface About {
	from?: string; to?: string; handed?: string; days?: string; rates?: string
}
/** A list called "Production house 15%" has said its percent already. */
export const ratesWords = (list: string | null, usual: number) => {
	if (!list || !usual) return '';
	const name = rateName(list).replace(/^the /, ''), off = bpPercent(usual);
	return new RegExp(`(^|[^\\d.])${off.replace('.', '\\.')}`).test(name) ? `${name} off`.replace(/ rate off$/, ' off') : `${name}: ${off} off`;
};
/** Read it back. Null on a paper from before it was kept, which prints as it did then. */
export function readAbout(raw: unknown): About | null {
	if (typeof raw !== 'string' || !raw) return null;
	try {
		const v = JSON.parse(raw) as Record<string, unknown>;
		if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
		const s = (k: string) => (typeof v[k] === 'string' && v[k] ? { [k]: (v[k] as string).slice(0, 300) } : {});
		return { ...s('from'), ...s('to'), ...s('handed'), ...s('days'), ...s('rates') };
	} catch {
		return null;
	}
}
/** What is said above the lines: the dates, the days, the price list.
 * @param paper As on paper: each date on a line of its own, so none breaks in two. */
export const aboutLines = (a: About, zone: string, paper = false): string[] =>
	[
		...(a.from && a.to
			? (paper ? [`${a.handed ? 'Handed over ' : ''}${paperWhen(a.from, zone)}`, `to ${paperWhen(a.to, zone)}`] : [`${a.handed ? 'Handed over ' : ''}${span(a.from, a.to, zone)}`])
			: []),
		a.days ?? '', a.rates ?? ''
	].filter(Boolean);
/** The same in one line of a page, which wraps between them and never inside a date or a count of days. */
export const aboutLine = (a: About, zone: string): string => {
	const whole = (t: string) => (t.length <= 32 ? t.replaceAll(' ', '\u00a0') : t);
	return [
		...(a.from && a.to ? [`${a.handed ? 'Handed over ' : ''}${whole(paperWhen(a.from, zone))} ${whole(`to ${paperWhen(a.to, zone)}`)}`] : []),
		...[a.days ?? '', a.rates ?? ''].filter(Boolean).map(whole)
	].join('\u00a0• ');
};

// ---------- groups and codes ----------

/** The gear a line is for: an invoice line's target ('m12', 'k3', 'p5'), or a quote line's model or kit model. */
export interface OfGear {
	target?: string | null; model_id?: number | null; kit_model_id?: number | null; from_lines?: string | null
}

/** Codes that went out on each line of a booking, the last ones first: a piece swapped for another is not on the paper. */
async function wentOn(db: Db, bookingId: number): Promise<Map<number, string[]>> {
	const rows = await db.all<{ line: number; code: string; n: number }>(
		`SELECT a.line_id AS line, coalesce(k.code, i.code) AS code, max(a.id) AS n FROM assignments a JOIN items i ON i.id = a.item_id LEFT JOIN kits k ON k.id = a.kit_id WHERE a.booking_id = ? GROUP BY a.line_id, coalesce(k.code, i.code) ORDER BY max(a.id) DESC`,
		bookingId
	);
	const by = new Map<number, string[]>();
	for (const r of rows) by.set(Number(r.line), [...(by.get(Number(r.line)) ?? []), r.code]);
	return by;
}

/** Said under a line none of whose pieces went out yet, on a paper where others have codes. */
const WAITS = 'Not handed over yet';
/** The booking's lines of labeled gear with nothing out on them so far. */
async function unscanned(db: Db, bookingId: number): Promise<Set<number>> {
	const rows = await db.all<{ id: number }>(
		`SELECT l.id FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id WHERE l.booking_id = ? AND coalesce(m.tracking, 'serial') <> 'bulk' AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.line_id = l.id)`,
		bookingId
	);
	return new Set(rows.map((r) => Number(r.id)));
}

/**
 * Lines with the groups and codes they have now: a draft's. The lines given come back as they are but for those.
 * @param ctx The database and the core.
 * @param rows The lines.
 * @param bookingId The booking whose pieces went out, for their codes.
 */
export async function withParts<T extends StoredLine & OfGear>(ctx: { db: Db; core?: Core }, rows: T[], bookingId?: number | null): Promise<T[]> {
	const gear = rows.map((r) => {
		const t = /^([mkp])(\d+)$/.exec(r.target ?? '');
		return { modelId: r.model_id ?? (t?.[1] === 'm' ? Number(t[2]) : null), kitModelId: r.kit_model_id ?? (t?.[1] === 'k' ? Number(t[2]) : null), box: t?.[1] === 'p' };
	});
	// An empty name for the last one asked: this program doesn't group its invoices.
	const groups = (await ctx.core?.gearGroups?.([...gear.map((g) => ({ modelId: g.modelId, kitModelId: g.kitModelId })), {}], 'invoice')) ?? [];
	const on = !!groups[groups.length - 1]?.name;
	const went = bookingId && rows.some((r) => r.from_lines) ? await wentOn(ctx.db, bookingId) : new Map<number, string[]>();
	// A package's own pieces are counted first, then the ones beside it (index.ts, goneOf).
	const codes = new Map<T, string[]>();
	for (const r of [...rows].sort((x, y) => (/^p/.test(x.target ?? '') ? 0 : 1) - (/^p/.test(y.target ?? '') ? 0 : 1))) {
		const got = takes(r.from_lines).flatMap((x) => (went.get(x.line) ?? []).splice(0, x.n));
		if (got.length) codes.set(r, got.sort(byName));
	}
	// Others on the paper have codes: a line with none says why. Counted stock has no codes, so it is never one of them.
	const single = codes.size ? await unscanned(ctx.db, bookingId!) : new Set<number>();
	return rows.map((r, i) => {
		const waits = !codes.has(r) && takes(r.from_lines).some((x) => single.has(x.line)) && !/never went out/i.test(r.detail ?? '');
		// Typed by hand and charged by the day, it is gear that isn't in the catalog: with the gear that has no group.
		const g = gear[i], typed = r.kind === 'other' && byTheDay(r);
		const group = !on ? null : typed ? groups[groups.length - 1] : r.kind !== 'rental' ? null : g.box ? PACKAGES : g.modelId || g.kitModelId ? groups[i] : null;
		return {
			...r, grp: group?.name || null, grp_sort: group?.name ? group.sort : null,
			...(codes.has(r) ? { codes: JSON.stringify(codes.get(r)) } : {}),
			...(waits ? { detail: [WAITS, r.detail].filter(Boolean).join('. ') } : {})
		};
	});
}
/** How much of the gear is named under a line that is for all of it. */
const NAMED = 440;
/**
 * The gear of a booking, for a line that charges for all of it at once (a part of the bill, days added since): what it is
 * in words, and its booking lines, so the codes of what went out stand beside it.
 */
export async function gearFor(db: Db, bookingId: number): Promise<{ words: string; from: Array<{ line: number; n: number }> }> {
	const rows = await db.all<{ id: number; name: string; qty: number }>(
		`SELECT l.id, coalesce(k.name, m.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models k ON k.id = l.kit_model_id WHERE l.booking_id = ? AND l.qty > 0 ORDER BY l.id`,
		bookingId
	);
	const by = new Map<string, number>();
	for (const r of rows) by.set(r.name, (by.get(r.name) ?? 0) + Number(r.qty));
	const all = [...by].sort(([a], [b]) => byName(a, b)).map(([name, n]) => (n > 1 ? `${n} × ${name}` : name));
	let n = 0;
	for (let length = 0; n < all.length && (length += all[n].length + 2) <= NAMED; ) n++;
	return { words: all.length ? `For ${all.slice(0, n).join(', ')}${n < all.length ? ` and ${all.length - n} more` : ''}` : '', from: rows.map((r) => ({ line: Number(r.id), n: Number(r.qty) })) };
}

/** What a line takes of the booking's lines, as `from_lines` keeps it. */
function takes(raw: string | null | undefined): Array<{ line: number; n: number }> {
	if (!raw) return [];
	try {
		const v = JSON.parse(raw);
		return Array.isArray(v) ? v.map((x) => ({ line: Number(x?.line), n: Math.max(0, Number(x?.n) || 0) })).filter((x) => Number.isInteger(x.line)) : [];
	} catch {
		return [];
	}
}

/**
 * What went out on an invoice's lines after it was issued, for its page: the paper keeps the codes it was sent with.
 * @param inv The issued invoice.
 * @param rows Its lines as they are kept.
 * @returns "Camcorder G77YQP" for each line with more now; nothing for an invoice without a booking.
 */
export async function outSince(ctx: { db: Db }, inv: { booking_id: number | null }, rows: Array<StoredLine & OfGear>): Promise<string[]> {
	if (!inv.booking_id) return [];
	const now = await withParts({ db: ctx.db }, rows.map((r) => ({ ...r, codes: null })), inv.booking_id);
	return rows.flatMap((r, i) => {
		const had = new Set(strings(r.codes)), more = strings(now[i].codes).filter((c) => !had.has(c));
		return more.length ? [`${r.name || r.label} ${more.join(', ')}`] : [];
	});
}

/** Writes a draft's groups and codes on its lines, as it is issued or sent: from then on they are its own. */
export async function fixParts(ctx: { db: Db; core?: Core }, table: string, rows: Array<StoredLine & OfGear & { id: number }>, bookingId?: number | null) {
	for (const r of await withParts(ctx, rows, bookingId)) await ctx.db.run(
		`UPDATE ${table} SET grp = ?, grp_sort = ?, codes = ?, detail = ? WHERE id = ?`, r.grp ?? null, r.grp_sort ?? null, r.codes ?? null,
		r.detail ?? null, r.id
	);
}
