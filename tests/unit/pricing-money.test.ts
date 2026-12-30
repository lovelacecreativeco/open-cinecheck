// Quotes, deposits and credit notes (Pricing). A quote adds up with the same function as an invoice, so an invoice
// made from it has its totals; an expired quote is refused at the press and a second press accepts nothing more; a
// deposit is paid alone through a provider and the balance is what a hand count says; a credit note never gives back
// more than was paid less earlier ones; quote and credit-note PDFs carry their numbers and totals.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { createInvoice, issueInvoice, pricing, recordPayment, total, rulesAt, rulesOf } from '../../src/plugins/pricing/index';
import { acceptQuote, createQuote, declineQuote, invoiceFromQuote, quoteActions, quotePdf, sendQuote, type Quote } from '../../src/plugins/pricing/quotes';
import { creditPdf, issueCredit, type Credit } from '../../src/plugins/pricing/credits';
import { depositCents, depositDue, lineAmount, owedCents, quoteState, refundable, refundWord, rentalUnit, sumLines, toBp } from '../../src/plugins/pricing/totals';
import { money } from '../../src/plugins/pricing/price';
import type { PublicContext } from '../../src/lib/plugin-api';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

describe('the sums (pure)', () => {
	it('a line, tax at hundredths of a percent, deposits and refunds', () => {
		expect(lineAmount(3, rentalUnit(2500, 4))).toBe(30000);
		expect(toBp(8.25)).toBe(825);
		expect(sumLines([30000, 1999, -500], 825, 'USD')).toEqual({ amounts: [30000, 1999, -500], subtotal: 31499, tax: 2599, total: 34098 });
		// Yen: every amount rounded to a whole yen first.
		expect(sumLines([1250], 0, 'JPY').total).toBe(1300);
		expect(depositCents('percent', 2500, 34098, 'USD')).toBe(8525);
		expect(depositCents('amount', 50000, 34098, 'USD')).toBe(34098);
		expect(depositCents('none', 999, 34098, 'USD')).toBe(0);
		const m = { total_cents: 10000, paid_cents: 3000, deposit_cents: 2500, credited_cents: 1000, status: 'open' };
		expect(owedCents(m)).toBe(7000);
		expect(depositDue(m)).toBe(0);
		expect(depositDue({ ...m, paid_cents: 0 })).toBe(2500);
		expect(refundable(m)).toBe(2000);
		expect(refundWord(m)).toBe('Partly refunded');
		expect(refundWord({ ...m, credited_cents: 3000 })).toBe('Refunded');
		expect(quoteState('sent', '2026-12-07', '2026-12-08')).toBe('expired');
		expect(quoteState('sent', '2026-12-08', '2026-12-08')).toBe('sent');
		expect(quoteState('accepted', '2026-12-01', '2026-12-08')).toBe('accepted');
	});
});

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-money'));
	useStore(s);
	setPluginSource(() => [pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	await setEnabled('pricing', true, 1, s);
});

const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

