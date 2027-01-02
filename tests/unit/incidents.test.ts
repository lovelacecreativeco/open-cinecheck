// Incidents and repairs: the pure rules, and against the database the custody they change. Damage takes gear out of
// service (it can't be booked or go out), a shortage it leaves is named and refused unless forced (then flagged), a
// repair ticket's cost goes on the borrower's invoice through Pricing, and closing the ticket puts the gear back.
// Runs on SQLite, and on Postgres when TEST_PG is set.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitModelId, modelId } from '../../src/lib/server/catalog';
import { newCode } from '../../src/lib/server/codes';
import { availableFor, createBooking, Refusal, scanIn, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { pluginDb, recordParts, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { addNote, chargeTicket, getIncident, incidents, moveTicket, openIncident, openTicket, orderRepair, setIncidentStatus } from '../../src/plugins/incidents/index';
import { centsOf, chargeDefault, chargeProblem, moveProblem, orderLines, readReport, readTicket, serviceAfter, shortWords, ticketMoveProblem } from '../../src/plugins/incidents/rules';
import { freshWhere } from '../fresh-db';

describe('incident rules (pure)', () => {
	it('moves between statuses only where it makes sense, in words', () => {
		expect(moveProblem('open', 'investigating', { openTickets: 0 })).toBeNull();
		expect(moveProblem('open', 'resolved', { openTickets: 0 })).toBeNull();
		expect(moveProblem('resolved', 'open', { openTickets: 0 })).toBeNull();
		expect(moveProblem('open', 'open', { openTickets: 0 })).toMatch(/already open/);
		expect(moveProblem('written_off', 'open', { openTickets: 0 })).toMatch(/final/);
		expect(moveProblem('open', 'waiting_repair', { openTickets: 0 })).toMatch(/repair ticket/);
		expect(moveProblem('waiting_repair', 'resolved', { openTickets: 1 })).toMatch(/Close its repair ticket/);
		expect(moveProblem('waiting_repair', 'written_off', { openTickets: 1 })).toMatch(/Cancel its open repair ticket/);
		expect(moveProblem('resolved', 'written_off', { openTickets: 0 })).toMatch(/can’t be moved/);
	});
	it('says what custody does after a move', () => {
		expect(serviceAfter('resolved', 0)).toBe('back');
		expect(serviceAfter('resolved', 1)).toBe('keep');
		expect(serviceAfter('open', 0)).toBe('out');
		expect(serviceAfter('written_off', 0)).toBe('retire');
		expect(serviceAfter('written_off', 2)).toBe('keep');
	});
	it('reads money as whole cents and refuses what isn’t money', () => {
		expect(centsOf('120')).toBe(12000);
		expect(centsOf('$1,250.5')).toBe(125050);
		expect(centsOf('85.07')).toBe(8507);
		expect(centsOf('')).toBeNull();
		expect(centsOf('12.345')).toBe('bad');
		expect(centsOf('-5')).toBe('bad');
		expect(centsOf('ten')).toBe('bad');
	});
	it('checks a repair ticket and a report, field by field', () => {
		const t = (v: Record<string, string>) => readTicket((k) => v[k] ?? '');
		expect(t({ repairer: 'supplier' })).toEqual({ ok: false, errors: { repairer_name: expect.stringMatching(/supplier/) } });
		expect(t({ repairer: 'nobody' })).toMatchObject({ ok: false, errors: { repairer: expect.any(String) } });
		expect(t({ repairer: 'in_house', estimate: 'lots' })).toMatchObject({ ok: false, errors: { estimate: expect.any(String) } });
		expect(t({ repairer: 'in_house', due: 'soon' })).toMatchObject({ ok: false, errors: { due: expect.any(String) } });
		expect(t({ repairer: 'supplier', repairer_name: 'Lens Fix Co.', estimate: '80', actual: '95.50', due: '2027-01-04' })).toEqual({
			ok: true, value: { repairer: 'supplier', repairerName: 'Lens Fix Co.', estimateCents: 8000, actualCents: 9550, parts: '', dueOn: '2027-01-04' }
		});
		expect(readReport({ kind: 'flood', summary: 'x', qty: '', counted: false })).toMatchObject({ ok: false, errors: { kind: expect.any(String), summary: expect.any(String) } });
		expect(readReport({ kind: 'damage', summary: 'Torn', qty: '0', counted: true })).toMatchObject({ ok: false, errors: { qty: expect.any(String) } });
		expect(readReport({ kind: 'damage', summary: ' Cracked   lens ', qty: '', counted: false })).toEqual({ ok: true, kind: 'damage', summary: 'Cracked lens', qty: 1 });
	});
	it('charges the actual cost, else the estimate, and refuses in words', () => {
		expect(chargeDefault({ actual_cents: null, estimate_cents: 500 })).toBe(500);
		expect(chargeDefault({ actual_cents: 700, estimate_cents: 500 })).toBe(700);
		expect(chargeProblem({ bookingId: null, chargedInvoice: null, amount: 100, pricing: true })).toMatch(/No booking/);
		expect(chargeProblem({ bookingId: 1, chargedInvoice: 3, amount: 100, pricing: true })).toMatch(/already charged/);
		expect(chargeProblem({ bookingId: 1, chargedInvoice: null, amount: null, pricing: true })).toMatch(/amount/);
		expect(chargeProblem({ bookingId: 1, chargedInvoice: null, amount: 100, pricing: false })).toMatch(/Pricing isn’t installed/);
		expect(chargeProblem({ bookingId: 1, chargedInvoice: null, amount: 100, pricing: true })).toBeNull();
	});
	it('a ticket that is done or cancelled is final; shortages and orders read as words', () => {
		expect(ticketMoveProblem('open', 'done')).toBeNull();
		expect(ticketMoveProblem('done', 'open')).toMatch(/final/);
		expect(shortWords([{ bookingId: 4, borrower: 'Ada Park', what: 'Camera', needs: 1, free: 0 }])).toMatch(/#4 \(Ada Park\) needs 1 × Camera, 0 free/);
		expect(shortWords([])).toBe('');
		expect(orderLines({ estimate_cents: 9000, parts: 'Lens element\n\nMount ring' }, 'Prime lens (A1)')).toEqual([
			{ label: 'Repair: Prime lens (A1)', qty: 1, unitCents: 9000 }, { label: 'Part: Lens element', qty: 1, unitCents: 0 }, { label: 'Part: Mount ring', qty: 1, unitCents: 0 }
		]);
	});
});

describe('incidents against the database', () => {
	let s: Store;
	const H = 3600_000;
	const at = (h: number) => new Date(Date.now() + h * H);
	const ctx = () => ({ db: pluginDb(s), core: coreFor(1, s), staffId: 1, now: new Date() });
	const borrower = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid);
	const statusOf = async (itemId: number) => (await get<{ status: string }>(sql`SELECT status FROM items WHERE id = ${itemId}`, s))!.status;
	const codeOf = async (itemId: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${itemId}`, s))!.code;
	const book = (who: number, model: number, from: number, to: number) => createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(to), lines: [{ target: { modelId: model }, qty: 1 }], staffId: 1 }, s);

	beforeEach(async () => {
		s = await openStore(await freshWhere('cc-incidents'));
		setPluginSource(() => PLUGINS);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin One', 'admin@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
		expect(await setEnabled('incidents', true, 1, s)).toBe(true);
	});

	it('stands on the gear it is about: reported on the item’s page, seen on its kit’s and its model’s, kept after it is settled', async () => {
		const cam = await modelId('Camera', 'Camera', s), [item, spare] = await addItems(cam, 2, [], null, s);
		const part = async (kind: 'item' | 'kit' | 'model', id: number) => (await recordParts({ id: 1, role: 'admin', all: true, perms: [] } as never, { kind, id }, s)).find((p) => p.plugin === 'incidents');
		const press = async (o: Record<string, string | number>, record?: { kind: string; id: number }) => {
			const form = new FormData(); for (const [k, v] of Object.entries(o)) form.set(k, String(v));
			return (await incidents.pages![''].actions!.report({ ...ctx(), settings: {}, zone: 'UTC', staffRole: 'staff', terms: {}, url: new URL('http://x/p/incidents'), form, record } as never)) as { ok: boolean; message: string; redirect?: string; action?: { href: string } };
		};
		const kit = Number((await run(sql`INSERT INTO kits (kit_model_id, name, code, created_at) VALUES (${await kitModelId('Shoot kit', s)}, 'Shoot kit 1', ${await newCode(s)}, ${new Date().toISOString()})`, s)).lastInsertRowid);
		await run(sql`UPDATE items SET kit_id = ${kit} WHERE id = ${item}`, s);

		expect((await part('item', item))!.blocks.map((b) => b.type)).toEqual(['fold']);
		// A model’s pieces are reported on their own pages, so until one is there is nothing to say on it.
		expect(await part('model', cam)).toBeUndefined();
		const said = await press({ what: await codeOf(item), kind: 'damage', summary: 'Cracked hood', part: 'Hood' }, { kind: 'item', id: item });
		expect(said).toMatchObject({ ok: true, message: expect.stringContaining('opened'), action: { href: '/p/incidents/incident?id=1' } });
		expect(said.redirect).toBeUndefined();
		// From the list of incidents it still opens the one that was made.
		expect((await press({ what: await codeOf(spare), kind: 'problem', summary: 'Loose door' })).redirect).toBe('/p/incidents/incident?id=2&opened=1');

		// One open is enough: no second form on it.
		expect((await part('item', item))!.blocks.map((b) => b.type)).toEqual(['table']);
		expect(JSON.stringify(await part('item', item))).toMatch(/Cracked hood.*Hood/);
		expect(JSON.stringify(await part('kit', kit))).toMatch(/Cracked hood/);
		expect(JSON.stringify(await part('kit', kit))).not.toContain('Loose door');
		expect(JSON.stringify(await part('model', cam))).toMatch(/Loose door.*Cracked hood/);
		await setIncidentStatus(ctx(), 1, 'resolved');
		expect((await part('item', item))!.blocks.map((b) => b.type)).toEqual(['fold', 'fold']);

		// Counted stock has no piece to open, so its model takes the report.
		const bags = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 10 WHERE id = ${bags}`, s);
		expect(JSON.stringify(await part('model', bags))).toContain('How many pieces');
		expect(await press({ counted: `m:${bags}`, qty: 2, kind: 'damage', summary: 'Torn' }, { kind: 'model', id: bags })).toMatchObject({ ok: true });
		expect(JSON.stringify(await part('model', bags))).toContain('Torn');
	});

	it('damage at return: out of service, booking refused in words, charged, repaired, bookable again', async () => {
		await setEnabled('pricing', true, 1, s);
		await setEnabled('maintenance', true, 1, s);
		const cam = await modelId('Camera', 'Camera', s);
		const [item] = await addItems(cam, 1, [], null, s);
		const ada = await borrower('Ada Park');
		const ben = await borrower('Ben Ortiz');
		// Ada has it out and brings it back.
		const made = await book(ada, cam, 0.01, 2);
		if (!made.ok) throw new Error('not booked');
		const first = made.id;
		expect((await scanOut(first, await codeOf(item), 1, new Date(), s)).ok).toBe(true);
		expect((await scanIn(await codeOf(item), 1, {}, s)).ok).toBe(true);

		const o = await openIncident(ctx(), { target: { itemId: item }, kind: 'damage', summary: 'Cracked LCD', bookingId: first, source: 'return' });
		expect(o.ok).toBe(true);
		if (!o.ok) return;
		expect(await statusOf(item)).toBe('maintenance');
		expect((await getIncident(pluginDb(s), o.id))).toMatchObject({ booking_id: first, borrower_id: ada, held: 1, status: 'open' });
		// It can't be booked: the core's own count says none is free, and a booking is refused in words.
		expect(await availableFor({ modelId: cam }, at(10), at(20), {}, s)).toBe(0);
		const refused = await book(ben, cam, 10, 20);
		expect(refused.ok).toBe(false);
		if (!refused.ok) expect(refused.problems[0].message).toMatch(/\w/);
		// A second report of the same item points at the first.
		expect(await openIncident(ctx(), { target: { itemId: item }, kind: 'problem', summary: 'Again', source: 'staff' })).toMatchObject({ ok: false, message: expect.stringMatching(new RegExp(`#${o.id}`)) });
		expect((await addNote(ctx(), o.id, 'Called the borrower.')).ok).toBe(true);
		expect((await addNote(ctx(), o.id, '')).ok).toBe(false);

		// A repair ticket with a cost, charged to Ada on an invoice.
		const t = await openTicket(ctx(), o.id, (k) => ({ repairer: 'supplier', repairer_name: 'Screen Fix Co.', estimate: '120', actual: '', parts: 'LCD panel', due: '' })[k] ?? '');
		expect(t).toMatchObject({ ok: true });
		expect((await getIncident(pluginDb(s), o.id))!.status).toBe('waiting_repair');
		const charged = await chargeTicket(ctx(), t.id!, '');
		expect(charged).toMatchObject({ ok: true });
		const line = await get<{ label: string; amount_cents: number; kind: string }>(sql`SELECT l.label, l.amount_cents, l.kind FROM p_pricing_lines l JOIN p_pricing_invoices i ON i.id = l.invoice_id WHERE i.booking_id = ${first} AND l.kind = 'damage'`, s);
		expect(line).toMatchObject({ amount_cents: 12000, kind: 'damage' });
		expect(line!.label).toMatch(/Repair of Camera/);
		expect(await chargeTicket(ctx(), t.id!, '')).toMatchObject({ ok: false, message: expect.stringMatching(/already charged/) });
		// No purchasing plugin: said in words, nothing made.
		expect(await orderRepair(ctx(), t.id!)).toMatchObject({ ok: false, message: expect.stringMatching(/No purchasing plugin/) });

		// Done: back in service, the incident resolved, a repair in Maintenance's log, and Ben can book it.
		expect((await moveTicket(ctx(), t.id!, 'done')).ok).toBe(true);
		expect(await statusOf(item)).toBe('in_service');
		expect((await getIncident(pluginDb(s), o.id))!.status).toBe('resolved');
		expect(await get(sql`SELECT 1 AS x FROM p_maintenance_log WHERE item_id = ${item} AND kind = 'repair'`, s)).toBeTruthy();
		expect((await book(ben, cam, 10, 20)).ok).toBe(true);
		expect(await moveTicket(ctx(), t.id!, 'cancelled')).toMatchObject({ ok: false });
		// The audit log holds no summary, note or amount.
		const logs = await (await import('../../src/lib/server/db')).all<{ data: string }>(sql`SELECT data FROM audit_log WHERE entity = 'incident'`, s);
		expect(logs.length).toBeGreaterThan(3);
		for (const l of logs) expect(String(l.data)).not.toMatch(/Cracked|Called|12000|120\.00|Screen Fix/);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('a booking ahead left short is named and refused; forced, it is flagged; resolving takes the flag off', async () => {
		const cam = await modelId('Recorder', 'Audio', s);
		const [item] = await addItems(cam, 1, [], null, s);
		const ada = await borrower('Ada Park');
		const ahead = await book(ada, cam, 24, 48);
		expect(ahead.ok).toBe(true);
		if (!ahead.ok) return;
		const no = await openIncident(ctx(), { target: { itemId: item }, kind: 'damage', summary: 'Dead input', source: 'staff' });
		expect(no.ok).toBe(false);
		expect(no.message).toMatch(new RegExp(`#${ahead.id} \\(Ada Park\\)`));
		expect(no.short.map((b) => b.bookingId)).toEqual([ahead.id]);
		expect(await statusOf(item)).toBe('in_service');
		const yes = await openIncident(ctx(), { target: { itemId: item }, kind: 'damage', summary: 'Dead input', source: 'staff', force: true });
		expect(yes.ok).toBe(true);
		if (!yes.ok) return;
		expect(await statusOf(item)).toBe('maintenance');
		expect(await get(sql`SELECT 1 AS x FROM p_incidents_flags WHERE booking_id = ${ahead.id}`, s)).toBeTruthy();
		expect(await setIncidentStatus(ctx(), yes.id, 'resolved')).toMatchObject({ ok: true });
		expect(await statusOf(item)).toBe('in_service');
		expect(await get(sql`SELECT 1 AS x FROM p_incidents_flags WHERE booking_id = ${ahead.id}`, s)).toBeFalsy();
	});

	it('an item out with someone goes out of service when it comes back, and can’t go out again meanwhile', async () => {
		const m = await modelId('Light', 'Light', s);
		const [item] = await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park');
		const b = await book(ada, m, 0.01, 5);
		if (!b.ok) throw new Error();
		expect((await scanOut(b.id, await codeOf(item), 1, new Date(), s)).ok).toBe(true);
		const o = await openIncident(ctx(), { target: { itemId: item }, kind: 'problem', summary: 'Flickers', source: 'staff' });
		expect(o).toMatchObject({ ok: true, message: expect.stringMatching(/out with someone/) });
		if (!o.ok) return;
		expect((await getIncident(pluginDb(s), o.id))).toMatchObject({ held: 0, booking_id: b.id });
		expect(await statusOf(item)).toBe('in_service');
		expect((await scanIn(await codeOf(item), 1, {}, s)).ok).toBe(true);
		expect(await statusOf(item)).toBe('maintenance');
		expect((await getIncident(pluginDb(s), o.id))!.held).toBe(1);
	});

	it('the checkout hook refuses an item in an open incident even when it is in service', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		const [item] = await addItems(m, 2, [], null, s);
		const ada = await borrower('Ada Park');
		const o = await openIncident(ctx(), { target: { itemId: item }, kind: 'damage', summary: 'Bent leg', source: 'staff' });
		if (!o.ok) throw new Error(o.message);
		await run(sql`UPDATE items SET status = 'in_service' WHERE id = ${item}`, s); // someone put it back by hand
		const b = await book(ada, m, 0.01, 5);
		if (!b.ok) throw new Error();
		const r = await scanOut(b.id, await codeOf(item), 1, new Date(), s);
		expect(r.ok).toBe(false);
		expect(r.message).toMatch(new RegExp(`open incident \\(#${o.id}`));
	});

	it('an item in a kit takes its kit out of service; written off retires the item', async () => {
		const km = await kitModelId('Audio kit', s);
		const kit = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, status, created_at) VALUES (${km}, ${await newCode(s)}, 'Audio kit 1', 'in_service', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const mic = await modelId('Mic', 'Audio', s);
		const [item] = await addItems(mic, 1, [], kit, s);
		const o = await openIncident(ctx(), { target: { itemId: item }, kind: 'loss', summary: 'Gone', source: 'staff' });
		if (!o.ok) throw new Error(o.message);
		expect((await get<{ status: string }>(sql`SELECT status FROM kits WHERE id = ${kit}`, s))!.status).toBe('maintenance');
		expect(await availableFor({ kitModelId: km }, at(1), at(5), {}, s)).toBe(0);
		expect(await setIncidentStatus(ctx(), o.id, 'written_off')).toMatchObject({ ok: true });
		expect(await statusOf(item)).toBe('retired');
		expect(await setIncidentStatus(ctx(), o.id, 'open')).toMatchObject({ ok: false, message: expect.stringMatching(/final/) });
	});

	it('counted stock goes to repair and back; written off it leaves what is on hand', async () => {
		const bags = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 10, code = ${await newCode(s)} WHERE id = ${bags}`, s);
		const counts = async () => get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM models WHERE id = ${bags}`, s);
		const a = await openIncident(ctx(), { target: { modelId: bags, optionId: null }, qty: 3, kind: 'damage', summary: 'Torn', source: 'staff' });
		if (!a.ok) throw new Error(a.message);
		expect(await counts()).toMatchObject({ on_hand: 10, in_repair: 3 });
		expect(await availableFor({ modelId: bags }, at(1), at(5), {}, s)).toBe(7);
		const b = await openIncident(ctx(), { target: { modelId: bags, optionId: null }, qty: 2, kind: 'damage', summary: 'Leaking', source: 'staff' });
		if (!b.ok) throw new Error(b.message);
		expect(await setIncidentStatus(ctx(), a.id, 'resolved')).toMatchObject({ ok: true });
		expect(await counts()).toMatchObject({ on_hand: 10, in_repair: 2 });
		expect(await setIncidentStatus(ctx(), b.id, 'written_off')).toMatchObject({ ok: true });
		expect(await counts()).toMatchObject({ on_hand: 8, in_repair: 0 });
		// More than are on hand can't go to repair.
		expect(await openIncident(ctx(), { target: { modelId: bags, optionId: null }, qty: 50, kind: 'damage', summary: 'All of them', source: 'staff' })).toMatchObject({ ok: false });
	});

	it('the core service refuses gear that is out, and names a shortage without changing anything', async () => {
		const m = await modelId('Monitor', 'Video', s);
		const [item] = await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park');
		const b = await book(ada, m, 0.01, 5);
		if (!b.ok) throw new Error();
		const core = coreFor(1, s);
		const short = await core.setServiceStatus!({ itemId: item, to: 'maintenance' });
		expect(short).toMatchObject({ ok: false, short: [{ bookingId: b.id, borrower: 'Ada Park', needs: 1, free: 0 }] });
		expect(await statusOf(item)).toBe('in_service');
		expect((await scanOut(b.id, await codeOf(item), 1, new Date(), s)).ok).toBe(true);
		expect(await core.setServiceStatus!({ itemId: item, to: 'maintenance', force: true })).toMatchObject({ ok: false, out: true });
		expect(await core.setServiceStatus!({ to: 'maintenance' } as never)).toMatchObject({ ok: false });
		expect(Refusal).toBeTruthy();
	});
});
