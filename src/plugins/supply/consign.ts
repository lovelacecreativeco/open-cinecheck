// Consignments (opencinecheck.com/docs/developers/notes/compared section 1): gear owned by someone else that you rent out, with their share.
//
// A consignor is a supplier on this plugin's list or a CRM company. A consignment marks items (by their label codes) or
// some of a counted model's pieces as theirs, with a share (a percent of rental income, or a fixed amount a day for
// each piece), a start day and an optional end. They are ordinary stock: nothing about availability changes.
//
// When an invoice for a booking that used consigned gear is paid in full, Pricing calls this plugin's `invoicePaid`
// service in the payment's transaction. Its gear lines are read through Pricing's `paidRental` service, and the
// owner's share of each line (consign-rules.ts, one pure rule) is written to the owed ledger, once per consignment
// and line. A statement per owner and period (page and PDF) shows what went out, income, their share and what was
// paid out; administrators record payouts. Ending a consignment returns or retires its items (`core.retireItems`,
// or counted pieces off what is on hand through `core.moveCounted`), refused while one is out or a booking relies on
// them, naming the bookings. Audited with ids and counts only.
import type { Block, FieldBlock, HookContext, PageContext, PluginDb } from '../../lib/plugin-api.ts';
import { day, intOf, kept, refuse, str, toDay } from '../kit.ts';
import { moneyInputText } from '../../lib/money.ts';
import { money, parseMoney, cur } from './rules.ts';
import {
	consignProblem, consignShares, countedUnits, payoutProblem, parsePercent, percentWords, readOwner, runsOn, statementTotals, type Owner, type ShareKind, type ShareLine
} from './consign-rules.ts';
import { gearChoices, gearName, suppliersList } from './orders.ts';
import { readGear } from './orders.ts';
import { tabs } from './pages.ts';

export const CS = 'p_supply_consignments';
export const CI = 'p_supply_consigned_items';
export const CO = 'p_supply_consign_owed';
export const CP = 'p_supply_consign_payouts';
const ID = 'supply';

export const CONSIGN_SQL = `CREATE TABLE ${CS} (
	id INTEGER PRIMARY KEY, owner TEXT NOT NULL, model_id INTEGER NOT NULL REFERENCES models(id), option_id INTEGER REFERENCES model_options(id),
	units INTEGER NOT NULL CHECK (units BETWEEN 1 AND 100000), counted INTEGER NOT NULL DEFAULT 0,
	share_kind TEXT NOT NULL CHECK (share_kind IN ('percent', 'per_day')), share_bp INTEGER NOT NULL DEFAULT 0 CHECK (share_bp BETWEEN 0 AND 10000), per_day_cents INTEGER NOT NULL DEFAULT 0 CHECK (per_day_cents >= 0),
	start_on TEXT NOT NULL, end_on TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')), ended_how TEXT, ended_at TEXT,
	created_at TEXT NOT NULL, created_by INTEGER REFERENCES staff(id)
);
CREATE INDEX ${CS}_model ON ${CS}(model_id, status);
CREATE INDEX ${CS}_owner ON ${CS}(owner);
CREATE TABLE ${CI} (consignment_id INTEGER NOT NULL REFERENCES ${CS}(id), item_id INTEGER NOT NULL UNIQUE REFERENCES items(id), PRIMARY KEY (consignment_id, item_id));
CREATE TABLE ${CO} (
	id INTEGER PRIMARY KEY, consignment_id INTEGER NOT NULL REFERENCES ${CS}(id), owner TEXT NOT NULL, invoice_id INTEGER NOT NULL, invoice_number TEXT, line_id INTEGER NOT NULL,
	booking_id INTEGER, units INTEGER NOT NULL, base_cents INTEGER NOT NULL, share_cents INTEGER NOT NULL CHECK (share_cents >= 0), currency TEXT NOT NULL, label TEXT NOT NULL, at TEXT NOT NULL,
	UNIQUE (consignment_id, line_id)
);
CREATE INDEX ${CO}_owner ON ${CO}(owner, at);
CREATE TABLE ${CP} (
	id INTEGER PRIMARY KEY, owner TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), currency TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '',
	paid_on TEXT NOT NULL, at TEXT NOT NULL, staff_id INTEGER REFERENCES staff(id)
);
CREATE INDEX ${CP}_owner ON ${CP}(owner, paid_on);`;

export interface Consignment {
	id: number; owner: string; model_id: number; option_id: number | null; units: number; counted: number; share_kind: ShareKind;
	share_bp: number; per_day_cents: number; start_on: string; end_on: string | null; status: 'active' | 'ended'; ended_how: string | null;
	ended_at: string | null; created_at: string
}
type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'settings'> & { staffId?: number | null };
export const consignNumber = (id: number) => `CS-${id}`;
export const shareText = (c: Pick<Consignment, 'share_kind' | 'share_bp' | 'per_day_cents'>, currency: string) =>
	c.share_kind === 'percent' ? `${percentWords(c.share_bp)} of rental income` : `${money(c.per_day_cents, currency)} a day for each piece`;
