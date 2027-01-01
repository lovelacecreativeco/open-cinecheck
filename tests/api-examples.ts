// Writes docs/api/rest.md: every address of the API with a real request and the real answer to it. The answers come out
// of the API itself, run here on a made-up rental house at a fixed time, so the page can't show what isn't so
// (tests/unit/api-examples.test.ts compares it, and UPDATE_DOCS=1 writes it again).
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../src/lib/server/db';
import { addItems, deleteRecord, kitByName, modelId } from '../src/lib/server/catalog';
import { addCode } from '../src/lib/server/item-codes';
import { convertModel, setStock } from '../src/lib/server/stock';
import { apiRequest, pluginDb, saveSettings, setEnabled, setPluginSource } from '../src/lib/server/plugins';
import { connectApp, makeAppCode } from '../src/lib/server/app-sign-in';
import { makeRentalSample } from '../src/lib/server/sample';
import { saveRole } from '../src/lib/server/roles';
import { setSetting } from '../src/lib/server/settings';
import { setZone } from '../src/lib/format';
import { makeItemCode } from '../src/lib/item-code';
import { coreFor } from '../src/lib/server/plugin-core';
import { advance } from '../src/plugins/workflows/engine';
import { letGo } from '../src/plugins/mailbox/store';
import { setPin } from '../src/plugins/time-tracking/shared';
import { makeKey, SCOPES } from '../src/plugins/api/keys';
import { openApi, ROUTES, SCHEMAS, type Route } from '../src/lib/operations/routes';
import { PLUGINS } from '../src/plugins/registry';
import { sendWaiting } from '../src/lib/server/email-queue';
import type { ApiRoute, ApiScope, OutgoingEmail, Plugin } from '../src/lib/plugin-api';
import { freshWhere, onPostgres } from './fresh-db';
import { mail, PretendMail } from './pretend-mail';
import { createServer } from 'node:http';
import { addCustomField } from '../src/lib/server/custom-fields.ts';
import { recordLater } from './api-examples-later.ts';
import { PAGE_PLUGINS, recordPages, type Ask } from './api-examples-pages.ts';
import { recordShop, recordShopStaff, type Visit } from './api-examples-shop.ts';
import { testpay } from './pretend-pay';

type Json = Record<string, unknown>;
export type Shape = {
	type?: string; format?: string; description?: string; nullable?: boolean; enum?: string[]; properties?: Record<string, Shape>;
	required?: string[]; items?: Shape; allOf?: Shape[]; $ref?: string; additionalProperties?: Shape; minimum?: number; maximum?: number;
	maxLength?: number; maxItems?: number
};

/** The moment everything on the page happens: nine in the morning on a Thursday, Los Angeles time. */
export const NOW = new Date('2026-12-10T17:00:00.000Z');
const ORIGIN = 'https://gear.example.org';
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
const form = (o: Record<string, string>) => Object.entries(o).reduce((f, [k, v]) => (f.set(k, v), f), new FormData());
/** A picture's first bytes: enough of a PNG to be taken as one, 640 wide and 480 high. */
const PNG = (() => {
	const b = Buffer.alloc(48);
	b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	b.writeUInt32BE(640, 16);
	b.writeUInt32BE(480, 20);
	return b.toString('base64');
})();

export type AnyRoute = Route & { plugin?: string };
/** Every address: the API's own, then each plugin's. */
export const everyRoute = (): AnyRoute[] => [...(ROUTES as readonly Route[]), ...PLUGINS.flatMap((p) => (p.apiRoutes ?? []).map((r: ApiRoute) => ({ ...r, plugin: p.name }) as unknown as AnyRoute))];

