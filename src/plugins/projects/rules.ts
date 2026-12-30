// Projects' rules, pure (tests/unit/projects.test.ts): the status list and its moves, delivery windows and drivers,
// services, the lock, and job results. Money is whole cents throughout; one function (`results`) adds a project up
// for its page, its frozen copy at close, and the tests.
import { formatMoney, parseMoney } from '../../lib/money.ts';
import { percentOf } from '../../lib/job-result.ts';
import type { BookingResult } from '../../lib/plugin-api.ts';

export const DEFAULT_STATUSES = ['Enquiry', 'Confirmed', 'On hire', 'Returned', 'Invoiced', 'Closed'];
export const DEFAULT_TYPES = ['Feature film', 'Commercial', 'Music video', 'TV series', 'Event', 'Other'];
export const UNITS = { hour: ['hour', 'hours'], day: ['day', 'days'], each: ['each', 'each'] } as const;
/** What a price is for, in words: “An hour”, “A day”, “Each”. */
export const perUnit = (u: string) => (u === 'each' ? 'Each' : u === 'hour' ? 'An hour' : `A ${u}`);
export type Unit = keyof typeof UNITS;
export const DELIVERY_KINDS = { delivery: 'Delivery', collection: 'Collection' } as const;
export const MAX_CENTS = 100_000_000;

/** A setting of one item per line, cleaned: trimmed, at most 60 characters each, no repeats (any case), at most 20. */
export function parseList(text: unknown, fallback: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of String(text ?? '').split(/\r?\n/)) {
		const v = raw.replace(/\s+/g, ' ').trim().slice(0, 60);
		if (!v || seen.has(v.toLowerCase())) continue;
		seen.add(v.toLowerCase());
		out.push(v);
		if (out.length >= 20) break;
	}
	return out.length >= 2 ? out : fallback;
}

/** A status as stored: its words in lower case ("on hire"). A renamed status in the list leaves old projects on the
 *  old words, shown as they are. */
export const statusKey = (label: string) => label.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);

/** The statuses in order; the last one is the closed, locked one (reached only by Close and lock). */
export function lifecycle(list: string[]): { keys: string[]; labels: Record<string, string>; closed: string } {
	const keys = list.map(statusKey);
	return { keys, labels: Object.fromEntries(list.map((l) => [statusKey(l), l])), closed: keys[keys.length - 1] };
}

/** Why a project can't move from `from` to `to` by the status list (null when it can). */
export function statusMoveProblem(from: string, to: string, list: string[], locked: boolean): string | null {
	const l = lifecycle(list);
	if (locked) return 'This project is closed. An administrator reopens it first.';
	if (!l.keys.includes(to)) return 'Choose a status from the list.';
	if (to === l.closed) return `“${l.labels[to]}” is reached with Close and lock, which freezes the results.`;
	if (to === from) return 'It already has that status.';
	return null;
}

/** Typed money ("25.00", "12,50", "€1 250,5") as whole cents through the shared parser; null when it isn't an
 *  amount (or is negative, or too large). */
export const parseCents = (v: unknown): number | null => parseMoney(v, MAX_CENTS);
export const money = formatMoney;

/** A service as staff define it. */
export interface ServiceInput { name: string; unit: string; rateCents: number | null; costCents: number | null }
export function serviceProblem(s: ServiceInput): { field: string; message: string } | null {
	if (!s.name.trim()) return { field: 'name', message: 'Name the service, like “Technician day”.' };
	if (s.name.length > 80) return { field: 'name', message: 'Keep the name under 80 characters.' };
	if (!(s.unit in UNITS)) return { field: 'unit', message: 'Choose hour, day or each.' };
	if (s.rateCents === null) return { field: 'rate', message: 'Write the price, like 350.00 (0 for free).' };
	if (s.costCents === null) return { field: 'cost', message: 'Write what it costs you, like 200.00 (0 if nothing).' };
	return null;
}

/** "3 days × $350.00" */
export function serviceWords(qty: number, unit: string, rateCents: number, currency: string): string {
	const u = UNITS[unit as Unit] ?? UNITS.each;
	return unit === 'each' ? `${qty} × ${money(rateCents, currency)}` : `${qty} ${qty === 1 ? u[0] : u[1]} × ${money(rateCents, currency)}`;
}

/** How many of a service: a whole number from 1 to 999, or halves for hours and days (kept as hundredths: 1.5 → 150).
 *  Stored as hundredths so 1.5 hours prices exactly; null when it isn't one. */
export function parseQty(v: unknown, unit: string): number | null {
	const t = String(v ?? '').trim();
	if (unit === 'each' ? !/^\d{1,3}$/.test(t) : !/^\d{1,3}(\.5|\.0|\.50|\.00)?$/.test(t)) return null;
	const h = Math.round(Number(t) * 100);
	return h >= 50 && h <= 99_900 ? h : null;
}
/** A line's amount: qty (in hundredths) × unit, to the cent. */
export const lineCents = (qtyHundredths: number, unitCents: number) => Math.round((qtyHundredths * unitCents) / 100);
export const qtyText = (qtyHundredths: number) => (qtyHundredths % 100 ? (qtyHundredths / 100).toFixed(1) : String(qtyHundredths / 100));

