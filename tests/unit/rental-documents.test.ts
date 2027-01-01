// Documents for rental houses (Pricing): numbering rules (never a number twice, a yearly reset), billing in parts
// (the parts never add up to more than the whole; the last bills exactly what is left: a property test), quote versions
// (choosing one accepts it only; an expired or decided quote can't be chosen), contracts (the customer signs first,
// staff countersign, signatures can't be changed, the PDF carries a fingerprint), proformas (a PF number, never one from
// the invoice sequence) and counter receipts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { pluginDb, saveSettings, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { setSetting } from '../../src/lib/server/settings';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pricing, createInvoice, issueInvoice, recordPayment, type Invoice } from '../../src/plugins/pricing/index';
import { createQuote, quoteActions, addQuoteLine, sendQuote, acceptQuote, declineQuote, invoiceFromQuote, type Quote } from '../../src/plugins/pricing/quotes';
import { addVersion } from '../../src/plugins/pricing/versions';
import { claimNumber, formatNumber, planNumber, readRule, saveRule } from '../../src/plugins/pricing/numbering';
import { leftOf, planPart, readShare, shareWords, type Ask, type Part } from '../../src/plugins/pricing/partial';
import { chooseProblem, contractSignProblem, contractState, groupState, nextLetter, versionNumber } from '../../src/plugins/pricing/rental-docs';
import { makePart, makeProforma, deliveryTable, receiptFor, wholeOf } from '../../src/plugins/pricing/documents';
import { contractPdf, makeContract, readContractSignature, signContract, K, type Contract } from '../../src/plugins/pricing/contracts';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

describe('numbering (pure)', () => {
	it('formats, skips what is taken, and starts again each year', () => {
		expect(formatNumber('INV', '2026', 7)).toBe('INV-2026-0007');
		expect(formatNumber('PF', null, 12345)).toBe('PF-12345');
		const rule = { prefix: 'INV', next: 3, yearly: true, year: '2026' };
		expect(planNumber(rule, '2026', () => false).number).toBe('INV-2026-0003');
		// Set lower than a number in use: it skips ahead, never reuses.
		const taken = new Set(['INV-2026-0003', 'INV-2026-0004']);
		expect(planNumber(rule, '2026', (n) => taken.has(n))).toMatchObject({ number: 'INV-2026-0005', rule: { next: 6 } });
		expect(planNumber(rule, '2027', () => false)).toMatchObject({ number: 'INV-2027-0001', rule: { next: 2, year: '2027' } });
		expect(planNumber({ ...rule, yearly: false }, '2027', () => false).number).toBe('INV-0003');
	});
	it('refuses a bad prefix or next number in words', () => {
		const f = new FormData();
		f.set('prefix', 'in v');
		f.set('next', '0');
		const r = readRule(f, 'invoice');
		expect(r.ok).toBe(false);
		if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['next', 'prefix']);
		f.set('prefix', 'rent');
		f.set('next', '40');
		f.set('yearly', 'yes');
		expect(readRule(f, 'invoice')).toEqual({ ok: true, rule: { prefix: 'RENT', next: 40, yearly: true } });
	});
});

