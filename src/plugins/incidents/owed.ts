// What somebody owes for gear that was lost or damaged, and how it was settled: paid (in parts if need be), replaced,
// let go with a reason, or no longer owed because it turned up. One debt an incident, kept with the incident, so it
// works without Pricing; a charge that is already on an invoice is the invoice's, and none is made here beside it.
//
// The audit log and the events get ids and what happened, never an amount, a name or a reason.
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { ApiCall, ApiRoute, ApiScope, AutoEmail, Block, HookContext, PageContext, PluginDb, PluginFileOut, PluginNotice, RowAction, ScanDone } from '../../lib/plugin-api.ts';
import { Bad, fault, fields, intField, intParam, notFound, nullable, ok, oneOf, S, listOf, shape, textField } from '../../lib/api-kit.ts';
import { dayAt, day as dayWords, intOf, kept, mig, notice, parseDay, refuse, str, toDay, when } from '../kit.ts';
import { centsOf, centsText, dollars } from './rules.ts';

const ID = 'incidents', T = 'p_incidents_incidents', K = 'p_incidents_tickets';
const O = 'p_incidents_owed', M = 'p_incidents_owed_moves';
export const MOST_CENTS = 100_000_000;
/** Days before it is due that a reminder goes, and days after that a late one still may (one installed later says nothing of old ones). */
const SOON = 3;

export const HOWS = { cash: 'Cash', check: 'Check', card: 'Card', transfer: 'Bank transfer', other: 'Another way' } as const;
export type How = keyof typeof HOWS;
/** How a debt ended. `paid` by itself, when the last of it comes in; the others by somebody's decision. */
export const ENDS = { paid: 'Paid', replaced: 'They replaced it', waived: 'Let go', turned_up: 'It turned up' } as const;
export type End = keyof typeof ENDS;

export interface Owed {
	id: number; incident_id: number; borrower_id: number | null; amount_cents: number; due_on: string | null; note: string; created_at: string; created_by: number | null;
	settled: End | null; settled_at: string | null; settled_by: number | null; reason: string; name: string | null; email: string | null; paid_cents: number; what: string;
}
type Done = { ok: true; message: string; id?: number } | { ok: false; message: string; field?: string };
const no = (message: string, field?: string): Done => ({ ok: false, message, field });

const WHAT = `coalesce((SELECT m.name || ' (' || i.code || ')' FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = t.item_id), (SELECT k.name || ' (' || k.code || ')' FROM kits k WHERE k.id = t.kit_id), (SELECT t.qty || ' × ' || m.name FROM models m WHERE m.id = t.model_id), 'Gear no longer in the catalog')`;
const SELECT = `SELECT o.*, b.name, b.email, coalesce((SELECT sum(cents) FROM ${M} p WHERE p.owed_id = o.id), 0) AS paid_cents, ${WHAT} AS what FROM ${O} o JOIN ${T} t ON t.id = o.incident_id LEFT JOIN borrowers b ON b.id = o.borrower_id`;
const clean = (o: Owed | undefined) => o && { ...o, id: Number(o.id), incident_id: Number(o.incident_id), amount_cents: Number(o.amount_cents), paid_cents: Number(o.paid_cents) };
export const owedById = async (db: PluginDb, id: number) => clean(await db.get<Owed>(`${SELECT} WHERE o.id = ?`, id));
export const owedOn = async (db: PluginDb, incidentId: number) => clean(await db.get<Owed>(`${SELECT} WHERE o.incident_id = ?`, incidentId));
const left = (o: Pick<Owed, 'amount_cents' | 'paid_cents'>) => Math.max(0, o.amount_cents - o.paid_cents);
const isLate = (o: Pick<Owed, 'due_on' | 'settled'>, now: Date, zone: string) => !o.settled && !!o.due_on && o.due_on < toDay(now, zone);

/** An invoice that charges for this incident already: a repair ticket's, or a loss or damage line for the same gear. */
async function onInvoice(ctx: Pick<Ctx, 'db' | 'core'>, incidentId: number): Promise<number | null> {
	const t = await ctx.db.get<{ invoice_id: number }>(`SELECT invoice_id FROM ${K} WHERE incident_id = ? AND invoice_id IS NOT NULL LIMIT 1`, incidentId);
	if (t) return Number(t.invoice_id);
	const r = await ctx.core.use<{ invoiceId: number } | null>(
		'pricing', 'chargedFor', await ctx.db.get(`SELECT booking_id AS "bookingId", item_id AS "itemId" FROM ${T} WHERE id = ?`, incidentId)
	).catch(() => null);
	return r?.invoiceId ?? null;
}
/** What the gear is worth, from its own record or its model's, or what its repair costs: the amount a form starts with. */
export async function suggested(db: PluginDb, incidentId: number): Promise<number | null> {
	const i = await db.get<{
		kind: string; item_id: number | null; kit_id: number | null; model_id: number | null; qty: number
	}>(`SELECT kind, item_id, kit_id, model_id, qty FROM ${T} WHERE id = ?`, incidentId);
	if (!i) return null;
	const t = await db.get<{ c: number | null }>(
		`SELECT coalesce(actual_cents, estimate_cents) AS c FROM ${K} WHERE incident_id = ? AND status <> 'cancelled' AND coalesce(actual_cents, estimate_cents) IS NOT NULL ORDER BY id DESC LIMIT 1`,
		incidentId
	);
	if (t?.c) return Number(t.c);
	if (i.kind !== 'loss') return null;
	const value = async (entity: string, table: string, id: number) => {
		const r = await db.get<{ v: string }>(
			`SELECT f.value AS v FROM record_fields f JOIN ${table} x ON x.id = f.entity_id AND x.created_at = f.made WHERE f.plugin = 'core' AND f.field = 'value' AND f.entity = ? AND f.entity_id = ?`,
			entity, id
		);
		return r && /^\d{1,12}$/.test(r.v) && Number(r.v) > 0 ? Number(r.v) : null;
	};
	if (i.item_id) return (await value('item', 'items', i.item_id)) ?? value('model', 'models', Number((await db.get<{ m: number }>('SELECT model_id AS m FROM items WHERE id = ?', i.item_id))?.m ?? 0));
	if (i.kit_id) return value('kit_model', 'kit_models', Number((await db.get<{ m: number }>('SELECT kit_model_id AS m FROM kits WHERE id = ?', i.kit_id))?.m ?? 0));
	const each = i.model_id ? await value('model', 'models', i.model_id) : null;
	return each && each * Number(i.qty);
}

