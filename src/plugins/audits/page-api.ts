// Audits in the API (opencinecheck.com/docs/developers/api): start one, scan into it, close it and read what it found; and what is counted regularly.
import { nullable, S } from '../../lib/api-kit.ts';
import { dayBox, idBox, oneBox, textBox, type Box, type PageApi } from '../../lib/page-api.ts';
import { EVERY } from './regular.ts';

const SCOPES = ['all', 'category', 'model', 'kit'], every = Object.keys(EVERY);
const what: Record<string, Box> = {
	scope: textBox('scope', 40, '`all:0` for everything, or `category:`, `model:` or `kit:` and its id.', true),
	location_id: idBox('location', 'Only what lives there.')
};
const one = { idOf: 'The audit.', id: 'id' };
export const pageApi: PageApi = {
	scope: 'audits',
	scopes: [
		{ key: 'audits:read', label: 'Read audits', hint: 'What was found, missing, out or turned up, and what is counted regularly.', permission: 'audits.use' },
		{ key: 'audits:write', label: 'Count gear', hint: 'Start an audit, scan into it and close it. No item changes.', permission: 'audits.use' }
	],
	records: [
		{
			schema: 'Audit', word: 'audit', table: 'p_audits_runs', path: '/audits',
			fields: {
				what: ['t.scope_name', S.str], scope: ['t.scope', { type: 'string', enum: SCOPES }], scope_id: ['t.scope_id', nullable(S.id)],
				location_id: ['t.location_id', nullable(S.id)], status: ['t.status', { type: 'string', enum: ['open', 'closed'] }],
				started_at: ['t.created_at', S.time], closed_at: ['t.closed_at', nullable(S.time)], second_look_of: ['t.again_of', nullable(S.id)],
				plan_id: ['t.plan_id', nullable(S.id)]
			},
			list: { op: 'listAudits', summary: 'List audits', only: { status: { sql: 't.status = ?', param: { type: 'string', values: ['open', 'closed'], description: 'Only these.' } } } },
			get: { op: 'getAudit', summary: 'One audit' }
		},
		{
			schema: 'AuditResult', word: 'line', table: 'p_audits_results', path: '/audit-results',
			fields: {
				audit_id: ['t.audit_id', S.id], item_id: ['t.item_id', nullable(S.id)], code: ['t.code', S.str], model: ['t.model', S.str],
				kit: ['t.kit', nullable(S.str)], location: ['t.place', nullable(S.str)],
				state: ['t.state', { type: 'string', enum: ['found', 'missing', 'away', 'unexpected'], description: '`away`: out with somebody, so not missing.' }],
				booking_id: ['t.out_on', nullable(S.id)]
			},
			list: {
				op: 'listAuditResults', summary: 'What closed audits found', description: 'Written down when an audit closes, and never changed.',
				only: {
					audit_id: { sql: 't.audit_id = ?', param: { type: 'integer', description: 'Only of this audit.' } },
					state: { sql: 't.state = ?', param: { type: 'string', values: ['found', 'missing', 'away', 'unexpected'], description: 'Only these.' } }
				}
			}
		},
		{
			schema: 'AuditPlan', word: 'regular audit', table: 'p_audits_plans', path: '/audit-plans',
			fields: {
				what: ['t.scope_name', S.str], scope: ['t.scope', { type: 'string', enum: SCOPES }], scope_id: ['t.scope_id', nullable(S.id)],
				location_id: ['t.location_id', nullable(S.id)], every: ['t.every', { type: 'string', enum: every }],
				next_on: ['t.next_on', { type: 'string', format: 'date' }]
			},
			list: { op: 'listAuditPlans', summary: 'What is counted regularly' }
		}
	],
	acts: [
		{ op: 'startAudit', path: '/audits', page: '', action: 'start', summary: 'Start an audit', takes: what, answers: 'Audit', which: 'made' },
		{
			op: 'scanIntoAudit', path: '/audits/{id}/scan', page: 'run', action: 'scan', summary: 'Scan one label into an audit',
			description: 'Scanning one twice counts once.', ...one, takes: { code: textBox('code', 200, 'What the label says.', true) }
		},
		{
			op: 'closeAudit', path: '/audits/{id}/close', page: 'run', action: 'close', summary: 'Close an audit',
			description: 'What it found is written down and stays as it is then.', ...one, answers: 'Audit'
		},
		{
			op: 'planAudit', path: '/audit-plans', page: 'regular', action: 'plan', summary: 'Count something regularly',
			takes: { ...what, every: oneBox('every', every, '', true), first_on: dayBox('first', 'Today or a day ahead.', true) },
			answers: 'AuditPlan', which: 'made'
		},
		{
			op: 'startPlannedAudit', path: '/audit-plans/{id}/start', page: 'regular', action: 'startPlan', summary: 'Start a regular audit',
			description: 'The one that is open already, when there is one.', id: 'id', idOf: 'The regular audit.', answers: 'Audit', which: 'made'
		},
		{ op: 'stopAuditPlan', path: '/audit-plans/{id}/stop', page: 'regular', action: 'stopPlan', summary: 'Stop counting it regularly', id: 'id', idOf: 'The regular audit.', undoes: true }
	]
};
