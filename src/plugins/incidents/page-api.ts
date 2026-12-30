// Incidents, repairs and their notes in the API (src/lib/page-api.ts): the same buttons as the pages.
import { nullable, S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, oneBox, textBox, wholeBox, yesBox, type PageApi } from '../../lib/page-api.ts';
import type { HookContext } from '../../lib/plugin-api.ts';
import { INCIDENT_KINDS, STATUS_ORDER, TICKET_STATUS } from './rules.ts';

const KINDS = Object.keys(INCIDENT_KINDS), TICKETS = Object.keys(TICKET_STATUS), WHO = ['in_house', 'supplier'];
const T = 'p_incidents_incidents', K = 'p_incidents_tickets';
const ticket = {
	repairer: oneBox('repairer', WHO, 'in_house, or a supplier.'), repairer_name: textBox(
		'repairer_name', 120, 'Who repairs it. A supplier needs a name.'
	), estimate_cents: centsBox('estimate'), actual_cents: centsBox('actual'),
	parts: textBox('parts', 1000), due_on: dayBox('due')
};
const cents = (v: unknown) => (v === null || v === undefined ? '' : (Number(v) / 100).toFixed(2));
/** A code for the gear an incident is about: the page reads one, whatever it was given. */
async function codeOf(ctx: HookContext, sent: Record<string, unknown>) {
	const table = sent.item_id ? 'items' : sent.kit_id ? 'kits' : null;
	return table ? ((await ctx.db.get<{ code: string }>(`SELECT code FROM ${table} WHERE id = ?`, sent.item_id ?? sent.kit_id))?.code ?? 'nothing') : null;
}