describe('billing in parts (pure)', () => {
	const w = { subtotal: 100000, tax: 8250 };
	it('50% now, then the rest, adds up to the whole to the cent', () => {
		const a = planPart(w, [], { kind: 'percent', bp: 5000 }, 'USD');
		expect(a).toEqual({ ok: true, subtotal: 50000, tax: 4125, total: 54125, last: false });
		const b = planPart(w, [a as Part], { kind: 'rest' }, 'USD');
		expect(b).toEqual({ ok: true, subtotal: 50000, tax: 4125, total: 54125, last: true });
	});
	it('a period bills the rental’s days in it', () => {
		const day = 86_400_000;
		const r = planPart(w, [], { kind: 'period', start: 0, end: 4 * day, from: 0, to: day }, 'USD');
		expect(r).toMatchObject({ ok: true, total: 27063, last: false });
	});
	it('refuses: nothing left, a share of nothing, a period outside the dates', () => {
		expect(planPart(w, [{ subtotal: 100000, tax: 8250 }], { kind: 'rest' }, 'USD')).toMatchObject({ ok: false, reason: expect.stringMatching(/Everything has been billed/) });
		expect(planPart(w, [], { kind: 'percent', bp: 0 }, 'USD')).toMatchObject({ ok: false });
		expect(planPart(w, [], { kind: 'period', start: 0, end: 10, from: 20, to: 30 }, 'USD')).toMatchObject({ ok: false, reason: expect.stringMatching(/outside/) });
		expect(planPart({ subtotal: 0, tax: 0 }, [], { kind: 'rest' }, 'USD')).toMatchObject({ ok: false });
		expect(readShare('50')).toBe(5000);
		expect(readShare('12.5%')).toBe(1250);
		expect(readShare('101')).toBeNull();
		expect(shareWords(1250)).toBe('12.5%');
	});
	it('property: random asks never bill more than the whole, and the last closes it exactly', () => {
		let seed = 42;
		const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
		for (let run = 0; run < 2000; run++) {
			const cur = rnd() < 0.1 ? 'JPY' : 'USD';
			const sub = cur === 'JPY' ? Math.floor(rnd() * 5000) * 100 : Math.floor(rnd() * 5_000_000);
			const whole = { subtotal: sub, tax: cur === 'JPY' ? Math.floor(rnd() * 50) * 100 : Math.floor(sub * rnd() * 0.15) };
			const parts: Part[] = [];
			for (let i = 0; i < 30; i++) {
				const ask: Ask = rnd() < 0.15 ? { kind: 'rest' } : rnd() < 0.5 ? { kind: 'percent', bp: 1 + Math.floor(rnd() * 10000) } : { kind: 'period', start: 0, end: 1000, from: Math.floor(rnd() * 900), to: 1000 - Math.floor(rnd() * 100) };
				const r = planPart(whole, parts, ask, cur);
				if (!r.ok) break;
				expect(r.subtotal).toBeGreaterThanOrEqual(0);
				expect(r.tax).toBeGreaterThanOrEqual(0);
				parts.push({ subtotal: r.subtotal, tax: r.tax });
				const left = leftOf(whole, parts);
				expect(left.subtotal).toBeGreaterThanOrEqual(0);
				expect(left.tax).toBeGreaterThanOrEqual(0);
				if (r.last) {
					expect(left).toEqual({ subtotal: 0, tax: 0 });
					break;
				}
			}
			const end = planPart(whole, parts, { kind: 'rest' }, cur);
			if (end.ok) {
				const all = [...parts, end];
				expect(all.reduce((n, p) => n + p.subtotal, 0)).toBe(whole.subtotal);
				expect(all.reduce((n, p) => n + p.tax, 0)).toBe(whole.tax);
			}
		}
	});
});

describe('versions and contract signing (pure)', () => {
	const today = '2026-12-09';
	const v = (id: number, version: string, status: string, valid_until = '2026-12-20', version_state: string | null = null) => ({ id, version, status, valid_until, version_state });
	it('letters, numbers and who may choose', () => {
		expect(nextLetter(['A', 'B'])).toBe('C');
		expect(nextLetter(['A', 'B', 'C', 'D', 'E'])).toBeNull();
		expect(versionNumber('Q-2026-0004', 'B', 2)).toBe('Q-2026-0004-B');
		expect(versionNumber('Q-2026-0004', 'A', 1)).toBe('Q-2026-0004');
		expect(chooseProblem([v(1, 'A', 'sent'), v(2, 'B', 'sent')], 2, today)).toBeNull();
		expect(chooseProblem([v(1, 'A', 'accepted'), v(2, 'B', 'declined', '2026-12-20', 'not_chosen')], 2, today)).toMatch(/Version A was chosen/);
		expect(chooseProblem([v(1, 'A', 'sent', '2026-12-01'), v(2, 'B', 'sent', '2026-12-01')], 1, today)).toMatch(/expired/);
		expect(chooseProblem([v(1, 'A', 'declined'), v(2, 'B', 'declined')], 1, today)).toMatch(/declined/);
		expect(chooseProblem([v(1, 'A', 'sent')], 9, today)).toMatch(/isn’t part/);
		expect(groupState([v(1, 'A', 'accepted'), v(2, 'B', 'declined', '', 'not_chosen')], today)).toBe('accepted');
	});
	it('the customer signs first, then staff, once each', () => {
		expect(contractState({ status: 'issued' }, [])).toBe('issued');
		expect(contractSignProblem('issued', 'staff')).toMatch(/customer signs first/);
		expect(contractSignProblem('issued', 'customer')).toBeNull();
		expect(contractSignProblem(contractState({ status: 'issued' }, ['customer']), 'customer')).toMatch(/already/);
		expect(contractSignProblem(contractState({ status: 'issued' }, ['customer', 'staff']), 'staff')).toMatch(/both sides/);
		expect(contractSignProblem(contractState({ status: 'void' }, []), 'customer')).toMatch(/voided/);
		const f = new FormData();
		expect(readContractSignature(f, true)).toMatchObject({ ok: false, errors: { name: expect.any(String), agree: expect.any(String), drawing: expect.any(String) } });
		f.set('name', 'Avery Example');
		f.set('agree', 'yes');
		f.set('no_draw', 'yes');
		expect(readContractSignature(f, true)).toEqual({ ok: true, name: 'Avery Example', drawing: null });
	});
});

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-rental-docs'));
	useStore(s);
	setPluginSource(() => [pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	await setEnabled('pricing', true, 1, s);
});

