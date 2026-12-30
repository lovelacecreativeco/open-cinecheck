// Every word on an invoice, a quote, a credit note and a signed record, in each state each can be in: a change to what
// people were sent is seen here first. Both forms of a line: short, and the sentences used before that.
import { describe, expect, it } from 'vitest';
import type { DocumentSpec, PluginDb } from '../../src/lib/plugin-api';
import { creditSpec, daysAndRate, invoiceSpec, quoteSpec, type QuoteDoc } from '../../src/plugins/pricing/document';
import { fingerprint, readSignoff, recordSpec, signoffTable, type Signoff } from '../../src/plugins/signoff-kit';
import type { Invoice } from '../../src/plugins/pricing/index';

/** A paper as lines of text, so a difference reads like one. */
const lines = (d: DocumentSpec) => [
	`${d.kind} ${d.ref}: ${d.title} ${d.number ?? ''}${d.stamp ? ` [${d.stamp.text}, ${d.stamp.tone}]` : ''}`,
	...(d.parties ?? []).map((p) => `${p.label}: ${p.lines.join(' / ')}`),
	...(d.facts ?? []).map((f) => `${f.label} = ${f.value}`),
	...(d.intro ? [d.intro] : []),
	...(d.table ? [d.table.columns.map((c) => `${c.label}${c.align === 'right' ? '>' : ''}`).join(' | '), ...d.table.rows.map((r) => (Array.isArray(r) ? r.join(' | ') : JSON.stringify(r))), ...(d.table.totals ?? []).map((t) => `${t.strong ? '*' : ' '} ${t.label}: ${t.value}`)] : []),
	...(d.sections ?? []).map((x) => `# ${x.heading ?? ''}: ${x.text.replace(/\n+/g, ' ¶ ')}`),
	...(d.signatures ?? []).map((x) => `~ ${x.label}: ${x.name} ${x.at ?? ''} ${x.note ?? ''}${x.png ? ' (drawn)' : ''}`),
	...(d.footer ? [d.footer] : []),
	`fixed ${d.fixedAt ?? 'no'}; fill ${JSON.stringify(d.fill ?? {})}; from ${(d.fromLines ?? []).join(' / ')}`
];

const db = {
	get: async (q: string) =>
		/FROM borrowers/.test(q) ? { name: 'Ada Park', email: 'ada@example.org', group_name: 'Video 1' }
		: /p_pricing_credits/.test(q) ? { n: 500 }
		: /p_pricing_payments/.test(q) ? undefined
		: { id: 7, pickup_at: '2027-01-18T11:30:00Z', return_at: '2027-01-20T11:30:00Z' }
} as unknown as PluginDb;
const inv = (over: Partial<Invoice>) =>
	({ id: 3, number: 'INV-0003', status: 'open', currency: 'USD', subtotal_cents: 12000, tax_cents: 900, tax_rate_bp: 750, tax_rate_mp: null, total_cents: 12900, paid_cents: 0, credited_cents: 0, deposit_cents: 0, borrower_id: 1, booking_id: 7, note: '', issued_at: '2027-01-10T12:00:00Z', created_at: '2027-01-09T12:00:00Z', due_on: '2027-01-25', paid_at: null, about: '{}', ...over }) as unknown as Invoice;
const RENTAL = { kind: 'rental', label: 'Camera, 2 days at $30', name: 'Camera', codes: ['CAM001'], qty: 2, unit_cents: 6000, amount_cents: 12000, days: 2 };
const opts = { settings: { contact: 'desk@example.org', from_details: '1 First St\n\n  Oldtown  ' }, zone: 'UTC', terms: { booking: 'rental' } };
const invoice = async (over: Partial<Invoice>, more: object = {}, rows: object[] = [RENTAL]) => lines(await invoiceSpec(db, inv(over), rows as never, { ...opts, ...more }));

