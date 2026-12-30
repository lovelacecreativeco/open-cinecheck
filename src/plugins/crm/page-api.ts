// Companies, contacts and notes in the API (src/lib/page-api.ts): the same buttons as the pages.
import { LINK_KINDS } from './deal-links.ts';
import { nullable, S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, oneBox, textBox, wholeBox, type PageApi } from '../../lib/page-api.ts';

const CO = 'p_crm_companies', CT = 'p_crm_contacts', NO = 'p_crm_notes';
const company = {
	address: textBox('address', 500, 'At most 6 lines.'), tax_id: textBox('tax_id', 60), phone: textBox('phone', 60),
	email: textBox('email', 200), website: textBox('website', 300), notes: textBox('notes', 5000, 'Staff only.')
};
const contact = {
	role: textBox('role', 120, 'What they do there.'), phone: textBox('phone', 60), email: textBox('email', 200),
	notes: textBox('notes', 5000, 'Staff only.'), company_id: idBox('company'),
	borrower_id: idBox('borrower', 'The borrower they are, when they borrow.')
};
const deal = {
	company_id: idBox('company'), contact_id: idBox('contact', 'The person at the other end.'),
	value_cents: centsBox('value', 'What it may bring.'), close_on: dayBox('close_on', 'When a yes or a no is expected.'),
	owner_id: idBox('owner', 'Who looks after it.'), booking_id: idBox('booking'), notes: textBox('notes', 2000, 'Staff only.')
};
const like = (cols: string) => ({ sql: `lower(${cols}) LIKE '%' || lower(?) || '%'`, param: { type: 'string' as const, description: 'Letters in the name or email.' } });