async function setup() {
	const m = await modelId('Camera', 'Cameras', s);
	for (const code of ['CAM001', 'CAM002']) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code}, 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '2500' FROM models WHERE id = ${m}`, s);
	const b = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery Example', 'avery@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
	const settings = { ...(await settingsFor('pricing', s)), tax_pct: 8.25 };
	const ctx = { db: pluginDb(s), settings, now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1, terms: {}, url: new URL('https://x.example/p/pricing'), staffRole: 'admin' as const };
	const pickup = new Date(Date.now() + 86_400_000);
	const bk = await createBooking({ borrowerId: b, pickupAt: pickup, returnAt: new Date(pickup.getTime() + 4 * 86_400_000), lines: [{ target: { modelId: m }, qty: 2 }], staffId: 1 }, s);
	if (!bk.ok) throw new Error('no booking');
	return { m, b, ctx, booking: bk.id };
}
const quote = async (id: number) => (await get<Quote>(sql`SELECT * FROM p_pricing_quotes WHERE id = ${id}`, s))!;

describe('the documents, written', () => {
	it('numbers are claimed in order, follow a saved rule, and a register refuses one twice', async () => {
		const { ctx } = await setup();
		const y = new Date().getUTCFullYear();
		expect(await claimNumber(ctx, 'delivery', 1)).toBe(`DN-${y}-0001`);
		expect(await claimNumber(ctx, 'delivery', 2)).toBe(`DN-${y}-0002`);
		await saveRule(ctx.db, 'delivery', { prefix: 'PICK', next: 1, yearly: false, year: null });
		expect(await claimNumber(ctx, 'delivery', 3)).toBe('PICK-0001');
		// Set back to a number already handed out: skipped, never reused.
		await saveRule(ctx.db, 'delivery', { prefix: 'DN', next: 1, yearly: true, year: String(y) });
		expect(await claimNumber(ctx, 'delivery', 4)).toBe(`DN-${y}-0003`);
		await expect(ctx.db.run(`INSERT INTO p_pricing_numbers (number, kind, ref, at) VALUES (?, 'delivery', 5, ?)`, `DN-${y}-0003`, new Date().toISOString())).rejects.toThrow();
	});

	it('two versions sent together; choosing B accepts B only; A can’t be chosen after', async () => {
		const { ctx, b } = await setup();
		const q = await createQuote(ctx as never, { borrowerId: b } as never);
		if (!q.ok) throw new Error(q.message);
		await addQuoteLine(ctx.db, q.id, { kind: 'other', label: 'Lights package', qty: 1, days: 1, rate: 10000 } as never);
		const v = await addVersion(ctx as never, q.id, false);
		if (!v.ok) throw new Error(v.message);
		await addQuoteLine(ctx.db, v.id, { kind: 'other', label: 'Lights and grip package', qty: 1, days: 1, rate: 15000 } as never);
		const sent = await sendQuote(ctx as never, q.id);
		expect(sent).toMatchObject({ ok: true });
		const A = await quote(q.id), B = await quote(v.id);
		expect([A.version, B.version]).toEqual(['A', 'B']);
		expect(A.number).toMatch(/^Q-\d{4}-0001-A$/);
		expect(B.number).toBe(A.number!.replace(/-A$/, '-B'));
		const pub = { db: ctx.db, core: coreFor(null, s), now: new Date(), zone: 'UTC' };
		expect(await acceptQuote(pub, A.token, v.id)).toMatchObject({ ok: true, message: expect.stringMatching(/version B/) });
		expect((await quote(v.id)).status).toBe('accepted');
		expect(await quote(q.id)).toMatchObject({ status: 'declined', version_state: 'not_chosen' });
		expect(await acceptQuote(pub, A.token, q.id)).toMatchObject({ ok: false, message: expect.stringMatching(/Version B was chosen/) });
		expect(await declineQuote(pub, A.token)).toMatchObject({ ok: false });
	});

	it('an expired quote with versions can’t be chosen', async () => {
		const { ctx, b } = await setup();
		const q = await createQuote(ctx as never, { borrowerId: b } as never);
		if (!q.ok) throw new Error(q.message);
		await addQuoteLine(ctx.db, q.id, { kind: 'other', label: 'Fee', qty: 1, days: 1, rate: 1000 } as never);
		const v = await addVersion(ctx as never, q.id, true);
		if (!v.ok) throw new Error(v.message);
		await sendQuote(ctx as never, q.id);
		const later = { db: ctx.db, core: coreFor(null, s), now: new Date(Date.now() + 400 * 86_400_000), zone: 'UTC' };
		expect(await acceptQuote(later, (await quote(q.id)).token, v.id)).toMatchObject({ ok: false, expired: true });
	});

	it('billing in parts: 50% then the rest equals the whole; a third part is refused', async () => {
		const { ctx, booking } = await setup();
		const a = await makePart(ctx, booking, { kind: 'percent', bp: 5000 }, '50% of the total');
		if (!a.ok) throw new Error(a.message);
		const b2 = await makePart(ctx, booking, { kind: 'rest' }, 'what is left');
		if (!b2.ok) throw new Error(b2.message);
		expect(b2.last).toBe(true);
		// Each part says what it is for: the gear on the booking, by name.
		const gear = await all<{ name: string }>(sql`SELECT m.name FROM booking_lines l JOIN models m ON m.id = l.model_id WHERE l.booking_id = ${booking}`, s);
		const lines = await all<{ detail: string | null }>(sql`SELECT detail FROM p_pricing_lines WHERE invoice_id IN (${a.id}, ${b2.id})`, s);
		expect(gear.length).toBeGreaterThan(0);
		expect(lines).toHaveLength(2);
		for (const l of lines) for (const g of gear) expect(l.detail).toContain(g.name);
		const plan = (await get<{ subtotal_cents: number; tax_cents: number }>(sql`SELECT subtotal_cents, tax_cents FROM p_pricing_part_plans WHERE booking_id = ${booking}`, s))!;
		const sum = (await get<{ n: number }>(sql`SELECT sum(total_cents) AS n FROM p_pricing_invoices WHERE part_plan_id IS NOT NULL`, s))!;
		expect(Number(sum.n)).toBe(plan.subtotal_cents + plan.tax_cents);
		expect(await makePart(ctx, booking, { kind: 'rest' }, 'x')).toMatchObject({ ok: false, message: expect.stringMatching(/Everything has been billed/) });
		expect(await issueInvoice(ctx as never, a.id)).toMatchObject({ ok: true });
	});

	it('a proforma takes a PF number, not an invoice number; issuing converts it', async () => {
		const { ctx, booking } = await setup();
		const p = await makePart(ctx, booking, { kind: 'percent', bp: 10000 }, 'all of it');
		if (!p.ok) throw new Error(p.message);
		const pf = await makeProforma(ctx, p.id);
		expect(pf).toMatchObject({ ok: true, number: expect.stringMatching(/^PF-\d{4}-0001$/) });
		expect(await makeProforma(ctx, p.id)).toMatchObject({ ok: false });
		const inv = await issueInvoice(ctx as never, p.id);
		expect(inv).toMatchObject({ ok: true, number: expect.stringMatching(/^INV-\d{4}-0001$/) });
	});

	it('a counter receipt for a hand payment, once; none for a card payment online', async () => {
		const { ctx, booking } = await setup();
		const p = await makePart(ctx, booking, { kind: 'percent', bp: 10000 }, 'all');
		if (!p.ok) throw new Error(p.message);
		await issueInvoice(ctx as never, p.id);
		await recordPayment(ctx.db, ctx.core, ctx.now, { invoiceId: p.id, amountCents: 1000, currency: 'USD', provider: 'cash', providerRef: 'cash-1' }, 1);
		await recordPayment(ctx.db, ctx.core, ctx.now, { invoiceId: p.id, amountCents: 1000, currency: 'USD', provider: 'stripe', providerRef: 'pi_1' }, 1);
		const cash = (await get<{ id: number }>(sql`SELECT id FROM p_pricing_payments WHERE provider = 'cash'`, s))!.id;
		const card = (await get<{ id: number }>(sql`SELECT id FROM p_pricing_payments WHERE provider = 'stripe'`, s))!.id;
		const r1 = await receiptFor(ctx, cash, 1);
		expect(r1).toMatch(/^RC-\d{4}-0001$/);
		expect(await receiptFor(ctx, cash, 1)).toBe(r1);
		expect(await receiptFor(ctx, card, 1)).toBeNull();
	});

	it('what is signed for is what is billed: the damage waiver is on the contract as it is on the invoice', async () => {
		const { ctx, booking } = await setup();
		const at = (settings: object) => ({ ...ctx, settings: { ...ctx.settings, waiver_pct: 10, ...settings } }) as never;
		const plain = await wholeOf(at({}), booking), auto = await wholeOf(at({ waiver_auto: true }), booking);
		if (!plain.ok || !auto.ok) throw new Error('no price');
		// Not added by itself: not there. Added by itself: 10% more before tax.
		expect(auto.subtotal).toBe(Math.round(plain.subtotal * 1.1));
		expect(auto.lines.some((l) => 'kind' in l && l.kind === 'waiver')).toBe(true);
		// An invoice made with it: the same total, whatever the setting says since; taken off there, off here.
		const inv = await createInvoice(at({ waiver_auto: true }), booking);
		if (!inv.ok) throw new Error(inv.message);
		const total = async () => (await get<{ n: number }>(sql`SELECT total_cents AS n FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!.n;
		const later = await wholeOf(at({}), booking);
		expect(later).toMatchObject({ ok: true, subtotal: auto.subtotal });
		expect(later.ok && later.subtotal + later.tax).toBe(await total());
		await ctx.db.run('UPDATE p_pricing_invoices SET waiver_bp = NULL WHERE id = ?', inv.id);
		expect(await wholeOf(at({ waiver_auto: true }), booking)).toMatchObject({ ok: true, subtotal: plain.subtotal });
	});

	it('a contract: the customer signs, staff countersign, nobody signs twice, the PDF has a fingerprint', async () => {
		const { ctx, booking } = await setup();
		const made = await makeContract(ctx as never, { bookingId: booking }, 0);
		if (!made.ok) throw new Error(made.message);
		expect(made.number).toMatch(/^CT-\d{4}-0001$/);
		expect(await makeContract(ctx as never, { bookingId: booking }, 0)).toMatchObject({ ok: false, message: expect.stringMatching(/live/) });
		const c = (await get<Contract>(sql`SELECT * FROM ${sql.raw(K)} WHERE id = ${made.id}`, s))!;
		expect(await signContract(ctx, c, 'staff', 'Admin', null, 1)).toMatchObject({ ok: false, message: expect.stringMatching(/customer signs first/) });
		const drawn = async () => (await pdfText((await contractPdf(ctx, c)).body as Uint8Array)).flat().join(' ');
		expect(await drawn()).toMatch(/not signed/i);
		expect(await signContract(ctx, c, 'customer', 'Avery Example', null, null)).toEqual({ ok: true });
		expect(await drawn()).toMatch(/signed by customer/i);
		expect(await signContract(ctx, c, 'customer', 'Someone Else', null, null)).toMatchObject({ ok: false });
		expect(await signContract(ctx, c, 'staff', 'Admin', null, 1)).toEqual({ ok: true });
		await expect(ctx.db.run(`UPDATE p_pricing_contract_signatures SET name = 'X'`)).rejects.toThrow();
		const pdf = await contractPdf(ctx, c);
		const text = (await pdfText(pdf.body as Uint8Array)).flat().join(' ');
		expect(text).toMatch(/Rental contract/);
		expect(text).toMatch(/Fingerprint: [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}/);
		expect(text).toMatch(/Avery Example/);
	});

	it('a contract keeps the dates as they read when it was made, a line for each', async () => {
		const { ctx, booking } = await setup();
		const made = await makeContract({ ...ctx, terms: { booking: 'Rental' } } as never, { bookingId: booking }, 0);
		if (!made.ok) throw new Error(made.message);
		const c = (await get<Contract>(sql`SELECT * FROM ${sql.raw(K)} WHERE id = ${made.id}`, s))!;
		const words = async (over: object) => (await pdfText((await contractPdf({ ...ctx, terms: { booking: 'Rental' }, ...over }, c)).body as Uint8Array)).flat();
		const before = await words({});
		expect(before).toContain(`For rental #${booking}`);
		expect(before.filter((x) => /^to \w{3}, \w{3} \d+, \d{4}, .*[AP]M$/.test(x))).toHaveLength(1);
		expect(before).toContain('4 days');
		expect(await words({ zone: 'Pacific/Auckland', terms: { booking: 'Loan' } })).toEqual(before);
		// Read again two years on, it still says the same.
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.now() + 2 * 365 * 86_400_000) });
		try {
			expect(await words({})).toEqual(before);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a quote written by hand says the price list once above, and on a line only what differs', async () => {
		const { ctx, b, m } = await setup();
		const at = ctx.now.toISOString();
		const list = Number((await run(sql`INSERT INTO p_pricing_lists (name, off_bp, created_at, updated_at) VALUES ('House', 1500, ${at}, ${at})`, s)).lastInsertRowid);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'price_list', 'borrower', id, created_at, ${String(list)} FROM borrowers WHERE id = ${b}`, s);
		const q = await createQuote(ctx, { borrowerId: b });
		if (!q.ok) throw new Error(q.message);
		const add = async (v: Record<string, string>) => {
			const f = new FormData();
			for (const [k, x] of Object.entries({ id: String(q.id), qty: '1', days: '2', ...v })) f.set(k, x);
			expect(await quoteActions.addLine({ ...ctx, form: f } as never)).toMatchObject({ ok: true });
		};
		const said = async () => ({ about: JSON.parse((await get<{ about: string | null }>(sql`SELECT about FROM p_pricing_quotes WHERE id = ${q.id}`, s))!.about ?? 'null'), lines: (await all<{ detail: string | null }>(sql`SELECT detail FROM p_pricing_quote_lines WHERE quote_id = ${q.id} ORDER BY id`, s)).map((l) => l.detail) });
		await add({ gear: `m${m}` });
		await add({ gear: `m${m}` });
		expect(await said()).toEqual({ about: { rates: 'House rate: 15% off' }, lines: [null, null] });
		await add({ gear: `m${m}`, rate: '20.00' });
		expect((await said()).lines).toEqual([null, null, 'At a price of its own']);
		// The list's lines go: nothing is left to say it of.
		for (const l of await all<{ id: number }>(sql`SELECT id FROM p_pricing_quote_lines WHERE quote_id = ${q.id} ORDER BY id LIMIT 2`, s)) {
			const f = new FormData();
			f.set('id', String(q.id)); f.set('line', String(l.id));
			expect(await quoteActions.removeLine({ ...ctx, form: f } as never)).toMatchObject({ ok: true });
		}
		expect(await said()).toEqual({ about: null, lines: [null] });
	});

	it('a paper that isn’t there is a 404 in words, and an issued invoice’s page says what went out since', async () => {
		const { ctx, booking } = await setup();
		for (const f of ['invoice.pdf', 'quote.pdf', 'credit.pdf', 'proforma.pdf', 'receipt.pdf', 'delivery.pdf', 'contract.pdf']) expect((await pricing.files![f].make({ ...ctx, url: new URL('http://x/?id=999') } as never)).missing, f).toMatch(/^There is no such/);
		const inv = await createInvoice(ctx as never, booking);
		if (!inv.ok) throw new Error(inv.message);
		expect(await issueInvoice(ctx as never, inv.id)).toMatchObject({ ok: true });
		const shown = async () => JSON.stringify(await pricing.pages!.invoice.load!({ ...ctx, url: new URL(`http://x/?id=${inv.id}`) } as never));
		expect(await shown()).not.toContain('Handed over since');
		const r = await scanOut(booking, 'CAM001', null, new Date(Date.now() + 86_400_000), s);
		if (!r.ok) throw new Error(r.message);
		expect(await shown()).toContain('Handed over since this was issued: Camera CAM001. The invoice stays as it was sent.');
	});

	it('the contract names the program as the first party, with its address and tax ID, kept after a rename', async () => {
		await setSetting('name', 'Lumen Rentals', s);
		const { ctx, booking } = await setup();
		const made = await makeContract({ ...ctx, settings: { ...ctx.settings, from_details: '12 Harbor St, Long Beach CA 90802\nTax ID 12-3456789' } } as never, { bookingId: booking }, 0);
		if (!made.ok) throw new Error(made.message);
		await setSetting('name', 'Renamed Later Inc', s);
		const c = (await get<Contract>(sql`SELECT * FROM ${sql.raw(K)} WHERE id = ${made.id}`, s))!;
		const text = (await pdfText((await contractPdf(ctx, c)).body as Uint8Array)).flat().join(' ');
		expect(text).toMatch(/Between/);
		expect(text).toContain('Lumen Rentals');
		expect(text).toContain('12 Harbor St, Long Beach CA 90802');
		expect(text).toContain('Tax ID 12-3456789');
		expect(text).toContain('For Lumen Rentals');
		expect(text).not.toContain('the program');
		expect(text).not.toContain('Renamed Later');
	});

	it('a tax rate of 8.875% is kept exactly: the invoice taxes $88.75 per $1,000 and prints Tax (8.875%)', async () => {
		const { ctx, booking } = await setup();
		const tctx = { ...ctx, settings: { ...ctx.settings, tax_pct: 8.875 } };
		const inv = await createInvoice(tctx as never, booking);
		if (!inv.ok) throw new Error(inv.message);
		const row = (await get<{ subtotal_cents: number; tax_cents: number; tax_rate_mp: number }>(sql`SELECT subtotal_cents, tax_cents, tax_rate_mp FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!;
		expect(row.tax_rate_mp).toBe(8875);
		expect(row.tax_cents).toBe(Math.floor((row.subtotal_cents * 8875 + 50000) / 100000));
		const pdf = await pricing.files!['invoice.pdf'].make({ ...tctx, url: new URL(`https://x.example/p/pricing/files/invoice.pdf?id=${inv.id}`) } as never);
		expect((await pdfText(pdf.body as Uint8Array)).flat().join(' ')).toContain('Tax (8.875%)');
		// The settings form refuses a fourth decimal in words, and keeps three as typed.
		const now = await settingsFor('pricing', s);
		const f = (v: string) => {
			const x = new FormData();
			for (const fl of pricing.settings ?? []) {
				const val = now[fl.key];
				if (fl.type === 'boolean') { if (val) x.set(fl.key, 'yes'); } else x.set(fl.key, String(val ?? ''));
			}
			x.set('tax_pct', v);
			return x;
		};
		expect(await saveSettings('pricing', f('8.8755'), 1, s)).toMatchObject({ ok: false, message: expect.stringMatching(/at most 3 decimals/) });
		expect(await saveSettings('pricing', f('8.875'), 1, s)).toMatchObject({ ok: true });
		expect((await settingsFor('pricing', s)).tax_pct).toBe(8.875);
	});

	it('the delivery note names each line, with what is not picked yet', async () => {
		const { ctx, booking } = await setup();
		const note = await deliveryTable(ctx.core, booking);
		expect(note.pieces).toBe(2);
		expect(note.table.rows).toEqual([{ group: 'Not picked yet', value: '2 pieces' }, ['2', 'Camera', '']]);
	});
});