describe('an invoice', () => {
	it('open, with a deposit and a way to pay online', async () => expect(await invoice({ deposit_cents: 4000, note: 'Ring the bell.' }, { payOnline: true, payUrl: 'http://x/pay' })).toMatchInlineSnapshot(`
		[
		  "invoice 3: Invoice INV-0003",
		  "Bill to: Ada Park / ada@example.org / Video 1",
		  "For rental #7: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
		  "Issued = Jan 10, 2027",
		  "Due = Jan 25, 2027",
		  "Amount due = $129.00",
		  "Item | Qty> | Days> | Per day> | Total>",
		  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
		  "  Subtotal: $120.00",
		  "  Tax (7.5%): $9.00",
		  "* Total: $129.00",
		  "* Deposit due now: $40.00",
		  "# How to pay: A deposit of $40.00 is due now; the rest by the due date. ¶ Pay online: http://x/pay ¶ Or pay at the counter. ¶ Due by Jan 25, 2027.",
		  "# How days are counted: Each started 24 hours of the rental counts as a day.",
		  "# Notes: Ring the bell.",
		  "# : Questions about this invoice? desk@example.org",
		  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"Jan 25, 2027","booking":"Rental #7"}; from 1 First St / Oldtown",
		]
	`));
	it('a draft', async () => expect(await invoice({ status: 'draft', number: null, issued_at: null, due_on: null })).toMatchInlineSnapshot(`
		[
		  "invoice 3: Invoice  [Draft, info]",
		  "Bill to: Ada Park / ada@example.org / Video 1",
		  "For rental #7: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
		  "Issued = Jan 9, 2027",
		  "Amount due = $129.00",
		  "Item | Qty> | Days> | Per day> | Total>",
		  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
		  "  Subtotal: $120.00",
		  "  Tax (7.5%): $9.00",
		  "* Total: $129.00",
		  "# How days are counted: Each started 24 hours of the rental counts as a day.",
		  "# : Questions about this invoice? desk@example.org",
		  "fixed no; fill {"invoice":"","due":"","booking":"Rental #7"}; from 1 First St / Oldtown",
		]
	`));
	it('part paid, and after it is paid', async () => {
		expect(await invoice({ paid_cents: 5000 })).toMatchInlineSnapshot(`
			[
			  "invoice 3: Invoice INV-0003",
			  "Bill to: Ada Park / ada@example.org / Video 1",
			  "For rental #7: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
			  "Issued = Jan 10, 2027",
			  "Due = Jan 25, 2027",
			  "Amount due = $79.00",
			  "Item | Qty> | Days> | Per day> | Total>",
			  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
			  "  Subtotal: $120.00",
			  "  Tax (7.5%): $9.00",
			  "  Total: $129.00",
			  "  Paid: − $50.00",
			  "* Balance due: $79.00",
			  "# How to pay: Pay at the counter. ¶ Due by Jan 25, 2027.",
			  "# How days are counted: Each started 24 hours of the rental counts as a day.",
			  "# : Questions about this invoice? desk@example.org",
			  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"Jan 25, 2027","booking":"Rental #7"}; from 1 First St / Oldtown",
			]
		`);
		expect(await invoice({ status: 'paid', paid_cents: 12900, paid_at: '2027-01-12T09:00:00Z' })).toMatchInlineSnapshot(`
			[
			  "invoice 3: Invoice INV-0003 [Paid, ok]",
			  "Bill to: Ada Park / ada@example.org / Video 1",
			  "For rental #7: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
			  "Issued = Jan 10, 2027",
			  "Due = Jan 25, 2027",
			  "Paid = Jan 12, 2027",
			  "Item | Qty> | Days> | Per day> | Total>",
			  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
			  "  Subtotal: $120.00",
			  "  Tax (7.5%): $9.00",
			  "  Total: $129.00",
			  "  Paid: − $129.00",
			  "* Balance due: $0.00",
			  "# How days are counted: Each started 24 hours of the rental counts as a day.",
			  "# : Questions about this invoice? desk@example.org",
			  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"Jan 25, 2027","booking":"Rental #7"}; from 1 First St / Oldtown",
			]
		`);
	});
	it('void, and refunded', async () => {
		expect(await invoice({ status: 'void', paid_cents: 5000 })).toMatchInlineSnapshot(`
			[
			  "invoice 3: Invoice INV-0003 [Void, danger]",
			  "Bill to: Ada Park / ada@example.org / Video 1",
			  "For rental #7: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
			  "Issued = Jan 10, 2027",
			  "Amount due = $0.00",
			  "Item | Qty> | Days> | Per day> | Total>",
			  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
			  "  Subtotal: $120.00",
			  "  Tax (7.5%): $9.00",
			  "  Total: $129.00",
			  "  Paid: − $50.00",
			  "* Balance: $0.00",
			  "# How days are counted: Each started 24 hours of the rental counts as a day.",
			  "# : Questions about this invoice? desk@example.org",
			  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"","booking":"Rental #7"}; from 1 First St / Oldtown",
			]
		`);
		expect(await invoice({ status: 'paid', paid_cents: 12900, credited_cents: 2000, paid_at: '2027-01-12T09:00:00Z' })).toMatchInlineSnapshot(`
			[
			  "invoice 3: Invoice INV-0003 [Partly refunded, info]",
			  "Bill to: Ada Park / ada@example.org / Video 1",
			  "For rental #7: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
			  "Issued = Jan 10, 2027",
			  "Due = Jan 25, 2027",
			  "Paid = Jan 12, 2027",
			  "Item | Qty> | Days> | Per day> | Total>",
			  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
			  "  Subtotal: $120.00",
			  "  Tax (7.5%): $9.00",
			  "  Total: $129.00",
			  "  Credited (refunded): − $20.00",
			  "  Paid, less refunds: − $109.00",
			  "* Balance due: $0.00",
			  "# How days are counted: Each started 24 hours of the rental counts as a day.",
			  "# : Questions about this invoice? desk@example.org",
			  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"Jan 25, 2027","booking":"Rental #7"}; from 1 First St / Oldtown",
			]
		`);
	});
	it('sent before lines were short, and one with no booking', async () => {
		expect(await invoice({ about: null }, {}, [RENTAL, { kind: 'other', label: 'Delivery', qty: 1, unit_cents: 1500, amount_cents: 1500, days: null }])).toMatchInlineSnapshot(`
			[
			  "invoice 3: Invoice INV-0003",
			  "Bill to: Ada Park / ada@example.org / Video 1",
			  "For rental #7: Jan 18, 2027 to Jan 20, 2027",
			  "Issued = Jan 10, 2027",
			  "Due = Jan 25, 2027",
			  "Amount due = $129.00",
			  "Description | Qty> | Days> | Rate> | Amount>",
			  "Camera, 2 days at $30 | 2 | 2 | $30.00 | $120.00",
			  "Delivery | 1 |  | $15.00 | $15.00",
			  "  Subtotal: $120.00",
			  "  Tax (7.5%): $9.00",
			  "* Total: $129.00",
			  "# How to pay: Pay at the counter. ¶ Due by Jan 25, 2027.",
			  "# How days are counted: Each started 24 hours of the rental counts as a day.",
			  "# : Questions about this invoice? desk@example.org",
			  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"Jan 25, 2027","booking":"Rental #7"}; from 1 First St / Oldtown",
			]
		`);
		expect(await invoice({ about: null, booking_id: null }, { extraSections: [{ heading: 'House rules', text: 'Be kind.' }] }, [{ kind: 'other', label: 'Delivery', qty: 1, unit_cents: 1500, amount_cents: 1500 }])).toMatchInlineSnapshot(`
			[
			  "invoice 3: Invoice INV-0003",
			  "Bill to: Ada Park / ada@example.org / Video 1",
			  "Issued = Jan 10, 2027",
			  "Due = Jan 25, 2027",
			  "Amount due = $129.00",
			  "Description | Qty> | Days> | Rate> | Amount>",
			  "Delivery | 1 |  | $15.00 | $15.00",
			  "  Subtotal: $120.00",
			  "  Tax (7.5%): $9.00",
			  "* Total: $129.00",
			  "# How to pay: Pay at the counter. ¶ Due by Jan 25, 2027.",
			  "# House rules: Be kind.",
			  "# : Questions about this invoice? desk@example.org",
			  "fixed 2027-01-10T12:00:00Z; fill {"invoice":"INV-0003","due":"Jan 25, 2027","booking":""}; from 1 First St / Oldtown",
			]
		`);
	});
	it('a day price comes from what each cost over its days', () => {
		expect([daysAndRate(RENTAL as never), daysAndRate({ ...RENTAL, days: 0 } as never), daysAndRate({ ...RENTAL, days: null } as never)]).toEqual([{ days: '2', rate: 3000 }, { days: '', rate: 6000 }, { days: '', rate: 6000 }]);
	});
});

