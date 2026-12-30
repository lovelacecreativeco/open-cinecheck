// The Storefront's staff page in the API (src/lib/page-api.ts): orders, requests, what is on the shop, and the people and
// places its pages show. The same buttons as the page. A visitor's own addresses are in visitor.ts.
import { Bad, nullable, S } from '../../lib/api-kit.ts';
import { oneBox, textBox, type Box, type PageApi } from '../../lib/page-api.ts';
import type { HookContext } from '../../lib/plugin-api.ts';
import { HELD, O } from './guard.ts';
import { MISSED } from './missed.ts';

const degrees = (box: string, most: number, what: string): Box => ({
	box, schema: { type: 'number', minimum: -most, maximum: most, description: what },
	write: (v, name) => { if (typeof v !== 'number' || !(Math.abs(v) <= most)) throw new Bad(`\`${name}\` must be a number from -${most} to ${most}.`, name); return String(v); }
});
const DAY = { type: 'string', format: 'date' };
const key = textBox('target', 20, '`m` and a model’s id, or `k` and a kit’s, like `m12`: the `key` in `GET /shop/products`.', true);
const order = { id: 'id', idOf: 'The order (`id`, not the booking’s number).', answers: 'OnlineOrder' };
const request = { id: 'id', idOf: 'The request.' };

