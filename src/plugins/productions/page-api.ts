// Productions in the API (src/lib/page-api.ts): reading them, and what whoever approves them does.
import { nullable, S } from '../../lib/api-kit.ts';
import { textBox, type PageApi } from '../../lib/page-api.ts';

const STATES = ['submitted', 'approved', 'returned', 'withdrawn'],
	day = { type: 'string', format: 'date' },
	one = { page: 'view', id: 'id', idOf: 'The production.', answers: 'Production', undoes: true };
export const pageApi: PageApi = {
	scope: 'productions',
	scopes: [
		{ key: 'productions:read', label: 'Read productions', hint: 'Titles, dates and where each stands. Not the answers on the form.', permission: 'productions.use' },
		{ key: 'productions:write', label: 'Decide on productions', hint: 'For a person whose role may approve them. A key can’t.', permission: 'productions.use' }
	],
	records: [
		{
			schema: 'Production', word: 'production', table: 'p_productions_items', path: '/productions',
			fields: {
				title: ['t.title', S.str], number: ['t.number', nullable(S.str)], borrower_id: ['t.borrower_id', S.id],
				starts_on: ['t.starts_on', nullable(day)], ends_on: ['t.ends_on', nullable(day)],
				status: ['t.status', { type: 'string', enum: STATES }], note: ['t.note', { ...S.str, description: 'Why it was sent back.' }],
				created_at: ['t.created_at', S.time], decided_at: ['t.decided_at', nullable(S.time)]
			},
			list: {
				op: 'listProductions', summary: 'List productions',
				only: { status: { sql: 't.status = ?', param: { type: 'string', values: STATES, description: 'Only these.' } } }
			}, get: { op: 'getProduction', summary: 'One production' }
		}
	],
	acts: [
		{
			...one, op: 'approveProduction', path: '/productions/{id}/approve', action: 'approve', summary: 'Approve a production',
			description: 'One with answers that need a look is approved on its page.'
		},
		{
			...one, op: 'sendProductionBack', path: '/productions/{id}/send-back', action: 'sendBack', summary: 'Send a production back',
			takes: { note: textBox('note', 1000, 'What needs changing.', true) }
		}
	]
};
