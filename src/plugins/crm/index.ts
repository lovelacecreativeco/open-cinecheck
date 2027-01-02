// CRM: companies, the people at them (contacts) and what has happened with each: their bookings, invoices and
// payments (with Pricing), and notes staff add. A contact can be one of the core's borrowers, so a borrower's page
// says who they are in the CRM. With Pricing installed, an invoice can be billed to a company: Pricing asks
// `core.billTo`, which asks this plugin's `billTo` hook, so Pricing never names the CRM.
//
// The CRM keeps personal details (names, phone numbers, email addresses, notes) on purpose: that is what it is
// for. They never go into the audit log, which holds ids and counts only. Staff see and change the CRM; only
// administrators delete, import and export (opencinecheck.com/docs/hosting/privacy).
import { dealsOf, linkMigration, putPage } from './deal-links.ts';
import type { HookContext, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { intOf, mig, str, keptBy, namedBy, marks } from '../kit.ts';
import { afterGroup, groupField, linkAction, linkPage, peopleAt, sayCompany, newCompanyNotice, unlinked } from './company-link.ts';
import { COMPANY_COLUMNS, CONTACT_COLUMNS, csvOf, LIMITS, likeOf, readCompany, readContact } from './crm.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { boardPage, dealMigration, dealPage, dealsWhere, NAME, saveDeal, ST, stagesPage } from './deals.ts';
import { DE } from './deal-tables.ts';
import { dimensions, figures, reports } from './figures.ts';
import {
	CO, CT, NO, BI, QB, type Company, type Contact, type Db, num, pricingOn, companyScope, company, contactOf, saveCompany, saveContact,
	deleteContact, deleteCompany, type BillKind, BILL, billDocument, billByDefault, contactRecord, importSheet, emailsIn
} from './records.ts';
import { ID, homePage, companyPage, contactPage, billPage, importPage, back } from './pages.ts';
export {
	companyOf,
	IMPORT_MAX, pricingOn, companyScope, company, timeline, saveCompany, saveContact, deleteContact, deleteCompany, billDocument,
	billInvoice, billByDefault, contactRecord, importSheet, companyMoney, type Company, type Contact, type CompanyScope
} from './records.ts';
export { ID } from './pages.ts';

export const contact = (db: Db, id: number) => db.get<Contact>(`SELECT * FROM ${CT} WHERE id = ?`, id);
async function mailAbout(ctx: HookContext, args: unknown) {
	const a = (args ?? {}) as { emails?: unknown; q?: unknown },
		emails = emailsIn(a.emails),
		q = String(a.q ?? '').trim().slice(0, 80),
		like = likeOf(q),
		out: Array<{ kind: string; id: number; label: string; href: string }> = [];
	if (!emails.length && !q) return out;
	const people = q
		? await ctx.db.all<Contact>(`SELECT * FROM ${CT} WHERE lower(name) LIKE ? ESCAPE '\\' ORDER BY lower(name) LIMIT 10`, like)
		: await ctx.db.all<Contact>(`SELECT * FROM ${CT} WHERE lower(email) IN (${marks(emails.length)}) ORDER BY id LIMIT 20`, ...emails);
	const at = [...new Set(people.map((p) => p.company_id).filter((x) => x !== null).map(Number))];
	const cos = q
		? await ctx.db.all<Company>(`SELECT * FROM ${CO} WHERE lower(name) LIKE ? ESCAPE '\\' ORDER BY lower(name) LIMIT 10`, like)
		: await ctx.db.all<Company>(`SELECT * FROM ${CO} WHERE lower(email) IN (${marks(emails.length)})${at.length ? ` OR id IN (${marks(at.length)})` : ''} ORDER BY id LIMIT 20`, ...emails, ...at);
	const ids = people.map((p) => num(p.id)), co = cos.map((c) => num(c.id));
	const deals = q
		? await dealsWhere(ctx.db, "lower(d.name) LIKE ? ESCAPE '\\'", [like], 10)
		: ids.length || co.length
			? await dealsWhere(
				ctx.db,
				`s.kind = 'open' AND (${[ids.length ? `d.contact_id IN (${marks(ids.length)})` : '', co.length ? `d.company_id IN (${marks(co.length)})` : ''].filter(Boolean).join(' OR ')})`,
				[...ids, ...co], 10
			)
			: [];
	out.push(
		...deals.map((d) => ({ kind: 'crm_deal', id: d.id, label: `Deal: ${d.name}`, href: `/p/${ID}/deal?id=${d.id}` })),
		...people.map((p) => ({ kind: 'crm_contact', id: num(p.id), label: p.name, href: `/p/${ID}/contact?id=${p.id}` })),
		...cos.map((c) => ({ kind: 'crm_company', id: num(c.id), label: c.name, href: `/p/${ID}/company?id=${c.id}` }))
	);
	return out;
}
async function mailMake(ctx: HookContext, args: unknown) {
	const a = (args ?? {}) as Record<string, unknown>,
		s = (k: string, most: number) => String(a[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, most),
		email = s('email', LIMITS.email).toLowerCase(),
		key = s('key', 20);
	if (key !== 'contact' && key !== 'deal') return { ok: false, message: 'That can’t be made from an email.' };
	if (!email.includes('@')) return { ok: false, message: 'There is nobody else in this conversation yet.' };
	const had = await ctx.db.get<Contact>(`SELECT * FROM ${CT} WHERE lower(email) = ? ORDER BY id`, email);
	let id = had ? num(had.id) : 0;
	if (!id) {
		// Somebody who borrows here already is linked, unless another contact is them.
		const who = await ctx.db.get<{ id: number }>(`SELECT id FROM borrowers w WHERE lower(email) = ? AND NOT EXISTS (SELECT 1 FROM ${CT} c WHERE c.borrower_id = w.id) ORDER BY id`, email),
			r = await saveContact(ctx, null, { name: s('name', LIMITS.name) || email, role: '', phone: '', email, notes: '', company_id: null, borrower_id: who ? num(who.id) : null });
		if (!r.ok) return { ok: false, message: Object.values(r.errors)[0] };
		id = r.id;
	}
	const person = { kind: 'crm_contact', id, label: had?.name ?? (s('name', LIMITS.name) || email), href: `/p/${ID}/contact?id=${id}` };
	if (key === 'contact') return { ok: true, href: person.href, about: person };
	const name = s('subject', NAME).replace(/^((re|fwd?|aw|wg|sv|vs|tr)\s*:\s*)+/i, '') || person.label, d = await saveDeal(ctx, null, { name, contact_id: id });
	return d.ok ? { ok: true, href: `/p/${ID}/deal?id=${d.id}`, about: { kind: 'crm_deal', id: d.id, label: `Deal: ${name}`, href: `/p/${ID}/deal?id=${d.id}` } } : { ok: false, message: d.message };
}

async function saveCompanyAction(ctx: PageContext & { form: FormData }) {
	const r = readCompany(ctx.form);
	if (!r.ok) return { ok: false, message: 'Not saved. Check the parts marked below.', errors: r.errors, values: r.values };
	const id = intOf(ctx.form, 'id');
	const s = await saveCompany(ctx, id, r.value);
	if (!s.ok) return { ok: false, message: 'Not saved. Check the parts marked below.', errors: s.errors, values: Object.fromEntries(Object.entries(r.value).map(([k, v]) => [k, String(v ?? '')])) };
	await sayCompany(ctx, await peopleAt(ctx.db, s.id));
	return back('company', s.id, 'company');
}
async function saveContactAction(ctx: PageContext & { form: FormData }) {
	const r = readContact(ctx.form);
	if (!r.ok) return { ok: false, message: 'Not saved. Check the parts marked below.', errors: r.errors, values: r.values };
	const id = intOf(ctx.form, 'id');
	const was = id ? (await contact(ctx.db, id))?.borrower_id : null;
	const s = await saveContact(ctx, id, r.value, ctx.terms);
	if (!s.ok) return {
		ok: false, message: 'Not saved. Check the parts marked below.', errors: s.errors,
		values: {
			...Object.fromEntries(['name', 'role', 'phone', 'email', 'notes'].map((k) => [k, String(ctx.form.get(k) ?? '')])),
			company: String(r.value.company_id ?? ''), borrower: String(r.value.borrower_id ?? '')
		}
	};
	await sayCompany(ctx, [...new Set([was, r.value.borrower_id])].filter((x): x is number => !!x));
	return back('contact', s.id, 'contact');
}
async function addNote(ctx: PageContext & { form: FormData }) {
	const body = String(ctx.form.get('body') ?? '').replace(/\r\n?/g, '\n').trim();
	const companyId = intOf(ctx.form, 'company');
	const contactId = intOf(ctx.form, 'contact');
	if (!body) return { ok: false, message: 'Write the note first.', errors: { body: 'Write the note first.' } };
	if (body.length > LIMITS.note) return {
		ok: false, message: `The note is ${body.length} characters; the most is ${LIMITS.note}.`,
		errors: { body: `At most ${LIMITS.note} characters.` }, values: { body }
	};
	const about = contactId ? await contact(ctx.db, contactId) : companyId ? await company(ctx.db, companyId) : undefined;
	if (!about) return { ok: false, message: 'That was deleted, so the note wasn’t added.' };
	const id = num((await ctx.db.run(
		`INSERT INTO ${NO} (company_id, contact_id, body, at, staff_id) VALUES (?, ?, ?, ?, ?)`, contactId ? null : companyId,
		contactId ?? null, body, ctx.now.toISOString(), ctx.staffId
	)).lastInsertRowid);
	await ctx.core.audit('crm_note_added', contactId ? 'crm_contact' : 'crm_company', contactId ?? companyId, { note: id });
	return back(contactId ? 'contact' : 'company', (contactId ?? companyId)!, 'note', '#timeline');
}
async function deleteContactAction(ctx: PageContext & { form: FormData }) {
	if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can delete a contact.' };
	const id = intOf(ctx.form, 'id');
	if (!id || !(await deleteContact(ctx, id))) return { ok: false, message: 'That contact was already deleted.' };
	return { redirect: `/p/${ID}?deleted=contact` };
}
async function deleteCompanyAction(ctx: PageContext & { form: FormData }) {
	if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can delete a company.' };
	const id = intOf(ctx.form, 'id');
	const people = id ? await peopleAt(ctx.db, id) : [];
	if (!id || !(await deleteCompany(ctx, id))) return { ok: false, message: 'That company was already deleted.' };
	await sayCompany(ctx, people);
	return { redirect: `/p/${ID}?deleted=company` };
}
const importAction = (kind: 'companies' | 'contacts') => async (ctx: PageContext & { form: FormData }) => {
	if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can import.' };
	const text = String(ctx.form.get('csv') ?? '');
	if (text.length > 1_000_000) return { ok: false, message: 'That is more than 1 MB of text. Split the file and import it in parts.', errors: { csv: 'Too long: split the file.' } };
	const apply = ctx.form.get('apply') === 'yes' || ctx.form.get('apply') === 'on';
	const r = await importSheet(ctx, kind, text, apply);
	if (r.ok && apply && kind === 'contacts') await sayCompany(
		ctx,
		(await ctx.db.all<{ b: number }>(`SELECT borrower_id AS b FROM ${CT} WHERE borrower_id IS NOT NULL AND company_id IS NOT NULL`)).map((x) => num(x.b))
	);
	return r.ok ? { ...r, values: { csv: ctx.form.get('apply') ? '' : text } } : { ...r, errors: { csv: 'Fix the rows named above.' }, values: { csv: text } };
};

export const crm: Plugin = withPageApi({
	id: ID,
	name: 'CRM',
	description: 'Companies and the people at them, linked to the people who borrow: a timeline of their bookings, invoices and notes, deals from the first word to won or lost, and invoices billed to a company.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [
		{ id: 'pricing', line: 'a company’s price list and billing go on its people’s invoices' },
		{ id: 'insurance', line: 'one certificate covers everyone at a company' }, { id: 'supply', line: 'suppliers are companies on file' },
		{ id: 'projects', line: 'a project shows its company' }
	],
	icon: 'people',
	adds: [
		'Companies (billing address, tax ID, phone, email, website) and contacts, each optionally one of your borrowers',
		'A timeline per company and contact: bookings, invoices, payments and dated notes',
		'Deals on a board, through your own stages to won or lost, with what they may bring',
		'Invoices billed to a company, with its name, address and tax ID (with Pricing and invoices)',
		'Search, CSV import and export, and deleting a contact for good (administrators)'
	],
	migrations: [
		mig(
			'001_crm',
			`CREATE TABLE ${CO} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', tax_id TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
			   email TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
			 CREATE TABLE ${CT} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
			   notes TEXT NOT NULL DEFAULT '', company_id INTEGER REFERENCES ${CO}(id) ON DELETE SET NULL, borrower_id INTEGER UNIQUE REFERENCES borrowers(id) ON DELETE SET NULL,
			   created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
			 CREATE INDEX ${CT}_company ON ${CT}(company_id);
			 CREATE TABLE ${NO} (id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES ${CO}(id) ON DELETE CASCADE, contact_id INTEGER REFERENCES ${CT}(id) ON DELETE CASCADE,
			   body TEXT NOT NULL, at TEXT NOT NULL, staff_id INTEGER, CHECK ((company_id IS NULL) <> (contact_id IS NULL)));
			 CREATE INDEX ${NO}_company ON ${NO}(company_id);
			 CREATE INDEX ${NO}_contact ON ${NO}(contact_id);
			 CREATE TABLE ${BI} (invoice_id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES ${CO}(id) ON DELETE SET NULL, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
			   tax_id TEXT NOT NULL DEFAULT '', set_at TEXT NOT NULL, set_by INTEGER);
			 CREATE INDEX ${BI}_company ON ${BI}(company_id);`
		),
		// Quotes billed to a company too, kept like invoices' bill-to.
		mig(
			'002_quote_bills',
			`CREATE TABLE ${QB} (quote_id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES ${CO}(id) ON DELETE SET NULL, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
			   tax_id TEXT NOT NULL DEFAULT '', set_at TEXT NOT NULL, set_by INTEGER);
			 CREATE INDEX ${QB}_company ON ${QB}(company_id);`
		),
		dealMigration, linkMigration
	],
	menu: [{
		label: 'CRM', href: `/p/${ID}`, group: 'communication', icon: 'chat',
		sub: [
			{ label: 'Companies and people', href: `/p/${ID}` }, { label: 'Deals', href: `/p/${ID}/deals` },
			{ label: 'My deals', href: `/p/${ID}/deals?who=mine` }, { label: 'Import and export', href: `/p/${ID}/import`, admin: true }
		]
	}],
	events: [
		{ type: 'company_saved', label: 'A CRM company is added or changed (CRM plugin)', actions: ['crm_company_saved'], about: 'crm_company' },
		{ type: 'contact_saved', label: 'A CRM contact is added or changed (CRM plugin)', actions: ['crm_contact_saved'], about: 'crm_contact' },
		{ type: 'company_deleted', label: 'A company is deleted (CRM plugin)', actions: ['crm_company_deleted'] },
		{ type: 'contact_deleted', label: 'A contact is deleted (CRM plugin)', actions: ['crm_contact_deleted'] },
		{ type: 'note_added', label: 'A note is added to a company or contact (CRM plugin)', actions: ['crm_note_added'] },
		{ type: 'deal_added', label: 'A deal is added (CRM plugin)', actions: ['crm_deal_added'], about: 'crm_deal' },
		{ type: 'deal_changed', label: 'A deal is changed (CRM plugin)', actions: ['crm_deal_saved'], about: 'crm_deal' },
		{ type: 'deal_moved', label: 'A deal moves to another stage (CRM plugin)', actions: ['crm_deal_moved'], about: 'crm_deal' },
		{ type: 'deal_won', label: 'A deal is won (CRM plugin)', actions: ['crm_deal_won'], about: 'crm_deal' },
		{ type: 'deal_lost', label: 'A deal is lost (CRM plugin)', actions: ['crm_deal_lost'], about: 'crm_deal' },
		{ type: 'deal_noted', label: 'A note is added to a deal (CRM plugin)', actions: ['crm_deal_noted'], about: 'crm_deal' },
		{ type: 'deal_linked', label: 'A quote, project or another record is put on a deal (CRM plugin)', actions: ['crm_deal_linked'], about: 'crm_deal' },
		{ type: 'deal_unlinked', label: 'A record is taken off a deal (CRM plugin)', actions: ['crm_deal_unlinked'], about: 'crm_deal' },
		{ type: 'imported', label: 'Companies or contacts are brought in from a spreadsheet (CRM plugin)', actions: ['crm_imported'] },
		{ type: 'stage_changed', label: 'A stage of the deals is added, renamed or deleted (CRM plugin)', actions: ['crm_stage_saved', 'crm_stage_deleted'] },
		{ type: 'deal_deleted', label: 'A deal is deleted (CRM plugin)', actions: ['crm_deal_deleted'] }
	],
	async beforeUninstall({ db }) {
		const n = num((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${BI}`))?.n);
		// An issued invoice keeps the bill-to it printed (Pricing's `kept`); a draft asks again.
		return n
			? `${n === 1 ? 'One invoice is billed to a company' : `${n} invoices are billed to companies`}: drafts go back to showing the borrower under Bill to until you install it again, and issued invoices keep the company they printed. Nothing is deleted.`
			: null;
	},
	files: {
		'companies.csv': {
			admin: true,
			async make(ctx) {
				const rows = await ctx.db.all<Company>(`SELECT * FROM ${CO} ORDER BY lower(name), id`);
				await ctx.core.audit('crm_exported', 'plugin', null, { kind: 'companies', rows: rows.length });
				return {
					filename: 'companies.csv', type: 'text/csv',
					body: csvOf(['id', ...COMPANY_COLUMNS], rows.map((r) => [r.id, ...COMPANY_COLUMNS.map((k) => (k === 'address' ? r.address.replace(/\n/g, '\\n') : r[k]))]))
				};
			}
		},
		'contacts.csv': {
			admin: true,
			async make(ctx) {
				const rows = await ctx.db.all<Contact & { company: string | null; borrower_email: string | null }>(
					`SELECT c.*, co.name AS company, w.email AS borrower_email FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id LEFT JOIN borrowers w ON w.id = c.borrower_id ORDER BY lower(c.name), c.id`
				);
				await ctx.core.audit('crm_exported', 'plugin', null, { kind: 'contacts', rows: rows.length });
				return {
					filename: 'contacts.csv', type: 'text/csv',
					body: csvOf(['id', ...CONTACT_COLUMNS], rows.map((r) => [r.id, r.name, r.role, r.company ?? '', r.phone, r.email, r.notes, r.borrower_email ?? '']))
				};
			}
		},
		'contact.json': {
			admin: true,
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const rec = id ? await contactRecord(ctx.db, id) : null;
				if (!rec) return { filename: 'no-contact.txt', type: 'text/plain', body: 'That contact isn’t here.' };
				await ctx.core.audit('crm_exported', 'crm_contact', id, { kind: 'contact_json', rows: 1 });
				return { filename: `contact-${id}.json`, type: 'application/json', body: JSON.stringify(rec, null, 2) + '\n' };
			}
		},
		'contact.csv': {
			admin: true,
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const rec = id ? await contactRecord(ctx.db, id) : null;
				if (!rec) return { filename: 'no-contact.txt', type: 'text/plain', body: 'That contact isn’t here.' };
				await ctx.core.audit('crm_exported', 'crm_contact', id, { kind: 'contact_csv', rows: 1 });
				const rows: Array<Array<string | number>> = [
					['Name', rec.name],
					['Role', rec.role],
					['Company', rec.company],
					['Phone', rec.phone],
					['Email', rec.email],
					['About them', rec.about],
					['Borrower', rec.borrower],
					['Added', rec.added],
					['Changed', rec.changed],
					...rec.notes.map((n) => [`Note, ${n.at}`, n.body])
				];
				return { filename: `contact-${id}.csv`, type: 'text/csv', body: csvOf(['Field', 'Value'], rows) };
			}
		}
	},
	// For other plugins, through ctx.core.use('crm', …).
	provides: {
		/** What an email may be about, for a plugin that shows email (`{ emails, q }`): people with those addresses, their
		 *  companies and open deals, or what has the words of `q` in its name. `[{ kind, id, label, href }]`. */
		mailAbout: (ctx, args) => mailAbout(ctx, args),
		/** What an email can become here: `[{ key, label }]`. */
		mailMakes: () => [{ key: 'contact', label: 'A contact' }, { key: 'deal', label: 'A deal' }],
		/** Make it (`{ key, name, email, subject }`): somebody who is known already is used as they are. `{ ok, href, about }`. */
		mailMake: (ctx, args) => mailMake(ctx, args),
		/** Pricing calls this when it makes a draft invoice or quote: billed to the borrower's company when they are a
		 *  contact at one (`{ invoiceId | quoteId, borrowerId }`), or as the quote it came from (`fromQuote`). Returns the
		 *  company's name, or null when it stays billed to the person. */
		billByDefault: (ctx, args) => {
			const a = (args ?? {}) as Record<string, unknown>;
			const n = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
			return billByDefault(ctx, { invoiceId: n(a.invoiceId), quoteId: n(a.quoteId), borrowerId: n(a.borrowerId), fromQuote: n(a.fromQuote) });
		},
		/** Whose records a borrower may see as part of their company (the customer portal): the company their contact
		 *  belongs to, every borrower linked to a contact at it, and invoices billed to it. Just themselves when they
		 *  aren't a contact at a company. Ids and the company's name only. */
		companyScope: (ctx, args) => companyScope(ctx.db, Number((args as { borrowerId?: unknown })?.borrowerId)),
		/** Companies by name, for another plugin's picker (Projects' customer, a supplier's company): ids and names only, at most 2,000. With
		 *  `ids`, just those (a page naming the companies it holds). */
		companies: async (ctx, args) => {
			const ids = (args as { ids?: unknown })?.ids;
			const want = Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 500) : null;
			if (want && !want.length) return [];
			return want
				? ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${CO} WHERE id IN (${want.map(() => '?').join(', ')}) ORDER BY lower(name)`, ...want)
				: ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${CO} ORDER BY lower(name), id LIMIT 2000`);
		},
		/** The sample a new rental house can start with (the core's Setup): one company with the sample customer as its
		 *  contact, so the sample invoice is billed to the company. `{ borrowerId, name, contact }` → `{ companyId, contactId }`. */
		makeSample: async (ctx, args) => {
			const a = (args ?? {}) as Record<string, unknown>;
			const borrowerId = Number.isInteger(a.borrowerId) && (a.borrowerId as number) > 0 ? (a.borrowerId as number) : null;
			const name = String(a.name ?? '').trim().slice(0, LIMITS.name), person = String(a.contact ?? '').trim().slice(0, LIMITS.name);
			if (!borrowerId || !name || !person) return { ok: false, message: 'The sample needs a customer and a company name.' };
			const c = await saveCompany(ctx, null, {
				name, address: '12 Harbor Street\nLong Beach, CA 90802', tax_id: '', phone: '(555) 010-2030', email: 'billing@example.org',
				website: '', notes: 'Sample company: remove it with “Remove the sample” on Home.'
			});
			if (!c.ok) return { ok: false, message: Object.values(c.errors)[0] ?? 'The sample company couldn’t be made.' };
			const p = await saveContact(ctx, null, { name: person, role: 'Producer', phone: '', email: '', notes: '', company_id: c.id, borrower_id: borrowerId });
			if (!p.ok) return { ok: false, message: Object.values(p.errors)[0] ?? 'The sample contact couldn’t be made.' };
			return { ok: true, companyId: c.id, contactId: p.id };
		},
		/** Take the sample company and its contact away again (`{ companyId, contactId }`), with who invoices were billed
		 *  to as that company. Only those two rows. */
		removeSample: async (ctx, args) => {
			const a = (args ?? {}) as Record<string, unknown>;
			const n = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
			const companyId = n(a.companyId), contactId = n(a.contactId);
			return ctx.core.transaction(async () => {
				if (contactId) await deleteContact(ctx, contactId);
				if (companyId) {
					await ctx.db.run(`DELETE FROM ${BI} WHERE company_id = ?`, companyId);
					await ctx.db.run(`DELETE FROM ${QB} WHERE company_id = ?`, companyId);
					await deleteCompany(ctx, companyId);
				}
				return { ok: true };
			});
		},
		/** One company's name and how to reach it (staff pages only), or null. */
		company: async (ctx, args) => {
			const id = Number((args as { id?: unknown })?.id);
			if (!Number.isInteger(id) || id < 1) return null;
			const c = await company(ctx.db, id);
			return c ? { id: Number(c.id), name: c.name, email: c.email, phone: c.phone, address: c.address } : null;
		}
	},
	homeWidgets,
	dimensions, figures, reports,
	hooks: {
		keepsPerson: (ctx, e) => keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${CT} WHERE borrower_id IN (${q})`, 'a contact in the CRM: delete that first'),
		groupField,
		async staffHolds(ctx, e) {
			const n = num((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${DE} d JOIN ${ST} s ON s.id = d.stage_id WHERE d.owner_id = ? AND s.kind = 'open'`, e.staffId))?.n);
			return [{ key: 'deals', count: n, label: n === 1 ? '1 open deal' : `${n} open deals`, then: 'give', href: `/p/${ID}/deals?who=${e.staffId}` }];
		},
		async staffLeaves(ctx, e) {
			const mine = await ctx.db.all<{ id: number }>(`SELECT d.id FROM ${DE} d JOIN ${ST} s ON s.id = d.stage_id WHERE d.owner_id = ? AND s.kind = 'open' ORDER BY d.id`, e.staffId);
			for (const d of mine) { await ctx.db.run(`UPDATE ${DE} SET owner_id = ? WHERE id = ?`, e.to?.id ?? null, d.id); await ctx.core.audit('crm_deal_saved', 'crm_deal', Number(d.id), {}); }
			return mine.length
				? [e.to
					? `${e.to.name} looks after ${mine.length} more ${mine.length === 1 ? 'deal' : 'deals'}.`
					: `${mine.length} open ${mine.length === 1 ? 'deal has' : 'deals have'} nobody who looks after ${mine.length === 1 ? 'it' : 'them'}.`]
				: [];
		},
		afterGroup,
		async borrowerNotices(ctx, e) {
			const c = await contactOf(ctx.db, e.borrowerId);
			const [typed] = await unlinked(ctx, e.borrowerId);
			if (typed) return [{
				tone: 'info', title: `Not linked to ${typed.company} yet`, text: 'Its price list and billing don’t apply until they are.',
				action: { label: 'Link them', href: `/p/${ID}/link?borrower=${e.borrowerId}` }
			}];
			if (!c) return [];
			const made = await newCompanyNotice(ctx, e.borrowerId);
			if (made) return [made];
			return [{
				tone: 'info', title: `In the CRM: ${c.name}${c.role ? `, ${c.role}` : ''}${c.company ? ` at ${c.company}` : ''}`,
				action: { label: 'Open in the CRM', href: `/p/${ID}/contact?id=${c.id}` }
			}];
		},
		aboutLinks: (ctx, e) => dealsOf(ctx, e.kind, e.id),
		async bookingLinks(ctx, e) {
			const c = await contactOf(ctx.db, e.borrowerId);
			if (!c) return [];
			const deals = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${DE} WHERE booking_id = ? ORDER BY id LIMIT 5`, e.bookingId);
			return [
				{ label: c.company ? `CRM: ${c.name} at ${c.company}` : `CRM: ${c.name}`, href: `/p/${ID}/contact?id=${c.id}` },
				...deals.map((d) => ({ label: `Deal: ${d.name}`, href: `/p/${ID}/deal?id=${d.id}` as const }))
			];
		},
		async billTo(ctx, e) {
			if ((e.kind !== 'invoice' && e.kind !== 'quote') || !(await pricingOn(ctx.db))) return null;
			const kind = e.kind as BillKind;
			const k = BILL[kind];
			const doc = await ctx.db.get<{ status: string }>(`SELECT status FROM ${k.docs} WHERE id = ?`, e.ref);
			if (!doc) return null;
			const href = `/p/${ID}/bill?${kind}=${e.ref}`;
			const draft = doc.status === 'draft';
			const b = await ctx.db.get<{ name: string; address: string; tax_id: string }>(`SELECT name, address, tax_id FROM ${k.table} WHERE ${k.key} = ?`, e.ref);
			if (!b) {
				if (!draft || !(await ctx.db.get(`SELECT 1 AS x FROM ${CO}`))) return null;
				const theirs = await contactOf(ctx.db, e.borrowerId);
				return { action: { label: theirs?.company ? `Bill ${theirs.company} instead` : 'Bill a company instead', href } };
			}
			const who = await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, e.borrowerId);
			const lines = [b.name, ...b.address.split('\n'), b.tax_id ? `Tax ID ${b.tax_id}` : '', who ? `Attn: ${who.name}` : ''].filter(Boolean);
			return { party: { label: 'Bill to', lines }, action: draft ? { label: who ? `Bill ${who.name} instead, or another company` : 'Change who it is billed to', href } : undefined };
		}
	},
	pages: {
		'': { load: homePage, adminActions: ['deleteContact'], actions: { deleteContact: deleteContactAction } },
		company: {
			record: { kind: 'crm_company', name: 'A company', named: namedBy('p_crm_companies') }, load: companyPage, adminActions: ['deleteCompany'],
			actions: { saveCompany: saveCompanyAction, addNote, deleteCompany: deleteCompanyAction }
		},
		contact: {
			record: { kind: 'crm_contact', name: 'A contact', named: namedBy('p_crm_contacts') }, load: contactPage, adminActions: ['deleteContact'],
			actions: { saveContact: saveContactAction, addNote, deleteContact: deleteContactAction }
		},
		link: { load: linkPage, actions: { link: linkAction } },
		deals: boardPage, deal: dealPage, stages: stagesPage, put: putPage,
		bill: {
			load: billPage,
			actions: {
				async bill(ctx) {
					const quoteId = intOf(ctx.form, 'quote');
					const kind: BillKind = quoteId ? 'quote' : 'invoice';
					const ref = quoteId ?? intOf(ctx.form, 'invoice');
					const raw = str(ctx.form, 'company', 12);
					const companyId = raw === 'none' ? null : intOf(ctx.form, 'company');
					if (!ref || (raw !== 'none' && !companyId)) return { ok: false, message: 'Choose who to bill from the list.', errors: { company: 'Choose who to bill.' } };
					const r = await billDocument(ctx, kind, ref, companyId);
					return r.ok ? { redirect: `/p/pricing/${kind}?id=${ref}` } : { ok: false, message: r.message };
				}
			}
		},
		import: { admin: true, load: importPage, actions: { importCompanies: importAction('companies'), importContacts: importAction('contacts') } }
	}
}, pageApi);