/** Every address asked by a person whose role allows nothing: the status each answers. */
export async function refusals(): Promise<Map<string, number>> {
	const s: Store = await openStore(await freshWhere('refusals'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	for (const p of PLUGINS) if ((p.apiRoutes ?? []).length || p.id === 'api') await setEnabled(p.id, true, null, s);
	await saveSettings('api', form({ apps: 'yes' }), null, s);
	const who = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Kit Moss', 'kit@example.org', 'x', 'staff', ${at(0)})`, s)).lastInsertRowid);
	const role = await saveRole({ name: 'Visitor', permissions: ['api.connect'] }, who, s);
	if (!role.ok) throw new Error(JSON.stringify(role));
	await run(sql`UPDATE staff SET role_id = ${role.id} WHERE id = ${who}`, s);
	const phone = async () => (await connectApp((await makeAppCode(who, new Date(), s)).code, 'Phone', new Date(), s))!;
	const out = new Map<string, number>(), asked = everyRoute().filter((r) => r.scope !== null && r.scope !== 'any');
	let app = await phone();
	for (const [i, r] of asked.entries()) {
		// One phone may ask only so often a minute.
		if (i && i % 100 === 0) app = await phone();
		out.set(
			r.op,
			(await apiRequest(
				{
					method: r.method, path: r.path.replace('{id}', '999').slice(1), query: new URLSearchParams(),
					headers: { authorization: `Bearer ${app.token}` }, body: r.method === 'GET' ? '' : '{}', network: 'refusals'
				},
				ORIGIN, s
			))!.status
		);
	}
	return out;
}

export interface Example { op: string; title?: string; id?: number; query?: string; body?: Json; headers?: Record<string, string>; status: number; json: unknown }

/** Runs every address once, in the order a day goes, and keeps what was asked and answered. */
export async function record(): Promise<Example[]> {
	const s: Store = await openStore(await freshWhere('examples'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	const staff = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam Rivera', 'sam@example.org', 'x', 'admin', ${at(0)})`, s)).lastInsertRowid);
	await setSetting('time_zone', 'America/Los_Angeles', s);
	// The program takes the setting up at its next request; the sample's nine in the morning is asked for before one.
	setZone('America/Los_Angeles');
	await setSetting('name', 'Example Rentals', s);
	const sample = await makeRentalSample(staff, NOW, s);
	for (const p of [
		'api', 'tags', 'audits', 'shift-notes', 'long-loans', 'group-email', 'incidents', 'portal', 'waitlist', 'time-tracking'
	]) if (!(await setEnabled(p, true, staff, s))) throw new Error(`${p} can’t be installed`);
	await saveSettings('api', form({ apps: 'yes' }), staff, s);
	await saveSettings('tags', form({ keys_confirm: 'yes' }), staff, s);

	const camera = await modelId('Cinema camera body', 'Cameras', s), light = await modelId('LED panel kit', 'Lighting', s);
	const cable = await modelId('XLR cable', 'Sound', s);
	await convertModel(cable, 'bulk', staff, s);
	await setStock(cable, null, 24, 0, staff, s);
	const kit = await kitByName('Interview light case', s);
	const inKit = await addItems(light, 2, [], kit, s), loose = await addItems(light, 3, ['LP-101', 'LP-102', 'LP-103'], null, s);
	const kitModel = Number((await get<{ k: number }>(sql`SELECT kit_model_id AS k FROM kits WHERE id = ${kit}`, s))!.k);
	// Lists go by code, and label codes are made at random: these stand in the order the gear was made.
	await run(sql`UPDATE items SET code = 'AA' || (1000 + id)`, s);
	await run(sql`UPDATE kits SET code = 'BB' || (1000 + id)`, s);
	const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
	const tag = (n: number) => `E28011700000020F0000A1${n.toString(16).toUpperCase().padStart(2, '0')}`;
	for (const [i, id] of [...inKit, ...loose].entries()) await addCode({ itemId: id }, tag(i + 1), 'rfid', staff, s);
	await deleteRecord('model', await modelId('Fog machine', 'Effects', s), staff, s);

	// Two keys of the same kind: one may ask only so often a minute, and this asks everything at once.
	const k = makeKey(), other = makeKey(), rest = Array.from({ length: 13 }, makeKey), extra = PLUGINS.flatMap((p) => p.apiScopes ?? []) as ApiScope[];
	for (const [i, x] of [k, other, ...rest].entries()) await run(
		sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${x.kid}, ${x.hash}, ${i ? `Key ${i + 1}` : 'Booking website'}, ${JSON.stringify([...SCOPES, ...extra].map((x) => x.key))}, ${at(0)})`,
		s
	);

	const out: Example[] = [], routes = everyRoute(), after: Array<() => Promise<void>> = [];
	let token = k.key;
	const call = async (op: string, x: { id?: number; query?: string; body?: Json; title?: string } = {}) => {
		const r = routes.find((y) => y.op === op);
		if (!r) throw new Error(`No address is called ${op}.`);
		const a = (await apiRequest(
			{
				method: r.method, path: r.path.replace('{id}', String(x.id ?? '')).slice(1), query: new URLSearchParams(x.query ?? ''),
				headers: r.scope === null ? {} : { authorization: `Bearer ${token}` }, body: x.body ? JSON.stringify(x.body) : '',
				network: 'examples'
			},
			ORIGIN, s
		))!;
		if (a.status >= 400 && (!x.title || x.title === 'Hidden')) throw new Error(`${op} was refused: ${JSON.stringify(a.json)}`);
		if (x.title !== 'Hidden') out.push({ op, ...x, status: a.status, json: JSON.parse(JSON.stringify(a.json)) });
		return a.json as Json & { id: number };
	};

	await call('about');
	await call('openapi');
	const signIn = (await makeAppCode(staff, NOW, s)).code;
	const app = (await call('connect', { body: { code: signIn, device: 'Sam’s phone' } })) as unknown as { token: string };
	token = app.token;
	await call('getHome');
	await call('listHomeWidgets');
	await call('getHomeWidget', { query: 'key=core.pickups&choice=week&size=half' });
	await call('arrangeHome', { body: { do: 'add', key: 'core.gear', size: 'half' } });
	await call('signOut');
	token = k.key;
	await call('getMe');

	await call('listCategories', { query: 'limit=2' });
	await call('updateItem', { id: loose[0], body: { location: 'Shelf A3' } });
	const places = (await call('listLocations')) as unknown as { data: Array<{ id: number }> };
	await call('updateLocation', { id: places.data[0].id, body: { place: 1 } });
	const drill = await call('addModel', { body: { name: 'Cordless drill', category: 'Tools', count: 2 } });
	await call('updateModel', { id: drill.id, body: { description: 'Two batteries and a charger in the case.' } });
	const drills = (await call('addItems', { id: drill.id, body: { serials: ['CD-7781'] } })) as unknown as { item_ids: number[] };
	const tape = await call('addModel', { title: 'Counted, without labels of their own', body: { name: 'Gaffer tape', category: 'Tools', tracking: 'bulk', count: 10 } });
	await call('setStock', { id: tape.id, body: { on_hand: 24 } });
	await call('updateModel', { id: tape.id, title: 'Where counted stock is kept', body: { location: 'Shelf A3' } });
	const box = await call('addKit', { body: { name: 'Tool box 1' } });
	await call('updateKit', { id: box.id, body: { status: 'maintenance' } });
	// Out of the way of the lists after this.
	await run(sql`DELETE FROM label_queue WHERE item_id IN (SELECT id FROM items WHERE model_id = ${drill.id}) OR kit_id = ${box.id}`, s);
	void drills;
	await call('listModels', { query: 'q=panel' });
	await call('getModel', { id: camera });
	await call('getModelDetails', { id: camera });
	await call('listModelPictures', { id: camera });
	const added = (await call('addModelPicture', {
		id: camera, body: { picture: PNG, shows: 'The camera from the side, with its top handle', from: 'https://example.com/camera' }
	})) as unknown as { pictures: { id: number }[] };
	const second = added.pictures.at(-1)!.id;
	await call('setMainModelPicture', { id: camera, body: { main: second } });
	await call('removeModelPicture', { id: camera, query: `picture=${second}` });
	await call('setPictureSites', { body: { sites: ['example.com'] } });
	await call('getPictureSites');
	const asked = (await call('addPictureLink', { body: { url: 'https://images.example.com/camera-side.jpg', model_id: camera } })) as unknown as { link: number };
	await call('listPictureLinks', { query: 'limit=5' });
	await run(sql`UPDATE picture_links SET state = 'failed', why = 'The picture is over 3 MB.' WHERE id = ${asked.link}`, s);
	await call('retryPictureLink', { id: asked.link });
	await call('forgetPictureLink', { id: asked.link });
	await call('listItems', { query: 'q=LP-10&limit=2' });
	await call('getItem', { id: loose[0] });
	await call('getItemDetails', { id: loose[0] });
	await call('addItemCode', { id: loose[0], body: { code: '04:A2:3B:1C:5D:80:01', kind: 'nfc' } });
	await call('removeItemCode', { id: loose[0], query: 'code=04A23B1C5D8001' });
	await call('lookup', { query: `code=${await code(loose[0])}` });
	await call('listKits');
	await call('setKitContents', {
		id: kitModel,
		body: { contents: ((await call('getKitContents', { id: kitModel })) as unknown as { usual: Array<{ model_id: number; qty: number }> }).usual.map((x) => ({ model_id: x.model_id, qty: x.qty })) }
	});
	await call('getKit', { id: kit });
	// A kind of kit, and a model, typed in twice: looked at, then made one.
	const twice = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Interview kits', ${at(0)})`, s)).lastInsertRowid);
	await call('previewKitModelCombine', { id: kitModel, query: `with=${twice}` });
	await call('combineKitModels', { id: kitModel, body: { with: twice } });
	const typed = Number((await run(sql`INSERT INTO models (name, created_at) VALUES ('Cine camera, black', ${at(0)})`, s)).lastInsertRowid);
	const under = Number((await run(sql`INSERT INTO items (model_id, code, serial, created_at) VALUES (${typed}, 'CAM777', '', ${at(0)})`, s)).lastInsertRowid);
	await call('moveItems', { id: camera, body: { item_ids: [under] } });
	const old = Number((await run(sql`INSERT INTO kits (code, name, kit_model_id, created_at) VALUES ('KIT777', 'Interview kit, old', ${kitModel}, ${at(0)})`, s)).lastInsertRowid);
	await call('breakUpKit', { id: old });
	// A label came off: on the print list, then printed on a printer of their own.
	await run(sql`DELETE FROM label_queue`, s);
	await call('queueLabels', { body: { item_ids: [under] } });
	await call('makeBlankLabels', { body: { count: 2 } });
	await run(sql`UPDATE label_queue SET added_at = ${at(0)}`, s);
	await call('listLabelQueue');
	await call('labelsPrinted', { body: { codes: ['CAM777'] } });
	await call('dropLabel', { query: `item_id=${under}` });
	// What labels can look like, one of their own, and printing with it.
	await call('getLabelChoices');
	const design = (await call('addLabelDesign', { body: { name: 'Big code', kind: 'item', look: 'large', shows: ['name', 'serial'], is_default: true } })) as unknown as { id: number };
	await call('changeLabelDesign', { id: design.id, body: { name: 'Big code, for cables' } });
	await call('listLabelDesigns');
	await call('printLabels', { body: { item_ids: [under], kit_ids: [kit], format: 'sheet30', skip: 2, try: true } });
	await call('getItemLabel', { id: under });
	await call('getKitLabel', { id: kit, query: 'format=roll2x1&design=look:case' });
	await call('deleteLabelDesign', { id: design.id });
	await call('previewModelCombine', { id: camera, query: `with=${typed}` });
	await call('combineModels', { id: camera, body: { with: typed } });
	token = token === k.key ? other.key : token;
	const monitor = Number((await run(sql`INSERT INTO models (name, created_at) VALUES ('Field monitor', ${at(0)})`, s)).lastInsertRowid);
	const worn = Number((await run(sql`INSERT INTO items (model_id, code, serial, created_at) VALUES (${monitor}, 'OLD777', 'SN-1107', ${at(0)})`, s)).lastInsertRowid);
	const spare = (await call('replaceItem', { id: worn, body: { why: 'retired', serial: 'SN-2041' } })) as unknown as { id: number };
	await call('putInKit', { id: kit, body: { item_id: spare.id } });
	await call('takeOutOfKit', { id: kit, query: `item_id=${spare.id}` });
	await call('addKitCode', { id: kit, body: { code: '0123456789012' } });
	await call('removeKitCode', { id: kit, query: 'code=0123456789012' });
	await call('listKitModels');
	const kitPicture = (await call('addKitModelPicture', { id: kitModel, body: { picture: PNG, shows: 'The case, open' } })) as unknown as { pictures: { id: number }[] };
	await call('listKitModelPictures', { id: kitModel });
	await call('setMainKitModelPicture', { id: kitModel, body: { main: kitPicture.pictures[0].id } });
	await call('removeKitModelPicture', { id: kitModel, query: `picture=${kitPicture.pictures[0].id}` });
	await call('availabilityByDay', { query: `model_id=${camera}&days=3` });
	await call('availability', { query: `model_id=${light}&from=2026-12-10T17:00:00Z&to=2026-12-12T17:00:00Z` });
	await call('listShopProducts', { query: 'limit=1&from=2026-12-14&to=2026-12-16' });

	const ada = await call('createBorrower', { body: { name: 'Ada Park', email: 'ada@example.org', group: 'Documentary 2' } });
	await call('updateBorrower', { id: ada.id, body: { phone: '555-0142' } });
	await call('getBorrower', { id: ada.id });
	await call('getBookingSteps', { id: ada.id });
	await call('listBorrowers', { query: 'q=ada' });
	const leaving = await call('createBorrower', { body: { name: 'Lee Moss', email: 'lee@example.org' } });
	await call('removeBorrowerDetails', { id: leaving.id });

	const booking = (await call('createBooking', {
		body: { borrower_id: ada.id, pickup_at: at(0), return_at: at(48), note: 'Interview on Friday', lines: [{ model_id: light, qty: 2 }, { model_id: cable, qty: 6 }] }
	})) as unknown as { id: number; lines: { id: number; model_id: number }[] };
	const line = booking.lines.find((l) => l.model_id === cable)!.id;
	await call('updateBooking', { id: booking.id, body: { return_at: at(72) } });
	await call('setBookingLine', { id: booking.id, body: { model_id: camera, qty: 1 } });
	await call('setAside', { id: booking.id, body: { code: await code(loose[1]) } });
	await call('setAside', { id: booking.id, title: 'Counted stock, by number', body: { line_id: line, qty: 2 } });
	const asideLight = (await call('getBookingGear', { id: booking.id, title: 'With gear set aside' }) as unknown as {
		waiting: Array<{ waiting_id: number; line_id: number | null }>
	}).waiting.find((w) => !w.line_id)!;
	await call('putBack', { id: booking.id, body: { waiting_id: asideLight.waiting_id } });
	await call('handOver', { id: booking.id });
	await call('checkOut', { id: booking.id, body: { code: await code(loose[1]) } });
	await call('checkOut', { id: booking.id, title: 'Refused, because it is out already', body: { code: await code(loose[1]) } });
	await call('countOut', { id: booking.id, body: { line_id: line, qty: 4 } });
	await call('getBooking', { id: booking.id });
	await call('listBookings', { query: `status=out&borrower_id=${ada.id}` });
	await call('getBookingGear', { id: booking.id });
	await call('getBookingList', { id: booking.id, query: 'kind=pull' });
	await call('getToday');
	await call('listOut', { query: 'overdue=yes' });
	await call('listOut', { title: 'What one person has', query: `borrower_id=${ada.id}` });
	await call('setDroppedOff', { id: booking.id, body: { on: true } });
	await call('setDroppedOff', { title: 'It wasn’t all there', id: booking.id, body: { on: false } });
	await call('checkIn', { body: { code: await code(loose[1]) } });
	await call('checkIn', { title: 'Refused, because no label has that code', body: { code: 'NOT-A-LABEL' } });
	await call('countIn', { id: booking.id, body: { line_id: line, back: 5, missing: 1, note: 'One left on set' } });
	const later = await book(call, { borrower_id: ada.id, pickup_at: at(120), return_at: at(144), lines: [{ model_id: camera, qty: 1 }] });
	await call('cancelBooking', { id: later });
	await call('reopenBooking', { id: later });
	await pluginDb().run(`UPDATE bookings SET status = 'cancelled' WHERE id = ?`, later);

	// A whole case read at once, out and back, and a stock count.
	const caseOut = await book(call, { borrower_id: ada.id, pickup_at: at(0), return_at: at(48), lines: [{ kit_model_id: kitModel, qty: 1 }, { model_id: light, qty: 1 }] });
	const readOut = await call('createTagRead', { body: { way: 'out', booking_id: caseOut, tags: [tag(1), tag(2), tag(5)], reader: 'Handheld 2' } });
	await call('listTagReads');
	await call('getTagRead', { id: readOut.id });
	await call('checkOutTagRead', { id: readOut.id, body: { codes: ((await readyCodes(out)) ?? []) } });
	const readIn = await again(call, { way: 'in', booking_id: caseOut, tags: [tag(1), tag(2), tag(5)] });
	await call('checkInTagRead', { id: readIn });
	const audit = Number((await pluginDb().run(`INSERT INTO p_audits_runs (scope, scope_id, scope_name, created_at) VALUES ('kit', ?, 'Kit: Interview light case', ?)`, kit, at(0))).lastInsertRowid);
	const counted = await again(call, { way: 'audit', audit_id: audit, tags: [tag(1), tag(2)] });
	await call('recordTagRead', { id: counted });

	// Two customers ask to keep their gear longer: yes to one, no to the other.
	const longer = await book(call, { borrower_id: ada.id, pickup_at: at(400), return_at: at(424), lines: [{ model_id: light, qty: 1 }] });
	const askMore = async (hours: number) =>
		Number((await pluginDb().run(
			`INSERT INTO p_portal_asks (booking_id, was_return, wanted_at, note, created_at) VALUES (?, ?, ?, 'The shoot runs over', ?)`, longer,
			at(424), at(hours), at(0)
		)).lastInsertRowid);
	const firstAsk = await askMore(448);
	const number = await setPin({ db: pluginDb(s), core: coreFor(staff, s), now: NOW }, staff, '2580');
	await call('clockInOut', { body: { number, pin: '2580' } });
	await call('clockInOut', { body: { number, pin: '4071' }, title: 'Not their PIN' });
	await call('listShifts', { query: `from=${at(-240)}` });
	const wants = { borrower_id: 1, model_id: camera, qty: 1, from: at(700), to: at(724) };
	const waits = (await call('joinWaitlist', { body: wants })) as { id: number };
	await call('listWaitlist', { query: 'status=open' });
	await call('bookWaitlistEntry', { id: waits.id });
	await call('bookWaitlistEntry', { id: waits.id, title: 'Booked already' });
	await call('leaveWaitlist', { id: ((await call('joinWaitlist', { body: { ...wants, qty: 2 }, title: 'Somebody else' })) as { id: number }).id });
	await call('listMoreTime');
	await call('giveMoreTime', { id: firstAsk });
	await call('giveMoreTime', { id: firstAsk, title: 'Answered already' });
	await call('refuseMoreTime', { id: await askMore(472), body: { answer: 'Somebody else needs it that day.' } });

	// A piece that was lost: who pays for it, a part of it, and what became of the rest.
	const gonePiece = Number((await pluginDb().run(
		`INSERT INTO p_incidents_incidents (kind, status, item_id, borrower_id, summary, reported_at) SELECT 'loss', 'open', i.id, b.id, 'Left on location', ? FROM items i, borrowers b ORDER BY i.id, b.id LIMIT 1`,
		at(0)
	)).lastInsertRowid);
	const payer = Number((await pluginDb().get<{ id: number }>('SELECT min(id) AS id FROM borrowers'))!.id);
	const owes = await call('oweForIncident', { id: gonePiece, body: { borrower_id: payer, amount_cents: 32000, due_on: '2027-02-01', note: 'One clip-on light' } });
	await call('payOwed', { id: owes.id, body: { cents: 12000, how: 'card' } });
	await call('payOwed', { id: owes.id, title: 'More than is left', body: { cents: 90000 } });
	await call('settleOwed', { id: owes.id, body: { how: 'turned_up' } });
	await call('reopenOwed', { id: owes.id });
	await call('giveBackOwed', { id: owes.id, body: { cents: 12000, how: 'card', why: 'turned_up' } });
	await call('listOwed', { query: 'status=settled' });

	// A monitor a teacher keeps: no end date, asked after now and then.
	const kept = await call('createBooking', {
		title: 'With no end date',
		body: { borrower_id: ada.id, pickup_at: at(0), no_end: true, note: 'For the edit suite', lines: [{ model_id: monitor, qty: 1 }] }
	});
	await call('checkOut', { id: kept.id, title: 'The one she keeps', body: { code: await code(spare.id) } });
	await call('listLongLoans');
	await call('seenLongLoan', { id: kept.id });
	await call('askLongLoan', { id: kept.id, title: 'Refused, because its email is off' });

	const left = await call('addShiftNote', { body: { text: 'Ada is bringing a check for #' + later + '.', until: 'done', booking_id: later } });
	await call('listShiftNotes');
	await call('finishShiftNote', { id: left.id });
	const seen = await call('addShiftNote', { title: 'One that goes away by itself', body: { text: 'The loading door sticks. Push it from the left.', until: 'tomorrow' } });
	// Read by a person: signed in from an app again, which is an example already.
	token = ((await call('connect', { body: { code: (await makeAppCode(staff, NOW, s)).code, device: 'Sam’s phone' } })) as unknown as { token: string }).token;
	out.pop();
	await call('readShiftNote', { id: seen.id });
	token = k.key;
	await call('readShiftNote', { id: seen.id, title: 'Refused, because a key is nobody' });

	await call('listInvoices', { query: 'limit=1' });
	await call('getInvoice', { id: sample.invoice! });
	await call('listDeleted');
	// One email that couldn't go: sent again, then stopped.
	const gone = Number((await run(
		sql`INSERT INTO email_log (at, kind, via, to_email, subject, status, error, tries) VALUES (${at(0)}, 'reminders_due_soon', 'smtp', 'ada@example.org', 'Due back soon', 'failed', 'Nothing answered at that SMTP server and port.', 9)`,
		s
	)).lastInsertRowid);
	await run(sql`INSERT INTO email_outbox (log_id, body, until_at, created_at) VALUES (${gone}, 'Hi Ada', ${at(72)}, ${at(0)})`, s);
	await call('sendEmailAgain', { id: gone });
	await call('stopEmail', { id: gone });
	await call('listEmails', { query: 'limit=1' });
	await call('listStaff');
	await call('listActivity', { query: 'entity=booking&entity_id=' + sample.booking });
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp'), ('email_from', 'Example Rentals <gear@example.org>'), ('smtp_host', 'mail.example.org')`, s);
	const group = await call('draftGroupEmail', { body: { list: 'recent', subject: 'Closed on Friday', message: 'Hi {name}, we are closed this Friday.' } });
	await call('sendGroupEmail', { id: group.id });
	await call('stopGroupEmail', { id: group.id });
	await call('listGroupEmails');
	await call('listAutoEmails');
	await call('changeAutoEmail', { body: { id: 'core.booking_made', on: true } });
	await call('changeAutoEmail', { body: { id: 'long-loans.still', on: true } });
	out.pop();
	await call('askLongLoan', { id: kept.id });
	await call('getSetup', { query: 'plugin=hours' });
	await call('getSetupQuestions');
	const idea = await call('suggestSetup', { body: { summary: 'You are closed on Sundays, so bookings should not start then.', changes: [{ kind: 'install', plugin: 'hours' }] } });
	await call('getSetupSuggestion', { id: idea.id });

	// From here on a signature is asked for at check-out, so a scan waits.
	if (!(await setEnabled('checkout-agreement', true, staff, s))) throw new Error('checkout-agreement can’t be installed');
	const signed = await book(call, { borrower_id: ada.id, pickup_at: at(0), return_at: at(48), lines: [{ model_id: light, qty: 1 }] });
	await call('checkOut', { id: signed, title: 'Waiting for a signature (the Checkout agreement plugin is installed)', body: { code: await code(loose[2]) } });

	await call('getCheckoutAgreementToSignPdf', { id: signed });
	await call('linkToSignCheckoutAgreement', { id: signed });
	await run(
		sql`INSERT INTO p_checkout_agreement_signatures (booking_id, version, lines_print, lines, return_at, name, drawing, no_draw, ticks, signed_at, staff_id) SELECT ${signed}, max(version), '', '[]', ${at(48)}, 'Ada Park', NULL, 1, 0, ${at(0)}, ${staff} FROM p_checkout_agreement_texts`,
		s
	);
	await call('getCheckoutAgreementPdf', { id: signed });

	// The addresses made from plugins' own pages: their plugins' rules start here, after everything above.
	for (const p of PAGE_PLUGINS) if (!(await setEnabled(p, true, staff, s))) throw new Error(`${p} can’t be installed`);
	const db = pluginDb(s), made = async (q: string, ...v: unknown[]) => Number((await db.run(q, ...v)).lastInsertRowid);
	// Its first week closes on Sundays and at night: here the doors are open whenever an example needs them.
	await db.run('DELETE FROM p_hours_week');
	for (let d = 1; d <= 7; d++) await db.run("INSERT INTO p_hours_week (weekday, opens, closes) VALUES (?, '00:00', '23:59')", d);
	const person = async (work: () => Promise<unknown>) => {
		const was = token;
		token = ((await call('connect', { body: { code: (await makeAppCode(staff, NOW, s)).code, device: 'Sam’s phone' } })) as unknown as { token: string }).token;
		out.pop();
		await work();
		token = was;
	};
	token = rest[0].key;
	await recordPages(call as Ask, {
		at, day: (h) => at(h).slice(0, 10), closed: at(24 * 60).slice(0, 10), borrower: ada.id, staff, item: loose[0], other: loose[1], kit, model: light, kitModel,
		service: await made("INSERT INTO p_projects_services (name, unit, rate_cents, created_at) VALUES ('Lighting technician', 'day', 45000, ?)", at(0)),
		production: await made(
			"INSERT INTO p_productions_items (title, borrower_id, starts_on, ends_on, created_at) VALUES ('Harbor lights', ?, ?, ?, ?)", ada.id,
			at(240).slice(0, 10), at(288).slice(0, 10), at(0)
		),
		book: async (from, to) => await book(call, { borrower_id: ada.id, pickup_at: at(from), return_at: at(to), lines: [{ model_id: light, qty: 1 }] }),
		sql: made,
		goOn: async (id) => { await advance({ db, core: coreFor(null, s), now: NOW, zone: 'America/Los_Angeles', staffId: null, settings: {} }, id, { clock: () => NOW }); },
		start: async (flow) => { const r = await (call as Ask)('startWorkflow', { id: flow }); out.pop(); return r.id; },
		async mailbox() {
			process.env.SECRET_KEY ||= 'examples-secret-key-0123456789';
			const mails = await new PretendMail().start(), who = mails.add('sam@example.org', 'app password'), servers = { imap: `127.0.0.1:${mails.imapPort}`, smtp: `127.0.0.1:${mails.smtpPort}` };
			mails.put(
				who, 'INBOX',
				mail({
					from: 'Rosa Lind <rosa@northlight.example>', to: 'sam@example.org', subject: 'Two weeks in the spring',
					text: 'Hi Sam,\n\nAre two cameras free from March 8 to March 21?\n\nRosa', id: 'spring@northlight.example',
					at: new Date(NOW.getTime() - 3_600_000)
				}),
				{ at: new Date(NOW.getTime() - 3_600_000) }
			);
			after.push(async () => { await letGo(); await mails.stop(); });
			const settings = { every: 2, own_servers: `${servers.imap} plain\n${servers.smtp} plain` };
			await db.run('UPDATE plugin_state SET settings = ? WHERE id = ?', JSON.stringify(settings), 'mailbox');
			const f = form({ address: 'sam@example.org', password: 'app password', name: 'Sam Rivera', login: '', ...servers });
			const r = (await PLUGINS.find((p) => p.id === 'mailbox')!.pages!.settings.actions!.connect({
				db, core: coreFor(staff, s), settings, now: NOW, zone: 'America/Los_Angeles', staffId: staff, staffRole: 'admin', terms: {},
				can: () => true, url: new URL('http://x/p/mailbox/settings'), form: f
			} as never)) as { ok?: boolean; message?: string };
			if (r.ok === false) throw new Error(`The pretend mailbox: ${r.message}`);
			return Number((await db.get<{ id: number }>('SELECT id FROM p_mailbox_boxes'))!.id);
		},
		next: () => { token = rest[rest.findIndex((x) => x.key === token) + 1].key; },
		person
	});

	// The website: a key of its own, a pretend way to pay and to send email, and what a visitor's page asks.
	const letters: OutgoingEmail[] = [], site = 'https://www.example.org';
	const mailer: Plugin = {
		id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [],
		email: { label: 'Test', ready: () => null, async send(_c, m) { letters.push(m); return { ok: true }; } }
	};
	setPluginSource(() => [...PLUGINS, testpay, mailer]);
	for (const p of ['testpay', 'mailer']) await setEnabled(p, true, staff, s);
	process.env.ORIGIN = ORIGIN;
	await setSetting('email_via', 'plugin:mailer', s);
	await setSetting('email_from', 'Example Rentals <desk@example.org>', s);
	await db.run("UPDATE plugin_state SET settings = ? WHERE id = 'portal'", JSON.stringify({ more_time: true }));
	const key = ((await PLUGINS.find((p) => p.id === 'api')!.pages!.websites.actions!.sitemake({
		db, core: coreFor(staff, s), settings: {}, now: NOW, zone: 'America/Los_Angeles', staffId: staff,
		form: form({ name: 'Our website', origins: site })
	} as never)) as { reveal: { value: string } }).reveal.value;
	const visit: Visit = async (op, x = {}) => {
		const r = routes.find((y) => y.op === op)!;
		const a = (await apiRequest(
			{
				method: r.method, path: r.path.replace('{id}', String(x.id ?? '')).slice(1), query: new URLSearchParams(x.query ?? ''),
				headers: { authorization: `Bearer ${key}`, origin: site, ...x.headers }, body: x.body ? JSON.stringify(x.body) : '',
				network: 'visitor'
			},
			ORIGIN, s
		))!;
		if (a.status >= 400) throw new Error(`${op} was refused: ${JSON.stringify(a.json)}`);
		if (x.title !== 'Hidden') out.push({ op, ...x, status: a.status, json: JSON.parse(JSON.stringify(a.json)) });
		return a.json;
	};
	const letterTo = async (to: string): Promise<string> => {
		for (let i = 0; i < 40; i++) {
			await sendWaiting(s, NOW);
			const m = letters.findLast((y) => y.to === to && /(code|confirm)=/.test(y.text));
			if (m) return letters.splice(letters.indexOf(m), 1)[0].text;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`No email to ${to}.`);
	};
	await recordShop(visit, {
		site, known: 'ada@example.org', day: (n) => at(n * 24).slice(0, 10), pdf: Buffer.from('%PDF-1.7\n%made up\n').toString('base64'),
		mail: letterTo,
		async quote() {
			const q = await call('createQuote', { body: { borrower_id: ada.id, pickup_at: at(600), return_at: at(648), valid_until: at(500).slice(0, 10) } });
			await call('addQuoteLine', { id: q.id, body: { model_id: light, qty: 2, days: 2 } });
			await call('sendQuote', { id: q.id });
			out.splice(-3);
			return q.id;
		}
	});
	await recordShopStaff(visit, call as Ask, {
		day: (n) => at(n * 24).slice(0, 10), model: monitor, mail: letterTo,
		approval: (on) => db.run("UPDATE plugin_state SET settings = ? WHERE id = 'storefront'", JSON.stringify(on ? { approval: true } : {})),
		email: (on) => setSetting('email_via', on ? 'plugin:mailer' : 'off', s),
		late: (id) => db.run("UPDATE p_storefront_orders SET status = 'paid_late' WHERE id = ?", id),
		missed: (words) => db.run("INSERT INTO p_storefront_missed (words, day, looked, last_at) VALUES (?, '2026-12-09', 4, '2026-12-09T17:00:00.000Z')", words)
	});
	// The newer addresses, last: what they change is in nobody else's example. The AI model is a stand-in on this computer.
	let says: unknown = {};
	const model = createServer((_q, a) => a.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(says) } }] })));
	await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
	after.push(async () => void model.close());
	const settings = (plugin: string, v: Record<string, unknown>) => db.run('UPDATE plugin_state SET settings = ? WHERE id = ?', JSON.stringify(v), plugin);
	await settings('assistant', { endpoint: `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`, model: 'made-up' });
	await recordLater(call as Ask, {
		at, day: (h) => at(h).slice(0, 10), borrower: ada.id, staff, model: light, kitModel, item: loose[0], sql: made, settings, person,
		field: async (entity, label) => {
			const r = await addCustomField({ entity, label, type: 'text', choices: '', hint: '', listColumn: false }, staff, s);
			if (!r.ok) throw new Error(label);
		}, model_says: (v) => { says = v; },
		book: async (from, to, qty = 1) => await book(call, { borrower_id: ada.id, pickup_at: at(from), return_at: at(to), lines: [{ model_id: light, qty }] }),
		next: () => { token = rest[rest.findIndex((x) => x.key === token) + 1].key; }
	});
	setPluginSource(() => PLUGINS);

	for (const f of after) await f();

	// What is different on every run: secrets and label codes, made at random, and the database's own clock.
	const labels = await all<{ code: string }>(sql`SELECT code FROM (SELECT 1 AS n, id, code FROM items UNION ALL SELECT 2, id, code FROM kits UNION ALL SELECT 3, id, code FROM models WHERE code IS NOT NULL
		UNION ALL SELECT 4, ROW_NUMBER() OVER (ORDER BY ${sql.ref(onPostgres() ? 'ctid' : 'rowid')}), code FROM label_blanks) x ORDER BY n, id`, s);
	const same = new Map(labels.map((l, i) => [l.code, makeItemCode([7, 41 + i * 3, 11 + i * 7, 5 + i * 5, 19 + i])]));
	const plain = (t: string) =>
		t.replace(/(\/checkout-agreement\/sign\/)[\w-]{32}/g, '$1…').replace(
			/<[\w-]{24}@example\.org>/g, '<4f0kXc2Yq…@example.org>'
		).replace(/\bwf_[\w-]{32}/g, 'wf_…').replace(/\bP-26-\d{4}\b/g, 'P-26-4821').replaceAll(app.token, 'cca_…').replaceAll(key, 'ccs_…').replace(/\b[a-f0-9]{48}\b/g, '4f0c91…').replaceAll(signIn, '7KQMR-2XWPA').replace(/^iVBOR.*/, 'iVBORw0KGgoAAAANSUhEUg…').replace(/^JVBERi0.*/, 'JVBERi0xLjcKJeLjz9MK…').replace(
			/\b[2-9A-Z]{6}\b/g, (c) => same.get(c) ?? c
		);
	const dull = (v: unknown, key = ''): unknown => {
		if (typeof v === 'string') return key === 'updated_at' || key === 'deleted_at' ? at(0) : plain(v);
		if (Array.isArray(v)) return v.map((x) => dull(x));
		return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, dull(x, n)])) : v;
	};
	return out.map((x) =>
		({
			...x, query: x.query && plain(x.query),
			headers: x.headers && Object.fromEntries(Object.entries(x.headers).map(([n, v]) => [n, plain(v)])),
			body: dull(x.body) as Json | undefined, json: dull(x.json)
		}));

	/** A booking or read the page doesn't show again: made as an address makes it, and taken off the list. */
	async function book(ask: typeof call, body: Json) {
		const made = await ask('createBooking', { body });
		out.pop();
		if (!made.id) throw new Error(JSON.stringify(made));
		return made.id;
	}
	async function again(ask: typeof call, body: Json) {
		const made = await ask('createTagRead', { body });
		out.pop();
		if (!made.id) throw new Error(JSON.stringify(made));
		return made.id;
	}
	async function readyCodes(all: Example[]) {
		return ((all.at(-1)!.json as { ready: { code: string }[] }).ready ?? []).map((r) => r.code);
	}
}