describe('a quote', () => {
	const q = (over: Partial<QuoteDoc>): QuoteDoc => ({ id: 4, number: 'Q-0004', status: 'sent', currency: 'USD', subtotal_cents: 12000, tax_cents: 900, total_cents: 12900, tax_bp: 750, tax_mp: null, deposit_cents: 4000, valid_until: '2027-01-15', note: 'As agreed.', created_at: '2027-01-08T12:00:00Z', sent_at: '2027-01-09T12:00:00Z', decided_at: null, pickup_at: '2027-01-18T11:30:00Z', return_at: '2027-01-20T11:30:00Z', booking_id: null, borrower_id: 1, about: '{}', ...over });
	const rows = [{ ...RENTAL, rate_cents: 3000 }] as never;
	const quote = async (over: Partial<QuoteDoc>, state: string, more: object = {}) => lines(await quoteSpec(db, q(over), rows, { ...opts, state, ...more }));
	it('sent', async () => expect(await quote({}, 'sent', { acceptUrl: 'http://x/q' })).toMatchInlineSnapshot(`
		[
		  "quote 4: Quote Q-0004",
		  "Quote for: Ada Park / ada@example.org / Video 1",
		  "For the dates: Mon, Jan 18, 2027, 11:30 AM / to Wed, Jan 20, 2027, 11:30 AM",
		  "Date = Jan 9, 2027",
		  "Valid until = Jan 15, 2027",
		  "Total = $129.00",
		  "Item | Qty> | Days> | Per day> | Total>",
		  "{"cells":["Camera","2","2","$30.00","$120.00"],"sub":["CAM001; 1 not handed over yet"]}",
		  "  Subtotal: $120.00",
		  "  Tax (7.5%): $9.00",
		  "* Total: $129.00",
		  "  Deposit on acceptance: $40.00",
		  "# How to accept: Accept or decline it online: http://x/q ¶ This quote is good until Jan 15, 2027. ¶ A deposit of $40.00 is asked for on acceptance.",
		  "# How days are counted: Each started 24 hours of the rental counts as a day.",
		  "# Notes: As agreed.",
		  "# : Questions about this quote? desk@example.org",
		  "fixed 2027-01-09T12:00:00Z; fill {"title":"Quote","booking":""}; from 1 First St / Oldtown",
		]
	`));
	it('sent before lines were short', async () => expect(await quote({ about: null, booking_id: 7, deposit_cents: 0 }, 'sent')).toMatchInlineSnapshot(`
		[
		  "quote 4: Quote Q-0004",
		  "Quote for: Ada Park / ada@example.org / Video 1",
		  "For rental #7: Jan 18, 2027 to Jan 20, 2027",
		  "Date = Jan 9, 2027",
		  "Valid until = Jan 15, 2027",
		  "Total = $129.00",
		  "Description | Qty> | Days> | Rate> | Amount>",
		  "Camera, 2 days at $30 | 2 | 2 | $30.00 | $120.00",
		  "  Subtotal: $120.00",
		  "  Tax (7.5%): $9.00",
		  "* Total: $129.00",
		  "# How to accept: Tell us you accept it. ¶ This quote is good until Jan 15, 2027.",
		  "# How days are counted: Each started 24 hours of the rental counts as a day.",
		  "# Notes: As agreed.",
		  "# : Questions about this quote? desk@example.org",
		  "fixed 2027-01-09T12:00:00Z; fill {"title":"Quote","booking":"Rental #7"}; from 1 First St / Oldtown",
		]
	`));
	it('draft, accepted, declined and expired', async () => {
		const top = async (over: Partial<QuoteDoc>, state: string) => { const l = await quote(over, state); return [l[0], l.at(-1)]; };
		expect([await top({ status: 'draft', number: null, sent_at: null, about: null }, 'draft'), await top({ status: 'accepted' }, 'accepted'), await top({ status: 'declined' }, 'declined'), await top({}, 'expired')]).toMatchInlineSnapshot(`
			[
			  [
			    "quote 4: Quote  [Draft, info]",
			    "fixed no; fill {"title":"Quote","booking":""}; from 1 First St / Oldtown",
			  ],
			  [
			    "quote 4: Quote Q-0004 [Accepted, ok]",
			    "fixed 2027-01-09T12:00:00Z; fill {"title":"Quote","booking":""}; from 1 First St / Oldtown",
			  ],
			  [
			    "quote 4: Quote Q-0004 [Declined, danger]",
			    "fixed 2027-01-09T12:00:00Z; fill {"title":"Quote","booking":""}; from 1 First St / Oldtown",
			  ],
			  [
			    "quote 4: Quote Q-0004 [Expired, danger]",
			    "fixed 2027-01-09T12:00:00Z; fill {"title":"Quote","booking":""}; from 1 First St / Oldtown",
			  ],
			]
		`);
	});
});

