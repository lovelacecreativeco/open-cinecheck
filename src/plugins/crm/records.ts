// Companies and contacts: saved, removed, brought in from a sheet, who is billed, and what happened with them.
import type { Block, HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { cap, day, lw, notice, marks } from '../kit.ts';
import {
	paymentLine, COMPANY_COLUMNS, CONTACT_COLUMNS, inOrder, LIMITS, money, readCompany, readContact, readSheet, rowForm, type CompanyInput,
	type ContactInput, type TimelineItem
} from './crm.ts';
import { LO, ST } from './deals.ts';
import { DE } from './deal-tables.ts';
import { forgetMail } from './mail.ts';

export const CO = 'p_crm_companies';
export const CT = 'p_crm_contacts';
export const NO = 'p_crm_notes';
export const BI = 'p_crm_bills';
/** Who each quote is billed to, as `BI` is for invoices. */
export const QB = 'p_crm_quote_bills';
/** At most this many rows in one pasted file. */
export const IMPORT_MAX = 2000;

export interface Company extends CompanyInput { id: number; created_at: string; updated_at: string }
export interface Contact extends ContactInput { id: number; created_at: string; updated_at: string }

export type Db = PluginDb;
type Saved = { ok: true; id: number } | { ok: false; errors: Record<string, string> };
const no = (field: string, message: string): Saved => ({ ok: false, errors: { [field]: message } });
const STATUS: Record<string, string> = { draft: 'Draft', reserved: 'Reserved', out: 'Out', returned: 'Returned', cancelled: 'Cancelled' };
const INVOICE_STATUS: Record<string, string> = { draft: 'Draft', open: 'Open', paid: 'Paid', void: 'Void' };
export const num = (v: unknown) => Number(v ?? 0);

/** Pricing is on (its tables are there and it is switched on): invoices and payments join the timeline. */
export const pricingOn = async (db: Db) => !!(await db.get(`SELECT 1 AS x FROM plugin_state WHERE id = 'pricing' AND enabled = 1`));

export interface CompanyScope { company: { id: number; name: string } | null; borrowerIds: number[]; invoiceIds: number[] }
export async function companyScope(db: Db, borrowerId: number): Promise<CompanyScope> {
	if (!Number.isInteger(borrowerId) || borrowerId < 1) return { company: null, borrowerIds: [], invoiceIds: [] };
	const co = await db.get<{ id: number; name: string }>(`SELECT co.id, co.name FROM ${CT} c JOIN ${CO} co ON co.id = c.company_id WHERE c.borrower_id = ?`, borrowerId);
	if (!co) return { company: null, borrowerIds: [borrowerId], invoiceIds: [] };
	const others = (await db.all<{ borrower_id: number }>(
		`SELECT borrower_id FROM ${CT} WHERE company_id = ? AND borrower_id IS NOT NULL ORDER BY borrower_id LIMIT 500`, co.id
	)).map((r) => Number(r.borrower_id));
	const invoices = (await pricingOn(db))
		? (await db.all<{ invoice_id: number }>(`SELECT invoice_id FROM ${BI} WHERE company_id = ? ORDER BY invoice_id LIMIT 2000`, co.id)).map((r) => Number(r.invoice_id))
		: [];
	return { company: { id: Number(co.id), name: co.name }, borrowerIds: [...new Set([borrowerId, ...others])], invoiceIds: invoices };
}

export const company = (db: Db, id: number) => db.get<Company>(`SELECT * FROM ${CO} WHERE id = ?`, id);
export const contactOf = (db: Db, borrowerId: number) =>
	db.get<Contact & { company: string | null }>(`SELECT c.*, co.name AS company FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id WHERE c.borrower_id = ?`, borrowerId);
export const companies = (db: Db) => db.all<{ id: number; name: string }>(`SELECT id, name FROM ${CO} ORDER BY lower(name), id`);

/** Bookings, invoices, payments and notes about a company or a contact, newest first. */
export async function timeline(db: Db, about: { companyId?: number; contactId?: number }, zone: string, terms: Record<string, string> = {}): Promise<TimelineItem[]> {
	const out: TimelineItem[] = [];
	const borrowers = about.contactId
		? (await db.all<{ b: number }>(`SELECT borrower_id AS b FROM ${CT} WHERE id = ? AND borrower_id IS NOT NULL`, about.contactId)).map((r) => num(r.b))
		: (await db.all<{ b: number }>(`SELECT borrower_id AS b FROM ${CT} WHERE company_id = ? AND borrower_id IS NOT NULL`, about.companyId)).map((r) => num(r.b));
	const bookingWord = cap(terms.booking, 'Booking');
	if (borrowers.length) {
		const bks = await db.all<{ id: number; status: string; pickup_at: string; return_at: string; who: string }>(
			`SELECT b.id, b.status, b.pickup_at, b.return_at, w.name AS who FROM bookings b JOIN borrowers w ON w.id = b.borrower_id WHERE b.borrower_id IN (${marks(borrowers.length)}) ORDER BY b.pickup_at DESC LIMIT 200`,
			...borrowers
		);
		for (const b of bks) out.push({
			at: new Date(b.pickup_at).toISOString(), kind: 'booking',
			text: `${bookingWord} #${b.id} for ${b.who}: ${isNoEnd(b.return_at) ? `from ${day(b.pickup_at, zone)}, no end date` : `${day(b.pickup_at, zone)} to ${day(b.return_at, zone)}`} • ${STATUS[b.status] ?? b.status}`,
			href: `/bookings/${b.id}`
		});
	}
	if (await pricingOn(db)) {
		// Invoices of the people linked here, and (for a company) every invoice billed to it.
		const where = [borrowers.length ? `i.borrower_id IN (${marks(borrowers.length)})` : '', about.companyId ? `i.id IN (SELECT invoice_id FROM ${BI} WHERE company_id = ?)` : ''].filter(Boolean);
		if (where.length) {
			const invs = await db.all<{ id: number; number: string | null; status: string; total_cents: number; currency: string; created_at: string; issued_at: string | null; company: string | null }>(
				`SELECT i.id, i.number, i.status, i.total_cents, i.currency, i.created_at, i.issued_at, bi.name AS company FROM p_pricing_invoices i LEFT JOIN ${BI} bi ON bi.invoice_id = i.id
				 WHERE ${where.join(' OR ')} ORDER BY i.id DESC LIMIT 200`,
				...borrowers,
				...(about.companyId ? [about.companyId] : [])
			);
			for (const i of invs)
				out.push({
					at: new Date(i.issued_at ?? i.created_at).toISOString(), kind: 'invoice',
					text: `Invoice ${i.number ?? `draft ${i.id}`}: ${money(num(i.total_cents), i.currency)} • ${INVOICE_STATUS[i.status] ?? i.status}${i.company ? ` • billed to ${i.company}` : ''}`,
					href: `/p/pricing/invoice?id=${i.id}`
				});
			if (invs.length) {
				const pays = await db.all<{ invoice_id: number; number: string | null; provider: string; amount_cents: number; currency: string; at: string }>(
					`SELECT p.invoice_id, i.number, p.provider, p.amount_cents, p.currency, p.at FROM p_pricing_payments p JOIN p_pricing_invoices i ON i.id = p.invoice_id WHERE p.invoice_id IN (${marks(invs.length)}) ORDER BY p.id DESC`,
					...invs.map((i) => i.id)
				);
				for (const p of pays) out.push({
					at: new Date(p.at).toISOString(), kind: 'payment', text: paymentLine({ ...p, amount_cents: num(p.amount_cents) }),
					href: `/p/pricing/invoice?id=${p.invoice_id}`
				});
			}
		}
	}
	const notes = await db.all<{ at: string; body: string; who: string | null }>(
		`SELECT n.at, n.body, s.name AS who FROM ${NO} n LEFT JOIN staff s ON s.id = n.staff_id WHERE ${about.contactId ? 'n.contact_id' : 'n.company_id'} = ? ORDER BY n.id DESC LIMIT 200`,
		about.contactId ?? about.companyId
	);
	for (const n of notes) out.push({ at: new Date(n.at).toISOString(), kind: 'note', text: n.body, who: n.who ?? undefined });
	return inOrder(out).slice(0, 300);
}

/** Keep the bill-to of draft invoices billed to this company in step with it (issued ones keep what they printed). */
async function refreshDrafts(db: Db, id: number) {
	if (!(await pricingOn(db))) return;
	const c = await company(db, id);
	if (!c) return;
	await db.run(`UPDATE ${BI} SET name = ?, address = ?, tax_id = ? WHERE company_id = ? AND invoice_id IN (SELECT id FROM p_pricing_invoices WHERE status = 'draft')`, c.name, c.address, c.tax_id, id);
	await db.run(`UPDATE ${QB} SET name = ?, address = ?, tax_id = ? WHERE company_id = ? AND quote_id IN (SELECT id FROM p_pricing_quotes WHERE status = 'draft')`, c.name, c.address, c.tax_id, id);
}

async function nameTaken(db: Db, name: string, notId: number | null) {
	return db.get<{ id: number }>(`SELECT id FROM ${CO} WHERE lower(name) = lower(?) AND id <> ?`, name, notId ?? 0);
}

/** Save a company (new without an id). Refused in words; the audit log gets its id only. */
export async function saveCompany(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, id: number | null, v: CompanyInput): Promise<Saved> {
	return ctx.core.transaction(async (): Promise<Saved> => {
		if (await nameTaken(ctx.db, v.name, id)) return no('name', `There is already a company called “${v.name}”. Open it from the list, or add something to tell them apart.`);
		const at = ctx.now.toISOString();
		let cid = id;
		if (id) {
			const r = await ctx.db.run(
				`UPDATE ${CO} SET name = ?, address = ?, tax_id = ?, phone = ?, email = ?, website = ?, notes = ?, updated_at = ? WHERE id = ?`,
				v.name, v.address, v.tax_id, v.phone, v.email, v.website, v.notes, at, id
			);
			if (!r.changes) return no('name', 'That company was deleted.');
		} else cid = num((await ctx.db.run(
			`INSERT INTO ${CO} (name, address, tax_id, phone, email, website, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			v.name, v.address, v.tax_id, v.phone, v.email, v.website, v.notes, at, at
		)).lastInsertRowid);
		await refreshDrafts(ctx.db, cid!);
		await ctx.core.audit('crm_company_saved', 'crm_company', cid, { added: !id });
		return { ok: true as const, id: cid! };
	});
}

/** Save a contact. The company and the borrower must exist; a borrower is one contact at most. */
export async function saveContact(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, id: number | null, v: ContactInput, terms: Record<string, string> = {}): Promise<Saved> {
	return ctx.core.transaction(async (): Promise<Saved> => {
		if (v.company_id && !(await company(ctx.db, v.company_id))) return no('company', 'That company was deleted. Choose another, or none.');
		if (v.borrower_id) {
			if (!(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, v.borrower_id))) return no('borrower', `That ${lw(terms.borrower, 'borrower')} isn’t here any more.`);
			const other = await ctx.db.get<{ id: number; name: string }>(`SELECT id, name FROM ${CT} WHERE borrower_id = ? AND id <> ?`, v.borrower_id, id ?? 0);
			if (other) return no('borrower', `That ${lw(terms.borrower, 'borrower')} is already the contact “${other.name}”. One ${lw(terms.borrower, 'borrower')} is one contact.`);
		}
		const at = ctx.now.toISOString();
		let cid = id;
		if (id) {
			const r = await ctx.db.run(
				`UPDATE ${CT} SET name = ?, role = ?, phone = ?, email = ?, notes = ?, company_id = ?, borrower_id = ?, updated_at = ? WHERE id = ?`,
				v.name, v.role, v.phone, v.email, v.notes, v.company_id, v.borrower_id, at, id
			);
			if (!r.changes) return no('name', 'That contact was deleted.');
		} else cid = num((await ctx.db.run(
			`INSERT INTO ${CT} (name, role, phone, email, notes, company_id, borrower_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			v.name, v.role, v.phone, v.email, v.notes, v.company_id, v.borrower_id, at, at
		)).lastInsertRowid);
		await ctx.core.audit('crm_contact_saved', 'crm_contact', cid, { added: !id, company: v.company_id ?? 0, linked: !!v.borrower_id });
		return { ok: true as const, id: cid! };
	});
}

/** Delete a contact for good: the row, every note about them and the deals that were with them alone. A deal with their
 *  company stays, without them. Email shared about them or about those deals goes too. */
export async function deleteContact(ctx: Pick<HookContext, 'db' | 'core'>, id: number): Promise<boolean> {
	return ctx.core.transaction(async () => {
		const notes = (await ctx.db.run(`DELETE FROM ${NO} WHERE contact_id = ?`, id)).changes;
		const deals = (await ctx.db.all<{ id: number }>(`SELECT id FROM ${DE} WHERE contact_id = ? AND company_id IS NULL`, id)).map((d) => num(d.id));
		for (const d of deals) await ctx.db.run(`DELETE FROM ${DE} WHERE id = ?`, d);
		const gone = (await ctx.db.run(`DELETE FROM ${CT} WHERE id = ?`, id)).changes > 0;
		if (gone) {
			await forgetMail(ctx, [{ kind: 'crm_contact', id }, ...deals.map((d) => ({ kind: 'crm_deal', id: d }))]);
			await ctx.core.audit('crm_contact_deleted', 'crm_contact', id, { notes, deals: deals.length });
		}
		return gone;
	});
}

/** Delete a company: its notes go, its contacts stay (with no company), draft invoices billed to it go back to the
 *  borrower, and issued ones keep the bill-to they printed. */
export async function deleteCompany(ctx: Pick<HookContext, 'db' | 'core'>, id: number): Promise<boolean> {
	return ctx.core.transaction(async () => {
		if (!(await company(ctx.db, id))) return false;
		const notes = (await ctx.db.run(`DELETE FROM ${NO} WHERE company_id = ?`, id)).changes;
		const contacts = (await ctx.db.run(`UPDATE ${CT} SET company_id = NULL WHERE company_id = ?`, id)).changes;
		if (await pricingOn(ctx.db)) {
			await ctx.db.run(`DELETE FROM ${BI} WHERE company_id = ? AND invoice_id IN (SELECT id FROM p_pricing_invoices WHERE status = 'draft')`, id);
			await ctx.db.run(`DELETE FROM ${QB} WHERE company_id = ? AND quote_id IN (SELECT id FROM p_pricing_quotes WHERE status = 'draft')`, id);
		}
		await ctx.db.run(`UPDATE ${BI} SET company_id = NULL WHERE company_id = ?`, id);
		await ctx.db.run(`UPDATE ${QB} SET company_id = NULL WHERE company_id = ?`, id);
		await ctx.db.run(`DELETE FROM ${CO} WHERE id = ?`, id);
		await forgetMail(ctx, [{ kind: 'crm_company', id }]);
		await ctx.core.audit('crm_company_deleted', 'crm_company', id, { notes, contacts });
		return true;
	});
}

export type BillKind = 'invoice' | 'quote';
export const BILL: Record<BillKind, { table: string; key: string; docs: string; word: string }> = {
	invoice: { table: BI, key: 'invoice_id', docs: 'p_pricing_invoices', word: 'invoice' },
	quote: { table: QB, key: 'quote_id', docs: 'p_pricing_quotes', word: 'quote' }
};

/** Bill a draft invoice or quote to a company (or, with null, back to its borrower). */
export async function billDocument(
	ctx: Pick<HookContext, 'db' | 'core' | 'now' | 'staffId'>, kind: BillKind, ref: number, companyId: number | null
): Promise<{ ok: true } | { ok: false; message: string }> {
	if (!(await pricingOn(ctx.db))) return { ok: false, message: 'Pricing and invoices isn’t installed.' };
	const k = BILL[kind];
	return ctx.core.transaction(async () => {
		const doc = await ctx.db.get<{ status: string }>(`SELECT status FROM ${k.docs} WHERE id = ?`, ref);
		if (!doc) return { ok: false as const, message: `That ${k.word} isn’t here.` };
		if (doc.status !== 'draft') return {
			ok: false as const,
			message: kind === 'invoice'
				? 'An issued invoice keeps who it was billed to. Void it and make a new one to bill someone else.'
				: 'A sent quote keeps who it was made out to. Make a new version to change it.'
		};
		const c = companyId ? await company(ctx.db, companyId) : undefined;
		if (companyId && !c) return { ok: false as const, message: 'That company was deleted. Choose another.' };
		await ctx.db.run(`DELETE FROM ${k.table} WHERE ${k.key} = ?`, ref);
		if (c) await ctx.db.run(
			`INSERT INTO ${k.table} (${k.key}, company_id, name, address, tax_id, set_at, set_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, ref, c.id,
			c.name, c.address, c.tax_id, ctx.now.toISOString(), ctx.staffId
		);
		await ctx.core.audit(kind === 'invoice' ? 'crm_invoice_billed' : 'crm_quote_billed', kind, ref, { company: c?.id ?? 0 });
		return { ok: true as const };
	});
}
/** Bill a draft invoice to a company (or, with null, back to its borrower). */
export const billInvoice = (ctx: Pick<HookContext, 'db' | 'core' | 'now' | 'staffId'>, invoiceId: number, companyId: number | null) => billDocument(ctx, 'invoice', invoiceId, companyId);

/** Who a new invoice or quote is billed to at first (an invoice for a company's contact printed the
 *  person, with no address or tax ID). A borrower who is a contact at a company (a contact is at one company at
 *  most) gets the company: its name, billing address and tax ID, kept on the draft, which staff can change back to
 *  the person. `fromQuote` copies the quote's choice instead (a quote's invoice, a quote's next version), and nothing
 *  else: a quote billed to the person makes an invoice billed to the person. Only on a draft with no choice yet. */
export async function billByDefault(
	ctx: Pick<HookContext, 'db' | 'core' | 'now' | 'staffId'>,
	a: { invoiceId?: number | null; quoteId?: number | null; borrowerId?: number | null; fromQuote?: number | null }
): Promise<{ company: string; companyId: number | null } | null> {
	if (!(await pricingOn(ctx.db))) return null;
	const kind: BillKind | null = a.invoiceId ? 'invoice' : a.quoteId ? 'quote' : null;
	if (!kind) return null;
	const k = BILL[kind];
	const ref = Number(a.invoiceId ?? a.quoteId);
	const doc = await ctx.db.get<{ status: string; borrower_id: number }>(`SELECT status, borrower_id FROM ${k.docs} WHERE id = ?`, ref);
	if (!doc || doc.status !== 'draft') return null;
	if (await ctx.db.get(`SELECT 1 AS x FROM ${k.table} WHERE ${k.key} = ?`, ref)) return null;
	let row: { company_id: number | null; name: string; address: string; tax_id: string } | undefined;
	if (a.fromQuote) row = await ctx.db.get(`SELECT company_id, name, address, tax_id FROM ${QB} WHERE quote_id = ?`, a.fromQuote);
	else {
		const c = await contactOf(ctx.db, Number(a.borrowerId ?? doc.borrower_id));
		const co = c?.company_id ? await company(ctx.db, c.company_id) : undefined;
		if (co) row = { company_id: co.id, name: co.name, address: co.address, tax_id: co.tax_id };
	}
	if (!row) return null;
	await ctx.db.run(
		`INSERT INTO ${k.table} (${k.key}, company_id, name, address, tax_id, set_at, set_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, ref,
		row.company_id, row.name, row.address, row.tax_id, ctx.now.toISOString(), ctx.staffId
	);
	await ctx.core.audit(kind === 'invoice' ? 'crm_invoice_billed' : 'crm_quote_billed', kind, ref, { company: Number(row.company_id ?? 0), first: true });
	return { company: row.name, companyId: row.company_id === null ? null : Number(row.company_id) };
}

/** One contact, everything the CRM holds about them (for a person who asks what is kept). */
export async function contactRecord(db: Db, id: number) {
	const c = await db.get<Contact & { company: string | null; borrower: string | null }>(
		`SELECT c.*, co.name AS company, w.name AS borrower FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id LEFT JOIN borrowers w ON w.id = c.borrower_id WHERE c.id = ?`,
		id
	);
	if (!c) return null;
	const notes = await db.all<{ at: string; body: string }>(`SELECT at, body FROM ${NO} WHERE contact_id = ? ORDER BY id`, id);
	const deals = await db.all<{ name: string; stage: string; value_cents: number; notes: string; added: string }>(
		`SELECT d.name, s.name AS stage, d.value_cents, d.notes, d.created_at AS added FROM ${DE} d JOIN ${ST} s ON s.id = d.stage_id WHERE d.contact_id = ? ORDER BY d.id`,
		id
	);
	const said = await db.all<{ deal: string; at: string; body: string }>(
		`SELECT d.name AS deal, l.at, l.body FROM ${LO} l JOIN ${DE} d ON d.id = l.deal_id WHERE d.contact_id = ? AND l.kind = 'note' ORDER BY l.id`,
		id
	);
	return {
		id: c.id, name: c.name, role: c.role, company: c.company ?? '', phone: c.phone, email: c.email, about: c.notes,
		borrower: c.borrower ?? '', added: c.created_at, changed: c.updated_at, notes,
		deals: deals.map((d) => ({ ...d, value_cents: num(d.value_cents) })), deal_notes: said
	};
}

// ---------- import ----------

type Problem = string;
interface Plan { add: number; change: number; problems: Problem[]; write: () => Promise<void> }

async function planCompanies(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, text: string): Promise<Plan> {
	const sheet = readSheet(text, COMPANY_COLUMNS);
	if (sheet.problem) return { add: 0, change: 0, problems: [sheet.problem], write: async () => {} };
	if (sheet.rows.length > IMPORT_MAX) return { add: 0, change: 0, problems: [`The file has ${sheet.rows.length} rows; the most at once is ${IMPORT_MAX}.`], write: async () => {} };
	const problems: Problem[] = sheet.unknown.length ? [`Columns left out (not ours): ${sheet.unknown.join(', ')}.`] : [];
	const existing = new Map((await ctx.db.all<Company>(`SELECT * FROM ${CO}`)).map((c) => [c.name.toLowerCase(), c]));
	const seen = new Set<string>();
	const todo: Array<{ id: number | null; v: CompanyInput }> = [];
	for (const r of sheet.rows) {
		const name = (r.cells.name ?? '').trim().toLowerCase();
		if (name && seen.has(name)) {
			problems.push(`Row ${r.line}: “${r.cells.name}” is in the file twice.`);
			continue;
		}
		seen.add(name);
		const had = existing.get(name);
		// A blank cell leaves what is there alone.
		const merged: Record<string, string> = {};
		for (const k of COMPANY_COLUMNS) merged[k] = r.cells[k] ? r.cells[k] : had ? String(had[k] ?? '') : '';
		const read = readCompany(rowForm(merged));
		if (!read.ok) {
			for (const [k, m] of Object.entries(read.errors)) problems.push(`Row ${r.line}, ${k}: ${m}`);
			continue;
		}
		if (had && COMPANY_COLUMNS.every((k) => String(had[k] ?? '') === read.value[k])) continue;
		todo.push({ id: had?.id ?? null, v: read.value });
	}
	return {
		add: todo.filter((t) => !t.id).length,
		change: todo.filter((t) => t.id).length,
		problems,
		write: async () => {
			for (const t of todo) {
				const r = await saveCompany(ctx, t.id, t.v);
				if (!r.ok) throw new Error(Object.values(r.errors).join(' '));
			}
		}
	};
}

async function planContacts(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, text: string): Promise<Plan & { newCompanies: number }> {
	const none = { add: 0, change: 0, newCompanies: 0, write: async () => {} };
	const sheet = readSheet(text, CONTACT_COLUMNS);
	if (sheet.problem) return { ...none, problems: [sheet.problem] };
	if (sheet.rows.length > IMPORT_MAX) return { ...none, problems: [`The file has ${sheet.rows.length} rows; the most at once is ${IMPORT_MAX}.`] };
	const problems: Problem[] = sheet.unknown.length ? [`Columns left out (not ours): ${sheet.unknown.join(', ')}.`] : [];
	const cos = new Map((await companies(ctx.db)).map((c) => [c.name.toLowerCase(), c.id]));
	const all = await ctx.db.all<Contact & { company: string | null }>(`SELECT c.*, co.name AS company FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id`);
	const byEmail = new Map(all.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c]));
	const byName = new Map(all.map((c) => [`${c.name.toLowerCase()}|${(c.company ?? '').toLowerCase()}`, c]));
	const linked = new Map(all.filter((c) => c.borrower_id).map((c) => [num(c.borrower_id), c.id]));
	const newCos = new Set<string>();
	const todo: Array<{ id: number | null; v: ContactInput; companyName: string }> = [];
	const claimed = new Map<number, number>();
	for (const r of sheet.rows) {
		const cell = (k: string) => r.cells[k] ?? '';
		const companyName = cell('company').replace(/\s+/g, ' ').trim();
		if (companyName.length > LIMITS.name) {
			problems.push(`Row ${r.line}, company: the name is longer than ${LIMITS.name} characters.`);
			continue;
		}
		const had = (cell('email') && byEmail.get(cell('email').toLowerCase())) || byName.get(`${cell('name').toLowerCase()}|${companyName.toLowerCase()}`);
		const f: Record<string, string> = {};
		for (const k of ['name', 'role', 'phone', 'email', 'notes'] as const) f[k] = cell(k) ? cell(k) : had ? String(had[k] ?? '') : '';
		const read = readContact(rowForm(f));
		if (!read.ok) {
			for (const [k, m] of Object.entries(read.errors)) problems.push(`Row ${r.line}, ${k}: ${m}`);
			continue;
		}
		let borrowerId = had?.borrower_id ?? null;
		if (cell('borrower_email')) {
			const found = await ctx.db.all<{ id: number }>(`SELECT id FROM borrowers WHERE lower(email) = lower(?)`, cell('borrower_email'));
			if (found.length !== 1) {
				problems.push(`Row ${r.line}, borrower_email: ${found.length ? 'more than one borrower has that email' : 'no borrower has that email'}.`);
				continue;
			}
			borrowerId = num(found[0].id);
			const other = claimed.get(borrowerId) ?? linked.get(borrowerId);
			if (other !== undefined && other !== (had?.id ?? -r.line)) {
				problems.push(`Row ${r.line}, borrower_email: that borrower is already another contact.`);
				continue;
			}
			claimed.set(borrowerId, had?.id ?? -r.line);
		}
		if (companyName && !cos.has(companyName.toLowerCase())) newCos.add(companyName.toLowerCase());
		const companyId = companyName ? (cos.get(companyName.toLowerCase()) ?? null) : (had?.company_id ?? null);
		const v: ContactInput = { ...read.value, company_id: companyId, borrower_id: borrowerId };
		const sameCompany = companyName ? num(had?.company_id) === num(companyId) && companyId !== null : true;
		if (had && (['name', 'role', 'phone', 'email', 'notes'] as const).every((k) => had[k] === v[k]) && sameCompany && num(had.borrower_id) === num(v.borrower_id)) continue;
		todo.push({ id: had?.id ?? null, v, companyName });
	}
	return {
		add: todo.filter((t) => !t.id).length,
		change: todo.filter((t) => t.id).length,
		newCompanies: newCos.size,
		problems,
		write: async () => {
			for (const t of todo) {
				let cid = t.v.company_id;
				if (t.companyName && !cid) {
					cid = cos.get(t.companyName.toLowerCase()) ?? null;
					if (!cid) {
						const made = await saveCompany(ctx, null, { name: t.companyName, address: '', tax_id: '', phone: '', email: '', website: '', notes: '' });
						if (!made.ok) throw new Error(Object.values(made.errors).join(' '));
						cid = made.id;
						cos.set(t.companyName.toLowerCase(), cid);
					}
				}
				const r = await saveContact(ctx, t.id, { ...t.v, company_id: cid });
				if (!r.ok) throw new Error(Object.values(r.errors).join(' '));
			}
		}
	};
}

/** Check a pasted file, and with `apply` write it: all of it in one transaction, or none when any row is wrong. */
export async function importSheet(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, kind: 'companies' | 'contacts', text: string, apply: boolean) {
	const plan = kind === 'companies' ? await planCompanies(ctx, text) : await planContacts(ctx, text);
	const real = plan.problems.filter((p) => !p.startsWith('Columns left out'));
	const extra = 'newCompanies' in plan && plan.newCompanies ? `, ${plan.newCompanies} new ${plan.newCompanies === 1 ? 'company' : 'companies'}` : '';
	const counts = `${plan.add} to add, ${plan.change} to change${extra}`;
	if (real.length) return {
		ok: false as const,
		message: `Nothing was imported. Fix ${real.length === 1 ? 'this row' : 'these rows'} and try again: ${plan.problems.slice(0, 12).join(' ')}${plan.problems.length > 12 ? ` …and ${plan.problems.length - 12} more.` : ''}`
	};
	const note = plan.problems.length ? ` ${plan.problems.join(' ')}` : '';
	if (!apply) return { ok: true as const, message: `Checked: ${counts}. Nothing is written until you tick “Import it now” and press the button again.${note}` };
	await ctx.core.transaction(() => plan.write());
	await ctx.core.audit('crm_imported', 'plugin', null, { kind, added: plan.add, changed: plan.change });
	return { ok: true as const, message: `Imported: ${plan.add} added, ${plan.change} changed${extra}.${note}` };
}

// ---------- pages ----------

export const said = (url: URL): Block[] => {
	const s = url.searchParams.get('saved') ?? url.searchParams.get('deleted');
	const words: Record<string, string> = {
		company: 'Saved.', contact: 'Saved.', note: 'Note added.', deleted_contact: 'The contact was deleted, with every note about them.',
		deleted_company: 'The company was deleted. Its contacts are kept, with no company.'
	};
	const key = url.searchParams.get('deleted') ? `deleted_${s}` : s;
	return key && words[key] ? [notice('ok', words[key])] : [];
};

/** What a company owes and has paid, from the same invoices its timeline lists (billed to it, or to its people),
 *  each currency apart. Null when Pricing is off or there are none. */
export async function companyMoney(db: Db, companyId: number): Promise<{ owed: string; paid: string; open: number } | null> {
	if (!(await pricingOn(db))) return null;
	const people = (await db.all<{ b: number }>(`SELECT borrower_id AS b FROM ${CT} WHERE company_id = ? AND borrower_id IS NOT NULL`, companyId)).map((r) => num(r.b));
	const where = [`i.id IN (SELECT invoice_id FROM ${BI} WHERE company_id = ?)`, people.length ? `i.borrower_id IN (${marks(people.length)})` : ''].filter(Boolean).join(' OR ');
	const rows = await db.all<{ currency: string; owed: number; paid: number; open: number }>(
		`SELECT i.currency, sum(CASE WHEN i.status = 'open' THEN i.total_cents - i.paid_cents ELSE 0 END) AS owed,
		        sum(CASE WHEN i.status IN ('open', 'paid') THEN i.paid_cents - coalesce(i.credited_cents, 0) ELSE 0 END) AS paid,
		        sum(CASE WHEN i.status = 'open' THEN 1 ELSE 0 END) AS open
		   FROM p_pricing_invoices i WHERE i.status <> 'draft' AND (${where}) GROUP BY i.currency ORDER BY i.currency`,
		companyId, ...people
	);
	if (!rows.length) return null;
	const join = (k: 'owed' | 'paid') => rows.map((r) => money(Math.max(0, num(r[k])), r.currency)).join(' +\u00a0');
	return { owed: join('owed'), paid: join('paid'), open: rows.reduce((n, r) => n + num(r.open), 0) };
}
export const emailsIn = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 200).slice(0, 30).map((x) => x.toLowerCase()) : []);

/** The company a person is a contact at, by name. */
export const companyOf = async (db: Db, borrowerId: number) => (await contactOf(db, borrowerId))?.company ?? null;