/** The page's parts: a heading, what it is about, and the start of the addresses in it. The first that fits takes one. */
const PARTS: Array<[string, string, RegExp]> = [
	['Starting and signing in', 'What an app or a program asks first.', /^\/($|openapi|connect|sign-out|me$)/],
	['Your own Home', 'For an app a person signed in to: their own Home, its widgets and arranging it. An API key has none.', /^\/home/],
	['Flags and service', 'Added by the Maintenance flags plugin: what needs a look, and what was serviced.', /\/flag(\/clear)?$|^\/(gear-flags|services|service-intervals)/],
	['Your own fields and details', 'What is kept on a record beyond the basics: your own fields, and those plugins add.', /\/details$|^\/detail-fields/],
	['Whole spreadsheets', 'The app’s spreadsheets, as a CSV or an Excel file.', /^\/sheets/],
	['Short of gear', 'Reserved bookings that can’t be filled any more, because something broke, was lost or came back late.', /^\/shortages|\/short(-without)?$/],
	['Label stocks', 'Added by the Label stocks plugin: the sheets and rolls you buy, by their numbers.', /^\/label-stocks/],
	['Labels', 'Printing them as a PDF, and the designs they print with.', /^\/(label-(designs|formats)|labels)(\/|$)|\/label$/],
	['The catalog', 'Models, items, kits and how many are free.', /^\/(?!.*\/pictures$)(lookup|models|categories|locations|items|kits|kit-models|availability)/],
	['Labels to print', 'The print list, for a program that drives a label printer.', /^\/label-queue/],
	['Pictures of gear', 'A model’s and a kit model’s, by the same rules, and those asked for by a link.', /\/pictures$|^\/picture-(links|sites)/],
	['A visitor signs in', 'Added by the Customer portal plugin, for your own website: a customer signs in and looks after their rentals.', /^\/shop\/(sign-in|session|me)/],
	['The shop’s orders and pages', 'Added by the Storefront plugin, for staff: the orders and requests that came in, and what the shop shows.', /^\/shop-/],
	['The shop', 'Added by the Storefront plugin: what is on it, and for your own website a cart and an order.', /^\/shop/],
	['Checking out and in', 'By the code on a label, or by number for counted stock.', /check-out$|check-in$|count-out$|count-in$/],
	['Packages', 'Added by the Packages plugin: gear that goes out together, put on a booking in one go.', /^\/packages|\/packages(\/remove)?$/],
	['Tasks', 'Added by the Tasks plugin: what the staff have to do, by when, and about which record.', /^\/tasks/],
	['Keywords', 'Added by the Keywords plugin: your own words, on any record.', /^\/keyword/],
	['Asking the AI model', 'Added by the AI booking helper plugin. What you send goes to the model you connected, and nothing is decided by it.', /^\/ai\//],
	['Projects and deliveries', 'Added by the Projects and jobs plugin.', /^\/(projects|project-services|deliveries)|\/deliveries$/],
	['Bookings', 'And the day at the counter.', /^\/(today|bookings|out)/],
	['Borrowers', 'Who gear goes out to.', /^\/borrowers/],
	['Holds and strikes', 'Added by the Holds, strikes and no-shows plugin: who can’t book, and until when.', /^\/(holds|strikes)/],
	['Handoffs', 'Added by the Equipment handoff plugin: a booking, or some of it, passed straight to somebody else.', /^\/handoffs/],
	['Certifications', 'Added by the Training and certifications plugin: who may take the gear that needs one.', /^\/certification/],
	['Insurance certificates', 'Added by the Insurance certificates plugin.', /^\/insurance-certificates/],
	['Companies and contacts', 'Added by the CRM plugin.', /^\/(companies|contacts|crm-notes)/],
	['Deals', 'Added by the CRM plugin: work somebody may give, through your own stages to won or lost.', /^\/deal/],
	['Mail', 'Added by the Mailboxes plugin: somebody’s own mail, for an app they signed in to, and the conversations people shared, for a key too.', /^\/(mail|mailboxes|shared-mail)(\/|$)/],
	['Invoices and payments', 'Added by the Pricing and invoices plugin. A payment here is one somebody took already: none is taken.', /^\/(invoices|receipts|payment-methods)/],
	['Quotes and contracts', 'Added by the Pricing and invoices plugin.', /^\/(quotes|contracts)/],
	['Bills from suppliers', 'Added by the Suppliers and subrentals plugin: what you owe, by when, and what was paid. It writes payments down, it never makes one.', /^\/supplier-bills/],
	['What bookings earn', 'Added by the Job profit plugin: what comes in, what it costs and what is left, and what a day of your gear costs.', /^\/(job-results|job-costs|gear-costs)/],
	['Staff time on bookings', 'Added by the Time on bookings plugin: timers, minutes written down, and what an hour of each person costs.', /^\/(booking-time|staff-costs)/],
	['Suppliers, subrentals and orders', 'Added by the Suppliers and subrentals plugin: gear rented from others, and what you buy.', /^\/(suppliers|subrentals|purchase-orders)/],
	['Audits', 'Added by the Inventory audits plugin: counting what is on the shelf, once or regularly.', /^\/audit(s|-results|-plans)(\/|$)/],
	['Rooms', 'Added by the Room bookings plugin.', /^\/(rooms|room-bookings)/],
	['Crew', 'Added by the Crew on jobs plugin: who a booking needs, who was asked, who is on it, and what they cost.', /^\/crew|\/crew\/(move|keep)$/],
	['Vehicles', 'Added by the Vehicles plugin: vans and trucks, their papers, trips and days off the road.', /^\/(vehicles|vehicle-(trips|papers|costs|blocks))/],
	['Time off and when people can work', 'Added by the Staffing schedule plugin.', /^\/time-off|\/availability$(?<=staff.*)/],
	['The staffing schedule', 'Added by the Staffing schedule plugin: shifts that repeat each week.', /^\/schedule/],
	['Closed days', 'Added by the Opening hours and closures plugin.', /^\/(closures|back-in-a-moment)/],
	['Productions', 'Added by the Productions plugin.', /^\/productions/],
	[
		'Reports and dashboards',
		'Added by the Reports and dashboards plugin: every figure, over any days, and what people put together from them.',
		/^\/(reports?|report-file|figures?|goals|dashboards?|dashboard-widgets)(\/|$)/
	],
	['Alerts and scheduled reports', 'Added by the same plugin: being told when a figure crosses a line, and reports sent by themselves.', /^\/(figure-alerts|report-sends)/],
	['Workflows', 'Added by the Workflows plugin: what starts them, their steps and how each run went.', /^\/workflow/],
	['A whole case at once', 'Added by the Tags plugin: every tag a reader saw, sorted, then confirmed.', /^\/tag-reads/],
	['The staff and what was done', 'Who works here, and the activity record: all of it, or the history of one booking, item or person.', /^\/(staff|activity)$/],
	['Emails', 'What was sent, and the emails the program sends by itself.', /^\/(emails|auto-emails)/],
	['Time clock', 'Added by the Time tracking plugin: who worked when, and the shared clock.', /^\/(shifts|clock)/],
	['The waitlist', 'Added by the Waitlist plugin: who waits for gear that isn’t free.', /^\/waitlist/],
	['Who may sign in to the portal', 'Added by the Customer portal plugin.', /^\/portal-access/],
	['Asking for more time', 'Added by the Customer portal plugin: customers ask, you answer.', /^\/more-time/],
	['Damage and repairs', 'Added by the Incidents and repairs plugin.', /^\/repairs|^\/incidents(?!.*\/owe)/],
	['What is owed for gear', 'Added by the Incidents and repairs plugin. It writes down money, it never takes any.', /^\/(owed|incidents)/],
	['Gear somebody keeps', 'Added by the Long loans plugin: gear kept for months, or with no end date.', /^\/long-loans/],
	['Notes between shifts', 'Added by the Shift notes plugin.', /^\/shift-notes/],
	['One message to many people', 'Added by the Group email plugin. Nothing goes until it is sent.', /^\/group-emails/],
	['Keeping a copy', 'With `updated_since` on every list.', /^\/deleted/],
	['Set-up', 'Read how the program is set up, and suggest changes for a person to apply.', /^\/setup/]
];
/** The scopes a key can have, those a plugin brings too. */
const SCOPES_ALL: readonly ApiScope[] = [...SCOPES, ...PLUGINS.flatMap((p) => p.apiScopes ?? [])];
/** What a person signed in from an app needs for an address: a permission, or null when any staff member may. */
export const personNeeds = (r: AnyRoute): string | null => r.permission ?? SCOPES_ALL.find((x) => x.key === r.scope)?.permission ?? null;
const partOf = (r: AnyRoute) => (r.path.startsWith('/tag-reads') ? PARTS.find((p) => p[0] === 'A whole case at once')! : PARTS.find((p) => p[2].test(r.path)));

/** What an address needs said beyond its route. */
export const ALSO: Record<string, { note?: string }> = {
	signOut: { note: 'An API key is refused with 409: it isn’t an app.' },
	...Object.fromEntries(['getHome', 'listHomeWidgets', 'getHomeWidget'].map((op) => [op, { note: 'An API key is refused with 409: a Home belongs to a person.' }])),
	changeAutoEmail: { note: '404 when no automatic email has the `id` sent.' },
	getSetup: { note: '404 when no plugin has the id sent as `plugin`.' }
};
const cell = (t: string) => t.replaceAll('|', '\\|').replace(/\s+/g, ' ').trim();
const slug = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
export const refOf = (x: Shape) => (x.$ref ?? x.allOf?.[0]?.$ref)?.split('/').pop();
const link = (name: string) => `[${name}](#${slug(name)})`;

/** What kind of thing a field holds, in a few words. */
function kind(x: Shape): string {
	const ref = refOf(x);
	const what = ref ? link(ref)
		: x.items ? `list of ${kind(x.items)}`
		: x.enum ? x.enum.map((v) => `\`${v}\``).join(', ')
		: x.format === 'date-time' ? 'time' : x.format === 'date' ? 'day'
		: x.type === 'integer' ? 'whole number' : x.type === 'string' ? 'text' : x.type === 'boolean' ? 'yes or no' : x.type === 'object' ? 'object' : 'anything';
	return what + (x.nullable ? ', or null' : '');
}
const limits = (x: Shape) =>
	[
		x.maxLength ? `At most ${x.maxLength} characters.` : '',
		x.minimum !== undefined && x.maximum !== undefined ? `${x.minimum} to ${x.maximum}.` : '', x.maxItems ? `At most ${x.maxItems}.` : ''
	].filter(Boolean).join(' ');

/** A shape's fields, those inside a field by their full name. */
function fieldsOf(x: Shape, input: boolean, before = ''): string[][] {
	return Object.entries(x.properties ?? {}).flatMap(([name, f]) => {
		const inner = f.items && !refOf(f.items) ? f.items : f;
		const row = [`\`${before}${name}\``, kind(f), ...(input ? [x.required?.includes(name) && !before ? 'yes' : ''] : []), [cell(f.description ?? ''), limits(f)].filter(Boolean).join(' ')];
		return [row, ...(inner.properties && !refOf(inner) ? fieldsOf(inner, input, `${before}${name}${f.items ? '[]' : ''}.`) : [])];
	});
}
const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

/** JSON a person can read: what fits on a line stays on it. */
export function written(v: unknown, indent = ''): string {
	const flat = (x: unknown): string =>
		(Array.isArray(x)
			? (x.length ? `[${x.map(flat).join(', ')}]` : '[]')
			: x && typeof x === 'object' ? (Object.keys(x).length ? `{ ${Object.entries(x).map(([k, y]) => `${JSON.stringify(k)}: ${flat(y)}`).join(', ')} }` : '{}') : JSON.stringify(x));
	const one = flat(v), more = indent + '  ';
	if (one.length + indent.length <= 100 || !v || typeof v !== 'object') return one;
	const inside = Array.isArray(v) ? v.map((x) => more + written(x, more)) : Object.entries(v).map(([k, x]) => `${more}${JSON.stringify(k)}: ${written(x, more)}`);
	return Array.isArray(v) ? `[\n${inside.join(',\n')}\n${indent}]` : `{\n${inside.join(',\n')}\n${indent}}`;
}
/** A long list in an answer keeps its first two, and says so under it. */
function shortened(v: unknown, said: string[], name = 'answer'): unknown {
	if (Array.isArray(v)) {
		if (v.length > 4) said.push(`\`${name}\` had ${v.length}; two are shown.`);
		return (v.length > 4 ? v.slice(0, 2) : v).map((x) => shortened(x, said, name));
	}
	return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shortened(x, said, k)])) : v;
}