it('a credit note', async () => {
	expect(lines(await creditSpec(db, { id: 2, number: 'CN-0002', invoice_id: 3, amount_cents: 2000, currency: 'USD', how: 'card', reason: 'Lamp broke', at: '2027-01-21T10:00:00Z' }, inv({ status: 'paid', paid_cents: 12900 }), { ...opts, howWords: 'Card' }))).toMatchInlineSnapshot(`
		[
		  "credit-note 2: Credit note CN-0002",
		  "Credit to: Ada Park / ada@example.org / Video 1",
		  "For invoice: INV-0003",
		  "Issued = Jan 21, 2027",
		  "Refunded by = Card",
		  "Amount = $20.00",
		  "This credits $20.00 on invoice INV-0003, given back by card.",
		  "Description | Amount>",
		  "Refund on invoice INV-0003 | − $20.00",
		  "  Invoice total: $129.00",
		  "  Paid on it: $129.00",
		  "  Credited before: − $5.00",
		  "* This credit note: − $20.00",
		  "  Paid, less refunds: $104.00",
		  "# Reason: Lamp broke",
		  "# : Questions about this credit note? desk@example.org",
		  "fixed 2027-01-21T10:00:00Z; fill {"title":"Credit note","invoice":"INV-0003","booking":"Rental #7"}; from 1 First St / Oldtown",
		]
	`);
});

