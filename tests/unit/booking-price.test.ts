// The price said before there is an invoice: New booking's running total (the bookingPrice hook) and the booking's page
// both come to what the draft invoice comes to, for any rules, price list, waiver, tax, dates and numbers.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { changeReturn, closeRest, createBooking, movePickup, pickupNow, scanIn, scanOut, setLine } from '../../src/lib/server/custody';
import { bookingPrice, pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addLine, createInvoice, priceBooking, pricing } from '../../src/plugins/pricing/index';
import { bookingEstimate, bookingPrice as ask } from '../../src/plugins/pricing/estimate';
import { listActions } from '../../src/plugins/pricing/lists';
import { money } from '../../src/plugins/pricing/price';
import type { HookContext, PageContext, PriceAsk } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, cam: number, light: number, free: number, ada: number, ben: number;
const at = '2026-01-01T00:00:00.000Z';
const hook = async (settings: Record<string, unknown> = {}): Promise<HookContext> => ({ db: pluginDb(s), core: coreFor(1, s), now: new Date(), staffId: 1, settings: { ...(await settingsFor('pricing', s)), ...settings }, zone: 'UTC' });
const act = async (v: Record<string, string | number>): Promise<PageContext & { form: FormData }> => {
	const form = new FormData();
	for (const [k, x] of Object.entries(v)) form.set(k, String(x));
	return { ...(await hook()), url: new URL('http://x/p/pricing/price-lists'), staffId: 1, staffRole: 'admin', terms: {}, form };
};
const borrower = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, '', ${at})`, s)).lastInsertRowid);
const rate = (m: number, cents: number) => run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, ${String(cents)} FROM models WHERE id = ${m}`, s);
const gear = (c: number, l: number, f = 0): PriceAsk['gear'] => [{ key: `m_${cam}`, name: 'Cinema Camera', modelId: cam, qty: c }, { key: `m_${light}`, name: 'LED Panel', modelId: light, qty: l }, { key: `m_${free}`, name: 'Apple Box', modelId: free, qty: f }];

beforeEach(async () => {
	s = await openStore(await freshWhere('booking-price'));
	setPluginSource(() => [pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${at})`, s);
	cam = await modelId('Cinema Camera', 'Cameras', s);
	light = await modelId('LED Panel', 'Lighting', s);
	free = await modelId('Apple Box', 'Grip', s);
	for (const [m, code, n] of [[cam, 'CAM', 60], [light, 'LED', 60], [free, 'BOX', 60]] as const)
		for (let i = 0; i < n; i++) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code + i}, 'in_service', ${at})`, s);
	await setEnabled('pricing', true, 1, s);
	await rate(cam, 4599);
	await rate(light, 1250);
	ada = await borrower('Ada Park');
	ben = await borrower('Ben Ortiz');
	const id = Number(/id=(\d+)/.exec(String((await listActions.make(await act({ name: 'Student', pct: '12.5' }))).redirect))?.[1]);
	expect(await listActions.give(await act({ holder: 'borrower', holder_id: ben, list: id }))).toMatchObject({ ok: true });
});

