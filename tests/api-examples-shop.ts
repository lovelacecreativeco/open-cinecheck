// The examples of the addresses a visitor to somebody's own website uses (opencinecheck.com/docs/developers/shop-api): look, fill a cart, order,
// then sign in. Recorded with the rest by api-examples.ts, with a website key instead of a key of the staff's.
import type { Ask } from './api-examples-pages.ts';

type Json = Record<string, unknown>;
/** Asks one address as a page on the website does. `headers`: the tokens it keeps for the visitor. */
export type Visit = (op: string, x?: { id?: number; query?: string; body?: Json; headers?: Record<string, string>; title?: string }) => Promise<any>;
export interface ShopKnown {
	/** The website the key is for. */
	site: string;
	/** Somebody already on file, by their email address. */
	known: string;
	/** A day, so many days from now. */
	day(n: number): string;
	/** Sends what waits, and answers the newest email to that address. */
	mail(to: string): Promise<string>;
	/** A certificate's file, as base64. */
	pdf: string;
	/** Makes and sends a quote to that customer, and answers its id. */
	quote(): Promise<number>;
}

export async function recordShop(visit: Visit, k: ShopKnown): Promise<void> {
	await visit('getShopInfo');
	await visit('listShopProducts', { query: `kind=gear&limit=2&from=${k.day(6)}&to=${k.day(8)}`, title: 'With a website key' });
	// All gear is on the shop, and some has no day rate, so can't be ordered. By name: databases sort "C-stand" differently.
	const priced = (await visit('listShopProducts', { query: 'kind=gear&min_cents=1', title: 'Hidden' })).data as Array<{ key: string; name: string }>;
	const [first, second] = ['C-stand', 'Cinema camera body'].map((name) => priced.find((p) => p.name === name)!);
	const cart = { 'x-cart': (await visit('startShopCart', { body: { from: k.day(6), to: k.day(8), items: [{ key: first.key, qty: 1 }] } })).token as string };
	await visit('changeShopCart', { headers: cart, body: { items: [{ key: second.key, qty: 1 }] } });
	await visit('getShopCart', { headers: cart });
	const placed = await visit('checkOutShopCart', { headers: cart, body: { name: 'Rosa Lind', email: 'rosa@northlight.example', phone: '555-0177', company: 'Northlight', insurance: 'waiver', return_to: `${k.site}/order` } });
	await visit('getShopOrder', { headers: { 'x-order': placed.order_token } });
	// An address that is on file already is asked first.
	const theirs = { 'x-cart': (await visit('startShopCart', { title: 'Hidden', body: { from: k.day(12), to: k.day(13), items: [{ key: first.key, qty: 1 }] } })).token as string };
	await visit('checkOutShopCart', { title: 'For an address already on file', headers: theirs, body: { name: 'Ada Park', email: k.known, phone: '555-0142', insurance: 'waiver', return_to: `${k.site}/order` } });
	await visit('confirmShopOrder', { body: { code: /confirm=([a-f0-9]{48})/.exec(await k.mail(k.known))![1] } });

	await visit('askShopSignIn', { body: { email: k.known, return_to: `${k.site}/account` } });
	const me = { 'x-session': (await visit('startShopSession', { body: { code: /code=([a-f0-9]{48})/.exec(await k.mail(k.known))![1] } })).token as string };
	await visit('getShopMe', { headers: me });
	await visit('changeShopMe', { headers: me, body: { phone: '555-0143' } });
	await visit('changeShopEmail', { headers: me, body: { email: 'ada.park@example.org' } });
	const rentals = (await visit('listShopRentals', { headers: me })).data as Array<{ id: number; state: string; return_at: string; more_time: unknown }>;
	const longer = rentals.find((r) => r.more_time)!;
	await visit('askShopMoreTime', { id: longer.id, headers: me, body: { until: new Date(Date.parse(longer.return_at) + 86_400_000).toISOString(), why: 'The shoot runs a day over.' } });
	await visit('dropShopMoreTime', { id: longer.id, headers: me });
	const quote = await k.quote();
	await visit('listShopDocuments', { headers: me });
	await visit('acceptShopQuote', { id: quote, headers: me });
	await visit('addShopCertificate', { headers: me, body: { insurer: 'Coastal Mutual', policy: 'CM-20417', coverage: '1,000,000', expires: k.day(300), file_name: 'certificate.pdf', file_base64: k.pdf } });
	await visit('listShopCertificates', { headers: me });
	await visit('endShopSession', { headers: me });
}

/** What staff do about the shop, from a program: answer its orders and requests, and change what it shows. */
export async function recordShopStaff(visit: Visit, call: Ask, k: { day(n: number): string; model: number; mail(to: string): Promise<string>; approval(on: boolean): Promise<unknown>; email(on: boolean): Promise<unknown>; late(order: number): Promise<unknown>; missed(words: string): Promise<unknown> }): Promise<void> {
	const { key } = (await visit('listShopProducts', { title: 'Hidden', query: 'kind=gear&limit=1' })).data[0] as { key: string };
	const order = async (name: string, from: number, sure = false) => {
		const email = `${name.split(' ')[0].toLowerCase()}@example.${name === 'Ada Park' ? 'org' : 'com'}`;
		const cart = { 'x-cart': (await visit('startShopCart', { title: 'Hidden', body: { from: k.day(from), to: k.day(from + 1), items: [{ key, qty: 1 }] } })).token as string };
		await visit('checkOutShopCart', { title: 'Hidden', headers: cart, body: { name, email, phone: '555-0118', insurance: 'waiver', return_to: 'https://www.example.org/order' } });
		if (sure) await visit('confirmShopOrder', { title: 'Hidden', body: { code: /confirm=([a-f0-9]{48})/.exec(await k.mail(email))![1] } });
	};
	const newest = async () => ((await call('listShopOrders', { title: 'Hidden' })) as unknown as { data: Array<{ id: number }> }).data.at(-1)!.id;
	const first = ((await call('listShopOrders', { query: 'limit=2' })) as unknown as { data: Array<{ id: number }> }).data[0].id;
	await call('readShopOrder', { id: first });
	await call('keepShopOrder', { id: first });
	await k.late(first);
	await call('settleShopOrder', { id: first });
	await k.approval(true);
	await order('Tess Vale', 40, true);
	await call('acceptShopOrder', { id: await newest() });
	await order('Uma Birch', 42, true);
	await call('declineShopOrder', { id: await newest() });
	await k.approval(false);
	await k.email(false);
	await order('Ada Park', 44);
	await order('Tess Vale', 46);
	const asked = ((await call('listShopRequests')) as unknown as { data: Array<{ id: number }> }).data;
	await call('getShopRequest', { id: asked[0].id });
	await call('bookShopRequest', { id: asked[0].id });
	await call('refuseShopRequest', { id: asked[1].id });
	await k.email(true);
	await call('putOnShop', { body: { key: `m${k.model}`, description: 'Seven inches, bright enough for daylight.' } });
	await call('takeOffShop', { body: { key: `m${k.model}` } });
	const person = await call('addShopPerson', { body: { name: 'Sam Rivera', role: 'Rental manager', about: 'Ten years on set.', kind: 'founder' } });
	await call('listShopPeople');
	await k.missed('smoke machine');
	await call('listShopMissedSearches');
	await call('removeShopPerson', { id: person.id });
	const place = await call('addShopPlace', { body: { name: 'Harbor', street: '12 Pier Road', city: 'Long Beach', region: 'CA', postal: '90802', country: 'US', lat: 33.7701, lng: -118.1937 } });
	await call('listShopPlaces');
	await call('removeShopPlace', { id: place.id });
}