async function setup(o: { tax?: number } = {}) {
	const m = await modelId('Camera', 'Cameras', s);
	for (const code of ['CAM001', 'CAM002', 'CAM003']) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code}, 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '2500' FROM models WHERE id = ${m}`, s);
	const b = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery Example', 'avery@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
	const settings = { ...(await settingsFor('pricing', s)), tax_pct: o.tax ?? 8.25 };
	const ctx = { db: pluginDb(s), settings, now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1 };
	const page = (f: Record<string, string>, role: 'admin' | 'staff' = 'admin') => ({ ...ctx, url: new URL('https://x.example/p/pricing/quote'), staffRole: role, terms: {}, form: form(f) }) as never;
	return { m, b, ctx, page };
}
const tokenOf = async (id: number) => (await get<{ token: string }>(sql`SELECT token FROM p_pricing_quotes WHERE id = ${id}`, s))!.token;
const quote = async (id: number) => (await get<Quote>(sql`SELECT * FROM p_pricing_quotes WHERE id = ${id}`, s))!;
const pubCtx = (now = new Date()) => ({ db: pluginDb(s), core: coreFor(null, s), now, zone: 'UTC' });

/** A quote from scratch: 2 cameras for 3 days at 25.00 (catalog gear), a 19.99 fee, a 25% deposit. Sent. */
async function scratchQuote(o: { tax?: number } = {}) {
	const t = await setup(o);
	const pickup = new Date(Date.now() + 3 * 86_400_000);
	pickup.setUTCMinutes(0, 0, 0);
	const ret = new Date(pickup.getTime() + 3 * 86_400_000);
	const wall = (d: Date) => d.toISOString().slice(0, 16);
	const valid = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
	const made = await quoteActions.create(t.page({ borrower: String(t.b), pickup: wall(pickup), return: wall(ret), valid_until: valid }));
	const id = Number(/id=(\d+)/.exec(String(made.redirect))![1]);
	expect(await quoteActions.addLine(t.page({ id: String(id), gear: `m${t.m}`, qty: '2', days: '3', rate: '' }))).toMatchObject({ ok: true });
	expect(await quoteActions.addLine(t.page({ id: String(id), gear: '', label: 'Delivery to the set', qty: '1', days: '1', rate: '19.99' }))).toMatchObject({ ok: true });
	expect(await quoteActions.deposit(t.page({ id: String(id), deposit_kind: 'percent', deposit_value: '25' }))).toMatchObject({ ok: true });
	expect(await sendQuote(t.ctx, id)).toMatchObject({ ok: true, number: `Q-${new Date().toISOString().slice(0, 4)}-0001` });
	return { ...t, id, pickup, ret };
}

describe('a tax rate set ahead', () => {
	it('starts on its day by the shop’s calendar: new quotes and invoices, and a draft issued after it; what was agreed or issued keeps its rate', async () => {
		const { ctx, b, m } = await setup({ tax: 8 });
		const set = { ...ctx.settings, tax_next_on: '2027-01-01', tax_next_pct: 9.5 };
		// 2027-01-01 05:30 UTC is still the evening of Dec 31 in Los Angeles.
		const on = (at: string) => ({ ...ctx, settings: set, zone: 'America/Los_Angeles', now: new Date(at) });
		expect(rulesAt(on('2027-01-01T05:30:00Z')).taxPct).toBe(8);
		expect(rulesAt(on('2027-01-01T08:00:00Z')).taxPct).toBe(9.5);
		// Nothing set, or a day there isn't: the tax there is.
		expect(rulesAt({ ...on('2027-06-01T08:00:00Z'), settings: { ...set, tax_next_on: '' } }).taxPct).toBe(8);
		expect(rulesAt({ ...on('2027-06-01T08:00:00Z'), settings: { ...set, tax_next_on: '2027-02-30' } }).taxPct).toBe(8);
		const old = on('2026-12-30T18:00:00Z'), later = on('2027-01-02T18:00:00Z');
		const invoice = async (c: typeof old) => {
			const booked = await createBooking(
				{ borrowerId: Number(b), pickupAt: new Date(Date.now() + 86_400_000), returnAt: new Date(Date.now() + 2 * 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null },
				s
			);
			if (!booked.ok) throw new Error();
			const made = await createInvoice(c, booked.id);
			if (!made.ok) throw new Error();
			return made.id;
		};
		const tax = async (id: number) => (await get<{ tax_cents: number; tax_rate_mp: number }>(sql`SELECT tax_cents, tax_rate_mp FROM p_pricing_invoices WHERE id = ${id}`, s))!;
		const issued = await invoice(old), draft = await invoice(old);
		expect(await issueInvoice(old, issued)).toMatchObject({ ok: true });
		expect(await tax(draft)).toEqual({ tax_cents: 200, tax_rate_mp: 8000 });
		expect(await issueInvoice(later, draft)).toMatchObject({ ok: true });
		expect(await tax(draft)).toEqual({ tax_cents: 238, tax_rate_mp: 9500 });
		expect(await tax(issued)).toEqual({ tax_cents: 200, tax_rate_mp: 8000 });
		expect(await tax(await invoice(later))).toMatchObject({ tax_rate_mp: 9500 });
	});

	it('an invoice from an accepted quote keeps the tax the quote was accepted at', async () => {
		const { id, ctx: c } = await scratchQuote();
		await acceptQuote(pubCtx(), await tokenOf(id));
		const from = await invoiceFromQuote({ ...c, settings: { ...c.settings, tax_next_on: '2026-01-01', tax_next_pct: 20 } }, id);
		if (!from.ok) throw new Error();
		expect(await issueInvoice({ ...c, settings: { ...c.settings, tax_next_on: '2026-01-01', tax_next_pct: 20 } }, from.id)).toMatchObject({ ok: true });
		expect((await get<{ tax_cents: number }>(sql`SELECT tax_cents FROM p_pricing_invoices WHERE id = ${from.id}`, s))!.tax_cents).toBe((await quote(id)).tax_cents);
	});
});

describe('quotes', () => {
	it('the hand count: 2 × 3 days × 25.00 + 19.99, 8.25% tax, a 25% deposit', async () => {
		const { id } = await scratchQuote();
		const q = await quote(id);
		const sub = 2 * 3 * 2500 + 1999;
		const tax = Math.round((sub * 825) / 10000);
		expect(q).toMatchObject({ status: 'sent', subtotal_cents: sub, tax_cents: tax, total_cents: sub + tax, deposit_cents: Math.round(((sub + tax) * 2500) / 10000) });
	});

	it('an expired quote is refused at the press, in words, and marked expired', async () => {
		const { id } = await scratchQuote();
		const later = new Date(Date.now() + 9 * 86_400_000);
		const r = await acceptQuote(pubCtx(later), await tokenOf(id));
		expect(r).toMatchObject({ ok: false, expired: true, message: expect.stringContaining('has expired, so it can’t be accepted') });
		expect(await quote(id)).toMatchObject({ status: 'expired', booking_id: null });
		expect(await all(sql`SELECT id FROM bookings`, s)).toHaveLength(0);
		// Declining it then changes nothing either.
		expect(await declineQuote(pubCtx(later), await tokenOf(id))).toMatchObject({ ok: false });
	});

	it('accepting books its catalog gear once, however often it is pressed', async () => {
		const { id, b, m } = await scratchQuote();
		const token = await tokenOf(id);
		const [one, two] = await Promise.all([acceptQuote(pubCtx(), token), acceptQuote(pubCtx(), token)]);
		expect([one, two].filter((r) => r.ok && !('again' in r && r.again))).toHaveLength(1);
		const again = await acceptQuote(pubCtx(), token);
		expect(again).toMatchObject({ ok: true, again: true });
		const bookings = await all<{ id: number; borrower_id: number }>(sql`SELECT id, borrower_id FROM bookings`, s);
		expect(bookings).toEqual([{ id: expect.any(Number), borrower_id: b }]);
		expect(await all(sql`SELECT model_id, qty FROM booking_lines WHERE booking_id = ${bookings[0].id}`, s)).toEqual([{ model_id: m, qty: 2 }]);
		expect(await quote(id)).toMatchObject({ status: 'accepted', booking_id: bookings[0].id });
		// A made-up token gets nothing; declining an accepted quote is refused.
		expect(await acceptQuote(pubCtx(), '0'.repeat(48))).toMatchObject({ ok: false });
		expect(await declineQuote(pubCtx(), token)).toMatchObject({ ok: false });
		const audit = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE entity = 'quote' ORDER BY id`, s);
		expect(audit.map((a) => a.action).filter((a) => a !== 'quote_changed')).toEqual(['quote_created', 'quote_sent', 'quote_accepted']);
		expect(JSON.stringify(audit)).not.toMatch(/Avery|Delivery|avery@/);
	});

	it('the invoice made from it has the same lines, totals and deposit', async () => {
		const { id, ctx } = await scratchQuote();
		await acceptQuote(pubCtx(), await tokenOf(id));
		const r = await invoiceFromQuote(ctx, id);
		expect(r).toMatchObject({ ok: true });
		const invId = (r as { id: number }).id;
		const q = await quote(id);
		const inv = (await get<{
			subtotal_cents: number; tax_cents: number; total_cents: number; deposit_cents: number; booking_id: number; quote_id: number
		}>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${invId}`, s))!;
		expect(inv).toMatchObject({ subtotal_cents: q.subtotal_cents, tax_cents: q.tax_cents, total_cents: q.total_cents, deposit_cents: q.deposit_cents, booking_id: q.booking_id, quote_id: id });
		const ql = await all<{ label: string; amount_cents: number }>(sql`SELECT label, amount_cents FROM p_pricing_quote_lines WHERE quote_id = ${id} ORDER BY sort`, s);
		const il = await all<{ label: string; amount_cents: number }>(sql`SELECT label, amount_cents FROM p_pricing_lines WHERE invoice_id = ${invId} ORDER BY sort`, s);
		expect(il).toEqual(ql);
		// Asking again gives the same invoice; a settings change since doesn't move its tax.
		expect(await invoiceFromQuote(ctx, id)).toEqual({ ok: true, id: invId });
		await total(ctx.db, invId, rulesOf({ ...ctx.settings, tax_pct: 0 }));
		expect((await get<{ total_cents: number }>(sql`SELECT total_cents FROM p_pricing_invoices WHERE id = ${invId}`, s))!.total_cents).toBe(q.total_cents);
		// It issues without asking for day rates the quote already set.
		expect(await issueInvoice(ctx, invId)).toMatchObject({ ok: true });
	});

	it('Make an invoice on the rental follows its accepted quote; a draft priced before is replaced from the quote', async () => {
		const { id, ctx, page } = await scratchQuote();
		await acceptQuote(pubCtx(), await tokenOf(id));
		const q = await quote(id);
		expect(q.booking_id).toBeTruthy();
		const inv = (iid: number) => get<{ id: number; status: string; total_cents: number; deposit_cents: number; quote_id: number | null }>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${iid}`, s);
		// The page before it is made says which it uses.
		const before = await pricing.pages!.invoice.load!({ ...(page({}) as object), url: new URL(`https://x.example/p/pricing/invoice?booking=${q.booking_id}`) } as never);
		expect(JSON.stringify(before)).toContain(`Quote ${q.number} was accepted at ${money(q.total_cents, q.currency)}`);
		const made = await createInvoice(ctx, q.booking_id!);
		expect(made).toMatchObject({ ok: true, said: [expect.stringContaining(`Made from quote ${q.number}`)] });
		expect(await inv((made as { id: number }).id)).toMatchObject({ quote_id: id, total_cents: q.total_cents, deposit_cents: q.deposit_cents, status: 'draft' });
		// A draft priced by the rules instead (made before the quote was accepted) says so and is replaced on a press.
		await run(sql`UPDATE p_pricing_invoices SET status = 'void' WHERE id = ${(made as { id: number }).id}`, s);
		const rules = (await createInvoice(ctx, q.booking_id!, { noList: true })) as { id: number };
		expect((await inv(rules.id))!.quote_id).toBeNull();
		const shown = await pricing.pages!.invoice.load!({ ...(page({}) as object), url: new URL(`https://x.example/p/pricing/invoice?id=${rules.id}`) } as never);
		expect(JSON.stringify(shown)).toContain(`Quote ${q.number} was accepted at ${money(q.total_cents, q.currency)}`);
		const r = (await pricing.pages!.invoice.actions!.fromquote(page({ id: String(rules.id) }))) as { redirect: string };
		const next = Number(/id=(\d+)/.exec(r.redirect)![1]);
		expect((await inv(rules.id))!.status).toBe('void');
		expect(await inv(next)).toMatchObject({ quote_id: id, total_cents: q.total_cents, status: 'draft' });
	});

	it('a quote from a booking totals what the booking’s invoice totals', async () => {
		const t = await setup();
		const pickup = new Date(Date.now() + 86_400_000);
		const bk = await createBooking({ borrowerId: t.b, pickupAt: pickup, returnAt: new Date(pickup.getTime() + 4 * 86_400_000), lines: [{ target: { modelId: t.m }, qty: 3 }], staffId: 1 }, s);
		if (!bk.ok) throw new Error('no booking');
		const q = await createQuote(t.ctx, { bookingId: bk.id });
		const inv = await createInvoice(t.ctx, bk.id);
		if (!q.ok || !inv.ok) throw new Error('not made');
		const qq = await quote(q.id);
		const ii = (await get<{ subtotal_cents: number; tax_cents: number; total_cents: number }>(sql`SELECT subtotal_cents, tax_cents, total_cents FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!;
		expect({ subtotal_cents: qq.subtotal_cents, tax_cents: qq.tax_cents, total_cents: qq.total_cents }).toEqual(ii);
		expect(qq.total_cents).toBeGreaterThan(0);
		const ql = await all<{ label: string }>(sql`SELECT label FROM p_pricing_quote_lines WHERE quote_id = ${q.id}`, s);
		expect(ql[0].label).toMatch(/^3 × Camera: 4 days at \$25\.00 a day each/);
	});

	it('the quote PDF carries its number, lines and totals', async () => {
		const { id, ctx } = await scratchQuote();
		const q = await quote(id);
		const pdf = await quotePdf({ ...ctx, terms: {} }, q);
		if (!pdf.ok) throw new Error(pdf.message);
		const text = (await pdfText(pdf.pdf)).flat().join(' ');
		expect(text).toContain(q.number!);
		expect(text).toContain('Quote');
		expect(text).toContain('Delivery to the set');
		expect(text).toContain(money(q.total_cents, 'USD'));
		expect(text).toContain(money(q.deposit_cents, 'USD'));
		expect(text).toContain('Valid until');
	});
});

describe('deposits and credit notes', () => {
	async function paidPart() {
		const { id, ctx } = await scratchQuote();
		await acceptQuote(pubCtx(), await tokenOf(id));
		const invId = ((await invoiceFromQuote(ctx, id)) as { id: number }).id;
		await issueInvoice(ctx, invId);
		const inv = async () =>
			(await get<{
				total_cents: number; paid_cents: number; deposit_cents: number; credited_cents: number; status: string; token: string;
				number: string; currency: string
			}>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${invId}`, s))!;
		return { ctx, invId, inv };
	}

	it('the deposit is paid alone through a provider; the balance after a partial refund is the hand count', async () => {
		const { ctx, invId, inv } = await paidPart();
		const before = await inv();
		// The borrower's Pay button for the deposit asks the provider for the deposit only.
		const asked: number[] = [];
		const core = { ...coreFor(null, s), startPayment: async (_id: string, p: { amountCents: number }) => (asked.push(p.amountCents), { ok: true as const, url: 'https://pay.example/x' }) };
		const pub = {
			db: pluginDb(s), core, settings: {}, url: new URL('https://x.example/pub/pricing/invoice/' + before.token), rest: before.token,
			now: new Date(), zone: 'UTC', terms: {}, program: 'P', form: form({ way: 'stripe', part: 'deposit' })
		} as unknown as PublicContext & { form: FormData };
		expect(await pricing.public!.invoice.actions!.pay(pub)).toEqual({ redirect: 'https://pay.example/x' });
		expect(asked).toEqual([before.deposit_cents]);
		// The provider confirms the deposit: a partial payment, still open.
		await recordPayment(ctx.db, ctx.core, new Date(), {
			invoiceId: invId, amountCents: before.deposit_cents, currency: 'USD', provider: 'stripe', providerRef: 'cs_dep',
			reference: (await import('../../src/plugins/pricing/index')).invoiceRef(before.token)
		});
		const afterDep = await inv();
		expect(afterDep).toMatchObject({ status: 'open', paid_cents: before.deposit_cents });
		expect(depositDue(afterDep)).toBe(0);
		// A second Pay asks for what is left.
		await pricing.public!.invoice.actions!.pay({ ...pub, form: form({ way: 'stripe' }) } as never);
		expect(asked[1]).toBe(before.total_cents - before.deposit_cents);
		// Refund 10.00 of the deposit.
		expect(
			await issueCredit(ctx, invId, { amountCents: 1000, how: 'stripe', reason: 'One camera was not used' })
		).toMatchObject({ ok: true, number: `CN-${new Date().toISOString().slice(0, 4)}-0001` });
		const after = await inv();
		// By hand: what is owed is the total less what was paid; the refund lowers charged and paid alike.
		const owed = before.total_cents - before.deposit_cents;
		expect(owedCents(after)).toBe(owed);
		expect(after).toMatchObject({ credited_cents: 1000, paid_cents: before.deposit_cents, status: 'open' });
		expect(refundWord(after)).toBe('Partly refunded');
		const pays = await all<{ provider: string; amount_cents: number; provider_ref: string }>(
			sql`SELECT provider, amount_cents, provider_ref FROM p_pricing_payments WHERE invoice_id = ${invId} ORDER BY id`, s
		);
		expect(pays).toEqual([
			{ provider: 'stripe', amount_cents: before.deposit_cents, provider_ref: 'cs_dep' },
			{ provider: 'refund', amount_cents: -1000, provider_ref: expect.stringMatching(/^CN-/) }
		]);
		// Paying the rest at the counter pays it in full; the refund isn't counted as a payment.
		expect(await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: invId, amountCents: owed, currency: 'USD', provider: 'cash', providerRef: 'R-2' }, 1)).toBe('recorded');
		expect(await inv()).toMatchObject({ status: 'paid', paid_cents: before.total_cents, credited_cents: 1000 });
	});

	it('a person’s page says what they owe and have paid; the payments spreadsheet leaves out references the screen hides', async () => {
		const { ctx, invId, inv } = await paidPart();
		const i = await inv();
		const who = (await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM p_pricing_invoices WHERE id = ${invId}`, s))!.borrower_id;
		const told = async () => pricing.hooks!.borrowerNotices!({ ...ctx, settings: ctx.settings } as never, { borrowerId: who });
		expect(await told()).toEqual([{
			tone: 'warn', title: `Owes ${money(i.total_cents, 'USD')} on 1 open invoice`, text: `${i.number}.`,
			action: { label: `Open ${i.number}`, href: `/p/pricing/invoice?id=${invId}` }
		}]);
		// Cash with no reference typed: the app makes one up ("cash-…"); the screen and the spreadsheet both leave it out.
		const ref = `cash-${'a1b2c3d4e5f6'}`;
		await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: invId, amountCents: 1000, currency: 'USD', provider: 'cash', providerRef: ref }, 1);
		expect(await told()).toMatchObject([{ title: `Owes ${money(i.total_cents - 1000, 'USD')} on 1 open invoice`, text: `${i.number}. Paid so far: ${money(1000, 'USD')}.` }]);
		await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: invId, amountCents: i.total_cents - 1000, currency: 'USD', provider: 'cash', providerRef: 'R-7' }, 1);
		expect(await told()).toMatchObject([{ tone: 'ok', title: 'Nothing owed', text: `${money(i.total_cents, 'USD')} paid on 1 invoice.` }]);
		const csv = String((await pricing.files!['payments.csv'].make({ ...ctx, url: new URL('https://x.example/p/pricing/files/payments.csv'), staffRole: 'admin', terms: {} } as never)).body);
		expect(csv).not.toContain(ref);
		expect(csv).toContain(',R-7,');
		expect(csv).toMatch(new RegExp(`${i.number},Cash,,10\\.00,USD`));
	});

	it('a credit note over what can be refunded is refused; earlier ones count', async () => {
		const { ctx, invId, inv } = await paidPart();
		const i = await inv();
		await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: invId, amountCents: i.total_cents, currency: 'USD', provider: 'cash', providerRef: 'R-1' }, 1);
		expect(
			await issueCredit(ctx, invId, { amountCents: i.total_cents + 1, how: 'cash', reason: 'x' })
		).toMatchObject({ ok: false, field: 'amount', message: expect.stringContaining('more than can be refunded') });
		expect(await issueCredit(ctx, invId, { amountCents: 500, how: 'cash', reason: '   ' })).toMatchObject({ ok: false, field: 'reason' });
		expect(await issueCredit(ctx, invId, { amountCents: 5000, how: 'cash', reason: 'Late start' })).toMatchObject({ ok: true });
		expect(
			await issueCredit(ctx, invId, { amountCents: i.total_cents - 5000 + 1, how: 'cash', reason: 'Rest' })
		).toMatchObject({ ok: false, message: expect.stringContaining(money(i.total_cents - 5000, 'USD')) });
		expect(await issueCredit(ctx, invId, { amountCents: i.total_cents - 5000, how: 'cash', reason: 'Rest' })).toMatchObject({ ok: true, number: expect.stringMatching(/-0002$/) });
		expect(refundWord(await inv())).toBe('Refunded');
		expect(await issueCredit(ctx, invId, { amountCents: 1, how: 'cash', reason: 'More' })).toMatchObject({ ok: false });
		// A draft can't be refunded; only an administrator issues one from the page.
		const draft = await createInvoice(ctx, (await get<{ id: number }>(sql`SELECT booking_id AS id FROM p_pricing_invoices WHERE id = ${invId}`, s))!.id, { followUp: true, empty: true });
		expect(await issueCredit(ctx, (draft as { id: number }).id, { amountCents: 1, how: 'cash', reason: 'x' })).toMatchObject({ ok: false });
		const act = pricing.pages!['invoice'].actions!;
		expect(
			await act.credit({
				...ctx, url: new URL('https://x.example/p/pricing/invoice'), staffRole: 'staff', terms: {},
				form: form({ id: String(invId), amount: '1.00', how: 'cash', reason: 'x' })
			} as never)
		).toMatchObject({ ok: false, message: expect.stringContaining('administrator') });
		expect(pricing.pages!['invoice'].adminActions).toContain('credit');
		// Audit: ids, numbers and counts; never the reason.
		const audit = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'credit_note_issued'`, s);
		expect(audit).toHaveLength(2);
		expect(JSON.stringify(audit)).not.toMatch(/Late start|Rest/);
	});

	it('the credit note PDF carries its number, the invoice and the amount', async () => {
		const { ctx, invId, inv } = await paidPart();
		const i = await inv();
		await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: invId, amountCents: i.total_cents, currency: 'USD', provider: 'cash', providerRef: 'R-1' }, 1);
		await issueCredit(ctx, invId, { amountCents: 2550, how: 'card', reason: 'Lens returned unused' });
		const c = (await get<Credit>(sql`SELECT * FROM p_pricing_credits`, s))!;
		const pdf = await creditPdf({ ...ctx, terms: {} }, c);
		if (!pdf.ok) throw new Error(pdf.message);
		const text = (await pdfText(pdf.pdf)).flat().join(' ');
		expect(text).toContain(c.number);
		expect(text).toContain('Credit note');
		expect(text).toContain(i.number);
		expect(text).toContain(money(2550, 'USD'));
		expect(text).toContain(money(i.total_cents - 2550, 'USD'));
		expect(text).toContain('Lens returned unused');
	});

	it('declares its webhook events', () => {
		expect(pricing.events?.map((e) => e.type)).toEqual(expect.arrayContaining(['quote.sent', 'quote.accepted', 'credit_note.issued', 'invoice.issued', 'invoice.paid']));
	});
});