const CODES: Record<number, string> = { 200: 'OK', 201: 'Created', 409: 'Conflict' };
/** The most lines of an answer written out again for a record that is shown whole under the address that reads it. */
const AGAIN = 20;
function example(r: AnyRoute, x: Example, reads?: string): string {
	const said: string[] = [];
	let json = x.json;
	if (x.op === 'openapi') {
		const d = json as { paths: Json; info: Json; openapi: string; servers: unknown };
		json = { openapi: d.openapi, info: { title: d.info.title, version: d.info.version }, servers: d.servers, paths: { '/sign-out': d.paths['/sign-out'] } };
		said.push('Shown with one address and without its shapes: the whole document is long.');
	}
	const ask = [
		`${r.method} /api/v1${r.path === '/' ? '' : r.path.replace('{id}', String(x.id))}${x.query ? `?${x.query}` : ''}`,
		...Object.entries(x.headers ?? {}).map(([n, v]) => `${n}: ${v}`), ...(x.headers && x.body ? [''] : []),
		...(x.body ? [written(x.body)] : [])
	].join('\n');
	const answer = written(shortened(json, said));
	if (reads && x.status < 400 && answer.split('\n').length > AGAIN) return [
		x.title ? `**${x.title}**` : '', '```http\n' + ask + '\n```',
		`${x.status} ${CODES[x.status]}, with the ${link(r.ok.schema)} as it is now, like ${reads}.`
	].filter(Boolean).join('\n\n');
	return [x.title ? `**${x.title}**` : '', '```http\n' + ask + '\n```', `${x.status} ${CODES[x.status]}`, '```json\n' + answer + '\n```', said.join(' ')].filter(Boolean).join('\n\n');
}