const currency = async (core: Ctx['core']) => (await core.use<{ currency: string }>('pricing', 'rates', {}).catch(() => null))?.currency ?? 'USD';
/** The words every one of its emails may use. */
async function words(ctx: Ctx, o: Owed): Promise<Record<string, string>> {
	const cur = await currency(ctx.core);
	return {
		name: o.name ?? '', gear: o.what, amount: dollars(o.amount_cents, cur), left: dollars(left(o), cur),
		due: o.due_on ? dayWords(parseDay(o.due_on, ctx.zone)!, ctx.zone) : 'as soon as you can', note: o.note
	};
}

/**
 * Writes down what somebody owes for an incident, or changes it while it is still owed.
 * @param i.amountCents What it comes to, all told. Never under what has been paid.
 * @param i.dueOn YYYY-MM-DD, or null for no date.
 */
export async function owe(ctx: Ctx, incidentId: number, i: { borrowerId: number; amountCents: number; dueOn: string | null; note: string }, by: Record<string, number | boolean> = {}): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		if (!(await ctx.db.get(`SELECT 1 AS x FROM ${T} WHERE id = ?`, incidentId))) return no('That incident isn’t here.');
		const had = await owedOn(ctx.db, incidentId);
		if (had?.settled) return no(`It was settled already (${ENDS[had.settled].toLowerCase()}). Open it again first.`);
		if (!(await ctx.db.get('SELECT 1 AS x FROM borrowers WHERE id = ?', i.borrowerId))) return no('Choose who pays for it.', 'borrower');
		if (!Number.isInteger(i.amountCents) || i.amountCents < 1 || i.amountCents > MOST_CENTS) return no('Give an amount, like 120 or 85.50.', 'amount');
		if (i.dueOn && !parseDay(i.dueOn, ctx.zone)) return no('Choose the day it is due, or leave it empty.', 'due');
		if (i.note.length > 500) return no('Keep the note under 500 characters.', 'note');
		if (had) {
			if (i.amountCents <= had.paid_cents) return no(`${dollars(had.paid_cents, await currency(ctx.core))} is paid already. To ask for no more than that, settle it another way below.`, 'amount');
			await ctx.db.run(`UPDATE ${O} SET borrower_id = ?, amount_cents = ?, due_on = ?, note = ? WHERE id = ?`, i.borrowerId, i.amountCents, i.dueOn, i.note, had.id);
			await ctx.core.audit('owed_changed', 'incident', incidentId, by);
			return { ok: true, id: had.id, message: 'Saved.' };
		}
		const inv = await onInvoice(ctx, incidentId);
		if (inv) return no(`Invoice ${inv} charges for it already, so it is settled there. Take that line off first to keep it here instead.`);
		const id = Number((await ctx.db.run(
			`INSERT INTO ${O} (incident_id, borrower_id, amount_cents, due_on, note, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			incidentId, i.borrowerId, i.amountCents, i.dueOn, i.note, ctx.now.toISOString(), ctx.staffId
		)).lastInsertRowid);
		await ctx.core.audit('owed_added', 'incident', incidentId, by);
		const o = (await owedById(ctx.db, id))!;
		const r = await ctx.core.autoEmail(`${ID}.owed_new`, { to: o.email ?? '', once: String(id), about: { entity: 'incident', id: incidentId }, data: { owed: id }, values: () => words(ctx, o) });
		return { ok: true, id, message: `Written down: ${o.name} owes ${dollars(o.amount_cents, await currency(ctx.core))}.${r.did === 'queued' ? ' They are being emailed.' : ''}` };
	});
}
/** Takes a payment, all of what is left or a part of it. The last of it settles the debt. */
export async function pay(ctx: Ctx, id: number, i: { cents: number; how: How }, by: Record<string, number | boolean> = {}): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const o = await owedById(ctx.db, id);
		if (!o) return no('That isn’t here.');
		if (o.settled) return no(`It was settled already (${ENDS[o.settled].toLowerCase()}).`);
		const cur = await currency(ctx.core), rest = left(o);
		if (!Number.isInteger(i.cents) || i.cents < 1) return no('Give an amount, like 120 or 85.50.', 'paid');
		if (i.cents > rest) return no(`Only ${dollars(rest, cur)} is still owed.`, 'paid');
		const pid = Number((await ctx.db.run(`INSERT INTO ${M} (owed_id, at, cents, how, staff_id) VALUES (?, ?, ?, ?, ?)`, id, ctx.now.toISOString(), i.cents, i.how, ctx.staffId)).lastInsertRowid);
		if (i.cents === rest) await ctx.db.run(`UPDATE ${O} SET settled = 'paid', settled_at = ?, settled_by = ? WHERE id = ?`, ctx.now.toISOString(), ctx.staffId, id);
		await ctx.core.audit(i.cents === rest ? 'owed_settled' : 'owed_paid', 'incident', o.incident_id, { payment: pid, ...by });
		const r = await ctx.core.autoEmail(`${ID}.owed_receipt`, {
			to: o.email ?? '', once: String(pid), about: { entity: 'incident', id: o.incident_id }, data: { owed: id, payment: pid },
			values: async () => ({ ...(await words(ctx, { ...o, paid_cents: o.paid_cents + i.cents })), paid: dollars(i.cents, cur) }),
			attachments: async () => { const f = await receipt(ctx, pid); return f.type === 'application/pdf' ? [{ filename: f.filename, type: f.type, content: f.body as Uint8Array }] : []; }
		});
		return {
			ok: true, id: pid,
			message: `${dollars(i.cents, cur)} received.${i.cents === rest ? ' Nothing more is owed.' : ` ${dollars(rest - i.cents, cur)} is still owed.`}${r.did === 'queued' ? ' The receipt is being emailed.' : ''}`
		};
	});
}
/** Ends a debt another way than by payment. Letting it go needs a reason: somebody asks a year later. */
export async function settle(ctx: Ctx, id: number, how: Exclude<End, 'paid'>, reason: string, by: Record<string, number | boolean> = {}): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const o = await owedById(ctx.db, id);
		if (!o) return no('That isn’t here.');
		if (o.settled) return no(`It was settled already (${ENDS[o.settled].toLowerCase()}).`);
		if (how !== 'turned_up' && reason.trim().length < 3) return no(how === 'waived' ? 'Say why it is let go.' : 'Say what they brought instead.', 'reason');
		if (reason.length > 500) return no('Keep it under 500 characters.', 'reason');
		await ctx.db.run(`UPDATE ${O} SET settled = ?, settled_at = ?, settled_by = ?, reason = ? WHERE id = ?`, how, ctx.now.toISOString(), ctx.staffId, reason.trim(), id);
		await ctx.core.audit('owed_settled', 'incident', o.incident_id, { how, ...by });
		return {
			ok: true, id,
			message: `Settled: ${ENDS[how].toLowerCase()}. Nothing more is owed.${o.paid_cents ? ` ${dollars(o.paid_cents, await currency(ctx.core))} was paid before: give it back below if it should go back.` : ''}`
		};
	});
}
/** Money going back: the gear turned up after it was paid for, or a payment was typed by mistake. */
export async function giveBack(ctx: Ctx, id: number, i: { cents: number; how: How; why: 'turned_up' | 'mistake' }, by: Record<string, number | boolean> = {}): Promise<Done> {
	return ctx.core.transaction(async (): Promise<Done> => {
		const o = await owedById(ctx.db, id);
		if (!o) return no('That isn’t here.');
		const cur = await currency(ctx.core);
		if (!Number.isInteger(i.cents) || i.cents < 1) return no('Give an amount, like 120 or 85.50.', 'back');
		if (i.cents > o.paid_cents) return no(o.paid_cents ? `Only ${dollars(o.paid_cents, cur)} was paid.` : 'Nothing was paid, so there is nothing to give back.', 'back');
		const pid = Number((await ctx.db.run(`INSERT INTO ${M} (owed_id, at, cents, how, staff_id) VALUES (?, ?, ?, ?, ?)`, id, ctx.now.toISOString(), -i.cents, i.how, ctx.staffId)).lastInsertRowid);
		if (i.why === 'turned_up') await ctx.db.run(`UPDATE ${O} SET settled = 'turned_up', settled_at = ?, settled_by = ? WHERE id = ?`, ctx.now.toISOString(), ctx.staffId, id);
		else if (o.settled === 'paid') await ctx.db.run(`UPDATE ${O} SET settled = NULL, settled_at = NULL, settled_by = NULL WHERE id = ?`, id);
		await ctx.core.audit('owed_given_back', 'incident', o.incident_id, { payment: pid, why: i.why, ...by });
		return {
			ok: true, id: pid,
			message: `${dollars(i.cents, cur)} given back.${i.why === 'mistake' && (!o.settled || o.settled === 'paid') ? ` ${dollars(left(o) + i.cents, cur)} is owed again.` : ' Nothing more is owed.'}`
		};
	});
}
/** Undoes a settlement that wasn't a payment. */
export async function reopen(ctx: Ctx, id: number, by: Record<string, number | boolean> = {}): Promise<Done> {
	const o = await owedById(ctx.db, id);
	if (!o) return no('That isn’t here.');
	if (!o.settled) return no('It is still owed.');
	if (!left(o)) return no('All of it was paid. Give the payment back if it was a mistake.');
	await ctx.db.run(`UPDATE ${O} SET settled = NULL, settled_at = NULL, settled_by = NULL, reason = '' WHERE id = ?`, id);
	await ctx.core.audit('owed_reopened', 'incident', o.incident_id, by);
	return { ok: true, id, message: `Open again: ${dollars(left(o), await currency(ctx.core))} is owed.` };
}

/** A payment's receipt as a PDF. */
export async function receipt(ctx: Pick<Ctx, 'db' | 'core' | 'zone'>, moveId: number): Promise<PluginFileOut> {
	const p = await ctx.db.get<{ id: number; owed_id: number; at: string; cents: number; how: How }>(`SELECT * FROM ${M} WHERE id = ?`, moveId);
	const o = p && (await owedById(ctx.db, p.owed_id));
	if (!p || !o) return { filename: 'no-receipt.txt', type: 'text/plain', body: '', missing: 'There is no such receipt.' };
	const cur = await currency(ctx.core), m = (c: number) => dollars(c, cur), back = Number(p.cents) < 0;
	// What was paid up to this payment, so a receipt printed again next year says what it said.
	const till = Number((await ctx.db.get<{ n: number }>(`SELECT sum(cents) AS n FROM ${M} WHERE owed_id = ? AND id <= ?`, p.owed_id, p.id))!.n);
	const r = await ctx.core.document({
		kind: 'receipt', ref: o.incident_id, title: 'Receipt', number: `L${o.incident_id}-${p.id}`, stamp: back ? { text: 'Given back', tone: 'info' } : { text: 'Paid', tone: 'ok' },
		parties: [{ label: back ? 'Given back to' : 'Received from', lines: [o.name ?? 'Unknown', o.email ?? ''].filter(Boolean) }, { label: 'For', lines: [o.what] }],
		facts: [{ label: 'Date', value: when(p.at, ctx.zone) }, { label: back ? 'Given back by' : 'Paid by', value: HOWS[p.how] ?? HOWS.other }],
		table: {
			columns: [{ label: 'Description', width: 6 }, { label: 'Amount', align: 'right', width: 1.6 }], rows: [[`${back ? 'Given back' : 'Payment'} for ${o.what}`, m(Math.abs(Number(p.cents)))]],
			totals: [{ label: back ? 'Given back' : 'Received', value: m(Math.abs(Number(p.cents))), strong: true }, ...(back ? [] : [{ label: 'Still owed', value: m(Math.max(0, o.amount_cents - till)) }])]
		},
		sections: [{ text: 'Keep this receipt for your records.' }], fill: { title: 'Receipt' }
	});
	return r.ok ? { filename: `receipt-L${o.incident_id}-${p.id}.pdf`, type: 'application/pdf', body: r.pdf } : { filename: 'receipt-not-made.txt', type: 'text/plain', body: r.message };
}

export const owedMigration = mig('003_owed', `CREATE TABLE ${O} (
	id INTEGER PRIMARY KEY, incident_id INTEGER NOT NULL UNIQUE REFERENCES ${T}(id) ON DELETE CASCADE, borrower_id INTEGER REFERENCES borrowers(id) ON DELETE SET NULL,
	amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), due_on TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by INTEGER,
	settled TEXT CHECK (settled IN ('paid', 'replaced', 'waived', 'turned_up')), settled_at TEXT, settled_by INTEGER, reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ${O}_borrower ON ${O}(borrower_id, settled);
CREATE TABLE ${M} (id INTEGER PRIMARY KEY, owed_id INTEGER NOT NULL REFERENCES ${O}(id) ON DELETE CASCADE, at TEXT NOT NULL, cents INTEGER NOT NULL, how TEXT NOT NULL, staff_id INTEGER);
CREATE INDEX ${M}_owed ON ${M}(owed_id, id)`);

const PLACES = [
	{ key: 'name', label: 'the person’s name' }, { key: 'gear', label: 'what was lost or damaged' },
	{ key: 'amount', label: 'what it comes to' }, { key: 'left', label: 'what is still owed' }, { key: 'due', label: 'the day it is due' },
	{ key: 'note', label: 'the note written with it' }
];
export const owedEmails: AutoEmail[] = [
	{
		key: 'owed_new', label: 'Gear has to be paid for', when: 'Staff write down what somebody owes for lost or damaged gear',
		to: 'Whoever pays for it', on: false, subject: 'About {{gear}}',
		body: 'Hi {{name}},\n\n{{gear}} was lost or damaged while you had it. The amount is {{amount}}, due {{due}}.\n\n{{note}}\n\nIf it turns up, or you think this is wrong, tell us before you pay.\n\n{{business}}',
		placeholders: PLACES
	},
	{
		key: 'owed_due', label: 'A payment for gear is due', when: 'Three days before what is owed for gear is due, and the day after',
		to: 'Whoever pays for it', on: false, subject: '{{left}} for {{gear}}, due {{due}}',
		body: 'Hi {{name}},\n\n{{left}} is still owed for {{gear}}. It is due {{due}}.\n\n{{business}}', placeholders: PLACES
	},
	{
		key: 'owed_receipt', label: 'A receipt for gear paid for', when: 'A payment for lost or damaged gear is taken',
		to: 'Whoever pays for it', on: false, subject: 'Your receipt: {{paid}} for {{gear}}',
		body: 'Hi {{name}},\n\nThank you. We received {{paid}} for {{gear}}. Still owed: {{left}}.\n\nYour receipt is attached.\n\n{{business}}',
		placeholders: [...PLACES, { key: 'paid', label: 'what was just paid' }]
	}
];
export const owedEvents = [
	{ type: `${ID}.owed`, label: 'Somebody has to pay for lost or damaged gear', actions: ['owed_added'], about: 'incident' },
	{ type: `${ID}.owed_paid`, label: 'A payment for lost or damaged gear was taken', actions: ['owed_paid'], about: 'incident' },
	{ type: `${ID}.owed_settled`, label: 'What was owed for gear is settled', actions: ['owed_settled'], about: 'incident' },
	{ type: `${ID}.owed_given_back`, label: 'A payment for gear was given back', actions: ['owed_given_back'], about: 'incident' }
];
/** Reminders: three days before the day, and the day after it. Once each, and once more when the day is changed. */
export async function remind(ctx: HookContext): Promise<void> {
	if (!(await ctx.core.autoEmailReady(`${ID}.owed_due`))) return;
	const today = toDay(ctx.now, ctx.zone), at = (n: number) => toDay(dayAt(ctx.now, n, 12, 0, ctx.zone), ctx.zone);
	for (const r of await ctx.db.all<Owed>(`${SELECT} WHERE o.settled IS NULL AND o.due_on IS NOT NULL AND o.due_on >= ? AND o.due_on <= ? ORDER BY o.id`, at(-SOON), at(SOON))) {
		const o = clean(r)!, late = o.due_on! < today;
		if (!late && toDay(new Date(o.created_at), ctx.zone) === today) continue;
		await ctx.core.autoEmail(`${ID}.owed_due`, {
			to: o.email ?? '', once: `${o.id}:${o.due_on}:${late ? 'late' : 'soon'}`, about: { entity: 'incident', id: o.incident_id },
			data: { owed: o.id, late: late ? 1 : 0 }, values: () => words(ctx, o)
		});
	}
}

/** Lost gear that is back although somebody pays, or paid, for it. */
const BACK = `t.kind = 'loss' AND t.status = 'resolved' AND (o.settled IS NULL OR (o.settled = 'paid' AND (SELECT sum(cents) FROM ${M} p WHERE p.owed_id = o.id) > 0))`;
/** Said at the scan that brings such gear back. */
export async function backNotes(ctx: HookContext, e: ScanDone): Promise<string[]> {
	if (e.way !== 'in' || !(e.itemIds.length || e.kitId)) return [];
	const o = clean(
		await ctx.db.get<Owed>(`${SELECT} WHERE ${BACK} AND (t.kit_id = ? OR t.item_id IN (${e.itemIds.map(() => '?').join(', ') || 'NULL'})) ORDER BY o.id DESC LIMIT 1`, e.kitId ?? 0, ...e.itemIds)
	);
	return o ? [`It was reported lost, and ${o.name ?? 'somebody'} ${o.settled ? 'paid' : 'owes'} for it: settle that on incident #${o.incident_id}.`] : [];
}
/** On a person's page: what they still owe for gear. */
export async function personNotices(ctx: HookContext, borrowerId: number): Promise<PluginNotice[]> {
	const cur = await currency(ctx.core);
	return (await ctx.db.all<Owed>(`${SELECT} WHERE o.borrower_id = ? AND o.settled IS NULL ORDER BY o.id LIMIT 5`, borrowerId)).map(clean).map((o) => ({
		tone: 'warn' as const, title: `Owes ${dollars(left(o!), cur)} for ${o!.what}`, text: o!.due_on
			? `${isLate(o!, ctx.now, ctx.zone) ? 'Was due' : 'Due'} ${dayWords(parseDay(o!.due_on, ctx.zone)!, ctx.zone)}.`
			: undefined, action: { label: `Open incident #${o!.incident_id}`, href: `/p/${ID}/incident?id=${o!.incident_id}#owed` }
	}));
}
/** Why somebody can't book, when the setting says a late payment stands in the way. They read it too, so no amount is in it. */
export async function standsInTheWay(ctx: HookContext, borrowerId: number): Promise<string | null> {
	if (ctx.settings.owed_blocks !== true) return null;
	const o = await ctx.db.get<{ due_on: string }>(`SELECT due_on FROM ${O} WHERE borrower_id = ? AND settled IS NULL AND due_on < ? ORDER BY due_on LIMIT 1`, borrowerId, toDay(ctx.now, ctx.zone));
	return o ? `A payment for lost or damaged gear was due ${dayWords(parseDay(o.due_on, ctx.zone)!, ctx.zone)}. It has to be settled first.` : null;
}

// ---- Pages -------------------------------------------------------------------------------------------------------

const hows = Object.entries(HOWS).map(([value, label]) => ({ value, label }));
const LISTS = { now: 'Still owed', late: 'Late', settled: 'Settled', all: 'All' } as const;
const WHERE = { now: 'o.settled IS NULL', late: 'o.settled IS NULL AND o.due_on < ?', settled: 'o.settled IS NOT NULL', all: '1 = 1' } as const;

/** What is owed, on an incident's page. */
export async function owedSection(ctx: PageContext, i: { id: number; borrower_id: number | null; status: string; kind: string }, admin: boolean): Promise<Block> {
	const o = await owedOn(ctx.db, i.id),
		cur = await currency(ctx.core),
		m = (c: number) => dollars(c, cur),
		out: Block[] = [],
		hidden = (id: number) => ({ name: 'owed', label: '', type: 'hidden' as const, value: id });
	const inv = o ? null : await onInvoice(ctx, i.id);
	const who = async (value: number | null) =>
		({
			name: 'borrower', label: 'Who pays for it', type: 'select' as const, required: true, search: true, value: value ?? undefined,
			options: [{ value: '', label: 'Choose' }, ...(await ctx.core.borrowers()).map((b) => ({ value: b.id, label: b.group_name ? `${b.name} (${b.group_name})` : b.name }))]
		});
	const form = async (x: Owed | undefined): Promise<Block> => ({
		type: 'form', id: 'owe', action: 'owe', submit: x ? 'Save' : 'Write it down',
		fields: [
			{ name: 'id', label: '', type: 'hidden', value: i.id }, await who(x ? x.borrower_id : i.borrower_id),
			{
				name: 'amount', label: 'What it comes to', type: 'text', required: true,
				value: centsText(x ? x.amount_cents : await suggested(ctx.db, i.id)),
				hint: x ? undefined : 'Starts with the repair’s cost, or what the gear is worth when that is on its record. Change it as you like.'
			},
			{ name: 'due', label: 'Due', type: 'date', value: x?.due_on ?? '' },
			{ name: 'note', label: 'Note for them', type: 'text', max: 500, value: x?.note ?? '', hint: 'They may read it in an email.' }
		]
	});
	if (inv) out.push({
		type: 'notice', tone: 'info', title: 'It is on an invoice already', text: 'Payment is followed there, so nothing is written down here.',
		action: { label: 'Go to that invoice', href: `/p/pricing/invoice?id=${inv}` }
	});
	else if (!o) out.push({ type: 'fold', id: 'owe-fold', title: 'Somebody pays for this', open: i.kind === 'loss' && i.status !== 'resolved', blocks: [await form(undefined)] });
	else {
		if (i.status === 'resolved' && i.kind === 'loss' && (!o.settled || (o.settled === 'paid' && o.paid_cents > 0)))
			out.push(
				o.settled
					? notice('warn', 'It is back, and it was paid for', 'Decide whether the money goes back: “Give money back” below.')
					: notice('warn', 'It is back, and it is still owed for', 'Settle it below: “It turned up”.')
			);
		out.push({ type: 'facts', items: [
			{ label: 'Who pays', value: o.name ?? 'Nobody on record' }, { label: 'Amount', value: m(o.amount_cents) }, { label: 'Paid', value: m(o.paid_cents) }, {
				label: 'Still owed', value: o.settled ? 'Nothing' : m(left(o))
			},
			{ label: 'Due', value: o.due_on ? `${dayWords(parseDay(o.due_on, ctx.zone)!, ctx.zone)}${isLate(o, ctx.now, ctx.zone) ? ' (late)' : ''}` : 'No date' },
			...(o.settled
				? [{ label: 'Settled', value: `${ENDS[o.settled]}, ${when(o.settled_at!, ctx.zone)}` }]
				: []), ...(o.reason ? [{ label: 'Why', value: o.reason }] : []), ...(o.note ? [{ label: 'Note for them', value: o.note }] : [])
		] });
		const moves = await ctx.db.all<{ id: number; at: string; cents: number; how: How; staff: string | null }>(
			`SELECT p.id, p.at, p.cents, p.how, s.name AS staff FROM ${M} p LEFT JOIN staff s ON s.id = p.staff_id WHERE p.owed_id = ? ORDER BY p.id`,
			o.id
		);
		if (moves.length) out.push({
			type: 'table', caption: 'Payments', columns: ['When', 'Amount', 'How', 'Taken by', 'Receipt'],
			rows: moves.map((p) =>
				({ cells: [
					when(p.at, ctx.zone), Number(p.cents) < 0 ? `${m(-p.cents)} given back` : m(Number(p.cents)), HOWS[p.how] ?? HOWS.other,
					p.staff ?? 'An app', { text: 'PDF', href: `/p/${ID}/files/receipt?id=${p.id}` }
				] }))
		});
		if (!o.settled) {
			out.push({
				type: 'form', id: 'pay', action: 'pay', title: 'Take a payment', submit: 'Record the payment',
				fields: [
					hidden(o.id),
					{ name: 'paid', label: 'Amount', type: 'text', required: true, value: centsText(left(o)), hint: 'All of it, or a part.' },
					{ name: 'how', label: 'Paid by', type: 'select', required: true, options: hows }
				]
			});
			if (admin) out.push({
				type: 'fold', id: 'settle-fold', title: 'Settle it another way', open: i.status === 'resolved' && i.kind === 'loss',
				blocks: [{
					type: 'form', id: 'settle', action: 'settle', submit: 'Settle it', tone: 'quiet',
					fields: [
						hidden(o.id),
						{
							name: 'end', label: 'What happened', type: 'select', required: true,
							value: i.status === 'resolved' && i.kind === 'loss' ? 'turned_up' : 'replaced',
							options: [{ value: 'replaced', label: ENDS.replaced }, { value: 'turned_up', label: ENDS.turned_up }, { value: 'waived', label: 'Let it go' }]
						},
						{ name: 'reason', label: 'What they brought, or why', type: 'text', max: 500 }
					]
				}]
			});
			out.push({ type: 'fold', id: 'owe-fold', title: 'Change who pays, the amount or the day', blocks: [await form(o)] });
		} else if (admin && left(o)) out.push({ type: 'form', id: 'reopen', action: 'reopen', submit: 'Open it again', tone: 'quiet', fields: [hidden(o.id)] });
		if (admin && o.paid_cents > 0) out.push({
			type: 'fold', id: 'back-fold', title: 'Give money back',
			blocks: [{
				type: 'form', id: 'back', action: 'giveBack', submit: 'Record it as given back', tone: 'quiet',
				fields: [
					hidden(o.id), { name: 'back', label: 'Amount', type: 'text', required: true, value: centsText(o.paid_cents) },
					{ name: 'how', label: 'Given back by', type: 'select', required: true, options: hows },
					{
						name: 'why', label: 'Why', type: 'select', required: true,
						value: i.status === 'resolved' && i.kind === 'loss' ? 'turned_up' : undefined,
						options: [{ value: 'turned_up', label: 'The gear turned up' }, { value: 'mistake', label: 'The payment was typed by mistake' }]
					}
				]
			}]
		});
	}
	return { type: 'section', id: 'owed', title: 'What is owed', note: o?.settled ? 'Settled' : o ? `${m(left(o))} still owed` : undefined, blocks: out };
}
/** Everything owed for gear, and gear that didn't come back that nobody has dealt with. */
export async function owedPage(ctx: PageContext) {
	const show = (Object.hasOwn(LISTS, ctx.url.searchParams.get('show') ?? '') ? ctx.url.searchParams.get('show') : 'now') as keyof typeof LISTS,
		today = toDay(ctx.now, ctx.zone),
		cur = await currency(ctx.core);
	const args = (k: keyof typeof LISTS) => (k === 'late' ? [today] : []),
		count = async (k: keyof typeof LISTS) => Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${O} o WHERE ${WHERE[k]}`, ...args(k)))!.n);
	const rows = (await ctx.db.all<Owed>(
		`${SELECT} WHERE ${WHERE[show]} ORDER BY ${show === 'now' || show === 'late' ? 'o.due_on IS NULL, o.due_on, o.id' : 'o.id DESC'} LIMIT 200`,
		...args(show)
	)).map((o) => clean(o)!);
	const all = await ctx.db.get<{ n: number }>(`SELECT coalesce(sum(o.amount_cents - coalesce((SELECT sum(cents) FROM ${M} p WHERE p.owed_id = o.id), 0)), 0) AS n FROM ${O} o WHERE o.settled IS NULL`);
	const lost = await ctx.db.all<{ booking_id: number | null; item_id: number; code: string; model: string; who: string | null; in_at: string | null }>(
		`SELECT a.booking_id, i.id AS item_id, i.code, m.name AS model, br.name AS who, a.in_at FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN assignments a ON a.id = (SELECT max(x.id) FROM assignments x WHERE x.item_id = i.id) LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id
		 WHERE i.status = 'lost' AND NOT EXISTS (SELECT 1 FROM ${T} t WHERE t.item_id = i.id AND t.kind = 'loss' AND t.status <> 'resolved') ORDER BY a.in_at IS NULL, a.in_at DESC, i.id LIMIT 50`
	);
	const blocks: Block[] = [{
		type: 'links', style: 'choices', label: 'Incidents',
		items: [{ label: 'List', href: `/p/${ID}` }, { label: 'Board by status', href: `/p/${ID}/board` }, { label: 'What is owed', href: `/p/${ID}/owed`, current: true }]
	}];
	if (lost.length) blocks.push({
		type: 'table', caption: 'Lost, and nothing is written down about it', columns: ['Item', 'Who had it last', 'Until'],
		rows: lost.map((l) =>
			({
				cells: [`${l.model} (${l.code})`, l.booking_id ? { text: l.who ?? '', note: `#${l.booking_id}`, href: `/bookings/${l.booking_id}` } : 'Nobody', l.in_at ? when(l.in_at, ctx.zone) : '—'],
				actions: [{ label: 'Open an incident', action: 'lost', values: { booking: l.booking_id ?? '', item: l.item_id }, name: `Open an incident for ${l.model} (${l.code})` }] satisfies RowAction[]
			}))
	});
	const back = (await ctx.db.all<Owed>(`${SELECT} WHERE ${BACK} ORDER BY o.id LIMIT 50`)).map((o) => clean(o)!);
	if (back.length) blocks.push({
		type: 'table', caption: 'It turned up: decide about the money', columns: ['Who', 'For', 'Paid', 'Still owed'],
		rows: back.map((o) =>
			({ cells: [
				o.name ?? 'Nobody on record',
				{ text: o.what, note: `Incident #${o.incident_id}`, href: `/p/${ID}/incident?id=${o.incident_id}#owed` },
				dollars(o.paid_cents, cur), o.settled ? '—' : dollars(left(o), cur)
			] }))
	});
	blocks.push({
		type: 'links', style: 'choices', label: 'Show',
		items: await Promise.all((Object.keys(LISTS) as Array<keyof typeof LISTS>).map(async (k) =>
			({ label: LISTS[k], href: `/p/${ID}/owed${k === 'now' ? '' : `?show=${k}`}`, current: k === show, count: await count(k) })))
	});
	blocks.push({
		type: 'table', caption: show === 'now' && Number(all!.n)
			? `Still owed: ${dollars(Number(all!.n), cur)} in all`
			: LISTS[show], columns: ['For', 'Who', 'Amount', 'Still owed', 'Due'], empty: show === 'now'
			? 'Nobody owes anything for gear. Write down who pays on an incident’s page.'
			: 'None.',
		rows: rows.map((o) =>
			({ cells: [
				{ text: o.what, note: `Incident #${o.incident_id}`, href: `/p/${ID}/incident?id=${o.incident_id}#owed` },
				o.name ?? 'Nobody on record', dollars(o.amount_cents, cur),
				o.settled ? { text: ENDS[o.settled], note: when(o.settled_at!, ctx.zone) } : dollars(left(o), cur),
				o.due_on ? { text: dayWords(parseDay(o.due_on, ctx.zone)!, ctx.zone), ...(isLate(o, ctx.now, ctx.zone) ? { tone: 'danger' as const, note: 'Late' } : {}) } : '—'
			] }))
	});
	return { title: 'What is owed for gear', intro: 'Lost and damaged gear that somebody pays for: who, how much, by when, and how it was settled.', blocks };
}