/** A service line as a bill line: a whole quantity stays one; a part quantity (1.5 hours) is one line priced as a
 *  whole, its quantity in the words, so Pricing's whole-number quantities still add up to the same cents. */
export function asCharge(l: { name: string; unit: string; qty: number; rateCents: number }, currency: string): { label: string; qty: number; unitCents: number } {
	if (l.qty % 100 === 0) return { label: l.name, qty: l.qty / 100, unitCents: l.rateCents };
	return { label: `${l.name}: ${qtyText(l.qty)} ${(UNITS[l.unit as Unit] ?? UNITS.each)[1]} at ${money(l.rateCents, currency)}`, qty: 1, unitCents: lineCents(l.qty, l.rateCents) };
}

/** Why a delivery or collection window can't be saved (null when it can). It has to sit inside the booking's times:
 *  gear can't be delivered before it is booked out, or collected after it is due back. */
export function deliveryProblem(w: { start: Date | null; end: Date | null; pickupAt: Date; returnAt: Date; bookingStatus: string }): { field: string; message: string } | null {
	if (!['reserved', 'out'].includes(w.bookingStatus)) return { field: 'start', message: 'Only a booking that is reserved or out can have a delivery or collection.' };
	if (!w.start) return { field: 'start', message: 'Enter when the window starts.' };
	if (!w.end) return { field: 'end', message: 'Enter when the window ends.' };
	if (!(w.end > w.start)) return { field: 'end', message: 'The window has to end after it starts.' };
	if (w.end.getTime() - w.start.getTime() > 24 * 3600_000) return { field: 'end', message: 'A window can be at most 24 hours.' };
	if (w.start < w.pickupAt || w.end > w.returnAt) return { field: 'start', message: 'The window has to be inside the booking’s times. Change the window, or the booking’s times first.' };
	return null;
}

/** The first of a driver's other windows this one overlaps, or null. */
export function driverClash<T extends { start: Date; end: Date }>(w: { start: Date; end: Date }, others: T[]): T | null {
	return others.find((o) => o.start < w.end && w.start < o.end) ?? null;
}

/** Why a project's jobs, services, deliveries and costs can't change now (null when they can). */
export const lockProblem = (p: { locked_at: string | null }) => (p.locked_at ? 'This project is closed and locked. An administrator reopens it to change it.' : null);

export interface ResultsInput {
	currency: string;
	/** Each job and what it earns, as the core adds it up (src/lib/job-result.ts): the same as on the booking's own page. */
	jobs: Array<{ name: string; result: BookingResult }>;
	/** Services on the project itself, not on a job. Quantity in hundredths. */
	services: Array<{ name: string; qty: number; rateCents: number; costCents: number }>;
	costs: Array<{ label: string; cents: number }>;
}
export interface Results {
	currency: string;
	income: Array<{ label: string; cents: number; estimated: boolean }>;
	costs: Array<{ label: string; cents: number }>;
	incomeCents: number;
	costCents: number;
	marginCents: number;
	/** Margin as a percent of income, one decimal, or null with no income or with something missing. */
	marginPct: number | null;
	estimated: boolean;
	/** What isn't in it, in words. Not there on a result frozen before 0.37. */
	missing?: string[];
	/** The rights somebody needs to see it. */
	permissions?: string[];
}
/** A project's job results: every job's own result, the services on the project itself and its costs. Every sum counts once. */
export function results(r: ResultsInput): Results {
	const known = (rows: BookingResult['income']) => rows.filter((x) => !x.missing);
	const income: Results['income'] = [
		...r.jobs.flatMap((j) => known(j.result.income).map((x) => ({ label: `${j.name}: ${x.label}`, cents: x.cents, estimated: x.stage === 'planned' }))),
		...r.services.map((s) => ({ label: `${s.name} (${qtyText(s.qty)}) on the project`, cents: lineCents(s.qty, s.rateCents), estimated: false }))
	];
	const costs: Results['costs'] = [
		...r.jobs.flatMap((j) => known(j.result.costs).filter((x) => x.cents > 0).map((x) => ({ label: `${j.name}: ${x.label}`, cents: x.cents }))),
		...r.services.filter((s) => s.costCents > 0).map((s) => ({ label: `${s.name} (${qtyText(s.qty)}) on the project`, cents: lineCents(s.qty, s.costCents) })),
		...r.costs.map((c) => ({ label: c.label, cents: c.cents }))
	];
	const incomeCents = income.reduce((n, x) => n + x.cents, 0);
	const costCents = costs.reduce((n, x) => n + x.cents, 0);
	const marginCents = incomeCents - costCents, missing = r.jobs.flatMap((j) => j.result.missing.map((x) => `${j.name}: ${x}`));
	return {
		currency: r.currency, income, costs, incomeCents, costCents, marginCents, estimated: income.some((x) => x.estimated),
		marginPct: missing.length ? null : percentOf(marginCents, incomeCents), missing, permissions: [...new Set(r.jobs.flatMap((j) => j.result.permissions))]
	};
}