/** The files the page is written in: GitHub stops drawing one of more than about 500 KB. The first has the core's
 *  addresses and the contents of all; a plugin's are in the second or the third. */
const FILES = { core: 'rest.md', plugins: 'rest-plugins.md', business: 'rest-business.md', shapes: 'rest-shapes.md' } as const;
const BUSINESS = /^Added by the (Storefront|Projects and jobs|CRM|Mailboxes|Pricing and invoices|Suppliers|Job profit|Time on bookings|Insurance|Customer portal|Vehicles|Crew on jobs|Tasks|Keywords|AI)/;
const fileOf = (about: string) => (BUSINESS.test(about) ? FILES.business : /^Added by/.test(about) ? FILES.plugins : FILES.core);
/** The most a file may hold. */
const FILE_MOST = 450_000;

/** The pages, by file name, from the route table and what was recorded. */
export function restPages(examples: Example[]): Record<string, string> {
	const routes = everyRoute();
	const schemas = { ...Object.assign({}, ...PLUGINS.map((p) => p.apiSchemas ?? {})), ...SCHEMAS } as Record<string, Shape>;
	const doc = openApi(
		ORIGIN, '1',
		{ routes: PLUGINS.flatMap((p) => (p.apiRoutes ?? []).map((r) => ({ ...r, plugin: p.name }))), schemas, scopes: [], off: [] } as unknown as Parameters<typeof openApi>[2]
	);
	const codesOf = (r: AnyRoute) => [...Object.keys((doc.paths[r.path][r.method.toLowerCase()] as { responses: Json }).responses).map(Number).filter((c) => c >= 400)].sort();
	const lost = routes.filter((r) => !partOf(r) || !examples.some((x) => x.op === r.op));
	if (lost.length) throw new Error(`No part or no example: ${lost.map((r) => r.op).join(', ')}`);
	const heading = (r: AnyRoute) => `${r.method} ${r.path}`, title = (r: AnyRoute) => `\`${heading(r)}\`${r.path === '/' ? ' (the address itself)' : ''}`;
	const parts = PARTS.map(([title, about]) => ({ title, about, rows: routes.filter((r) => partOf(r)![0] === title) }));

	/** The address that reads one record of the same shape, for one that changes it. */
	const readsIt = (r: AnyRoute) => {
		const g = r.method === 'GET' ? undefined : routes.find((y) => y.method === 'GET' && y.path.endsWith('/{id}') && !y.ok.list && y.ok.schema === r.ok.schema);
		return g && `[\`${heading(g)}\`](#${slug(title(g))})`;
	};
	const address = (r: AnyRoute) => {
		const scope = r.scope, permission = personNeeds(r);
		const needs = r.visitor === 'only'
			? 'A [website key](../shop-api.md).'
			: scope === null
				? 'No key.'
				: scope === 'any'
					? 'Any key, or a person signed in from an app.'
					: `A key with \`${scope}\`${permission ? `, or a person whose role allows \`${permission}\`` : ', or a person signed in from an app'}.`;
		const params = [
			...(r.headers ?? []).map((q) => [`\`${q.name}\` (a header)`, kind({ type: q.type }), q.required ? 'yes' : '', cell(q.description ?? '')]),
			...(r.path.includes('{id}') ? [['`id`', 'whole number', 'yes', cell(r.idOf ?? 'The record.')]] : []),
			...(r.query ?? []).map((q) => [`\`${q.name}\``, kind({ type: q.type, format: q.format, enum: q.values as string[] | undefined }), q.required ? 'yes' : '', cell(q.description ?? '')])
		];
		const body = r.body ? schemas[r.body] : null;
		return [
			`### ${title(r)}`,
			[
				`${r.summary}.`, r.description ?? '',
				r.plugin && !/404/.test(r.description ?? '') ? `404 \`not_installed\` while the ${r.plugin} plugin isn’t installed.` : '',
				ALSO[r.op]?.note ?? ''
			].filter(Boolean).join(' ').replaceAll('docs/shop-api.md', '[docs/shop-api.md](../shop-api.md)'),
			[
				`- **Needs:** ${needs}`, `- **Answers:** ${r.ok.status} with ${r.ok.list ? `a list of ${link(r.ok.schema)}` : link(r.ok.schema)}.`,
				`- **Refuses with:** ${codesOf(r).join(', ') || 'nothing of its own'}.`,
				...(r.writes ? ['- **Sent twice:** safe with an `Idempotency-Key`.'] : [])
			].join('\n'),
			...(params.length ? [table(['Parameter', 'Kind', 'Required', 'What it is'], params)] : []),
			...(body ? [`The body (\`${r.body}\`):`, table(['Field', 'Kind', 'Required', 'What it is'], fieldsOf(body, true))] : []),
			...examples.filter((x) => x.op === r.op).map((x) => example(r, x, readsIt(r)))
		].join('\n\n');
	};
	const bodies = new Set(routes.map((r) => r.body));
	const bits = (file: string) => parts.filter((p) => fileOf(p.about) === file).flatMap((p) => [`## ${p.title}`, p.about, ...p.rows.map(address)]);
	const other = (title: string, about: string) => [`# ${title}`, about, 'Written by the same command as [the first page](rest.md), which has the contents of all of them and says how to read them.'];
	const first = [
		'# The REST API, address by address',
		'Every address under `/api/v1`: what it needs, takes and answers, with a real request and the real answer to it. A long answer that is the same record another address reads is shown there once. [The REST API](../api.md) is the guide: keys, signing in from an app, lists, offline scans and limits. `POST /mcp`, for AI assistants, is in [its own guide](../mcp.md).',
		'It is four pages: this one with the contents and the core’s own addresses, [what plugins add](rest-plugins.md), [what the plugins for a business add](rest-business.md), and [the shapes](rest-shapes.md) of everything sent and answered.',
		'Written by `UPDATE_DOCS=1 npx vitest run tests/unit/api-examples.test.ts`, which runs the API on made-up records and writes down what it says: change the code or that test, not these pages.',
		'## Reading this page',
		'Send the key with every request that needs one. The examples leave that line out:',
		'```bash\ncurl https://your-address/api/v1/items/19 -H \'authorization: Bearer cck_…\'\n```',
		'A request with a body also needs `content-type: application/json`:',
		'```js\nconst answer = await fetch(\'https://your-address/api/v1/check-in\', {\n  method: \'POST\',\n  headers: { authorization: `Bearer ${key}`, \'content-type\': \'application/json\' },\n  body: JSON.stringify({ code: \''
			+ (examples.find((x) => x.op === 'checkIn')!.body!.code as string)
			+ '\' })\n});\nif (!answer.ok) throw new Error((await answer.json()).error.message);\n```',
		'Every address that needs a key also refuses in the ways all do: 401 without a good key, 403 without the scope, 429 past the limit. [The errors table](../api.md#errors) says what each `code` means.',
		'Three things in the examples are made the same each time, because they differ on every run: label codes, sign-in codes and tokens, and `updated_at`.',
		'## Contents',
		...parts.map((p) => `**[${p.title}](#${slug(p.title)})**\n\n${table(['Address', 'What it does'], p.rows.map((r) => [`[\`${heading(r)}\`](#${slug(title(r))})`, cell(r.summary)]))}`),
		'**[Shapes](#shapes)**: every field of what is sent and answered.',
		...bits(FILES.core)
	];
	const shapes = [
		'# The REST API: the shapes',
		'Every field of what is sent and answered, by the names [the pages of addresses](rest.md) use.',
		'## Shapes',
		'A program should pass over a field it doesn’t know: within v1, fields are added.',
		...Object.entries(schemas).sort(([a], [b]) => (a < b ? -1 : 1)).filter(([n]) => n !== 'OpenApi').flatMap(([name, x]) =>
			[
				`### ${name}`, ...(x.description ? [x.description] : []),
				table(bodies.has(name) ? ['Field', 'Kind', 'Required', 'What it is'] : ['Field', 'Kind', 'What it is'], fieldsOf(x, bodies.has(name)))
			]),
		'### OpenApi',
		'An OpenAPI 3.0 document: [`GET /openapi.json`](#get-openapijson).'
	];
	const pages: Record<string, string> = Object.fromEntries(Object.entries({
		[FILES.core]: first, [FILES.shapes]: shapes,
		[FILES.plugins]: [
			...other('The REST API: what plugins add', 'The addresses of the plugins that aren’t about customers and money. Each is there while its plugin is installed.'),
			...bits(FILES.plugins)
		],
		[FILES.business]: [
			...other('The REST API: what the plugins for a business add', 'Customers, quotes, invoices, projects, suppliers and the shop. Each is there while its plugin is installed.'),
			...bits(FILES.business)
		]
	}).map(([f, x]) => [f, x.join('\n\n') + '\n']));
	// Two headings that make one address would send a link to the wrong one.
	const slugsIn = (page: string) => page.replace(/^```[\s\S]*?^```$/gm, '').match(/^#+ .+$/gm)!.map((h) => slug(h.replace(/^#+ /, '')));
	const slugs = Object.values(pages).flatMap(slugsIn);
	const twice = slugs.filter((x, i) => slugs.indexOf(x) !== i);
	if (twice.length) throw new Error(`Two headings are called ${twice.join(', ')}.`);
	const home = new Map(Object.entries(pages).flatMap(([f, p]) => slugsIn(p).map((x) => [x, f] as const)));
	const done = Object.fromEntries(Object.entries(pages).map(([f, p]) => [f, p.replace(/\]\(#([^)\s]+)\)/g, (all, x: string) => (home.get(x) && home.get(x) !== f ? `](${home.get(x)}#${x})` : all))]));
	const long = Object.entries(done).filter(([, p]) => Buffer.byteLength(p) > FILE_MOST).map(([f]) => f);
	if (long.length) throw new Error(`Too long for GitHub to draw: ${long.join(', ')}. Give some of its parts another file.`);
	return done;
}