export const pageApi: PageApi = {
	scope: 'incidents',
	scopes: [
		{ key: 'incidents:read', label: 'Read incidents and repairs', hint: 'What is damaged, lost or being repaired, with staff’s words about it.', permission: 'incidents.use' },
		{
			key: 'incidents:write', label: 'Report and follow up incidents',
			hint: 'Report one, change its status, add notes, open and close repairs. An open incident takes the gear out of service.',
			permission: 'incidents.use'
		},
		{ key: 'incidents:manage', label: 'Delete incidents', hint: 'Ones opened by mistake. Its gear goes back in service.', permission: 'incidents.admin' }
	],
	papers: [{ op: 'getRepairPdf', path: '/repairs/{id}/pdf', file: 'repair.pdf', word: 'repair ticket', summary: 'A repair ticket on paper, to go with the gear' }],
	records: [
		{
			schema: 'Incident', word: 'incident', table: T, path: '/incidents',
			fields: {
				kind: ['t.kind', { type: 'string', enum: KINDS }], status: [
					't.status', { type: 'string', enum: STATUS_ORDER }
				], summary: ['t.summary', S.str], part: [
					't.part', { type: 'string', description: 'Which part of it, as staff wrote it. Empty when nobody said.' }
				], item_id: ['t.item_id', nullable(S.id)], kit_id: ['t.kit_id', nullable(S.id)], model_id: ['t.model_id', nullable(S.id)],
				qty: ['t.qty', S.int], booking_id: ['t.booking_id', nullable(S.id)], borrower_id: ['t.borrower_id', nullable(S.id)], reported_at: ['t.reported_at', S.time], closed_at: ['t.closed_at', nullable(S.time)],
				assigned_to: ['t.assigned_to', { ...nullable(S.id), description: 'The staff member who follows it up.' }]
			},
			list: {
				op: 'listIncidents', summary: 'List incidents', only: {
					status: {
						sql: 't.status = ?', param: { type: 'string', values: STATUS_ORDER, description: 'Only these.' }
					}, booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only about this booking.' } },
					assigned_to: { sql: 't.assigned_to = ?', param: { type: 'integer', description: 'Only this staff member’s to follow up.' } },
					item_id: { sql: 't.item_id = ?', param: { type: 'integer', description: 'Only about this item.' } }
				}
			},
			get: { op: 'getIncident', summary: 'One incident' }
		},
		{
			schema: 'Repair', word: 'repair ticket', table: K, path: '/repairs',
			fields: {
				incident_id: ['t.incident_id', S.id], status: [
					't.status', { type: 'string', enum: TICKETS }
				], repairer: [
					't.repairer', { type: 'string', enum: WHO }
				], repairer_name: ['t.repairer_name', S.str], estimate_cents: ['t.estimate_cents', nullable(S.int)], actual_cents: ['t.actual_cents', nullable(S.int)],
				parts: ['t.parts', S.str], due_on: ['t.due_on', nullable({ type: 'string', format: 'date' })], opened_at: ['t.opened_at', S.time], closed_at: ['t.closed_at', nullable(S.time)], invoice_id: [
					't.invoice_id', { ...nullable(S.id), description: 'The invoice it was put on.' }
				], quote_id: ['t.quote_id', { ...nullable(S.id), description: 'The quote made from it.' }], order: [
					't.order_ref', { type: 'string', description: 'The number of the purchase order made from it. Empty when there is none.' }
				]
			},
			list: {
				op: 'listRepairs', summary: 'List repair tickets',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: TICKETS, description: 'Only these.' } },
					incident_id: { sql: 't.incident_id = ?', param: { type: 'integer', description: 'Only this incident’s.' } }
				}
			},
			get: { op: 'getRepair', summary: 'One repair ticket' }
		}
	],
	acts: [
		{
			op: 'reportIncident', path: '/incidents', page: '', action: 'report', summary: 'Report damage, a loss or a problem', description: 'Name one item, one kit, or counted stock with `model_id` and `qty`. The gear goes out of service until the incident is closed.', answers: 'Incident', which: 'made',
			takes: {
				kind: oneBox('kind', KINDS, '', true), summary: textBox(
					'summary', 2000, 'What is wrong. Staff only.', true
				), part: textBox(
					'part', 80, 'Which part of it, such as HDMI port.'
				), item_id: idBox('_item'), kit_id: idBox('_kit'), model_id: idBox('counted', 'Counted stock.', false, 'm:'), qty: wholeBox('qty', 1, 100_000, 'How many, of counted stock.'),
				booking_id: idBox('booking', 'The booking it happened on.'), anyway: yesBox('force', 'Report it even when that leaves a booking ahead short. Those bookings are flagged.')
			},
			fill: async (ctx, _id, sent) => ({ what: await codeOf(ctx, sent) })
		},
		{
			op: 'setIncidentStatus', path: '/incidents/{id}/status', page: 'incident', action: 'status', id: 'id', idOf: 'The incident.',
			summary: 'Change an incident’s status', description: 'Resolved puts the gear back in service.',
			takes: { status: oneBox('to', STATUS_ORDER, '', true) }, answers: 'Incident', undoes: true
		},
		{
			op: 'setIncidentPart', path: '/incidents/{id}/part', page: 'incident', action: 'part', id: 'id', idOf: 'The incident.',
			summary: 'Say which part is broken', description: 'Empty takes it away.', takes: {
				part: textBox('part', 80, 'Such as HDMI port. The same words each time can be counted.')
			}, answers: 'Incident', undoes: true
		},
		{
			op: 'addIncidentNote', path: '/incidents/{id}/notes', page: 'incident', action: 'note', id: 'id', idOf: 'The incident.',
			summary: 'Add a note to an incident', takes: { text: textBox('text', 2000, 'Staff only.', true) }, answers: 'Incident'
		},
		{
			op: 'assignIncident', path: '/incidents/{id}/assign', page: 'incident', action: 'assign', id: 'id', idOf: 'The incident.', summary: 'Say who follows an incident up',
			takes: { staff_id: idBox('staff', 'Left out: nobody.') }, answers: 'Incident', undoes: true
		},
		{
			op: 'linkIncident', path: '/incidents/{id}/booking', page: 'incident', action: 'link', id: 'id', idOf: 'The incident.', summary: 'Say which booking an incident happened on',
			description: 'Its borrower follows. Left out: it is on none.', takes: { booking_id: idBox('booking') }, answers: 'Incident', undoes: true
		},
		{
			op: 'deleteIncident', method: 'DELETE', path: '/incidents/{id}', page: 'incident', action: 'remove', id: 'id', idOf: 'The incident.', summary: 'Delete an incident opened by mistake',
			description: 'Its gear goes back in service. One with a repair or money on it stays.', undoes: true
		},
		{
			op: 'quoteRepair', path: '/repairs/{id}/quote', page: 'incident', action: 'quote', id: 'ticket', idOf: 'The repair ticket.',
			summary: 'Make a quote from a repair ticket', description: 'A draft, to whoever had the gear. Needs Pricing and invoices.',
			answers: 'Repair'
		},
		{
			op: 'orderRepair', path: '/repairs/{id}/order', page: 'incident', action: 'order', id: 'ticket', idOf: 'The repair ticket.',
			summary: 'Make a purchase order from a repair ticket',
			description: 'For a repair a supplier does. Needs a plugin that writes purchase orders.', answers: 'Repair'
		},
		{
			op: 'openRepair', path: '/incidents/{id}/repairs', page: 'incident', action: 'ticket', id: 'id', idOf: 'The incident.', summary: 'Open a repair ticket', takes: {
				...ticket, repairer: { ...ticket.repairer, required: true }
			}, answers: 'Repair', which: 'made'
		},
		{
			op: 'updateRepair', method: 'PATCH', path: '/repairs/{id}', page: 'incident', action: 'saveTicket', id: 'ticket', idOf: 'The repair ticket.', summary: 'Change a repair ticket', description: 'What you leave out stays as it is.', takes: ticket, answers: 'Repair', undoes: true,
			async fill(ctx, id) {
				const t = await ctx.db.get<Record<string, unknown>>(`SELECT * FROM ${K} WHERE id = ?`, id ?? 0);
				return t ? { repairer: t.repairer, repairer_name: t.repairer_name, estimate: cents(t.estimate_cents), actual: cents(t.actual_cents), parts: t.parts, due: t.due_on ?? '' } : {};
			}
		},
		{
			op: 'setRepairStatus', path: '/repairs/{id}/status', page: 'incident', action: 'ticketStatus', id: 'ticket',
			idOf: 'The repair ticket.', summary: 'Move a repair ticket on',
			description: 'When the last one of an incident is done, the incident is resolved and the gear is back in service.',
			takes: { status: oneBox('to', TICKETS, '', true) }, answers: 'Repair', undoes: true
		},
		{
			op: 'chargeRepair', path: '/repairs/{id}/charge', page: 'incident', action: 'charge', id: 'ticket', idOf: 'The repair ticket.',
			summary: 'Put a repair on the booking’s invoice', description: 'On a draft, for somebody to check. Needs Pricing and invoices.',
			takes: { amount_cents: centsBox('amount', 'Left out: what the repair cost.') }, answers: 'Repair'
		}
	]
};
