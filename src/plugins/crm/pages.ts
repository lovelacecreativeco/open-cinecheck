// The pages for companies and contacts.
import type { Block, FieldBlock, PageContext } from '../../lib/plugin-api.ts';
import { cap, intOf, lw, notice, when } from '../kit.ts';
import { unlinked } from './company-link.ts';
import { COMPANY_COLUMNS, CONTACT_COLUMNS, LIMITS, likeOf, type CompanyInput, type ContactInput, type TimelineItem } from './crm.ts';
import { dealsTable } from './deals.ts';
import { DE } from './deal-tables.ts';
import { emailBlocks, mailsAbout, writeTo } from './mail.ts';
import {
	CO, CT, IMPORT_MAX, type Company, type Contact, type Db, num, pricingOn, company, contactOf, companies, timeline, type BillKind, BILL,
	said, companyMoney
} from './records.ts';

export const ID = 'crm';
/** An empty cell in a table says so with a dash, never a blank. */
const dash = (v: string | null | undefined) => (v && v.trim() ? v : '—');

const KIND_WORD = { booking: 'Booking', invoice: 'Invoice', payment: 'Payment', note: 'Note' };
function timelineBlocks(items: TimelineItem[], zone: string, terms: Record<string, string>): Block[] {
	return [
		{
			type: 'table',
			caption: 'Timeline',
			columns: ['When', 'What', 'Details'],
			empty: `Nothing yet. ${cap(terms.bookings, 'Bookings')} of the people linked here, their invoices and notes show here.`,
			rows: items.map((t) =>
				({ cells: [when(t.at, zone), t.kind === 'booking' ? cap(terms.booking, 'Booking') : KIND_WORD[t.kind], t.href ? { text: t.text, href: t.href } : t.who ? `${t.text} (${t.who})` : t.text] }))
		}
	];
}

const noteForm = (field: 'company' | 'contact', id: number): Block => ({
	type: 'form',
	id: 'note-form',
	title: 'Add a note',
	action: 'addNote',
	submit: 'Add the note',
	fields: [
		{ name: field, label: field, type: 'hidden', value: id },
		{
			name: 'body', label: 'Note', type: 'textarea', required: true,
			hint: `A call, a quote sent, what they asked for. Up to ${LIMITS.note} characters. Staff see notes; they are kept until the ${field} is deleted.`
		}
	]
});

function companyFields(c: Partial<CompanyInput> = {}): FieldBlock[] {
	return [
		{ name: 'name', label: 'Company name', type: 'text', required: true, value: c.name ?? '' },
		{
			name: 'address', label: 'Billing address', type: 'textarea', value: c.address ?? '',
			hint: 'One line per line of the address, at most 5. Printed under Bill to on invoices billed to the company.'
		},
		{ name: 'tax_id', label: 'Tax ID', type: 'text', value: c.tax_id ?? '', hint: 'Printed on invoices billed to the company.' },
		{ name: 'phone', label: 'Phone', type: 'text', value: c.phone ?? '' },
		{ name: 'email', label: 'Email', type: 'email', value: c.email ?? '' },
		{ name: 'website', label: 'Website', type: 'text', value: c.website ?? '', hint: 'Like example.com.' },
		{ name: 'notes', label: 'About them', type: 'textarea', value: c.notes ?? '', hint: 'Anything staff should know. Dated notes go on the timeline instead.' }
	];
}