/** Every button of the Storefront's staff page, and the lists behind it. */
export const pageApi: PageApi = {
	scope: 'shop',
	scopes: [
		{ key: 'shop:read', label: 'Read the shop’s orders', hint: 'Orders and requests from the website and the kiosk, with the name, email and phone of whoever asks.', permission: 'storefront.use' },
		{ key: 'shop:write', label: 'Answer the shop’s orders', hint: 'Confirm or decline an order, book a request, and keep gear for somebody who hasn’t paid yet.', permission: 'storefront.use' },
		{ key: 'shop:manage', label: 'Change what the shop shows', hint: 'Put gear on it or take it off, and the people and places on its pages.', permission: 'storefront.admin' }
	],
	records: [
		{
			schema: 'OnlineOrder', word: 'order', table: O, path: '/shop-orders',
			fields: {
				booking_id: ['t.booking_id', S.id],
				status: [
					't.status',
					{
						type: 'string', enum: ['requested', 'confirmed', 'declined', 'let_go', 'paid_late', 'late_done'],
						description: 'requested: it waits for your yes. let_go: the deposit wasn’t paid in time. paid_late: it was paid after that, so somebody has to sort it out; late_done: they have.'
					}
				],
				from: ["CASE t.source WHEN 'kiosk' THEN 'kiosk' ELSE 'website' END", { type: 'string', enum: ['website', 'kiosk'] }],
				insurance: ['t.insurance', { type: 'string', enum: ['waiver', 'own'] }],
				invoice_id: ['t.invoice_id', nullable(S.id)],
				pay_by: ['t.pay_by', { ...nullable(S.time), description: 'The gear is let go when the deposit isn’t paid by then. Null: it is kept.' }],
				created_at: ['t.created_at', S.time], decided_at: ['t.decided_at', nullable(S.time)]
			},
			list: {
				op: 'listShopOrders', summary: 'List the shop’s orders',
				only: { status: {
					sql: 't.status = ?',
					param: { type: 'string', values: ['requested', 'confirmed', 'declined', 'let_go', 'paid_late', 'late_done'], description: 'Only those that stand so.' }
				} }
			},
			get: { op: 'readShopOrder', summary: 'One order of the shop' }
		},
		{
			schema: 'OnlineRequest', word: 'request', table: HELD, path: '/shop-requests', where: "t.way = 'ask' AND t.used_at IS NULL",
			fields: {
				name: ['t.name', S.str], company: ['t.company', S.str], email: ['t.email', S.str], phone: ['t.phone', S.str],
				from: ['t.from_day', DAY], to: ['t.to_day', DAY], insurance: ['t.insurance', { type: 'string', enum: ['waiver', 'own'] }],
				created_at: ['t.created_at', S.time], expires_at: ['t.expires_at', { ...S.time, description: 'It can’t be booked after this.' }]
			},
			more: {
				fields: { items: { type: 'array', items: { type: 'object', properties: { key: S.str, qty: S.int } } } },
				async read(ctx, rows) {
					for (const r of rows) r.items = (JSON.parse((await ctx.db.get<{ lines: string }>(
						`SELECT lines FROM ${HELD} WHERE id = ?`, r.id
					))!.lines) as Array<{ target: string; qty: number }>).map((l) => ({ key: l.target, qty: l.qty }));
				}
			},
			list: { op: 'listShopRequests', summary: 'List requests that wait for your yes', description: 'Orders the shop couldn’t check by itself. Nothing is booked for them yet.' },
			get: { op: 'getShopRequest', summary: 'One request' }
		},
		{
			schema: 'MissedSearch', word: 'search', table: MISSED, path: '/shop-searches',
			fields: {
				words: ['t.words', { ...S.str, description: 'In small letters.' }], day: ['t.day', DAY],
				looked: ['t.looked', { ...S.int, description: 'How many looked for it that day; one place counts once.' }]
			},
			list: { op: 'listShopMissedSearches', summary: 'What visitors searched for and didn’t find', description: 'The last 90 days. Never who searched.' }
		},
		{
			schema: 'ShopPerson', word: 'person', table: 'p_storefront_people', path: '/shop-people',
			fields: { name: ['t.name', S.str], role: ['t.role', S.str], about: ['t.bio', S.str], kind: ['t.kind', { type: 'string', enum: ['founder', 'staff'] }] },
			list: { op: 'listShopPeople', summary: 'List the people on the shop’s About page' }
		},
		{
			schema: 'ShopPlace', word: 'place', table: 'p_storefront_places', path: '/shop-places',
			fields: {
				name: ['t.name', S.str], street: ['t.street', S.str], city: ['t.city', S.str], region: ['t.region', S.str], postal: ['t.postal', S.str], country: ['t.country', S.str],
				phone: ['t.phone', S.str], hours: ['t.hours', S.str], lat: ['t.lat', nullable({ type: 'number' })], lng: ['t.lng', nullable({ type: 'number' })]
			},
			list: { op: 'listShopPlaces', summary: 'List the places on the shop’s Locations page' }
		}
	],
	acts: [
		{
			op: 'acceptShopOrder', path: '/shop-orders/{id}/confirm', page: '', action: 'approve', summary: 'Confirm a shop order that waits',
			description: 'Its invoice goes out and the customer gets the link to pay.', ...order
		},
		{
			op: 'declineShopOrder', path: '/shop-orders/{id}/decline', page: '', action: 'decline', summary: 'Decline a shop order that waits',
			description: 'Its booking is cancelled and the customer is told.', undoes: true, ...order
		},
		{
			op: 'keepShopOrder', path: '/shop-orders/{id}/keep', page: '', action: 'keep', summary: 'Keep a shop order’s gear, paid or not',
			description: 'It is no longer let go when the deposit isn’t paid in time.', ...order
		},
		{ op: 'settleShopOrder', path: '/shop-orders/{id}/sorted', page: '', action: 'sorted', summary: 'Say a late payment is sorted out', ...order },
		{
			op: 'bookShopRequest', path: '/shop-requests/{id}/book', page: '', action: 'accept', summary: 'Book a shop request',
			description: 'The dates and what is free are checked again.', ...request, answers: 'OnlineOrder',
			which: async (ctx: HookContext) => Number((await ctx.db.get<{ id: number }>(`SELECT max(id) AS id FROM ${O}`))!.id)
		},
		{
			op: 'refuseShopRequest', path: '/shop-requests/{id}/refuse', page: '', action: 'refuse', summary: 'Turn a shop request down',
			description: 'Nothing was booked. They aren’t told, so get in touch with them.', undoes: true, ...request
		},
		{
			op: 'putOnShop', path: '/shop-listing', page: '', action: 'list', summary: 'Put gear on the shop, or change its words', description: 'It shows the picture the gear has. A picture only for the shop is added on its page.',
			takes: { key, description: textBox('blurb', 4000, 'For customers. Left out: as it is now.') },
			async fill(ctx, _id, sent) {
				const now = await ctx.db.get<{ blurb: string; alt: string | null }>(
					'SELECT p.blurb, f.alt FROM p_storefront_products p LEFT JOIN p_storefront_photos f ON f.id = p.photo_id WHERE p.target = ?',
					String(sent.key)
				);
				return { blurb: now?.blurb ?? '', alt: now?.alt ?? null };
			}
		},
		{
			op: 'takeOffShop', path: '/shop-listing/remove', page: '', action: 'unlist', summary: 'Take gear off the shop',
			description: 'Its words and its picture for the shop go too.', takes: { key }, undoes: true
		},
		{
			op: 'addShopPerson', path: '/shop-people', page: '', action: 'person', summary: 'Add somebody to the shop’s About page',
			takes: { name: textBox('name', 120, '', true), role: textBox('role', 120), about: textBox('bio', 2000), kind: oneBox('kind', ['founder', 'staff']) },
			answers: 'ShopPerson', which: 'made'
		},
		{ op: 'removeShopPerson', path: '/shop-people/{id}/remove', page: '', action: 'unperson', id: 'id', idOf: 'The person.', summary: 'Take somebody off the About page', undoes: true },
		{
			op: 'addShopPlace', path: '/shop-places', page: '', action: 'place', summary: 'Add a place to the shop’s Locations page',
			takes: {
				name: textBox('name', 120), street: textBox('street', 120, '', true), city: textBox('city', 120, '', true),
				region: textBox('region', 120), postal: textBox('postal', 120), country: textBox('country', 2, 'Two letters, like US.'),
				phone: textBox('phone', 120), hours: textBox('hours', 1000), lat: degrees('lat', 90, 'With `lng`, for the map.'),
				lng: degrees('lng', 180, 'With `lat`.')
			},
			answers: 'ShopPlace', which: 'made'
		},
		{ op: 'removeShopPlace', path: '/shop-places/{id}/remove', page: '', action: 'unplace', id: 'id', idOf: 'The place.', summary: 'Take a place off the Locations page', undoes: true }
	]
};