const amount = (f: FormData, name: string) => { const c = centsOf(str(f, name, 20)); return typeof c === 'number' ? c : 0; };
const answer = (r: Done, values: Record<string, string>) => (r.ok ? { ok: true, message: r.message } : refuse(r.message, r.field, values));
const ONLY = { ok: false, message: 'Only an administrator can do that. Ask one, or take the payment.' };
type Act = (ctx: PageContext & { form: FormData }) => Promise<{ ok: boolean; message: string }>;
/** What an incident's page does about what is owed. `admin` says who may let a debt go or give money back. */
export const owedActions = (admin: (ctx: PageContext) => boolean): Record<string, Act> => ({
	async owe(ctx) {
		return answer(
			await owe(ctx, intOf(ctx.form, 'id') ?? 0, {
				borrowerId: intOf(ctx.form, 'borrower') ?? 0, amountCents: amount(ctx.form, 'amount'), dueOn: str(ctx.form, 'due', 10) || null,
				note: str(ctx.form, 'note', 501)
			}),
			kept(ctx.form, ['borrower', 'amount', 'due', 'note'])
		);
	},
	async pay(ctx) {
		const how = str(ctx.form, 'how');
		if (!Object.hasOwn(HOWS, how)) return refuse('Say how it was paid.', 'how', kept(ctx.form, ['paid']));
		return answer(await pay(ctx, intOf(ctx.form, 'owed') ?? 0, { cents: amount(ctx.form, 'paid'), how: how as How }), kept(ctx.form, ['paid', 'how']));
	},
	async settle(ctx) {
		const end = str(ctx.form, 'end');
		if (!admin(ctx)) return ONLY;
		if (end !== 'replaced' && end !== 'waived' && end !== 'turned_up') return refuse('Say what happened.', 'end', kept(ctx.form, ['reason']));
		return answer(await settle(ctx, intOf(ctx.form, 'owed') ?? 0, end, str(ctx.form, 'reason', 501)), kept(ctx.form, ['end', 'reason']));
	},
	async giveBack(ctx) {
		const how = str(ctx.form, 'how'), why = str(ctx.form, 'why');
		if (!admin(ctx)) return ONLY;
		if (!Object.hasOwn(HOWS, how) || (why !== 'turned_up' && why !== 'mistake')) return refuse('Say how it was given back, and why.', 'why', kept(ctx.form, ['back']));
		return answer(await giveBack(ctx, intOf(ctx.form, 'owed') ?? 0, { cents: amount(ctx.form, 'back'), how: how as How, why }), kept(ctx.form, ['back', 'how', 'why']));
	},
	async reopen(ctx) {
		return admin(ctx) ? answer(await reopen(ctx, intOf(ctx.form, 'owed') ?? 0), {}) : ONLY;
	}
});