async function contactFields(ctx: PageContext, c: Partial<ContactInput> = {}): Promise<FieldBlock[]> {
	const cos = await companies(ctx.db);
	const people = await ctx.core.borrowers();
	const taken = new Set((await ctx.db.all<{ b: number }>(`SELECT borrower_id AS b FROM ${CT} WHERE borrower_id IS NOT NULL`)).map((r) => num(r.b)));
	return [
		{ name: 'name', label: 'Name', type: 'text', required: true, value: c.name ?? '' },
		{ name: 'role', label: 'Role or title', type: 'text', value: c.role ?? '', hint: 'Producer, accounts payable, owner…' },
		{
			name: 'company', label: 'Company', type: 'select', value: c.company_id ?? '', search: cos.length > 10,
			hint: 'Leave it on Choose… for nobody’s company.', options: cos.map((x) => ({ value: x.id, label: x.name }))
		},
		{ name: 'phone', label: 'Phone', type: 'text', value: c.phone ?? '' },
		{ name: 'email', label: 'Email', type: 'email', value: c.email ?? '' },
		{
			name: 'borrower',
			label: `Linked ${lw(ctx.terms.borrower, 'borrower')}`,
			type: 'select',
			value: c.borrower_id ?? '',
			search: true,
			hint: `When this person borrows gear (leave it on Choose… when they don’t): their ${lw(ctx.terms.bookings, 'bookings')} and invoices show on the timeline, and their ${lw(ctx.terms.borrower, 'borrower')} page links here. One ${lw(ctx.terms.borrower, 'borrower')} is one contact.`,
			options: [...people.filter((p) => !taken.has(p.id) || p.id === c.borrower_id).map((p) => ({ value: p.id, label: p.group_name ? `${p.name} (${p.group_name})` : p.name }))]
		},
		{ name: 'notes', label: 'About them', type: 'textarea', value: c.notes ?? '' }
	];
}

