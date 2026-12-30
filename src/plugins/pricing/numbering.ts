// Numbering rules per kind of document (Pricing → Numbering): a prefix, the next number, and whether it starts again
// at 1 each year (with the year in the number: INV-2026-0001) or runs on (INV-0001). A number is claimed inside the
// transaction that issues the document and written to one register of every number ever handed out
// (`p_pricing_numbers`, its number the primary key): a number in it is never handed out again, whatever an
// administrator sets "next" to, and a voided document keeps its number spent. The pure half is unit-tested
// (tests/unit/rental-documents.test.ts); `claimNumber` is the only writer.
import type { HookContext } from '../../lib/plugin-api.ts';
import { toDay } from '../kit.ts';

export const NUMBERS = 'p_pricing_numbers';
export const RULES = 'p_pricing_number_rules';

/** Every kind of document Pricing numbers, with what people call it and the prefix it starts with. */
export const DOC_KINDS = {
	invoice: { label: 'Invoices', prefix: 'INV' },
	quote: { label: 'Quotes', prefix: 'Q' },
	credit: { label: 'Credit notes', prefix: 'CN' },
	proforma: { label: 'Proformas', prefix: 'PF' },
	receipt: { label: 'Counter receipts', prefix: 'RC' },
	contract: { label: 'Contracts', prefix: 'CT' },
	delivery: { label: 'Delivery notes', prefix: 'DN' }
} as const;
export type DocKind = keyof typeof DOC_KINDS;
export const DOC_KIND_KEYS = Object.keys(DOC_KINDS) as DocKind[];
export const isDocKind = (k: string): k is DocKind => Object.hasOwn(DOC_KINDS, k);

export interface NumberRule {
	prefix: string;
	/** The number the next document takes (or the first free one after it). */
	next: number;
	/** Start again at 1 each year, with the year in the number. */
	yearly: boolean;
	/** The year `next` belongs to (for a yearly rule); null before the first number. */
	year: string | null;
}
export const NEXT_MAX = 9_999_999;
export const PREFIX = /^[A-Z][A-Z0-9]{0,11}$/;

export const defaultRule = (kind: DocKind): NumberRule => ({ prefix: DOC_KINDS[kind].prefix, next: 1, yearly: true, year: null });

/** "INV-2026-0007" or "INV-0007": four digits at least, more once it runs past 9,999. */
export function formatNumber(prefix: string, year: string | null, n: number): string {
	return `${prefix}-${year ? `${year}-` : ''}${String(n).padStart(4, '0')}`;
}

/** The number a rule would give next in `year`, skipping every number already handed out (`taken`). A yearly rule
 *  whose year has passed starts again at 1. Answers the number and the rule as it is after handing it out. */
export function planNumber(rule: NumberRule, year: string, taken: (n: string) => boolean): { number: string; n: number; rule: NumberRule } {
	let n = rule.yearly && rule.year !== year ? 1 : Math.max(1, Math.floor(rule.next));
	const y = rule.yearly ? year : null;
	// Never reused: a number someone already has is skipped, however "next" was set.
	for (let i = 0; i < 1_000_000 && taken(formatNumber(rule.prefix, y, n)); i++) n++;
	return { number: formatNumber(rule.prefix, y, n), n, rule: { ...rule, next: n + 1, year: rule.yearly ? year : rule.year } };
}

/** An administrator's rule from the form, or words saying what is wrong with each field. */
export function readRule(f: FormData, kind: DocKind): { ok: true; rule: Omit<NumberRule, 'year'> } | { ok: false; errors: Record<string, string>; values: Record<string, string> } {
	const prefix = String(f.get('prefix') ?? '').trim().toUpperCase();
	const nextText = String(f.get('next') ?? '').trim();
	const yearly = f.get('yearly') === 'yes' || f.get('yearly') === 'on';
	const errors: Record<string, string> = {};
	if (!PREFIX.test(prefix)) errors.prefix = `Letters and digits only, starting with a letter, 1 to 12 of them (like ${DOC_KINDS[kind].prefix}).`;
	const next = Number(nextText);
	if (!/^\d{1,7}$/.test(nextText) || !Number.isInteger(next) || next < 1 || next > NEXT_MAX) errors.next = `A whole number from 1 to ${NEXT_MAX.toLocaleString('en-US')}.`;
	if (Object.keys(errors).length) return { ok: false, errors, values: { prefix, next: nextText } };
	return { ok: true, rule: { prefix, next, yearly } };
}

type Db = HookContext['db'];

