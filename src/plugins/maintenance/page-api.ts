// Service and flags in the API (src/lib/page-api.ts): the same buttons as the pages.
import { S } from '../../lib/api-kit.ts';
import { idBox, oneBox, textBox, wholeBox, type PageApi } from '../../lib/page-api.ts';

const F = 'p_maintenance_flags', L = 'p_maintenance_log', DONE = ['service', 'repair'];
export const pageApi: PageApi = {
	scope: 'service',
	scopes: [
		{ key: 'service:read', label: 'Read flags and the service log', hint: 'Which items are flagged, and what was serviced when.', permission: 'maintenance.use' },
		{ key: 'service:write', label: 'Flag gear and log service', hint: 'A flagged item can’t go out until the flag is cleared.', permission: 'maintenance.use' }
	],
	records: [
		{
			schema: 'Service', word: 'service', table: L, path: '/services',
			fields: { item_id: ['t.item_id', S.id], kind: ['t.kind', { type: 'string', enum: DONE }], note: ['t.note', S.str], at: ['t.at', S.time] },
			list: {
				op: 'listServices', summary: 'List what was serviced', description: 'Items’ services and repairs. A whole kit’s are on its page.',
				only: { item_id: { sql: 't.item_id = ?', param: { type: 'integer', description: 'Only this item’s.' } } }
			}
		},
		{
			schema: 'GearFlag', word: 'flag', table: `(SELECT item_id AS id, note, flagged_at FROM ${F})`, path: '/gear-flags', fields: { note: ['t.note', S.str], flagged_at: ['t.flagged_at', S.time] },
			list: { op: 'listGearFlags', summary: 'List flagged items', description: '`id` is the item’s.' }
		}
	],
	acts: [
		{
			op: 'flagItem', path: '/items/{id}/flag', page: '', action: 'flag', idOf: 'The item.', summary: 'Flag an item', description: 'It can’t go out until the flag is cleared.', takes: {
				note: textBox('note', 200, 'Why. Staff only.')
			},
			fill: async (ctx, id) => ({ code: (await ctx.db.get<{ code: string }>('SELECT code FROM items WHERE id = ?', id ?? 0))?.code ?? '' })
		},
		{ op: 'clearItemFlag', path: '/items/{id}/flag/clear', page: '', action: 'clear', id: 'item', idOf: 'The item.', summary: 'Clear an item’s flag', undoes: true },
		{
			op: 'logService', path: '/services', page: 'service', action: 'log', summary: 'Log a service or repair',
			description: 'On one item or one whole kit. Its count to the next service starts again.',
			takes: { item_id: idBox('item'), kit_id: idBox('kit'), kind: oneBox('kind', DONE, '', true), note: textBox('note', 300, 'What was done.') }
		},
		{
			op: 'setServiceInterval', path: '/service-intervals', page: 'service', action: 'every', summary: 'Set how often a model is serviced', description: 'By checkouts, days or both, whichever comes first.', undoes: true,
			takes: { model_id: idBox('model'), kit_model_id: idBox('model', '', false, 'k'), checkouts: wholeBox('checkouts', 1, 1000), days: wholeBox('days', 1, 3650) }
		}
	]
};