export async function homePage(ctx: PageContext) {
	const q = (ctx.url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const like = likeOf(q);
	const cos = await ctx.db.all<Company & { people: number }>(
		`SELECT co.*, (SELECT count(*) FROM ${CT} c WHERE c.company_id = co.id) AS people FROM ${CO} co
		 ${q ? `WHERE lower(co.name) LIKE ? ESCAPE '\\' OR lower(co.email) LIKE ? ESCAPE '\\' OR lower(co.phone) LIKE ? ESCAPE '\\' OR lower(co.tax_id) LIKE ? ESCAPE '\\' OR lower(co.website) LIKE ? ESCAPE '\\' OR lower(co.address) LIKE ? ESCAPE '\\'` : ''}
		 ORDER BY lower(co.name), co.id LIMIT 200`,
		...(q ? Array(6).fill(like) : [])
	);
	const cts = await ctx.db.all<Contact & { company: string | null; borrower: string | null }>(
		`SELECT c.*, co.name AS company, w.name AS borrower FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id LEFT JOIN borrowers w ON w.id = c.borrower_id
		 ${q ? `WHERE lower(c.name) LIKE ? ESCAPE '\\' OR lower(c.email) LIKE ? ESCAPE '\\' OR lower(c.phone) LIKE ? ESCAPE '\\' OR lower(c.role) LIKE ? ESCAPE '\\' OR lower(co.name) LIKE ? ESCAPE '\\'` : ''}
		 ORDER BY lower(c.name), c.id LIMIT 200`,
		...(q ? Array(5).fill(like) : [])
	);
	const admin = ctx.staffRole === 'admin';
	const waiting = (await unlinked(ctx)).length;
	const blocks: Block[] = [
		...said(ctx.url),
		...(waiting
			? [{
				...notice('info', `${waiting} ${waiting === 1 ? 'person has' : 'people have'} a company typed in but not linked`, 'Its price list and billing don’t apply to them yet.'),
				action: { label: 'Link them', href: `/p/${ID}/link` }
			} as Block]
			: []),
		{
			type: 'form', method: 'get', action: '', submit: 'Search', inline: true, tone: 'quiet',
			fields: [{ name: 'q', label: 'Search companies and people', type: 'text', value: q, hint: 'A name, email, phone, role or tax ID.' }]
		},
		{
			type: 'links', head: true,
			items: [
				...(admin ? [{ label: 'Import and export', href: `/p/${ID}/import` }] : []), { label: 'Deals', href: `/p/${ID}/deals` }, { label: 'Add a contact', href: `/p/${ID}/contact` },
				{ label: 'Add a company', href: `/p/${ID}/company`, primary: true }
			]
		},
		...(q ? [{ type: 'text' as const, text: `${cos.length} ${cos.length === 1 ? 'company' : 'companies'} and ${cts.length} ${cts.length === 1 ? 'person' : 'people'} match “${q}”.` }] : []),
		{
			type: 'table',
			caption: 'Companies',
			columns: ['Company', 'People', 'Phone', 'Email'], tags: [0],
			empty: q ? 'No company matches.' : 'No companies yet.',
			rows: cos.map((c) => ({ cells: [{ text: c.name, href: `/p/${ID}/company?id=${c.id}` }, num(c.people), dash(c.phone), dash(c.email)] }))
		},
		{
			type: 'table',
			caption: 'Contacts',
			people: [0, 5], columns: ['Name', 'Company', 'Role', 'Phone', 'Email', cap(ctx.terms.borrower, 'Borrower')], tags: [1],
			empty: q ? 'Nobody matches.' : 'No contacts yet.',
			rows: cts.map((c) => ({
				cells: [
					{ text: c.name, href: `/p/${ID}/contact?id=${c.id}` },
					c.company_id ? { text: c.company ?? '', href: `/p/${ID}/company?id=${c.company_id}` } : '—', dash(c.role), dash(c.phone),
					dash(c.email), c.borrower_id ? { text: c.borrower ?? 'Yes', href: `/borrowers/${c.borrower_id}` } : '—'
				],
				actions: admin
					? [{
						label: 'Delete', action: 'deleteContact', values: { id: c.id },
						confirm: `Delete ${c.name} for good? Their details, every note about them, and deals and shared email with them alone are removed from the CRM and can’t be brought back. Their ${lw(ctx.terms.bookings, 'bookings')} and invoices stay.`,
						tone: 'danger' as const
					}]
					: undefined
			}))
		}
	];
	return { title: 'CRM', intro: 'Companies, the people at them, and what has happened with each.', blocks };
}

const dealIds = async (db: Db, col: 'company_id' | 'contact_id', id: number) =>
	(await db.all<{ id: number }>(`SELECT id FROM ${DE} WHERE ${col} = ? ORDER BY id DESC LIMIT 100`, id)).map((d) => ({ kind: 'crm_deal', id: num(d.id) }));
/** A company, its people and its deals: whatever was said about any of them. */
const aboutCompany = async (db: Db, id: number) =>
	[
		{ kind: 'crm_company', id },
		...(await db.all<{ id: number }>(`SELECT id FROM ${CT} WHERE company_id = ? ORDER BY id LIMIT 90`, id)).map((c) => ({ kind: 'crm_contact', id: num(c.id) })),
		...(await dealIds(db, 'company_id', id))
	];

export async function companyPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id');
	if (!id) return {
		title: 'Add a company',
		blocks: [
			{ type: 'form', action: 'saveCompany', submit: 'Add the company', fields: companyFields() } as Block,
			{ type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] } as Block
		]
	};
	const c = await company(ctx.db, id);
	if (!c) return {
		title: 'Company',
		blocks: [notice('error', 'That company isn’t here', 'It may have been deleted.'), { type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] } as Block]
	};
	const people = await ctx.db.all<Contact & { borrower: string | null }>(
		`SELECT c.*, w.name AS borrower FROM ${CT} c LEFT JOIN borrowers w ON w.id = c.borrower_id WHERE c.company_id = ? ORDER BY lower(c.name), c.id`,
		id
	);
	const admin = ctx.staffRole === 'admin';
	// Its price list, with Pricing (only while it has price lists): its contacts' invoices are priced with it.
	const list = await ctx.core.use<{ name: string; words: string; href: string } | null>('pricing', 'priceListOf', { companyId: id });
	const facts = [
		{ label: 'Billing address', value: c.address.split('\n').join(', ') },
		{ label: 'Tax ID', value: c.tax_id },
		{ label: 'Phone', value: c.phone },
		{ label: 'Email', value: c.email },
		{ label: 'Website', value: c.website }
	].filter((f) => f.value);
	const blocks: Block[] = [
		...said(ctx.url),
		...(facts.length ? [{ type: 'facts' as const, items: facts }] : [{ type: 'text' as const, muted: true, text: 'No address, phone or email yet. Add them under Change details.' }]),
		...(c.notes ? [{ type: 'text' as const, text: c.notes }] : []),
		...(list ? [{ type: 'facts' as const, items: [{ label: 'Price list', value: list.words }] }] : []),
		...(await companyMoney(ctx.db, id).then((m) =>
			(m
				? [{
					type: 'stats' as const,
					items: [{ label: 'Owed now', value: m.owed, hint: `${m.open} open ${m.open === 1 ? 'invoice' : 'invoices'}` }, { label: 'Paid so far', value: m.paid, hint: 'Less refunds' }]
				}]
				: []))),
		{
			type: 'table',
			caption: 'People',
			people: [0, 4], columns: ['Name', 'Role', 'Phone', 'Email', cap(ctx.terms.borrower, 'Borrower')],
			empty: 'Nobody here yet.',
			rows: people.map((p) =>
				({ cells: [
					{ text: p.name, href: `/p/${ID}/contact?id=${p.id}` }, dash(p.role), dash(p.phone), dash(p.email),
					p.borrower_id ? { text: p.borrower ?? 'Yes', href: `/borrowers/${p.borrower_id}` } : '—'
				] }))
		},
		{
			type: 'links', style: 'plain',
			items: [
				{ label: `Add a person at ${c.name}`, href: `/p/${ID}/contact?company=${c.id}` },
				...(list && (ctx.can ? ctx.can('pricing.admin') : admin) ? [{ label: list.name ? 'Change the price list' : 'Give it a price list', href: list.href }] : [])
			]
		},
		{ type: 'section', title: 'Deals', id: 'deals', blocks: await dealsTable(ctx, { companyId: id }) },
		...emailBlocks(await mailsAbout(ctx, await aboutCompany(ctx.db, id)), ctx.zone),
		{ type: 'section', title: 'Timeline', id: 'timeline', blocks: timelineBlocks(await timeline(ctx.db, { companyId: id }, ctx.zone, ctx.terms), ctx.zone, ctx.terms) },
		noteForm('company', id),
		{
			type: 'fold', title: 'Change details', id: 'details',
			blocks: [{ type: 'form', action: 'saveCompany', submit: 'Save', fields: [{ name: 'id', label: 'id', type: 'hidden', value: id }, ...companyFields(c)] }]
		}
	];
	if (admin)
		blocks.push({
			type: 'fold',
			title: 'Delete this company',
			id: 'delete',
			note: 'Administrators',
			blocks: [
				{
					type: 'table',
					caption: 'Delete',
					columns: ['Company', 'What happens'],
					rows: [{
						cells: [c.name, 'Its notes are deleted. Its people and deals stay, with no company. Issued invoices keep the bill-to they printed.'],
						actions: [{ label: 'Delete the company', action: 'deleteCompany', values: { id }, confirm: `Delete ${c.name} for good? Its notes go too; it can’t be brought back.`, tone: 'danger' }]
					}]
				}
			]
		});
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] });
	return { title: c.name, blocks };
}