describe('a contract and an invoice of one rental say one total', () => {
	const invoice = async (id: number) => (await get<Invoice>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${id}`, s))!;
	const change = async (ctx: Awaited<ReturnType<typeof setup>>['ctx'], id: number, kind: string, label: string, amount: string) => {
		const f = new FormData();
		for (const [k, v] of Object.entries({ id: String(id), kind, label, amount })) f.set(k, v);
		const r = await pricing.pages!['invoice'].actions!.addLine({ ...ctx, url: new URL(`https://x.example/p/pricing/invoice?id=${id}`), staffRole: 'admin', terms: {}, form: f } as never);
		expect(r, `${label}: ${JSON.stringify(r)}`).toMatchObject({ ok: true });
	};
	const page = async (ctx: object, id: number) => JSON.stringify(await pricing.pages!['contract'].load!({ ...ctx, url: new URL(`https://x.example/p/pricing/contract?id=${id}`), staffRole: 'admin', terms: {}, form: new FormData() } as never));

	for (const issued of [false, true])
		it(`with a delivery and a discount added by hand, ${issued ? 'once it is issued' : 'on a draft'}`, async () => {
			const { ctx: plain, booking } = await setup();
			const ctx = { ...plain, settings: { ...plain.settings, waiver_pct: 10, waiver_auto: true } };
			const made = await createInvoice(ctx as never, booking);
			if (!made.ok) throw new Error(made.message);
			const bare = (await invoice(made.id)).total_cents;
			await change(ctx, made.id, 'other', 'Delivery', '35.00');
			await change(ctx, made.id, 'discount', 'Regular customer', '10.00');
			if (issued) expect(await issueInvoice(ctx as never, made.id)).toMatchObject({ ok: true });
			const inv = await invoice(made.id);
			expect(inv.total_cents).not.toBe(bare);
			const c = await makeContract(ctx as never, { bookingId: booking }, 0);
			if (!c.ok) throw new Error(c.message);
			const body = JSON.parse((await get<{ body: string }>(sql`SELECT body FROM ${sql.raw(K)} WHERE id = ${c.id}`, s))!.body);
			expect(body).toMatchObject({ subtotal: inv.subtotal_cents, tax: inv.tax_cents, total: inv.total_cents });
			expect(body.lines.map((l: { name: string }) => l.name)).toEqual(expect.arrayContaining(['Delivery', 'Regular customer']));
			expect(body.lines.reduce((n: number, l: { amount: number }) => n + l.amount, 0)).toBe(inv.subtotal_cents);
			expect(await page(ctx, c.id)).not.toContain('another total');
			// The one thrown away while it was priced is gone, and the draft is as it was.
			expect((await all(sql`SELECT id FROM p_pricing_invoices`, s)).length).toBe(1);
			if (issued) return;
			await change(ctx, made.id, 'other', 'Second delivery', '20.00');
			expect(await page(ctx, c.id)).toContain('It says another total than the invoice');
			// A late fee came after what was signed: no disagreement.
			await ctx.db.run(`INSERT INTO p_pricing_lines (invoice_id, kind, label, qty, unit_cents, amount_cents, sort) VALUES (?, 'late', 'Late', 1, 100, 100, 99)`, made.id);
			expect(await page(ctx, c.id)).not.toContain('another total');
		});

	it('made from a quote whose invoice was changed since: the invoice’s total, the quote’s deposit', async () => {
		const { ctx, booking, b } = await setup();
		const q = await createQuote(ctx as never, { borrowerId: b, bookingId: booking } as never);
		if (!q.ok) throw new Error(q.message);
		await sendQuote(ctx as never, q.id);
		await acceptQuote({ db: ctx.db, core: coreFor(null, s), now: new Date(), zone: 'UTC' }, (await quote(q.id)).token, q.id);
		const inv = await invoiceFromQuote(ctx as never, q.id);
		if (!inv.ok) throw new Error(inv.message);
		await change(ctx, inv.id, 'other', 'Delivery', '35.00');
		const c = await makeContract(ctx as never, { quoteId: q.id }, 0);
		if (!c.ok) throw new Error(c.message);
		const body = JSON.parse((await get<{ body: string }>(sql`SELECT body FROM ${sql.raw(K)} WHERE id = ${c.id}`, s))!.body);
		expect(body.total).toBe((await invoice(inv.id)).total_cents);
		expect(body.total).toBeGreaterThan((await quote(q.id)).total_cents);
	});
});