// ---- The API -----------------------------------------------------------------------------------------------------

const USE = `${ID}.use`, ADMIN = `${ID}.admin`;
export const owedScopes: ApiScope[] = [
	{ key: 'owed:read', label: 'Read what is owed for gear', hint: 'Who pays for lost and damaged gear, from Incidents and repairs.', permission: USE },
	{ key: 'owed:write', label: 'Take payments for gear', hint: 'Write down what is owed, record a payment.', permission: USE },
	{ key: 'owed:manage', label: 'Settle what is owed for gear', hint: 'Without a payment, or give money back.', permission: ADMIN }
];
export const owedSchemas = {
	Owed: {
		type: 'object',
		properties: {
			id: S.id, incident_id: S.id, borrower_id: nullable(S.id), gear: S.str, amount_cents: { type: 'integer' }, paid_cents: { type: 'integer' }, left_cents: {
				type: 'integer', description: 'What is still owed; 0 once settled.'
			}, due_on: nullable({ type: 'string', format: 'date' }), note: S.str,
			settled: nullable({ type: 'string', enum: Object.keys(ENDS) }), settled_at: nullable(S.time), reason: S.str, created_at: S.time
		}
	},
	OwedList: { type: 'object', properties: { data: listOf(shape('Owed')) } },
	NewOwed: {
		type: 'object', required: ['borrower_id', 'amount_cents'],
		properties: {
			borrower_id: { type: 'integer', description: 'Who pays.' }, amount_cents: { type: 'integer', minimum: 1 },
			due_on: { type: 'string', format: 'date' }, note: { type: 'string', maxLength: 500, description: 'They may read it in an email.' }
		}
	},
	OwedPayment: {
		type: 'object', required: ['cents'],
		properties: { cents: { type: 'integer', minimum: 1, description: 'All of what is left, or a part.' }, how: { type: 'string', enum: Object.keys(HOWS), description: '`other` when left out.' } }
	},
	OwedEnd: {
		type: 'object', required: ['how'],
		properties: {
			how: { type: 'string', enum: ['replaced', 'waived', 'turned_up'] },
			reason: { type: 'string', maxLength: 500, description: 'What they brought, or why it is let go: needed for those two.' }
		}
	},
	OwedBack: {
		type: 'object', required: ['cents', 'why'],
		properties: { cents: { type: 'integer', minimum: 1 }, how: { type: 'string', enum: Object.keys(HOWS) }, why: { type: 'string', enum: ['turned_up', 'mistake'] } }
	}
};
const shown = (o: Owed) =>
	({
		id: o.id, incident_id: o.incident_id, borrower_id: o.borrower_id === null ? null : Number(o.borrower_id), gear: o.what,
		amount_cents: o.amount_cents, paid_cents: o.paid_cents, left_cents: o.settled ? 0 : left(o), due_on: o.due_on, note: o.note,
		settled: o.settled, settled_at: o.settled_at, reason: o.reason, created_at: o.created_at
	});