export async function contactPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id');
	if (!id) {
		// From a company (?company=) or a borrower's page (?borrower=): what is known already is filled in.
		const co = intOf(ctx.url.searchParams, 'company');
		const bid = intOf(ctx.url.searchParams, 'borrower');
		const b = bid ? await ctx.db.get<{ id: number; name: string; email: string; phone: string }>(`SELECT id, name, email, phone FROM borrowers WHERE id = ?`, bid) : undefined;
		const fields = await contactFields(ctx, { company_id: co, borrower_id: b?.id ?? null, name: b?.name, email: b?.email, phone: b?.phone });
		return {
			title: 'Add a contact',
			blocks: [{ type: 'form', action: 'saveContact', submit: 'Add the contact', fields } as Block, { type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] } as Block]
		};
	}
	const c = await ctx.db.get<Contact & { company: string | null; borrower: string | null }>(
		`SELECT c.*, co.name AS company, w.name AS borrower FROM ${CT} c LEFT JOIN ${CO} co ON co.id = c.company_id LEFT JOIN borrowers w ON w.id = c.borrower_id WHERE c.id = ?`,
		id
	);
	if (!c) return {
		title: 'Contact',
		blocks: [notice('error', 'That contact isn’t here', 'They may have been deleted.'), { type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] } as Block]
	};
	const admin = ctx.staffRole === 'admin';
	const facts = [
		{ label: 'Company', value: c.company ?? '' },
		{ label: 'Role', value: c.role },
		{ label: 'Phone', value: c.phone },
		{ label: 'Email', value: c.email },
		{ label: cap(ctx.terms.borrower, 'Borrower'), value: c.borrower ?? '' }
	].filter((f) => f.value);
	const links = [
		...(c.company_id ? [{ label: `Open ${c.company}`, href: `/p/${ID}/company?id=${c.company_id}` }] : []),
		...(c.borrower_id ? [{ label: `Their ${lw(ctx.terms.borrower, 'borrower')} page`, href: `/borrowers/${c.borrower_id}` }] : []),
		...(c.email ? [await writeTo(ctx, c.name, c.email)].filter((x) => x !== null) : [])
	];
	const blocks: Block[] = [
		...said(ctx.url),
		...(facts.length ? [{ type: 'facts' as const, items: facts }] : []),
		...(links.length ? [{ type: 'links' as const, style: 'plain' as const, items: links }] : []),
		...(c.notes ? [{ type: 'text' as const, text: c.notes }] : []),
		{ type: 'section', title: 'Deals', id: 'deals', blocks: await dealsTable(ctx, { contactId: id }) },
		...emailBlocks(await mailsAbout(ctx, [{ kind: 'crm_contact', id }, ...(await dealIds(ctx.db, 'contact_id', id))]), ctx.zone),
		{ type: 'section', title: 'Timeline', id: 'timeline', blocks: timelineBlocks(await timeline(ctx.db, { contactId: id }, ctx.zone, ctx.terms), ctx.zone, ctx.terms) },
		noteForm('contact', id),
		{
			type: 'fold', title: 'Change details', id: 'details',
			blocks: [{ type: 'form', action: 'saveContact', submit: 'Save', fields: [{ name: 'id', label: 'id', type: 'hidden', value: id }, ...(await contactFields(ctx, c))] }]
		}
	];
	if (admin)
		blocks.push(
			{
				type: 'fold', title: 'Export what the CRM holds about them', id: 'export', note: 'Administrators',
				blocks: [
					{ type: 'text', text: 'Their details and every note about them, for a person who asks what is kept.' },
					{ type: 'links', items: [{ label: 'Download as JSON', href: `/p/${ID}/files/contact.json?id=${id}` }, { label: 'Download as CSV', href: `/p/${ID}/files/contact.csv?id=${id}` }] }
				]
			},
			{
				type: 'fold',
				title: 'Delete this contact for good',
				id: 'delete',
				note: 'Administrators',
				blocks: [
					{
						type: 'table',
						caption: 'Delete',
						columns: ['Contact', 'What happens'],
						rows: [{
							cells: [
								c.name,
								`Their details, every note about them, and deals and shared email with them alone are removed from the CRM. Their ${lw(ctx.terms.bookings, 'bookings')} and invoices stay where they are.`
							],
							actions: [{
								label: 'Delete for good', action: 'deleteContact', values: { id },
								confirm: `Delete ${c.name} for good? Their details and every note about them are removed and can’t be brought back.`,
								tone: 'danger'
							}]
						}]
					}
				]
			}
		);
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] });
	return { title: c.name, blocks };
}