/** The boxes for an owner's share, as it is now when it has one. */
export const shareFields = (currency: string, now?: Pick<Consignment, 'share_kind' | 'share_bp' | 'per_day_cents'>): FieldBlock[] => [
	{
		name: 'kind', label: 'They are paid', type: 'select', required: true, value: now?.share_kind ?? 'percent',
		options: [{ value: 'percent', label: 'A percent of rental income' }, { value: 'per_day', label: 'A fixed amount a day for each piece' }]
	},
	{ name: 'percent', label: 'Percent', type: 'text', max: 20, hint: 'Like 40.', showWhen: { field: 'kind', value: 'percent' }, value: now?.share_kind === 'percent' ? percentWords(now.share_bp).replace('%', '') : undefined },
	{ name: 'per_day', label: `A day for each piece (${currency})`, type: 'text', hint: 'Like 15.00.', showWhen: { field: 'kind', value: 'per_day' }, value: now?.share_kind === 'per_day' ? moneyInputText(now.per_day_cents) : undefined }
];

class Undo extends Error {}
async function inTx<T>(ctx: Pick<HookContext, 'core'>, fn: () => Promise<T>): Promise<T | { ok: false; message: string }> {
	try {
		return await ctx.core.transaction(fn);
	} catch (e) {
		if (e instanceof Undo) return { ok: false, message: e.message };
		throw e;
	}
}

// ---- Owners ----

/** Everyone gear can be consigned by: suppliers, and CRM companies while the CRM is installed. */
export async function ownerChoices(ctx: Pick<HookContext, 'db' | 'core'>) {
	const out = (await suppliersList(ctx.db)).map((s) => ({ value: `s${s.id}`, label: `${s.name} (supplier)` }));
	const cos = (await ctx.core.use('crm', 'companies', {})) as Array<{ id: number; name: string }> | null;
	for (const c of cos ?? []) out.push({ value: `c${c.id}`, label: `${c.name} (company)` });
	return out;
}
/** The owner's name, or null for one that doesn't exist (any more). */
export async function ownerName(ctx: Pick<HookContext, 'db' | 'core'>, owner: string): Promise<string | null> {
	const o = readOwner(owner);
	if (!o) return null;
	if (o.kind === 's') return (await ctx.db.get<{ name: string }>(`SELECT name FROM p_supply_suppliers WHERE id = ?`, o.id))?.name ?? null;
	const c = (await ctx.core.use('crm', 'companies', { ids: [o.id] })) as Array<{ id: number; name: string }> | null;
	return c?.find((x) => Number(x.id) === o.id)?.name ?? null;
}

const itemsOf = async (db: PluginDb, id: number) => (await db.all<{ item_id: number }>(`SELECT item_id FROM ${CI} WHERE consignment_id = ? ORDER BY item_id`, id)).map((r) => Number(r.item_id));

// ---- Making and ending ----

export interface ConsignIn {
	owner: string; modelId: number; optionId: number | null; kind: string; bp: number | null; perDayCents: number | null; start: string;
	end: string; units: number | null; codes: string[]
}

