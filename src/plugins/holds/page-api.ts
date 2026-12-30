// Holds and strikes in the API (src/lib/page-api.ts): the same buttons as the page.
import { nullable, S } from '../../lib/api-kit.ts';
import { dayBox, idBox, textBox, wholeBox, type PageApi } from '../../lib/page-api.ts';

const who = { sql: 't.borrower_id = ?', param: { type: 'integer' as const, description: 'Only this borrower’s.' } };
export const pageApi: PageApi = {
	scope: 'holds',
	scopes: [
		{ key: 'holds:read', label: 'Read holds and strikes', hint: 'Who can’t book, until when, and staff’s notes on why.', permission: 'holds.use' },
		{ key: 'holds:manage', label: 'Place and lift holds, add and remove strikes', hint: 'Somebody on hold can’t book or take gear out.', permission: 'holds.admin' }
	],
	records: [
		{
			schema: 'Hold', word: 'hold', table: 'p_holds_holds', path: '/holds',
			fields: {
				borrower_id: ['t.borrower_id', S.id], until: ['t.until', { ...nullable(S.time), description: 'Null: until it is lifted.' }],
				note: ['t.note', S.str], automatic: ['t.auto', { ...S.yes, description: 'Placed by strikes, not by a person.' }],
				created_at: ['t.created_at', S.time], lifted_at: ['t.lifted_at', nullable(S.time)]
			},
			list: { op: 'listHolds', summary: 'List holds', description: 'Those that ended or were lifted too.', only: { borrower_id: who } }, get: { op: 'getHold', summary: 'One hold' }
		},
		{
			schema: 'Strike', word: 'strike', table: 'p_holds_strikes', path: '/strikes',
			fields: {
				borrower_id: ['t.borrower_id', S.id], booking_id: ['t.booking_id', nullable(S.id)],
				kind: ['t.kind', { type: 'string', enum: ['late', 'no_show', 'manual'] }], points: ['t.weight', S.int], at: ['t.at', S.time],
				removed_at: ['t.removed_at', nullable(S.time)]
			},
			list: { op: 'listStrikes', summary: 'List strikes', only: { borrower_id: who } }
		}
	],
	acts: [
		{
			op: 'placeHold', path: '/holds', page: '', action: 'hold', summary: 'Put somebody on hold',
			takes: { borrower_id: idBox('borrower', '', true), until: dayBox('until', 'The day it ends. Left out: until it is lifted.'), note: textBox('note', 1000, 'Why. Staff only.') },
			answers: 'Hold', which: 'made'
		},
		{ op: 'liftHold', path: '/holds/{id}/lift', page: '', action: 'lift', id: 'id', idOf: 'The hold.', summary: 'Lift a hold', answers: 'Hold', undoes: true },
		{
			op: 'addStrike', path: '/strikes', page: '', action: 'strike', summary: 'Add a strike',
			takes: { borrower_id: idBox('borrower', '', true), points: wholeBox('weight', 1, 10, '', true) }, answers: 'Strike', which: 'made'
		},
		{
			op: 'removeStrike', path: '/strikes/{id}/remove', page: '', action: 'unstrike', id: 'id', idOf: 'The strike.',
			summary: 'Remove a strike', description: 'A hold it led to is lifted.', answers: 'Strike', undoes: true
		}
	]
};