export async function billPage(ctx: PageContext) {
	const back = { type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] } as Block;
	if (!(await pricingOn(ctx.db))) return {
		title: 'Bill a company',
		blocks: [notice('info', 'Pricing and invoices isn’t installed', 'Install it under Settings → Plugins to bill invoices to companies.'), back]
	};
	const quoteId = intOf(ctx.url.searchParams, 'quote');
	const kind: BillKind = quoteId ? 'quote' : 'invoice';
	const k = BILL[kind];
	const ref = quoteId ?? intOf(ctx.url.searchParams, 'invoice');
	const doc = ref
		? await ctx.db.get<{ id: number; number: string | null; status: string; borrower_id: number; borrower: string }>(
			`SELECT d.id, d.number, d.status, d.borrower_id, w.name AS borrower FROM ${k.docs} d JOIN borrowers w ON w.id = d.borrower_id WHERE d.id = ?`,
			ref
		)
		: undefined;
	if (!doc) return { title: 'Bill a company', blocks: [notice('error', `That ${k.word} isn’t here`), back] };
	const toDoc = { type: 'links', style: 'plain', items: [{ label: `Back to the ${k.word}`, href: `/p/pricing/${kind}?id=${doc.id}` }] } as Block;
	const name = doc.number ? `${k.word} ${doc.number}` : `draft ${k.word} ${doc.id}`;
	if (doc.status !== 'draft') return {
		title: `Who ${name} is billed to`,
		blocks: [
			notice(
				'info', kind === 'invoice' ? 'An issued invoice keeps who it was billed to' : 'A sent quote keeps who it was made out to',
				kind === 'invoice' ? 'Void it and make a new one to bill someone else.' : 'Make a new version to change it.'
			),
			toDoc
		]
	};
	const now = await ctx.db.get<{ company_id: number | null }>(`SELECT company_id FROM ${k.table} WHERE ${k.key} = ?`, doc.id);
	const theirs = await contactOf(ctx.db, doc.borrower_id);
	const cos = await companies(ctx.db);
	if (!cos.length) return {
		title: `Bill ${name} to a company`,
		blocks: [
			notice('info', 'No companies yet', `Add the company first, then come back to this ${k.word}.`),
			{ type: 'links', items: [{ label: 'Add a company', href: `/p/${ID}/company` }] } as Block, toDoc
		]
	};
	// Opened from "Bill <company> instead" on a draft billed to the person: their company is offered first.
	const chosen = now ? (now.company_id ?? 'none') : (theirs?.company_id ?? 'none');
	return {
		title: `Bill ${name} to a company`,
		intro: `The ${k.word} is for ${doc.borrower}. Billed to a company, its PDF and the ${lw(ctx.terms.borrower, 'borrower')}’s copy show the company’s name, billing address and tax ID under Bill to, with ${doc.borrower} as the person it is for. Choose ${doc.borrower} (no company) to bill the person instead.`,
		blocks: [
			{
				type: 'form',
				action: 'bill',
				submit: 'Save who it is billed to',
				fields: [
					{ name: kind, label: kind === 'invoice' ? 'Invoice' : 'Quote', type: 'hidden', value: doc.id },
					{
						name: 'company', label: 'Bill to', type: 'select', required: true, value: chosen, search: cos.length > 10,
						options: [
							{ value: 'none', label: `${doc.borrower} (no company)` },
							...cos.map((c) => ({ value: c.id, label: c.id === theirs?.company_id ? `${c.name} (${doc.borrower}’s company)` : c.name }))
						]
					}
				]
			},
			toDoc
		]
	};
}