describe('a signed record', () => {
	const off = (kind: Signoff['kind'], over: Partial<Signoff> = {}): Signoff => ({ id: 1, booking_id: 7, signature_id: 1, kind, staff_id: 1, staff_name: 'Sam', at: '2027-01-18T12:00:00Z', drawing: null, condition: '', note: '', ...over });
	const base = { kind: 'checkout-record', ref: 7, title: 'Checkout agreement', version: 2, sections: [{ heading: 'Care', body: 'Bring it back.' }, { heading: 'List', body: 'You agree:\n- to pay' }], borrower: 'Ada Park', name: 'Ada P', drawing: null, signedAt: '2027-01-18T11:35:00Z', fingerprint: 'aaaa bbbb', zone: 'UTC' };
	it('signed on a screen, signed off by staff on the way out and back', () =>
		expect(lines(recordSpec({ ...base, word: 'Student', lines: [{ name: 'Camera', qty: 2 }], facts: [{ label: 'Rental', value: '#7' }], drawing: 'data:image/png;base64,AAAA', signoffs: [off('checkout'), off('checkout', { note: 'Case is worn' }), off('return', { condition: 'ok' }), off('return', { condition: 'ok', note: 'Thanks' }), off('return', { condition: 'issues', note: 'Dented' })] }))).toMatchInlineSnapshot(`
			[
			  "checkout-record 7: Checkout agreement  [Signed, ok]",
			  "Student: Ada Park",
			  "Signed = Jan 18, 2027, 11:35 AM",
			  "Version = 2",
			  "Rental = #7",
			  "Fingerprint = aaaa bbbb",
			  "Gear signed for | Qty>",
			  "Camera | 2",
			  "# Care: Bring it back. Agreed.",
			  "# List: You agree: ¶ - to pay ¶ Agreed.",
			  "~ Signed by: Ada P Jan 18, 2027, 11:35 AM  (drawn)",
			  "~ Checked out by (staff): Sam Jan 18, 2027, 12:00 PM ",
			  "~ Checked out by (staff): Sam Jan 18, 2027, 12:00 PM Case is worn",
			  "~ Return checked by (staff): Sam Jan 18, 2027, 12:00 PM Came back fine.",
			  "~ Return checked by (staff): Sam Jan 18, 2027, 12:00 PM Came back fine. Thanks",
			  "~ Return checked by (staff): Sam Jan 18, 2027, 12:00 PM Came back with issues: Dented",
			  "Checkout agreement, version 2 • fingerprint aaaa bbbb",
			  "fixed 2027-01-18T11:35:00Z; fill {}; from ",
			]
		`));
	it('signed on paper', () => expect(lines(recordSpec({ ...base, word: 'Student', paper: { where: 'Folder B' } }))).toMatchInlineSnapshot(`
		[
		  "checkout-record 7: Checkout agreement  [On paper, ok]",
		  "Student: Ada Park",
		  "Recorded = Jan 18, 2027, 11:35 AM",
		  "Version = 2",
		  "Fingerprint = aaaa bbbb",
		  "# Signed on paper: The signed paper is kept here: Folder B",
		  "# Care: Bring it back. Agreed.",
		  "# List: You agree: ¶ - to pay ¶ Agreed.",
		  "Checkout agreement, version 2 • fingerprint aaaa bbbb",
		  "fixed 2027-01-18T11:35:00Z; fill {}; from ",
		]
	`));
	it('a fingerprint is sixteen digits, and changes with anything signed', () => {
		const p = { body: 'x', version: 1, name: 'Ada', drawing: null, signedAt: '2027-01-18T11:35:00Z' };
		expect(fingerprint(p)).toMatchInlineSnapshot(`"01db cb56 d268 25fd"`);
		expect(new Set([p, { ...p, body: 'y' }, { ...p, version: 2 }, { ...p, name: 'Bo' }, { ...p, drawing: 'd' }, { ...p, signedAt: 'z' }, { ...p, extra: 'e' }].map(fingerprint)).size).toBe(7);
	});
	it('a sign-off says how it came back, and what was wrong', () => {
		const f = (o: Record<string, string>) => { const d = new FormData(); for (const [k, v] of Object.entries(o)) d.set(k, v); return d; };
		expect(readSignoff(f({}), 'checkout')).toEqual({ ok: true, drawing: null, condition: '', note: '' });
		expect(readSignoff(f({ condition: 'ok', note: ' fine  now ' }), 'return')).toEqual({ ok: true, drawing: null, condition: 'ok', note: 'fine now' });
		expect(readSignoff(f({ condition: 'issues', note: 'bent' }), 'return')).toMatchObject({ ok: true, condition: 'issues' });
		expect(readSignoff(f({ condition: 'issues' }), 'return')).toEqual({ ok: false, errors: { note: 'Say what was wrong, so it can be followed up.' } });
		expect(readSignoff(f({}), 'return')).toEqual({ ok: false, errors: { condition: 'Say how the gear came back.' } });
		expect(readSignoff(f({ drawing: 'junk', note: 'n'.repeat(601) }), 'checkout')).toMatchObject({ ok: false, errors: { drawing: expect.any(String), note: 'Keep the note under 600 characters.' } });
	});
	it('its table takes only the kinds and conditions there are', () => expect(signoffTable('t', 'sqlite').match(/CHECK \([^)]*\)\)/g)).toEqual(["CHECK (kind IN ('checkout', 'return'))", "CHECK (condition IN ('', 'ok', 'issues'))"]));
});