describe('the price before the invoice', () => {
	it('is the draft invoice’s total, on New booking and on the booking’s page', async () => {
		const rules: Array<Record<string, unknown>> = [
			{}, { tax_pct: 9.5 }, { tax_pct: 7.625, waiver_pct: 12, waiver_auto: true }, { week_days: 3, weekends: 'free', tax_pct: 10 },
			{ min_days: 2, grace_hours: 4 }, { waiver_pct: 10, waiver_auto: false }, { currency: 'JPY', tax_pct: 10, waiver_pct: 7.5, waiver_auto: true }
		];
		const base = Date.now() + 86_400_000;
		let n = 0;
		for (const r of rules)
			for (const who of [ada, ben])
				for (const [hours, c, l] of [[5, 1, 0], [27, 1, 2], [24 * 9, 2, 3]] as const) {
					const ctx = await hook(r);
					const pickupAt = new Date(base + n++ * 3_600_000 * 7), returnAt = new Date(pickupAt.getTime() + hours * 3_600_000);
					const said = await ask(ctx, { borrowerId: who, pickupAt, returnAt, gear: gear(c, l) });
					// Its own far-apart dates, so stock never runs out.
					const b = await createBooking({ borrowerId: who, pickupAt, returnAt, lines: [{ target: { modelId: cam }, qty: c }, ...(l ? [{ target: { modelId: light }, qty: l }] : [])], staffId: 1 }, s);
					if (!b.ok) throw new Error(JSON.stringify(b.problems));
					const [notice] = await pricing.hooks!.bookingNotices!(ctx, { bookingId: b.id, borrowerId: who, status: 'reserved' });
					const inv = await createInvoice(ctx, b.id);
					if (!inv.ok) throw new Error(inv.message);
					const row = (await get<{ total_cents: number; currency: string }>(sql`SELECT total_cents, currency FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!;
					const real = money(row.total_cents, row.currency), what = JSON.stringify({ r, who, hours, c, l });
					expect(row.total_cents, what).toBeGreaterThan(0);
					expect(said?.total, what).toBe(real);
					expect(notice.title, what).toBe(`Price: ${real}`);
					// Once there is a draft, the page says the draft's own total.
					expect((await pricing.hooks!.bookingNotices!(ctx, { bookingId: b.id, borrowerId: who, status: 'reserved' }))[0]).toMatchObject({ title: `Price: ${real}`, text: 'From its draft invoice.' });
				}
	});

	it('says each day rate, the customer’s own, and what has none', async () => {
		const pickupAt = new Date('2027-03-01T10:00:00Z'), returnAt = new Date('2027-03-03T10:00:00Z');
		const none = await bookingPrice({ borrowerId: null, pickupAt, returnAt, gear: gear(0, 0) }, s);
		expect(none).toEqual({ rates: { [`m_${cam}`]: '$45.99 a day', [`m_${light}`]: '$12.50 a day' }, total: null, text: '', note: '' });
		const his = await bookingPrice({ borrowerId: ben, pickupAt, returnAt, gear: gear(1, 0, 2) }, s);
		expect(his!.rates[`m_${cam}`]).toBe('$40.24 a day (full rate $45.99)');
		expect(his!.total).toBe('$80.48');
		expect(his!.note).toBe('Student rates.');
		expect(his!.text).toBe('for 2 days. Not in it, no day rate yet: Apple Box');
		// Only things with no rate: no price is said, never $0.00.
		expect(await bookingPrice({ borrowerId: ada, pickupAt, returnAt, gear: gear(0, 0, 2) }, s)).toMatchObject({ total: null, text: 'No price yet: no day rate for Apple Box' });
	});

	it('with no rates at all it says what has none, never $0.00; Pricing off, and the page has no prices', async () => {
		const e = { borrowerId: ada, pickupAt: new Date('2027-03-01T10:00:00Z'), returnAt: new Date('2027-03-03T10:00:00Z'), gear: gear(1, 1) };
		await run(sql`DELETE FROM record_fields WHERE plugin = 'pricing'`, s);
		expect(await bookingPrice(e, s)).toMatchObject({ rates: {}, total: null, text: expect.stringMatching(/^No price yet: no day rate for /) });
		expect(await bookingPrice({ ...e, gear: gear(0, 0) }, s)).toMatchObject({ rates: {}, total: null, text: '' });
		await rate(cam, 100);
		expect(await bookingPrice(e, s)).not.toBeNull();
		await setEnabled('pricing', false, 1, s);
		expect(await bookingPrice(e, s)).toBeNull();
	});

	it('a draft the rental has moved on from says what it comes to now; a hand-added charge is no reason', async () => {
		const pickupAt = new Date(Date.now() + 86_400_000), returnAt = new Date(pickupAt.getTime() + 26 * 3_600_000);
		const b = await createBooking({ borrowerId: ada, pickupAt, returnAt, lines: [{ target: { modelId: light }, qty: 2 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const ctx = await hook();
		const inv = await createInvoice(ctx, b.id);
		if (!inv.ok) throw new Error(inv.message);
		const say = async () => (await pricing.hooks!.bookingNotices!(await hook(), { bookingId: b.id, borrowerId: ada, status: 'reserved' }))[0];
		expect(await say()).toMatchObject({ tone: 'info', title: 'Price: $50.00' });
		await addLine(ctx.db, inv.id, { kind: 'other', label: 'Delivery', qty: 1, unit: 2000 });
		expect(await say()).toMatchObject({ tone: 'info', text: 'From its draft invoice.' });
		expect(await setLine(b.id, { modelId: light }, 1, 1, s)).toMatchObject({ ok: true });
		// The hand-added delivery stays on it, so it is in the figure too.
		expect(await say()).toMatchObject({ tone: 'warn', title: 'Price now: $45.00', text: expect.stringContaining('still says $50.00'), action: { href: `/p/pricing/invoice?id=${inv.id}` } });
		await priceBooking(ctx, inv.id, b.id);
		expect(await say()).toMatchObject({ tone: 'info', text: 'From its draft invoice.' });
		expect(await changeReturn(b.id, new Date(returnAt.getTime() + 3 * 86_400_000), 1, new Date(), s)).toMatchObject({ ok: true });
		expect(await say()).toMatchObject({ tone: 'warn', title: 'Price now: $82.50' });
		// One already sent as a proforma isn't the rental's to change.
		await run(sql`UPDATE p_pricing_invoices SET proforma_number = 'PF-1' WHERE id = ${inv.id}`, s);
		expect(await say()).toMatchObject({ tone: 'info', text: 'From its draft invoice.' });
	});

	it('the figure is what Recalculate makes of the draft, with a discount, a waiver, tax and charges added by hand', async () => {
		let k = 0;
		for (const set of [{}, { tax_pct: 9.5 }, { tax_pct: 7.625, waiver_pct: 12, waiver_auto: true }, { currency: 'JPY', tax_pct: 10, waiver_pct: 7.5, waiver_auto: true }])
			for (const who of [ada, ben])
				for (const hand of [[], [{ kind: 'discount', label: 'Friend', qty: 1, unit: -3300 }], [{ kind: 'other', label: 'Delivery', qty: 2, unit: 2050 }, { kind: 'discount', label: 'Off', qty: 1, unit: -1000 }]]) {
					const pickupAt = new Date(Date.now() + 86_400_000 * ++k * 9), returnAt = new Date(pickupAt.getTime() + 50 * 3_600_000);
					const b = await createBooking({ borrowerId: who, pickupAt, returnAt, lines: [{ target: { modelId: cam }, qty: 2 }, { target: { modelId: light }, qty: 3 }], staffId: 1 }, s);
					if (!b.ok) throw new Error('no');
					const ctx = await hook(set);
					const inv = await createInvoice(ctx, b.id);
					if (!inv.ok) throw new Error(inv.message);
					for (const l of hand) await addLine(ctx.db, inv.id, l);
					await priceBooking(ctx, inv.id, b.id);
					const say = async () => (await pricing.hooks!.bookingNotices!(ctx, { bookingId: b.id, borrowerId: who, status: 'reserved' }))[0];
					const total = async () => { const i = (await get<{ c: number; currency: string }>(sql`SELECT total_cents AS c, currency FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!; return money(Number(i.c), i.currency); };
					expect(await say()).toMatchObject({ tone: 'info', title: `Price: ${await total()}` });
					expect(await setLine(b.id, { modelId: light }, 1, 1, s)).toMatchObject({ ok: true });
					const said = (await say()).title;
					await priceBooking(ctx, inv.id, b.id);
					expect(said, JSON.stringify([set, hand])).toBe(`Price now: ${await total()}`);
				}
	});

	it('a charge taken off by hand is a decision, not a change; when the rental does change, it is said that it comes back', async () => {
		const pickupAt = new Date(Date.now() + 86_400_000), returnAt = new Date(pickupAt.getTime() + 20 * 3_600_000);
		const b = await createBooking({ borrowerId: ada, pickupAt, returnAt, lines: [{ target: { modelId: cam }, qty: 1 }, { target: { modelId: light }, qty: 2 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const inv = await createInvoice(await hook(), b.id);
		if (!inv.ok) throw new Error(inv.message);
		const say = async () => (await pricing.hooks!.bookingNotices!(await hook(), { bookingId: b.id, borrowerId: ada, status: 'reserved' }))[0];
		await run(sql`DELETE FROM p_pricing_lines WHERE invoice_id = ${inv.id} AND target = ${'m' + light}`, s);
		expect(await say()).toMatchObject({ tone: 'info', text: 'From its draft invoice.' });
		expect(await setLine(b.id, { modelId: cam }, 2, 1, s)).toMatchObject({ ok: true });
		expect(await say()).toMatchObject({ tone: 'warn', title: 'Price now: $116.98', text: expect.stringContaining('brings back the charge that was taken off by hand') });
	});

	it('services and swaps count too, and a price put in by hand stays a decision', async () => {
		const pickupAt = new Date(Date.now() + 86_400_000), returnAt = new Date(pickupAt.getTime() + 46 * 3_600_000);
		await run(sql`UPDATE record_fields SET value = '4599' WHERE plugin = 'pricing' AND field = 'day_rate' AND entity = 'model' AND entity_id = ${light}`, s);
		const b = await createBooking({ borrowerId: ada, pickupAt, returnAt, lines: [{ target: { modelId: cam }, qty: 2 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		let extra: Array<{ label: string; qty: number; unitCents: number }> = [{ label: 'Technician day', qty: 2, unitCents: 30000 }];
		const base = await hook();
		const ctx = { ...base, core: { ...base.core, extraCharges: async () => extra } } as unknown as HookContext;
		const inv = await createInvoice(ctx, b.id);
		if (!inv.ok) throw new Error(inv.message);
		const say = async () => (await pricing.hooks!.bookingNotices!(ctx, { bookingId: b.id, borrowerId: ada, status: 'reserved' }))[0];
		const steady = { tone: 'info', text: 'From its draft invoice.' };
		// What the page says is what Recalculate then makes, and it settles.
		const agrees = async (words: string, never = 'brings back') => {
			const said = await say();
			expect(said).toMatchObject({ tone: 'warn', text: expect.stringContaining(words) });
			expect(said.text).not.toContain(never);
			await priceBooking(ctx, inv.id, b.id);
			expect(said.title).toBe(`Price now: ${money(Number((await get<{ c: number }>(sql`SELECT total_cents AS c FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!.c), 'USD')}`);
			expect(await say()).toMatchObject(steady);
		};
		expect(await say()).toMatchObject({ ...steady, title: 'Price: $783.96' });
		extra = [...extra, { label: 'Delivery', qty: 1, unitCents: 5000 }];
		await agrees('“Delivery” isn’t on it');
		extra = [...extra, { label: 'Pickup', qty: 1, unitCents: 5000 }, { label: 'Fuel', qty: 1, unitCents: 900 }];
		await agrees('“Pickup”, “Fuel” aren’t on it');
		extra = extra.map((x) => (x.label === 'Fuel' ? { ...x, unitCents: 1100 } : x));
		await agrees('something changed');
		extra = extra.slice(0, 1);
		await agrees('something changed');
		// One camera for one light at the same rate: the same sum, but the draft names the wrong gear.
		expect(await setLine(b.id, { modelId: cam }, 1, 1, s)).toMatchObject({ ok: true });
		expect(await setLine(b.id, { modelId: light }, 1, 1, s)).toMatchObject({ ok: true });
		await agrees('something changed');
		// All of it replaced by one price agreed by hand: nobody is told to undo that.
		await run(sql`DELETE FROM p_pricing_lines WHERE invoice_id = ${inv.id}`, s);
		await addLine(ctx.db, inv.id, { kind: 'service', label: 'Agreed price', qty: 1, unit: 50000 });
		expect(await setLine(b.id, { modelId: cam }, 3, 1, s)).toMatchObject({ ok: true });
		expect(await say()).toMatchObject(steady);
	});

	it('back at the counter it still says the price, and a draft never says “out” of gear that stayed', async () => {
		const pickupAt = new Date(Date.now() - 3_600_000), returnAt = new Date(pickupAt.getTime() + 20 * 3_600_000);
		const b = await createBooking({ borrowerId: ada, pickupAt, returnAt, lines: [{ target: { modelId: cam }, qty: 1 }, { target: { modelId: light }, qty: 2 }, { target: { modelId: free }, qty: 3 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const say = async (status: string) => (await pricing.hooks!.bookingNotices!(await hook(), { bookingId: b.id, borrowerId: ada, status }))[0];
		const before = await say('reserved');
		for (const c of ['CAM0', 'BOX0']) expect(await scanOut(b.id, c, 1, new Date(), s)).toMatchObject({ ok: true });
		const labels = async () => {
			const inv = await createInvoice(await hook(), b.id);
			if (!inv.ok) throw new Error(inv.message);
			const said = await priceBooking(await hook(), inv.id, b.id);
			return { id: inv.id, said, l: (await all<{ label: string }>(sql`SELECT label FROM p_pricing_lines WHERE invoice_id = ${inv.id} AND kind = 'rental' ORDER BY id`, s)).map((x) => /\(([^()]*)\)$/.exec(x.label)![1]) };
		};
		const out = await labels();
		expect(out.l[0]).toMatch(/^out /);
		expect(out.l[1]).toMatch(/^booked [^;]*$/);
		expect(out.l.join()).not.toMatch(/never/);
		await run(sql`DELETE FROM p_pricing_lines WHERE invoice_id = ${out.id}`, s);
		await run(sql`DELETE FROM p_pricing_invoices WHERE id = ${out.id}`, s);
		for (const c of ['CAM0', 'BOX0']) expect(await scanIn(c, 1, {}, s)).toMatchObject({ ok: true });
		expect(await closeRest(b.id, 1, s)).toMatchObject({ ok: true });
		expect(await say('returned')).toMatchObject({ title: before.title, text: expect.stringContaining('A late fee or damage is worked out on the invoice.') });
		const done = await labels();
		expect(done.l[0]).toMatch(/^out [^;]*$/);
		expect(done.l[1]).toMatch(/^booked .*, never went out$/);
		expect(done.l[2]).toMatch(/^out .*; 2 of 3 never went out$/);
		expect(done.said.filter((x) => /never went out/.test(x))).toEqual([expect.stringMatching(/^2 × LED Panel never went out\. It is charged as booked/), expect.stringMatching(/^2 × Apple Box never went out/)]);
	});

	it('handed over the day before, it is charged from the pickup that was booked', async () => {
		const H = 3_600_000, pickupAt = new Date(Date.now() + 26 * H), returnAt = new Date(pickupAt.getTime() + 20 * H);
		const b = await createBooking({ borrowerId: ada, pickupAt, returnAt, lines: [{ target: { modelId: cam }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const price = async () => (await bookingEstimate(await hook(), b.id))!;
		const before = await price();
		expect(await pickupNow(b.id, 1, new Date(), s)).toMatchObject({ ok: true });
		expect(await price()).toEqual(before);
		expect(await scanOut(b.id, 'CAM0', 1, new Date(), s)).toMatchObject({ ok: true });
		expect(await price()).toEqual(before);
		const inv = await createInvoice(await hook(), b.id);
		if (!inv.ok) throw new Error(inv.message);
		expect((await get<{ d: number }>(sql`SELECT rental_days AS d FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!.d).toBe(1);
		// Brought back sooner than that pickup, it is charged from when it went out.
		expect(await changeReturn(b.id, new Date(Date.now() + 5 * H), 1, new Date(), s)).toMatchObject({ ok: true });
		expect(await get(sql`SELECT booked_pickup_at FROM bookings WHERE id = ${b.id}`, s)).toEqual({ booked_pickup_at: null });
	});

	it('a pickup moved on purpose is the one charged from', async () => {
		const H = 3_600_000, pickupAt = new Date(Date.now() + 26 * H);
		const b = await createBooking({ borrowerId: ada, pickupAt, returnAt: new Date(pickupAt.getTime() + 20 * H), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const before = (await bookingEstimate(await hook(), b.id))!;
		expect(await movePickup(b.id, new Date(Date.now() + H), 1, new Date(), s)).toMatchObject({ ok: true });
		expect((await bookingEstimate(await hook(), b.id))!.totalCents).toBeGreaterThan(before.totalCents);
	});

	it('inside the grace period a scan back isn’t called late; past it, it is', async () => {
		const H = 3_600_000, returnAt = new Date(Date.now() + 2 * H);
		for (const [h, words] of [[0.5, /inside the 1-hour grace period/], [2, /Late: it was due back/]] as const) {
			const b = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() - H), returnAt, lines: [{ target: { modelId: cam }, qty: 1 }], staffId: 1 }, s);
			if (!b.ok) throw new Error('no');
			expect(await scanOut(b.id, 'CAM0', 1, new Date(), s)).toMatchObject({ ok: true });
			const r = await scanIn('CAM0', 1, { now: new Date(returnAt.getTime() + h * H) }, s);
			expect(r.message).toMatch(words);
			if (h < 1) expect(r.message).not.toMatch(/Late/);
		}
	});

	it('a late fee is for the pieces that came back late, each for its own days, never for gear that stayed or was on time', async () => {
		const H = 3_600_000, returnAt = new Date(Date.now() + 20 * H);
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() - H), returnAt, lines: [{ target: { modelId: cam }, qty: 1 }, { target: { modelId: light }, qty: 2 }, { target: { modelId: free }, qty: 3 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const rate = async (m: number) => Number((await get<{ c: number }>(sql`SELECT day_cents AS c FROM p_pricing_rates WHERE target = ${'m' + m}`, s))!.c);
		const lights = await all<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${light} ORDER BY id`, s);
		for (const c of ['CAM0', lights[0].code, lights[1].code]) expect(await scanOut(b.id, c, 1, new Date(), s), c).toMatchObject({ ok: true });
		for (const c of ['CAM0', lights[0].code, lights[1].code]) expect(await scanIn(c, 1, {}, s), c).toMatchObject({ ok: true });
		const backAt = (code: string, h: number) => run(sql`UPDATE assignments SET in_at = ${new Date(returnAt.getTime() + h * H).toISOString()} WHERE item_id = (SELECT id FROM items WHERE code = ${code})`, s);
		const ctx = async () => { const c = await hook(); return { ...c, settings: { ...c.settings, late_pct: 50, grace_hours: 1 } }; };
		const inv = await createInvoice(await ctx(), b.id);
		if (!inv.ok) throw new Error(inv.message);
		const late = async () => { await priceBooking(await ctx(), inv.id, b.id); return all<{ label: string; amount_cents: number }>(sql`SELECT label, amount_cents FROM p_pricing_lines WHERE invoice_id = ${inv.id} AND kind = 'late'`, s); };
		expect(await late()).toEqual([]);
		// Half an hour is inside the grace period; one light is a day late.
		await backAt('CAM0', 0.5); await backAt(lights[0].code, 2);
		expect(await late()).toEqual([{ label: 'Back 1 day late, 1 of 6 pieces (50% of the day rate a day)', amount_cents: Math.round((await rate(light)) / 2) }]);
		await backAt('CAM0', 50);
		expect(await late()).toEqual([{ label: 'Back up to 3 days late, 2 of 6 pieces (50% of the day rate a day)', amount_cents: Math.round(((await rate(light)) + 3 * (await rate(cam))) / 2) }]);
	});

	it('nothing for gear without a rate once it is back, and nothing once cancelled', async () => {
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() + 3_600_000), returnAt: new Date(Date.now() + 90_000_000), lines: [{ target: { modelId: free }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no');
		const say = async (status: string) => pricing.hooks!.bookingNotices!(await hook(), { bookingId: b.id, borrowerId: ada, status } as never);
		expect((await say('reserved'))[0]).toMatchObject({ title: 'No price yet' });
		expect(await say('returned')).toEqual([]);
		expect(await say('cancelled')).toEqual([]);
	});
});

describe('a late return', () => {
	const H = 3_600_000;
	/** A camera handed over for 20 hours. */
	const back = async () => {
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() - H), returnAt: new Date(Date.now() + 20 * H), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error(JSON.stringify(b.problems));
		expect(await scanOut(b.id, 'CAM0', 1, new Date(), s)).toMatchObject({ ok: true });
		return b.id;
	};
	/** Back 50 hours after it was due. */
	const home = async (id: number) => {
		expect(await scanIn('CAM0', 1, {}, s)).toMatchObject({ ok: true });
		await run(sql`UPDATE assignments SET in_at = ${new Date(Date.now() + 70 * H).toISOString()} WHERE booking_id = ${id}`, s);
	};
	const said = async (id: number, status = 'returned') => pricing.hooks!.bookingNotices!(await hook({ late_pct: 100 }), { bookingId: id, borrowerId: ada, status });
	it('is said on the rental beside its draft: the figure Recalculate then makes', async () => {
		const id = await back(), ctx = await hook({ late_pct: 100 });
		const inv = await createInvoice(ctx, id);
		if (!inv.ok) throw new Error(inv.message);
		expect((await said(id, 'out'))[0].title).not.toContain('Price now');
		await home(id);
		const [n] = await said(id);
		expect(n).toMatchObject({ tone: 'warn', text: expect.stringContaining('it came back late, and the late fee') });
		await priceBooking(ctx, inv.id, id);
		const row = (await get<{ c: number }>(sql`SELECT total_cents AS c FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!;
		expect(n.title).toBe(`Price now: ${money(Number(row.c), 'USD')}`);
		expect((await said(id))[0]).toMatchObject({ tone: 'info', title: `Price: ${money(Number(row.c), 'USD')}` });
	});
	it('after the invoice went out, it says the late fee isn’t billed yet, until an invoice has it', async () => {
		const id = await back(), ctx = await hook({ late_pct: 100 });
		const inv = await createInvoice(ctx, id);
		if (!inv.ok) throw new Error(inv.message);
		await run(sql`UPDATE p_pricing_invoices SET status = 'open', number = 'INV-9' WHERE id = ${inv.id}`, s);
		await home(id);
		expect((await said(id)).map((n) => n.title).join()).toMatch(/Back late: \$\d+\.\d\d late fee not billed yet/);
		await addLine(ctx.db, inv.id, { kind: 'late', label: 'Late', qty: 1, unit: 999_900 });
		expect((await said(id)).map((n) => n.title).join()).not.toContain('Back late');
	});
});