const said = async (ctx: HookContext, id: number, r: Done, status = 200) =>
	(r.ok
		? ok(shown((await owedById(ctx.db, id))!), status)
		: fault(
			r.field ? 422 : 409, r.field ? 'invalid' : 'refused', r.message,
			r.field && ({ borrower: 'borrower_id', amount: 'amount_cents', due: 'due_on', paid: 'cents', back: 'cents' }[r.field] ?? r.field)
		));
const word = <T extends string>(v: Record<string, unknown>, name: string, from: readonly T[], other?: T): T => {
	const x = v[name] ?? other;
	if (typeof x !== 'string' || !(from as readonly string[]).includes(x)) throw new Bad(`\`${name}\` is one of ${from.join(', ')}.`, name);
	return x as T;
};
const HOW = Object.keys(HOWS) as How[];
const act = (work: (ctx: HookContext, id: number, call: ApiCall) => Promise<Done>) =>
	async (ctx: HookContext, call: ApiCall) => ((await owedById(ctx.db, call.id ?? 0)) ? said(ctx, call.id!, await work(ctx, call.id!, call)) : notFound('debt'));
const change = { method: 'POST', scope: 'owed:write', writes: true, idOf: 'What is owed: the `id` from the list.', ok: { status: 200, schema: 'Owed' } } as const;
export const owedRoutes: ApiRoute[] = [
	{
		op: 'listOwed', method: 'GET', path: '/owed', scope: 'owed:read', permission: USE, summary: 'What is owed for lost and damaged gear', description: 'From Incidents and repairs (404 while it isn’t installed). At most 200, the newest first.', ok: { status: 200, schema: 'OwedList' },
		query: [
			{ name: 'status', type: 'string', description: '`owed` for what is still owed, `settled` for what is settled. Both when left out.' },
			{ name: 'borrower_id', type: 'integer', description: 'Only one person’s.' }
		],
		async run(ctx, { query }) {
			const st = oneOf(query, 'status', ['owed', 'settled']), who = intParam(query, 'borrower_id');
			return ok({
				data: (await ctx.db.all<Owed>(
					`${SELECT} WHERE ${st === 'owed' ? WHERE.now : st === 'settled' ? WHERE.settled : WHERE.all}${who ? ' AND o.borrower_id = ?' : ''} ORDER BY o.id DESC LIMIT 200`,
					...(who ? [who] : [])
				)).map((o) => shown(clean(o)!))
			});
		}
	},
	{
		op: 'oweForIncident', method: 'POST', path: '/incidents/{id}/owed', scope: 'owed:write', permission: USE, writes: true, summary: 'Write down who pays for an incident', description: 'One an incident: sent again while it is still owed, it changes it.', idOf: 'The incident.', body: 'NewOwed', ok: { status: 200, schema: 'Owed' },
		async run(ctx, { id, body, by }) {
			const v = fields(body, ['borrower_id', 'amount_cents', 'due_on', 'note']);
			if (!(await ctx.db.get(`SELECT 1 AS x FROM ${T} WHERE id = ?`, id))) return notFound('incident');
			const r = await owe(
				ctx, id!,
				{
					borrowerId: intField(v, 'borrower_id', 1, 2_000_000_000, 0), amountCents: intField(v, 'amount_cents', 1, MOST_CENTS, 0),
					dueOn: textField(v, 'due_on', 10) || null, note: textField(v, 'note', 500) ?? ''
				},
				by
			);
			return said(ctx, r.ok ? r.id! : 0, r);
		}
	},
	{
		...change, op: 'payOwed', path: '/owed/{id}/payments', permission: USE, summary: 'Record a payment for gear',
		description: 'It takes no money: it writes down that somebody paid. The last of it settles the debt.', body: 'OwedPayment',
		run: act((ctx, id, { body, by }) => { const v = fields(body, ['cents', 'how']); return pay(ctx, id, { cents: intField(v, 'cents', 1, MOST_CENTS, 0), how: word(v, 'how', HOW, 'other') }, by); })
	},
	{
		...change, op: 'settleOwed', path: '/owed/{id}/settle', scope: 'owed:manage', permission: ADMIN, undoes: true,
		summary: 'Settle what is owed without a payment', body: 'OwedEnd',
		run: act((ctx, id, { body, by }) => {
			const v = fields(body, ['how', 'reason']);
			return settle(ctx, id, word(v, 'how', ['replaced', 'waived', 'turned_up']), textField(v, 'reason', 500) ?? '', by);
		})
	},
	{
		...change, op: 'giveBackOwed', path: '/owed/{id}/give-back', scope: 'owed:manage', permission: ADMIN, undoes: true,
		summary: 'Record money given back for gear', description: 'The gear turned up, or a payment was typed by mistake.', body: 'OwedBack',
		run: act((ctx, id, { body, by }) => {
			const v = fields(body, ['cents', 'how', 'why']);
			return giveBack(ctx, id, { cents: intField(v, 'cents', 1, MOST_CENTS, 0), how: word(v, 'how', HOW, 'other'), why: word(v, 'why', ['turned_up', 'mistake']) }, by);
		})
	},
	{
		...change, op: 'reopenOwed', path: '/owed/{id}/reopen', scope: 'owed:manage', permission: ADMIN, undoes: true,
		summary: 'Open again what was settled by mistake', run: act((ctx, id, { by }) => reopen(ctx, id, by))
	}
];