export async function createConsignment(ctx: Ctx, v: ConsignIn): Promise<{ ok: true; id: number } | { ok: false; message: string; field?: string }> {
	const m = await ctx.db.get<{ tracking: string; options: number }>(
		`SELECT tracking, (SELECT count(*) FROM model_options o WHERE o.model_id = models.id) AS options FROM models WHERE id = ?`, v.modelId
	);
	if (!m) return { ok: false, field: 'gear', message: 'Choose the gear from the list.' };
	const counted = m.tracking === 'bulk';
	const p = consignProblem({ kind: v.kind as ShareKind, bp: v.bp, perDayCents: v.perDayCents, start: v.start, end: v.end, units: v.units, counted, codes: v.codes.length });
	if (p) return { ok: false, ...p };
	if (!(await ownerName(ctx, v.owner))) return { ok: false, field: 'owner', message: 'Choose who owns the gear: a supplier, or a company in the CRM.' };
	if (v.optionId !== null
		&& !(await ctx.db.get(
			`SELECT 1 AS x FROM model_options WHERE id = ? AND model_id = ?`, v.optionId, v.modelId
		))) return { ok: false, field: 'gear', message: 'That option isn’t one of this model’s.' };
	if (counted && v.optionId === null && Number(m.options) > 0) return { ok: false, field: 'gear', message: 'This counted model has options: choose which option’s pieces are theirs.' };
	return inTx(ctx, async () => {
		let items: number[] = [];
		let units = v.units ?? 0;
		if (counted) {
			const stock = v.optionId === null
				? await ctx.db.get<{ n: number }>(`SELECT on_hand AS n FROM models WHERE id = ?`, v.modelId)
				: await ctx.db.get<{ n: number }>(`SELECT on_hand AS n FROM model_options WHERE id = ?`, v.optionId);
			const already = Number((await ctx.db.get<{ n: number }>(
				`SELECT coalesce(sum(units), 0) AS n FROM ${CS} WHERE model_id = ? AND coalesce(option_id, 0) = ? AND counted = 1 AND status = 'active'`,
				v.modelId, v.optionId ?? 0
			))?.n ?? 0);
			const free = Number(stock?.n ?? 0) - already;
			if (units > free) throw new Undo(
				free > 0
					? `Only ${free} of these pieces on hand aren’t consigned already. Add the owner’s pieces to stock on the model’s page first.`
					: 'Every piece on hand is consigned already. Add the owner’s pieces to stock on the model’s page first.'
			);
		} else {
			const wanted = [...new Set(v.codes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
			const rows = await ctx.db.all<{ id: number; code: string; model_id: number; option_id: number | null; status: string }>(
				`SELECT id, code, model_id, option_id, status FROM items WHERE upper(code) IN (${wanted.map(() => '?').join(', ')})`, ...wanted
			);
			const byCode = new Map(rows.map((r) => [r.code.toUpperCase(), r]));
			const bad: string[] = [];
			for (const c of wanted) {
				const r = byCode.get(c);
				if (!r) bad.push(`${c} isn’t a label here`);
				else if (Number(r.model_id) !== v.modelId) bad.push(`${c} is another model`);
				else if (v.optionId !== null && Number(r.option_id) !== v.optionId) bad.push(`${c} is another option`);
				else if (r.status === 'retired') bad.push(`${c} is retired`);
				else if (await ctx.db.get(`SELECT 1 AS x FROM ${CI} WHERE item_id = ?`, r.id)) bad.push(`${c} is consigned already`);
			}
			if (bad.length) throw new Undo(`Not consigned: ${bad.join('; ')}.`);
			items = wanted.map((c) => Number(byCode.get(c)!.id));
			units = items.length;
		}
		const r = await ctx.db.run(
			`INSERT INTO ${CS} (owner, model_id, option_id, units, counted, share_kind, share_bp, per_day_cents, start_on, end_on, status, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
			v.owner, v.modelId, v.optionId, units, counted ? 1 : 0, v.kind, v.kind === 'percent' ? v.bp : 0, v.kind === 'per_day' ? v.perDayCents : 0, v.start, v.end || null, ctx.now.toISOString(), ctx.staffId ?? null
		);
		const id = Number(r.lastInsertRowid);
		for (const i of items) await ctx.db.run(`INSERT INTO ${CI} (consignment_id, item_id) VALUES (?, ?)`, id, i);
		await ctx.core.audit('supply_consignment_made', 'consignment', id, { model: v.modelId, units, items: items.length });
		return { ok: true as const, id };
	});
}

/** Another share for its owner, from now on: what paid invoices owe them already stays as it was written down. */
export async function changeShare(ctx: Ctx, id: number, v: { kind: string; bp: number | null; perDayCents: number | null }): Promise<{ ok: boolean; message: string; field?: string }> {
	const c = await ctx.db.get<Consignment>(`SELECT * FROM ${CS} WHERE id = ?`, id);
	if (!c) return { ok: false, message: 'That consignment doesn’t exist.' };
	if (c.status !== 'active') return { ok: false, message: 'It has ended already.' };
	const p = consignProblem({ kind: v.kind as ShareKind, bp: v.bp, perDayCents: v.perDayCents, start: c.start_on, end: c.end_on ?? '', units: Number(c.units), counted: !!Number(c.counted), codes: Number(c.units) });
	if (p) return { ok: false, ...p };
	const bp = v.kind === 'percent' ? v.bp! : 0, cents = v.kind === 'per_day' ? v.perDayCents! : 0;
	if (v.kind === c.share_kind && bp === Number(c.share_bp) && cents === Number(c.per_day_cents)) return { ok: true, message: 'That is their share already.' };
	await ctx.db.run(`UPDATE ${CS} SET share_kind = ?, share_bp = ?, per_day_cents = ? WHERE id = ? AND status = 'active'`, v.kind, bp, cents, id);
	await ctx.core.audit('supply_consignment_share', 'consignment', id, {});
	return { ok: true, message: `Their share is ${shareText({ share_kind: v.kind as ShareKind, share_bp: bp, per_day_cents: cents }, cur(ctx.settings))} now. Invoices paid before keep the old one.` };
}

/** End a consignment: its items are retired (back with the owner, or retired here), counted pieces leave what is on
 *  hand. Refused while one is out or a booking relies on them, naming the bookings; then nothing changes. */
export async function endConsignment(ctx: Ctx, id: number, how: 'returned' | 'retired'): Promise<{ ok: boolean; message: string }> {
	return inTx(ctx, async () => {
		const c = await ctx.db.get<Consignment>(`SELECT * FROM ${CS} WHERE id = ?`, id);
		if (!c) throw new Undo('That consignment doesn’t exist.');
		if (c.status !== 'active') throw new Undo('It has ended already.');
		const who = (await ownerName(ctx, c.owner)) ?? 'the owner';
		const today = toDay(ctx.now, ctx.zone);
		const before = await ctx.core.stockFits(c.model_id);
		if (c.counted) {
			if (!ctx.core.moveCounted) throw new Undo('This version of the program can’t take counted pieces off stock. Set the count on the model’s page instead.');
			const r = await ctx.core.moveCounted({ modelId: c.model_id, optionId: c.option_id, gone: c.units });
			if (!r.ok) throw new Undo(`Not ended: ${r.message}`);
		} else {
			const items = await itemsOf(ctx.db, id);
			const r = await ctx.core.retireItems(
				items,
				how === 'returned'
					? `Consigned by ${who} (${consignNumber(id)}): back with them on ${day(ctx.now, ctx.zone)}.`
					: `Consigned by ${who} (${consignNumber(id)}): retired on ${day(ctx.now, ctx.zone)}.`
			);
			if (!r.ok) throw new Undo(`Not ended: ${r.message}`);
		}
		const after = await ctx.core.stockFits(c.model_id);
		if (before.fits && !after.fits) throw new Undo(`Not ended: bookings rely on ${consignNumber(id)} (${after.holders}). Change those bookings first.`);
		await ctx.db.run(
			`UPDATE ${CS} SET status = 'ended', ended_how = ?, ended_at = ?, end_on = CASE WHEN end_on IS NULL OR end_on > ? THEN ? ELSE end_on END WHERE id = ? AND status = 'active'`,
			how, ctx.now.toISOString(), today, today, id
		);
		await ctx.core.audit('supply_consignment_ended', 'consignment', id, { units: c.units, returned: how === 'returned' });
		return {
			ok: true,
			message: `${consignNumber(id)} has ended: ${c.units} ${c.units === 1 ? 'piece' : 'pieces'} ${how === 'returned' ? `back with ${who}` : 'retired'}, so ${c.units === 1 ? 'it no longer counts' : 'they no longer count'} as stock. What they earned stays on their statement.`
		};
	});
}

// ---- What a paid invoice owes ----

interface PaidRental {
	invoiceId: number; number: string | null; bookingId: number | null; currency: string; paid: boolean; paidAt: string | null;
	days: number | null; lines: Array<{ id: number; target: string; qty: number; amountCents: number }>; discountCents: number;
	otherCents: number
}

/** Pricing calls this when an invoice is paid in full (inside the payment's transaction). Records each owner's share
 *  of the invoice's gear lines once; answers how many rows it wrote. Never throws for data it doesn't understand. */
export async function invoicePaid(ctx: Ctx, args: unknown): Promise<{ recorded: number }> {
	const invoiceId = Number((args as { invoiceId?: unknown })?.invoiceId);
	if (!Number.isInteger(invoiceId) || invoiceId < 1) return { recorded: 0 };
	const pr = (await ctx.core.use('pricing', 'paidRental', { invoiceId })) as PaidRental | null;
	if (!pr || !pr.paid || !pr.bookingId || !pr.lines.length) return { recorded: 0 };
	const b = await ctx.core.booking(pr.bookingId);
	if (!b) return { recorded: 0 };
	// By the line itself, not its id: a package's line comes as one for each kind of gear in it, all with its id.
	const lines = new Map<(typeof pr.lines)[number], ShareLine>();
	const names = new Map<number, string>();
	const consignOf = new Map<number, Consignment>();
	const byTarget = new Map<string, typeof pr.lines>();
	for (const l of pr.lines) byTarget.set(l.target, [...(byTarget.get(l.target) ?? []), l]);
	for (const [target, ls] of byTarget) {
		if (!target.startsWith('m')) continue; // a kit line: consigned items inside kits aren't counted yet
		const modelId = Number(target.slice(1));
		const cs = await ctx.db.all<Consignment>(`SELECT * FROM ${CS} WHERE model_id = ? ORDER BY id`, modelId);
		if (!cs.length) continue;
		const totalQty = ls.reduce((n, l) => n + l.qty, 0);
		const units: Array<{ c: Consignment; units: number }> = [];
		for (const c of cs) {
			let u: number;
			if (c.counted) {
				if (!runsOn(c, toDay(new Date(b.pickup_at), ctx.zone))) continue;
				const onHand = c.option_id === null
					? await ctx.db.get<{ n: number }>(`SELECT on_hand AS n FROM models WHERE id = ?`, c.model_id)
					: await ctx.db.get<{ n: number }>(`SELECT on_hand AS n FROM model_options WHERE id = ?`, c.option_id);
				// Counted pieces carry no label: the owner's part of what was charged is their part of what is on hand.
				u = countedUnits(totalQty, c.units, Math.max(Number(onHand?.n ?? 0), c.units));
			} else {
				const rows = await ctx.db.all<{ out_at: string }>(
					`SELECT min(a.out_at) AS out_at FROM assignments a JOIN ${CI} x ON x.item_id = a.item_id WHERE x.consignment_id = ? AND a.booking_id = ? AND a.kit_id IS NULL GROUP BY a.item_id`,
					c.id, pr.bookingId
				);
				u = rows.filter((r) => runsOn(c, toDay(new Date(r.out_at), ctx.zone))).length;
			}
			if (u > 0) units.push({ c, units: u });
		}
		if (!units.length) continue;
		names.set(modelId, await gearName(ctx.db, modelId, null));
		// Spread each owner's units over this gear's lines in order (a model booked on two option lines).
		const left = units.map((x) => ({ ...x }));
		for (const l of ls) {
			let room = l.qty;
			const owners: Owner[] = [];
			for (const x of left) {
				const take = Math.min(room, x.units);
				if (!take) continue;
				owners.push({ consignmentId: x.c.id, units: take, kind: x.c.share_kind, bp: x.c.share_bp, perDayCents: x.c.per_day_cents });
				x.units -= take;
				room -= take;
				consignOf.set(x.c.id, x.c);
			}
			lines.set(l, { lineId: l.id, amountCents: l.amountCents, qty: l.qty, days: pr.days ?? 1, owners });
		}
	}
	if (!lines.size) return { recorded: 0 };
	// The discount and other lines are split across every line of the invoice, the gear lines without consigned gear too.
	const all = pr.lines.map((l) => lines.get(l) ?? { lineId: l.id, amountCents: l.amountCents, qty: l.qty, days: pr.days ?? 1, owners: [] });
	const { shares } = consignShares(all, pr.discountCents, pr.otherCents);
	let n = 0;
	const at = (pr.paidAt ?? ctx.now.toISOString());
	for (const s of shares) {
		const c = consignOf.get(s.consignmentId)!;
		if (await ctx.db.get(`SELECT 1 AS x FROM ${CO} WHERE consignment_id = ? AND line_id = ?`, s.consignmentId, s.lineId)) continue;
		await ctx.db.run(
			`INSERT INTO ${CO} (consignment_id, owner, invoice_id, invoice_number, line_id, booking_id, units, base_cents, share_cents, currency, label, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			s.consignmentId, c.owner, pr.invoiceId, pr.number, s.lineId, pr.bookingId, s.units, s.baseCents, s.shareCents, pr.currency, `${s.units} × ${names.get(Number(c.model_id)) ?? 'Gear'}`, at
		);
		n++;
	}
	if (n) await ctx.core.audit('supply_consignment_owed', 'invoice', pr.invoiceId, { rows: n });
	return { recorded: n };
}

// ---- Statements and payouts ----

async function ledger(db: PluginDb, owner: string) {
	const owed = await db.all<{
		id: number; consignment_id: number; invoice_id: number; invoice_number: string | null; booking_id: number | null; units: number;
		base_cents: number; share_cents: number; currency: string; label: string; at: string
	}>(`SELECT * FROM ${CO} WHERE owner = ? ORDER BY at, id`, owner);
	const paid = await db.all<{
		id: number; amount_cents: number; currency: string; ref: string; paid_on: string; at: string; staff_id: number | null
	}>(`SELECT * FROM ${CP} WHERE owner = ? ORDER BY paid_on, id`, owner);
	return { owed, paid };
}
/** What is owed to an owner now, in this plugin's currency. */
export async function balanceOf(ctx: Pick<HookContext, 'db' | 'settings' | 'zone'>, owner: string): Promise<number> {
	const c = cur(ctx.settings);
	const { owed, paid } = await ledger(ctx.db, owner);
	return owed.filter((o) => o.currency === c).reduce((n, o) => n + Number(o.share_cents), 0) - paid.filter((p) => p.currency === c).reduce((n, p) => n + Number(p.amount_cents), 0);
}

function periodOf(ctx: Pick<PageContext, 'url' | 'now' | 'zone'>) {
	const ok = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
	const to = ok(ctx.url.searchParams.get('to')) ?? toDay(ctx.now, ctx.zone);
	const from = ok(ctx.url.searchParams.get('from')) ?? `${to.slice(0, 8)}01`;
	return from <= to ? { from, to } : { from: to, to: from };
}

/** One statement, the same numbers for the page and the PDF. */
export async function statement(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone'>, owner: string, from: string, to: string) {
	const c = cur(ctx.settings);
	const { owed, paid } = await ledger(ctx.db, owner);
	const dayOf = (iso: string) => toDay(new Date(iso), ctx.zone);
	const mine = owed.filter((o) => o.currency === c);
	// A payout is kept by its day ("YYYY-MM-DD"), a share by the time its invoice was paid.
	const t = statementTotals(
		mine.map((o) => ({ at: o.at, shareCents: Number(o.share_cents), baseCents: Number(o.base_cents) })),
		paid.filter((p) => p.currency === c).map((p) => ({ at: p.paid_on, amountCents: Number(p.amount_cents) })), from, to,
		(iso) => (iso.length === 10 ? iso : dayOf(iso))
	);
	const rows = mine.filter((o) => dayOf(o.at) >= from && dayOf(o.at) <= to);
	const outs = paid.filter((p) => p.currency === c && p.paid_on >= from && p.paid_on <= to);
	const other = owed.filter((o) => o.currency !== c).length;
	return { currency: c, totals: t, rows, outs, other, name: (await ownerName(ctx, owner)) ?? 'An owner no longer on the list' };
}

export async function consignmentsPage(ctx: PageContext) {
	const c = cur(ctx.settings);
	const live = await ctx.db.all<Consignment>(`SELECT * FROM ${CS} WHERE status = 'active' ORDER BY id DESC`);
	const ended = await ctx.db.all<Consignment>(`SELECT * FROM ${CS} WHERE status = 'ended' ORDER BY ended_at DESC, id DESC LIMIT 50`);
	const names = new Map<string, string>();
	const nameOf = async (o: string) => {
		if (!names.has(o)) names.set(o, (await ownerName(ctx, o)) ?? 'An owner no longer on the list');
		return names.get(o)!;
	};
	const row = async (x: Consignment) => ({
		cells: [
			{ text: consignNumber(x.id), href: `/p/${ID}/consignment?id=${x.id}` }, { text: await nameOf(x.owner), href: `/p/${ID}/consignor?owner=${x.owner}` },
			`${x.units} × ${await gearName(ctx.db, x.model_id, x.option_id)}${x.counted ? ' (counted)' : ''}`, shareText(x, c),
			`${day(`${x.start_on}T12:00:00Z`, 'UTC')}${x.end_on ? ` to ${day(`${x.end_on}T12:00:00Z`, 'UTC')}` : ', no end'}`,
			{ text: x.status === 'active' ? 'Active' : x.ended_how === 'returned' ? 'Back with the owner' : 'Retired', tone: x.status === 'active' ? ('ok' as const) : ('info' as const) }
		]
	});
	const rows = [];
	for (const x of live) rows.push(await row(x));
	const owners = [...new Set((await ctx.db.all<{ owner: string }>(`SELECT DISTINCT owner FROM ${CS} UNION SELECT DISTINCT owner FROM ${CO}`)).map((r) => r.owner))];
	const ownerRows = [];
	for (const o of owners) ownerRows.push({ cells: [{ text: await nameOf(o), href: `/p/${ID}/consignor?owner=${o}` }, money(await balanceOf(ctx, o), c)] });
	const choices = await ownerChoices(ctx);
	const blocks: Block[] = [
		tabs('consignments'),
		{ type: 'table', caption: 'Gear on consignment now', columns: ['Number', 'Owner', 'Gear', 'Their share', 'Dates', 'Status'], tags: [1], rows, empty: 'Nothing is consigned now.' },
		{ type: 'table', caption: 'Owners and what is owed to them', columns: ['Owner', 'Owed now'], tags: [0], rows: ownerRows, empty: 'No owners yet.' },
		{
			type: 'section', id: 'consign', title: 'Consign gear',
			blocks: choices.length
				? [
						{
							type: 'text',
							text: 'Gear someone else owns, rented out as your own stock. Nothing about availability changes. When an invoice that used it is paid, their share of its lines is owed to them.'
						},
						{
							type: 'form', action: 'consign', submit: 'Consign it', layout: 'groups',
							fields: [
								{ name: 'owner', label: 'Owner', type: 'select', required: true, search: true, options: choices, hint: 'A supplier, or a company in the CRM.' },
								{ name: 'gear', label: 'Gear', type: 'select', required: true, search: true, options: await gearChoices(ctx.db, { counted: true }) },
								{ name: 'codes', label: 'Label codes of their items', type: 'textarea', hint: 'For gear with a label on each piece: scan or type each code, one a line.' },
								{ name: 'units', label: 'How many pieces are theirs', type: 'number', min: 1, hint: 'For counted gear only.' },
								...shareFields(c).map((f) => ({ ...f, group: 'Their share' })),
								{ name: 'start', label: 'Starts', type: 'date', required: true, value: toDay(ctx.now, ctx.zone), group: 'Dates' },
								{ name: 'end', label: 'Ends', type: 'date', group: 'Dates' }
							]
						}
					]
				: [{
					type: 'notice', tone: 'info', title: 'Add the owner first',
					text: 'A consignor is a supplier on this plugin’s list, or a company in the CRM.',
					action: { label: 'Add a supplier', href: `/p/${ID}/suppliers` }
				}]
		}
	];
	const old = [];
	for (const x of ended) old.push(await row(x));
	blocks.push({
		type: 'fold', id: 'ended', title: 'Ended lately', note: String(ended.length),
		blocks: [{ type: 'table', caption: 'Ended consignments (the latest 50)', columns: ['Number', 'Owner', 'Gear', 'Their share', 'Dates', 'Status'], tags: [1], rows: old, empty: 'None yet.' }]
	});
	return { title: 'Consignments', intro: 'Gear owned by someone else that you rent out, with their share of what it earns.', blocks };
}

const shareOf = (f: FormData) => ({ kind: str(f, 'kind', 20), bp: parsePercent(str(f, 'percent', 20)), perDayCents: parseMoney(str(f, 'per_day', 20)) });
export const consignmentsActions = {
	async consign(ctx: PageContext & { form: FormData }) {
		const values = kept(ctx.form, ['owner', 'gear', 'codes', 'units', 'kind', 'percent', 'per_day', 'start', 'end']);
		const gear = readGear(str(ctx.form, 'gear'));
		if (!gear) return refuse('Choose the gear.', 'gear', values);
		const codes = String(ctx.form.get('codes') ?? '').slice(0, 20_000).split(/[\s,;]+/).filter(Boolean);
		const r = await createConsignment(ctx, {
			owner: str(ctx.form, 'owner', 20), modelId: gear.modelId, optionId: gear.optionId, ...shareOf(ctx.form),
			start: str(ctx.form, 'start', 10), end: str(ctx.form, 'end', 10), units: intOf(ctx.form, 'units'), codes
		});
		if (!r.ok) return refuse(r.message, 'field' in r ? r.field : undefined, values);
		// On the gear's own page they stay there: it says whose it is now.
		if (ctx.record) return { ok: true, message: `${consignNumber(r.id)} is made. Paid invoices that use it add to the owner’s statement.` };
		return { redirect: `/p/${ID}/consignment?id=${r.id}&made=1` };
	}
};

export async function consignmentPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0;
	const x = await ctx.db.get<Consignment>(`SELECT * FROM ${CS} WHERE id = ?`, id);
	if (!x) return {
		title: 'Consignment',
		blocks: [{ type: 'notice', tone: 'warn', title: 'That consignment doesn’t exist.', action: { label: 'Back to consignments', href: `/p/${ID}/consignments` } }] as Block[]
	};
	const c = cur(ctx.settings);
	const who = (await ownerName(ctx, x.owner)) ?? 'An owner no longer on the list';
	const blocks: Block[] = [{ type: 'links', items: [{ label: 'All consignments', href: `/p/${ID}/consignments` }, { label: `${who}’s statement`, href: `/p/${ID}/consignor?owner=${x.owner}` }] }];
	if (ctx.url.searchParams.get('made')) blocks.push({
		type: 'notice', tone: 'ok', title: `${consignNumber(id)} is made.`,
		text: 'It is ordinary stock: book it and scan it as usual. Paid invoices that use it add to the owner’s statement.'
	});
	blocks.push({
		type: 'facts',
		items: [
			{ label: 'Owner', value: who }, {
				label: 'Gear', value: `${x.units} × ${await gearName(ctx.db, x.model_id, x.option_id)}${x.counted ? ' (counted pieces)' : ''}`
			}, { label: 'Their share', value: shareText(x, c) },
			{ label: 'Starts', value: day(`${x.start_on}T12:00:00Z`, 'UTC') }, { label: 'Ends', value: x.end_on ? day(`${x.end_on}T12:00:00Z`, 'UTC') : 'No end set' },
			{ label: 'Status', value: x.status === 'active' ? 'Active' : x.ended_how === 'returned' ? 'Ended: back with the owner' : 'Ended: retired' }
		]
	});
	if (!x.counted) {
		const items = await ctx.db.all<{ id: number; code: string; serial: string; status: string }>(
			`SELECT i.id, i.code, i.serial, i.status FROM ${CI} ci JOIN items i ON i.id = ci.item_id WHERE ci.consignment_id = ? ORDER BY i.code`,
			id
		);
		blocks.push({
			type: 'table', caption: 'Their items', columns: ['Label', 'Serial number', 'Status'],
			rows: items.map((i) =>
				({ cells: [{ text: i.code, href: `/items/${i.id}` }, i.serial || 'None', i.status === 'retired' ? 'Retired' : i.status === 'maintenance' ? 'In maintenance' : 'In service'] }))
		});
	}
	const owed = await ctx.db.all<{
		invoice_id: number; invoice_number: string | null; booking_id: number | null; label: string; base_cents: number; share_cents: number;
		currency: string; at: string
	}>(`SELECT * FROM ${CO} WHERE consignment_id = ? ORDER BY at DESC, id DESC LIMIT 200`, id);
	blocks.push({
		type: 'table', caption: 'What it earned them (paid invoices)', columns: ['Paid', 'Invoice', 'Booking', 'Gear', 'Income', 'Their share'],
		rows: owed.map((o) =>
			({ cells: [
				day(o.at, ctx.zone), { text: o.invoice_number ?? `Invoice ${o.invoice_id}`, href: `/p/pricing/invoice?id=${o.invoice_id}` },
				o.booking_id ? { text: `#${o.booking_id}`, href: `/bookings/${o.booking_id}` } : 'None', o.label, money(o.base_cents, o.currency),
				money(o.share_cents, o.currency)
			] })),
		empty: 'Nothing yet: their share is owed once an invoice that used this gear is paid.'
	});
	if (x.status === 'active') blocks.push({
		type: 'fold', id: 'share', title: 'Change their share', blocks: [{ type: 'form', action: 'share', submit: 'Save the share', fields: [{ name: 'id', label: 'Consignment', type: 'hidden', value: id }, ...shareFields(c, x)] }]
	});
	if (x.status === 'active')
		blocks.push({
			type: 'form', id: 'end', title: 'End the consignment', action: 'end', submit: 'End it', tone: 'danger',
			fields: [
				{ name: 'id', label: 'Consignment', type: 'hidden', value: id },
				{
					name: 'how', label: 'What happens to the gear', type: 'select', value: 'returned',
					options: [{ value: 'returned', label: 'It goes back to the owner' }, { value: 'retired', label: 'It is retired here' }],
					hint: 'Either way it stops counting as stock. Refused while a piece is out or a booking relies on it.'
				},
				{ name: 'sure', label: 'Yes, end this consignment', type: 'checkbox', required: true }
			]
		});
	return { title: `Consignment ${consignNumber(id)}`, blocks };
}

export const consignmentActions = {
	// Pressed on the gear's own page too, beside the share.
	consign: consignmentsActions.consign,
	async share(ctx: PageContext & { form: FormData }) {
		const r = await changeShare(ctx, intOf(ctx.form, 'id') ?? 0, shareOf(ctx.form));
		return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, ['kind', 'percent', 'per_day']));
	},
	async end(ctx: PageContext & { form: FormData }) {
		if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box to say you mean it, then press End it.', errors: { sure: 'Tick this to end it.' } };
		const how = str(ctx.form, 'how', 20) === 'retired' ? 'retired' : 'returned';
		return endConsignment(ctx, intOf(ctx.form, 'id') ?? 0, how);
	}
};

export async function consignorPage(ctx: PageContext) {
	const owner = String(ctx.url.searchParams.get('owner') ?? '').trim().slice(0, 20);
	if (!readOwner(owner)) return {
		title: 'Consignor statement',
		blocks: [{ type: 'notice', tone: 'warn', title: 'Choose an owner from Consignments.', action: { label: 'Open Consignments', href: `/p/${ID}/consignments` } }] as Block[]
	};
	const { from, to } = periodOf(ctx);
	const s = await statement(ctx, owner, from, to);
	const m = (n: number) => money(n, s.currency);
	const q = `owner=${owner}&from=${from}&to=${to}`;
	const blocks: Block[] = [
		{ type: 'links', items: [{ label: 'All consignments', href: `/p/${ID}/consignments` }, { label: 'Download the statement (PDF)', href: `/p/${ID}/files/statement.pdf?${q}` }] },
		{
			type: 'form', method: 'get', action: '', submit: 'Show this period', inline: true, tone: 'quiet',
			fields: [
				{ name: 'owner', label: 'Owner', type: 'hidden', value: owner },
				{ name: 'from', label: 'From', type: 'date', value: from, required: true },
				{ name: 'to', label: 'To', type: 'date', value: to, required: true }
			]
		} as Block,
		{
			type: 'stats',
			items: [
				{ label: 'Owed before this period', value: m(s.totals.before) },
				{ label: 'Rental income from their gear', value: m(s.totals.income) }, { label: 'Their share', value: m(s.totals.share) },
				{ label: 'Paid out', value: m(s.totals.paidOut) }, { label: 'Owed at the end', value: m(s.totals.balance) }
			]
		},
		{
			type: 'table', caption: 'What went out (invoices paid in this period)', columns: ['Paid', 'Invoice', 'Booking', 'Gear', 'Income', 'Their share'],
			rows: s.rows.map((o) =>
				({ cells: [
					day(o.at, ctx.zone), { text: o.invoice_number ?? `Invoice ${o.invoice_id}`, href: `/p/pricing/invoice?id=${o.invoice_id}` },
					o.booking_id ? { text: `#${o.booking_id}`, href: `/bookings/${o.booking_id}` } : 'None', o.label, m(o.base_cents),
					m(o.share_cents)
				] })),
			empty: 'No paid invoices used their gear in this period.'
		},
		{
			type: 'table', caption: 'Paid out in this period', columns: ['Day', 'Amount', 'Reference'],
			rows: s.outs.map((p) => ({ cells: [day(`${p.paid_on}T12:00:00Z`, 'UTC'), m(p.amount_cents), p.ref || 'None'] })),
			empty: 'Nothing paid out in this period.'
		}
	];
	if (s.other) blocks.push({
		type: 'notice', tone: 'info', title: `${s.other} ${s.other === 1 ? 'share is' : 'shares are'} in another currency`,
		text: `Invoices in another currency than ${s.currency} aren’t in these totals. Settle them by hand.`
	});
	const balance = await balanceOf(ctx, owner);
	if (ctx.staffRole === 'admin')
		blocks.push({
			type: 'form', id: 'payout', title: 'Record a payout', action: 'payout', submit: 'Record the payout',
			fields: [
				{ name: 'owner', label: 'Owner', type: 'hidden', value: owner },
				{ name: 'amount', label: `Amount (${s.currency})`, type: 'text', required: true, value: balance > 0 ? (balance / 100).toFixed(2) : '', hint: `Owed now: ${m(balance)}.` },
				{ name: 'paid_on', label: 'Paid on', type: 'date', required: true, value: toDay(ctx.now, ctx.zone) },
				{ name: 'ref', label: 'Reference', type: 'text', max: 80, hint: 'A check number or bank transfer reference.' }
			]
		});
	return {
		title: `Statement: ${s.name}`,
		intro: `${day(`${from}T12:00:00Z`, 'UTC')} to ${day(`${to}T12:00:00Z`, 'UTC')}. Their share is owed once an invoice that used their gear is paid in full.`,
		blocks
	};
}

export const consignorActions = {
	async payout(ctx: PageContext & { form: FormData }) {
		if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can record a payout.' };
		const owner = str(ctx.form, 'owner', 20);
		if (!readOwner(owner) || !(await ownerName(ctx, owner))) return { ok: false, message: 'That owner isn’t on the list.' };
		const values = kept(ctx.form, ['amount', 'paid_on', 'ref']);
		const amount = parseMoney(str(ctx.form, 'amount', 20));
		const paidOn = str(ctx.form, 'paid_on', 10);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return refuse('Choose the day it was paid.', 'paid_on', values);
		if (paidOn > toDay(ctx.now, ctx.zone)) return refuse('A payout can’t be in the future.', 'paid_on', values);
		const r = await ctx.core.transaction(async () => {
			const p = payoutProblem(amount, await balanceOf(ctx, owner));
			if (p) return p;
			const ins = await ctx.db.run(
				`INSERT INTO ${CP} (owner, amount_cents, currency, ref, paid_on, at, staff_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, owner, amount,
				cur(ctx.settings), str(ctx.form, 'ref', 80), paidOn, ctx.now.toISOString(), ctx.staffId
			);
			await ctx.core.audit('supply_consignment_payout', 'consignment_owner', Number(ins.lastInsertRowid), {});
			return null;
		});
		if (r) return refuse(r.message, r.field, values);
		const left = await balanceOf(ctx, owner);
		return { ok: true, message: `Payout of ${money(amount!, cur(ctx.settings))} recorded. Owed now: ${money(left, cur(ctx.settings))}.` };
	}
};

export async function statementPdf(ctx: PageContext) {
	const owner = String(ctx.url.searchParams.get('owner') ?? '').slice(0, 20);
	if (!readOwner(owner)) return { filename: 'no-statement.txt', type: 'text/plain' as const, body: 'Choose an owner from Consignments.' };
	const { from, to } = periodOf(ctx);
	const s = await statement(ctx, owner, from, to);
	const m = (n: number) => money(n, s.currency);
	const pdf = await ctx.core.document({
		kind: 'consignor-statement', title: 'Consignor statement', number: `${from} to ${to}`,
		parties: [{ label: 'Owner', lines: [s.name] }],
		facts: [{ label: 'From', value: day(`${from}T12:00:00Z`, 'UTC') }, { label: 'To', value: day(`${to}T12:00:00Z`, 'UTC') }, { label: 'Owed before', value: m(s.totals.before) }],
		intro: 'Rental income from your gear on invoices paid in this period, your share of it, and what was paid out to you.',
		table: {
			columns: [{ label: 'Paid' }, { label: 'Invoice' }, { label: 'Gear', width: 3 }, { label: 'Income', align: 'right' }, { label: 'Your share', align: 'right' }],
			rows: [
				...s.rows.map((o) => [day(o.at, ctx.zone), o.invoice_number ?? `Invoice ${o.invoice_id}`, o.label, m(o.base_cents), m(o.share_cents)]),
				...s.outs.map((p) => [day(`${p.paid_on}T12:00:00Z`, 'UTC'), 'Payout', p.ref ? `Paid out (${p.ref})` : 'Paid out', '', `−${m(p.amount_cents)}`])
			],
			totals: [
				{ label: 'Owed before', value: m(s.totals.before) }, { label: 'Your share', value: m(s.totals.share) },
				{ label: 'Paid out', value: m(s.totals.paidOut) }, { label: 'Owed at the end', value: m(s.totals.balance), strong: true }
			]
		},
		fill: { owner: s.name.slice(0, 120) }
	});
	const name = `statement-${s.name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}-${from}-${to}.pdf`;
	return pdf.ok ? { filename: name, type: 'application/pdf' as const, body: pdf.pdf } : { filename: 'statement-not-made.txt', type: 'text/plain' as const, body: pdf.message };
}