export const pageApi: PageApi = {
	scope: 'crm',
	scopes: [
		{ key: 'crm:read', label: 'Read companies, contacts and deals', hint: 'Names, addresses, phones, emails and notes about them.', permission: 'crm.use' },
		{ key: 'crm:write', label: 'Add and change companies, contacts and deals', hint: 'And write notes about them, move and delete deals.', permission: 'crm.use' },
		{ key: 'crm:manage', label: 'Delete companies and contacts', hint: 'For good, with every note about them. And name the stages of a deal.', permission: 'crm.admin' }
	],
	records: [
		{
			schema: 'Company', word: 'company', table: CO, path: '/companies',
			fields: {
				name: ['t.name', S.str], address: ['t.address', S.str], tax_id: ['t.tax_id', S.str], phone: ['t.phone', S.str],
				email: ['t.email', S.str], website: ['t.website', S.str], notes: ['t.notes', S.str], created_at: ['t.created_at', S.time],
				updated_at: ['t.updated_at', S.time]
			},
			list: { op: 'listCompanies', summary: 'List companies', only: { q: like("t.name || ' ' || t.email") } }, get: { op: 'getCompany', summary: 'One company' }
		},
		{
			schema: 'Contact', word: 'contact', table: CT, path: '/contacts',
			fields: {
				name: ['t.name', S.str], role: ['t.role', S.str], phone: ['t.phone', S.str], email: ['t.email', S.str], notes: ['t.notes', S.str],
				company_id: ['t.company_id', nullable(S.id)], borrower_id: ['t.borrower_id', nullable(S.id)], created_at: ['t.created_at', S.time],
				updated_at: ['t.updated_at', S.time]
			},
			list: {
				op: 'listContacts', summary: 'List contacts',
				only: {
					q: like("t.name || ' ' || t.email"), company_id: { sql: 't.company_id = ?', param: { type: 'integer', description: 'Only at this company.' } },
					with_contact: {
						sql: `t.company_id = (SELECT x.company_id FROM ${CT} x WHERE x.id = ?)`,
						param: { type: 'integer', description: 'Only those at the same company as this contact, who is in it too.' }
					}
				}
			}, get: { op: 'getContact', summary: 'One contact' }
		},
		{
			schema: 'CrmNote', word: 'note', table: NO, path: '/crm-notes',
			fields: { company_id: ['t.company_id', nullable(S.id)], contact_id: ['t.contact_id', nullable(S.id)], text: ['t.body', S.str], at: ['t.at', S.time], staff_id: ['t.staff_id', nullable(S.id)] },
			list: {
				op: 'listCrmNotes', summary: 'List notes about companies and contacts',
				only: {
					company_id: { sql: 't.company_id = ?', param: { type: 'integer', description: 'Only about this company.' } },
					contact_id: { sql: 't.contact_id = ?', param: { type: 'integer', description: 'Only about this contact.' } }
				}
			}
		},
		{
			schema: 'Deal', word: 'deal', table: 'p_crm_deals', path: '/deals',
			fields: {
				name: ['t.name', S.str], stage_id: ['t.stage_id', S.id],
				stage: ['(SELECT s.name FROM p_crm_stages s WHERE s.id = t.stage_id)', S.str],
				state: ['(SELECT s.kind FROM p_crm_stages s WHERE s.id = t.stage_id)', { type: 'string', enum: ['open', 'won', 'lost'] }],
				value_cents: ['t.value_cents', S.int], close_on: ['t.close_on', { ...nullable(S.str), format: 'date' }],
				company_id: ['t.company_id', nullable(S.id)], contact_id: ['t.contact_id', nullable(S.id)],
				owner_id: ['t.owner_id', nullable(S.id)], booking_id: ['t.booking_id', nullable(S.id)], notes: ['t.notes', S.str],
				lost_reason: ['t.lost_reason', S.str], stage_at: ['t.stage_at', S.time], closed_at: ['t.closed_at', nullable(S.time)],
				created_at: ['t.created_at', S.time], updated_at: ['t.updated_at', S.time]
			},
			list: {
				op: 'listDeals', summary: 'List deals',
				only: {
					q: { ...like('t.name'), param: { type: 'string', description: 'Letters in the name.' } },
					state: { sql: 't.stage_id IN (SELECT s.id FROM p_crm_stages s WHERE s.kind = ?)', param: { type: 'string', values: ['open', 'won', 'lost'], description: 'Only these.' } },
					stage_id: { sql: 't.stage_id = ?', param: { type: 'integer', description: 'Only in this stage.' } },
					company_id: { sql: 't.company_id = ?', param: { type: 'integer', description: 'Only of this company.' } },
					contact_id: { sql: 't.contact_id = ?', param: { type: 'integer', description: 'Only with this person.' } },
					owner_id: { sql: 't.owner_id = ?', param: { type: 'integer', description: 'Only those this member of staff looks after.' } }
				}
			}, get: { op: 'getDeal', summary: 'One deal' }
		},
		{
			schema: 'DealNote', word: 'note', table: 'p_crm_deal_log', path: '/deal-notes', where: "t.kind = 'note'",
			fields: { deal_id: ['t.deal_id', S.id], text: ['t.body', S.str], at: ['t.at', S.time], staff_id: ['t.staff_id', nullable(S.id)] },
			list: { op: 'listDealNotes', summary: 'List notes about deals', only: { deal_id: { sql: 't.deal_id = ?', param: { type: 'integer', description: 'Only about this deal.' } } } }
		},
		{
			schema: 'DealLink', word: 'link', table: 'p_crm_deal_links', path: '/deal-links',
			fields: { deal_id: ['t.deal_id', S.id], kind: ['t.kind', { type: 'string', enum: Object.keys(LINK_KINDS) }], record_id: ['t.record_id', S.id], at: ['t.at', S.time] },
			list: {
				op: 'listDealLinks', summary: 'List what came of deals',
				only: {
					deal_id: { sql: 't.deal_id = ?', param: { type: 'integer', description: 'Only of this deal.' } }, kind: {
						sql: 't.kind = ?', param: { type: 'string', values: Object.keys(LINK_KINDS), description: 'Only this kind.' }
					},
					record_id: { sql: 't.record_id = ?', param: { type: 'integer', description: 'Only this record: with `kind`, the deals it is on.' } }
				}
			}
		},
		{
			schema: 'DealStage', word: 'stage', table: 'p_crm_stages', path: '/deal-stages',
			fields: { name: ['t.name', S.str], state: ['t.kind', { type: 'string', enum: ['open', 'won', 'lost'] }], place: ['t.sort', S.int] },
			list: { op: 'listDealStages', summary: 'List the stages of a deal', description: 'In the order they were made: `place` says where each stands among those of the same `state`.' }
		}
	],
	acts: [
		{
			op: 'addCompany', path: '/companies', page: 'company', action: 'saveCompany', summary: 'Add a company',
			takes: { name: textBox('name', 200, '', true), ...company }, answers: 'Company', which: 'made'
		},
		{
			op: 'updateCompany', method: 'PATCH', path: '/companies/{id}', page: 'company', action: 'saveCompany', id: 'id', idOf: 'The company.', summary: 'Change a company', description: 'What you leave out stays as it is.', takes: {
				name: textBox('name', 200), ...company
			}, answers: 'Company', undoes: true,
			fill: async (ctx, id) => (await ctx.db.get<Record<string, unknown>>(`SELECT name, address, tax_id, phone, email, website, notes FROM ${CO} WHERE id = ?`, id ?? 0)) ?? {}
		},
		{
			op: 'addContact', path: '/contacts', page: 'contact', action: 'saveContact', summary: 'Add a contact',
			takes: { name: textBox('name', 200, '', true), ...contact }, answers: 'Contact', which: 'made'
		},
		{
			op: 'updateContact', method: 'PATCH', path: '/contacts/{id}', page: 'contact', action: 'saveContact', id: 'id', idOf: 'The contact.', summary: 'Change a contact', description: 'What you leave out stays as it is.', takes: {
				name: textBox('name', 200), ...contact
			}, answers: 'Contact', undoes: true,
			fill: async (ctx, id) =>
				(await ctx.db.get<Record<string, unknown>>(`SELECT name, role, phone, email, notes, company_id AS company, borrower_id AS borrower FROM ${CT} WHERE id = ?`, id ?? 0)) ?? {}
		},
		{
			op: 'addCompanyNote', path: '/companies/{id}/notes', page: 'company', action: 'addNote', id: 'company', idOf: 'The company.',
			summary: 'Write a note about a company', takes: { text: textBox('body', 5000, 'Staff only.', true) }, answers: 'CrmNote',
			which: 'made'
		},
		{
			op: 'addContactNote', path: '/contacts/{id}/notes', page: 'contact', action: 'addNote', id: 'contact', idOf: 'The contact.',
			summary: 'Write a note about a contact', takes: { text: textBox('body', 5000, 'Staff only.', true) }, answers: 'CrmNote',
			which: 'made'
		},
		{
			op: 'deleteCompany', method: 'DELETE', path: '/companies/{id}', page: 'company', action: 'deleteCompany', id: 'id',
			idOf: 'The company.', summary: 'Delete a company for good', description: 'Its people stay, with no company.', undoes: true
		},
		{ op: 'deleteContact', method: 'DELETE', path: '/contacts/{id}', page: 'contact', action: 'deleteContact', id: 'id', idOf: 'The contact.', summary: 'Delete a contact for good', undoes: true },
		{
			op: 'addDeal', path: '/deals', page: 'deal', action: 'save', summary: 'Add a deal',
			description: 'In the first open stage when none is named.',
			takes: { name: textBox('name', 120, 'What it is about.', true), stage_id: idBox('stage'), ...deal }, answers: 'Deal', which: 'made',
			fill: async (ctx) =>
				({ stage: String((await ctx.db.get<{ id: number }>("SELECT id FROM p_crm_stages WHERE kind = 'open' ORDER BY sort, id"))?.id ?? ''), owner: ctx.staffId ? String(ctx.staffId) : '' })
		},
		{
			op: 'updateDeal', method: 'PATCH', path: '/deals/{id}', page: 'deal', action: 'save', id: 'id', idOf: 'The deal.', summary: 'Change a deal', description: 'What you leave out stays as it is. `moveDeal` takes it to another stage.', takes: { name: textBox('name', 120), ...deal }, answers: 'Deal', undoes: true,
			fill: async (ctx, id) => {
				const d = await ctx.db.get<Record<string, unknown>>(
					'SELECT name, company_id AS company, contact_id AS contact, value_cents, close_on, owner_id AS owner, booking_id AS booking, notes FROM p_crm_deals WHERE id = ?',
					id ?? 0
				);
				return d ? { ...d, value: (Number(d.value_cents) / 100).toFixed(2) } : {};
			}
		},
		{
			op: 'moveDeal', path: '/deals/{id}/move', page: 'deal', action: 'move', id: 'id', idOf: 'The deal.',
			summary: 'Move a deal to another stage', description: 'A won or lost stage closes it, an open one opens it again.',
			takes: { stage_id: idBox('stage', 'One of `GET /deal-stages`.', true), reason: textBox('reason', 200, 'Why it was lost.') },
			answers: 'Deal', undoes: true
		},
		{
			op: 'linkDeal', path: '/deals/{id}/links', page: 'deal', action: 'link', id: 'deal', idOf: 'The deal.', summary: 'Put a record on a deal', description: 'A quote, project, contract and so on that came of it.',
			takes: { kind: oneBox('kind', Object.keys(LINK_KINDS), 'What it is.', true), record_id: idBox('record', 'Its number.', true) }, answers: 'Deal'
		},
		{
			op: 'unlinkDeal', method: 'DELETE', path: '/deal-links/{id}', page: 'deal', action: 'unlink', id: 'link',
			idOf: 'The link, from `GET /deal-links`.', summary: 'Take a record off a deal', undoes: true
		},
		{
			op: 'addDealNote', path: '/deals/{id}/notes', page: 'deal', action: 'note', id: 'id', idOf: 'The deal.',
			summary: 'Write a note about a deal', takes: { text: textBox('body', 2000, 'Staff only.', true) }, answers: 'Deal'
		},
		{
			op: 'deleteDeal', method: 'DELETE', path: '/deals/{id}', page: 'deal', action: 'drop', id: 'id', idOf: 'The deal.',
			summary: 'Delete a deal for good',
			description: 'A deal that came to nothing is better moved to a lost stage: the reports count those.', undoes: true
		},
		{
			op: 'addDealStage', path: '/deal-stages', page: 'stages', action: 'save', summary: 'Add a stage', answers: 'DealStage', which: 'made',
			takes: { name: textBox('name', 40, '', true), state: oneBox('kind', ['open', 'won', 'lost'], 'What it means. It can’t be changed later.', true) }
		},
		{
			op: 'updateDealStage', method: 'PATCH', path: '/deal-stages/{id}', page: 'stages', action: 'save', id: 'id', idOf: 'The stage.',
			summary: 'Rename a stage or move it', answers: 'DealStage',
			takes: { name: textBox('name', 40), place: wholeBox('place', 1, 12, 'Among those of the same state.') }, undoes: true,
			fill: async (ctx, id) => (await ctx.db.get<Record<string, unknown>>('SELECT name FROM p_crm_stages WHERE id = ?', id ?? 0)) ?? {}
		},
		{
			op: 'deleteDealStage', method: 'DELETE', path: '/deal-stages/{id}', page: 'stages', action: 'drop', id: 'id', idOf: 'The stage.',
			summary: 'Delete a stage', description: 'Only one with no deals in it.', undoes: true
		}
	]
};