/** The rule for a kind as stored, or the default (its `next` worked out from the numbers it already handed out). */
export async function ruleOf(db: Db, kind: DocKind, year: string): Promise<NumberRule> {
	const r = await db.get<{ prefix: string; next: number; yearly: number; year: string | null }>(`SELECT prefix, next, yearly, year FROM ${RULES} WHERE kind = ?`, kind);
	if (r) return { prefix: r.prefix, next: Number(r.next), yearly: !!Number(r.yearly), year: r.year };
	const d = defaultRule(kind);
	// Before any rule was saved: carry on from the highest number this kind already has this year (an older install).
	const used = await usedLike(db, d.prefix, year);
	let most = 0;
	for (const u of used) {
		const m = new RegExp(`^${d.prefix}-${year}-(\\d+)$`).exec(u);
		if (m) most = Math.max(most, Number(m[1]));
	}
	return { ...d, next: most + 1, year };
}

async function usedLike(db: Db, prefix: string, year: string | null): Promise<string[]> {
	return (await db.all<{ number: string }>(`SELECT number FROM ${NUMBERS} WHERE number LIKE ?`, `${prefix}-${year ? `${year}-` : ''}%`)).map((r) => r.number);
}

/** Claim the next number of a kind. Call it inside the transaction that writes the document: the register's primary
 *  key refuses a number twice, so two documents can never share one, and none is ever handed out again. */
export async function claimNumber(ctx: Pick<HookContext, 'db' | 'now' | 'zone'>, kind: DocKind, ref: number | null): Promise<string> {
	const year = toDay(ctx.now, ctx.zone).slice(0, 4);
	const rule = await ruleOf(ctx.db, kind, year);
	const taken = new Set(await usedLike(ctx.db, rule.prefix, rule.yearly ? year : null));
	const plan = planNumber(rule, year, (n) => taken.has(n));
	await register(ctx, kind, plan.number, ref);
	await saveRule(ctx.db, kind, plan.rule);
	return plan.number;
}

/** Put a number in the register (a quote's version, A or B, takes its own). Refused (throws) when it is there. */
export async function register(ctx: Pick<HookContext, 'db' | 'now'>, kind: DocKind, number: string, ref: number | null) {
	await ctx.db.run(`INSERT INTO ${NUMBERS} (number, kind, ref, at) VALUES (?, ?, ?, ?)`, number, kind, ref, ctx.now.toISOString());
}

export async function saveRule(db: Db, kind: DocKind, r: NumberRule) {
	const had = await db.get(`SELECT 1 AS x FROM ${RULES} WHERE kind = ?`, kind);
	if (had) await db.run(`UPDATE ${RULES} SET prefix = ?, next = ?, yearly = ?, year = ? WHERE kind = ?`, r.prefix, r.next, r.yearly ? 1 : 0, r.year, kind);
	else await db.run(`INSERT INTO ${RULES} (kind, prefix, next, yearly, year) VALUES (?, ?, ?, ?, ?)`, kind, r.prefix, r.next, r.yearly ? 1 : 0, r.year);
}

/** What the next number will be, without claiming it (for the settings page). */
export async function peekNumber(ctx: Pick<HookContext, 'db' | 'now' | 'zone'>, kind: DocKind): Promise<string> {
	const year = toDay(ctx.now, ctx.zone).slice(0, 4);
	const rule = await ruleOf(ctx.db, kind, year);
	const taken = new Set(await usedLike(ctx.db, rule.prefix, rule.yearly ? year : null));
	return planNumber(rule, year, (n) => taken.has(n)).number;
}

export const NUMBERING_MIGRATION = `CREATE TABLE ${NUMBERS} (number TEXT PRIMARY KEY, kind TEXT NOT NULL, ref INTEGER, at TEXT NOT NULL);
 CREATE TABLE ${RULES} (kind TEXT PRIMARY KEY, prefix TEXT NOT NULL, next INTEGER NOT NULL, yearly INTEGER NOT NULL DEFAULT 1, year TEXT);
 INSERT INTO ${NUMBERS} (number, kind, ref, at) SELECT number, 'invoice', id, coalesce(issued_at, created_at) FROM p_pricing_invoices WHERE number IS NOT NULL;
 INSERT INTO ${NUMBERS} (number, kind, ref, at) SELECT number, 'quote', id, coalesce(sent_at, created_at) FROM p_pricing_quotes WHERE number IS NOT NULL;
 INSERT INTO ${NUMBERS} (number, kind, ref, at) SELECT number, 'credit', id, at FROM p_pricing_credits;`;