export function importPage() {
	const form = (kind: 'companies' | 'contacts', cols: readonly string[]): Block => ({
		type: 'form',
		action: kind === 'companies' ? 'importCompanies' : 'importContacts',
		id: `import-${kind}`,
		title: kind === 'companies' ? 'Import companies' : 'Import contacts',
		submit: kind === 'companies' ? 'Import companies' : 'Import contacts',
		fields: [
			{
				name: 'csv', label: 'The file’s text', type: 'textarea', required: true,
				hint: `Open the CSV in a text editor or a spreadsheet and paste it here, header row first. Columns: ${cols.join(', ')}. ${kind === 'companies' ? 'A company is matched by its name.' : 'A person is matched by email, else by name and company; a company that isn’t here yet is added. borrower_email links them to the borrower with that email.'} A blank cell leaves what is there alone. Up to ${IMPORT_MAX} rows.`
			},
			{ name: 'apply', label: 'Import it now (unticked: only check it)', type: 'checkbox' }
		]
	});
	return {
		title: 'CRM: import and export',
		intro: `Administrators only. Exports hold names, phone numbers and email addresses: keep the files somewhere only staff can open, and delete them when you are done. Cells a spreadsheet would read as a formula start with '.`,
		blocks: [
			{ type: 'links', items: [{ label: 'Download companies (CSV)', href: `/p/${ID}/files/companies.csv` }, { label: 'Download contacts (CSV)', href: `/p/${ID}/files/contacts.csv` }] } as Block,
			form('companies', COMPANY_COLUMNS),
			form('contacts', CONTACT_COLUMNS),
			{ type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: `/p/${ID}` }] } as Block
		]
	};
}

// ---------- actions ----------

export const back = (kind: 'company' | 'contact', id: number, saved: string, hash = '') => ({ redirect: `/p/${ID}/${kind}?id=${id}&saved=${saved}${hash}` });
