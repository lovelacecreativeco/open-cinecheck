// Packages in the API (src/lib/page-api.ts): the same buttons as the pages.
import { listOf, nullable, S } from '../../lib/api-kit.ts';
import { centsBox, idBox, textBox, wholeBox, type PageApi } from '../../lib/page-api.ts';
import { partKey } from '../package-kit.ts';

const PK = 'p_packages_list', PT = 'p_packages_parts';
const part = { model_id: idBox('_model'), option_id: idBox('_option', 'One option of the model.'), kit_model_id: idBox('_kit') };
const asPart = (sent: Record<string, unknown>) => ({ part: partKey({ modelId: sent.model_id as number, optionId: sent.option_id as number, kitModelId: sent.kit_model_id as number }) });
export const pageApi: PageApi = {
	scope: 'packages',
	scopes: [
		{ key: 'packages:read', label: 'Read packages', hint: 'What is in each and what it costs a day.', permission: 'packages.use' },
		{ key: 'packages:write', label: 'Put packages on bookings', hint: 'And take them off.', permission: 'packages.use' },
		{ key: 'packages:manage', label: 'Make and change packages', hint: 'Bookings made already keep what they have.', permission: 'packages.admin' }
	],
	records: [
		{
			schema: 'Package', word: 'package', table: PK, path: '/packages', where: 't.removed_at IS NULL',
			fields: {
				name: ['t.name', S.str], words: ['t.words', S.str],
				day_cents: ['t.day_cents', { ...nullable(S.int), description: 'Its own price a day. Null: what its gear costs.' }],
				online: ['t.online', { ...S.yes, description: 'It is in the shop.' }]
			},
			more: {
				fields: { parts: listOf({ type: 'object', properties: { model_id: nullable(S.id), option_id: nullable(S.id), kit_model_id: nullable(S.id), qty: S.int } }) },
				async read(ctx, rows) {
					const parts = rows.length
						? await ctx.db.all<Record<string, number | null>>(
							`SELECT package_id, model_id, option_id, kit_model_id, qty FROM ${PT} WHERE package_id IN (${rows.map(() => '?').join(', ')}) ORDER BY id`,
							...rows.map((r) => r.id)
						)
						: [],
						num = (v: number | null) => (v === null ? null : Number(v));
					for (const r of rows) r.parts = parts.filter((p) => Number(p.package_id) === r.id).map((p) =>
						({ model_id: num(p.model_id), option_id: num(p.option_id), kit_model_id: num(p.kit_model_id), qty: num(p.qty) }));
				}
			},
			list: { op: 'listPackages', summary: 'List packages' }, get: { op: 'getPackage', summary: 'One package, with its gear' }
		}
	],
	acts: [
		{
			op: 'makePackage', path: '/packages', page: '', action: 'make', summary: 'Make a package',
			takes: {
				name: textBox('name', 120, '', true), day_cents: centsBox('price', 'Its own price a day. Left out: what its gear costs.'),
				copy_id: idBox('copy', 'Start with what is in this package.')
			},
			answers: 'Package', which: 'made'
		},
		{
			op: 'setPackageGear', path: '/packages/{id}/gear', page: 'package', action: 'part', id: 'id', idOf: 'The package.',
			summary: 'Set how many of something are in a package', takes: { ...part, qty: wholeBox('qty', 1, 500, '', true) }, join: asPart,
			answers: 'Package', undoes: true
		},
		{
			op: 'takeOutOfPackage', path: '/packages/{id}/gear/remove', page: 'package', action: 'unpart', id: 'id', idOf: 'The package.',
			summary: 'Take gear out of a package', takes: part, join: asPart, answers: 'Package', undoes: true
		},
		{
			op: 'removePackage', method: 'DELETE', path: '/packages/{id}', page: 'package', action: 'remove', id: 'id', idOf: 'The package.',
			summary: 'Remove a package', description: 'It can be put back on the Packages page.', undoes: true
		},
		{
			op: 'addPackageToBooking', path: '/bookings/{id}/packages', page: 'booking', action: 'on', id: 'id', idOf: 'The booking.',
			summary: 'Put a package on a booking', description: 'All its gear at once, or nothing when some isn’t free.',
			takes: { package_id: idBox('package', '', true), qty: wholeBox('qty', 1, 500) }, fill: () => ({ qty: 1 })
		},
		{
			op: 'takePackageOffBooking', path: '/bookings/{id}/packages/remove', page: 'booking', action: 'off', id: 'id', idOf: 'The booking.',
			summary: 'Take a package off a booking', takes: { package_id: idBox('package', '', true) }, undoes: true
		}
	]
};
