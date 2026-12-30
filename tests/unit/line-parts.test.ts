// What an invoice's lines say (src/plugins/pricing/line-parts.ts): a name, its codes under it, and headings whose sums
// add up to the subtotal. A paper already sent never changes.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { setGroupBy, setGroupsInvoices } from '../../src/lib/server/gear-groups';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { createInvoice, issueInvoice, pricing, shownLines, type Invoice } from '../../src/plugins/pricing/index';
import { invoiceSpec } from '../../src/plugins/pricing/document';
import { acceptQuote, createQuote, invoiceFromQuote, sendQuote, shownQuoteLines, type Quote } from '../../src/plugins/pricing/quotes';
import { aboutLines, keepLine, keptLines, LINE_COLUMNS, LINE_FIGURES, lineDetail, linesRows, linesTable, linesText, ratesWords, readAbout, sectionsOf, shownLine, underName, usualOff, withParts, type StoredLine } from '../../src/plugins/pricing/line-parts';
import { daysCharged } from '../../src/plugins/pricing/price';
import { apiRoutes } from '../../src/plugins/pricing/api-invoices';
import { freshWhere } from '../fresh-db';

const line = (o: Partial<StoredLine>): StoredLine => ({ kind: 'rental', label: 'x', qty: 1, unit_cents: 100, amount_cents: 100, days: 1, ...o });

describe('a line as it is shown', () => {
	it('a price a day times days times how many is the total', () => {
		const s = shownLine(line({ name: 'Tripod', qty: 3, days: 4, unit_cents: 10000, amount_cents: 30000, codes: '["T-1","T-2"]', detail: 'Never went out' }));
		expect(s).toMatchObject({ name: 'Tripod', codes: ['T-1', 'T-2'], days: 4, rate: 2500, amount: 30000 });
		expect(s.rate * s.days * s.qty).toBe(s.amount);
	});
	it('one written before lines were short shows the label it was written with', () => {
		expect(shownLine(line({ label: '2 × Tripod, 3 days (booked Dec 1)' }))).toMatchObject({ name: '2 × Tripod, 3 days (booked Dec 1)', codes: [], group: { name: '' } });
		expect(keptLines([{ label: 'Tripod', qty: 1, amount: 100 }])).toBeNull();
	});
	it('codes that can’t be read are left out, never a crash', () => {
		for (const codes of ['nope', '{"a":1}', '[1,2]', '']) expect(shownLine(line({ codes })).codes).toEqual([]);
	});
	it('some of the codes says how many more there are; all of them, none, or a piece that never went says nothing more', () => {
		expect(underName({ qty: 3, codes: ['T-1'], detail: '' })).toEqual(['T-1; 2 not handed over yet']);
		expect(underName({ qty: 2, codes: ['T-1', 'T-2'], detail: 'x' })).toEqual(['T-1, T-2', 'x']);
		expect(underName({ qty: 2, codes: [], detail: '' })).toEqual([]);
		expect(underName({ qty: 1, codes: ['T-1', 'T-2'], detail: '' })).toEqual(['T-1, T-2']);
		expect(underName({ qty: 2, codes: ['T-1'], detail: '1 of 2 never went out' })).toEqual(['T-1', '1 of 2 never went out']);
	});
	it('a quote’s charge by the day has its days; one for a single day, or by the piece, has none', () => {
		expect(shownLine({ kind: 'service', label: 'Operator', qty: 1, rate_cents: 5000, amount_cents: 10000, days: 2 })).toMatchObject({ days: 2, rate: 5000 });
		expect(shownLine({ kind: 'service', label: 'Operator', qty: 1, rate_cents: 5000, amount_cents: 5000, days: 1 }).days).toBe(0);
		expect(shownLine(line({ kind: 'late', days: 3 })).days).toBe(0);
	});
	it('a line typed by hand for some days is gear hired in: its days, a day’s price, and the group it was given', () => {
		const lens = { kind: 'other', name: 'Lens set', qty: 2, days: 3, unit_cents: 375000, amount_cents: 750000, grp: 'No department', grp_sort: 9 };
		expect(shownLine(line(lens))).toMatchObject({ days: 3, rate: 125000, group: { name: 'No department', sort: 9 } });
		// Charged once, it is a charge.
		expect(shownLine(line({ ...lens, days: null, grp: null }))).toMatchObject({ days: 0, group: { name: '' } });
	});
	it('a quote’s line by hand is charged as it was said to be, for one day too; one from before that was asked, by its days', () => {
		const l = { kind: 'other', label: 'Gimbal', qty: 1, rate_cents: 9000, amount_cents: 9000, days: 1 };
		expect(shownLine({ ...l, by_day: 1 })).toMatchObject({ days: 1, rate: 9000 });
		expect(shownLine({ ...l, by_day: 0 }).days).toBe(0);
		expect(shownLine(l).days).toBe(0);
		expect(shownLine({ ...l, days: 2, amount_cents: 18000, by_day: null }).days).toBe(2);
		// On its invoice, and on a contract, it has days only when it is charged by them.
		expect(shownLine(line({ kind: 'other', days: 1 })).days).toBe(1);
		for (const by_day of [0, 1]) expect(shownLine(keptLines([keepLine({ ...l, by_day })])![0]).days).toBe(by_day);
	});
	it('what is taken off has a minus sign and no quantity', () => {
		const off = line({ kind: 'discount', name: 'Discount', days: null, unit_cents: -5000, amount_cents: -5000 });
		expect(linesTable([off], 'USD', []).rows).toEqual([{ cells: ['Discount', '', '', '', '−$50.00'], sub: [] }]);
		expect(linesRows([off], 'USD')[0].cells).toEqual(['Discount', '', '', '', '−$50.00']);
	});
	it('the table: five columns, the numbers to the right, no price a day beside a single charge', () => {
		expect(LINE_COLUMNS).toEqual(['Item', 'Qty', 'Days', 'Per day', 'Total']);
		expect(LINE_FIGURES.map((i) => LINE_COLUMNS[i])).toEqual(['Qty', 'Days', 'Per day', 'Total']);
		const t = linesTable([line({ name: 'Tripod', qty: 2, days: 1, amount_cents: 200 }), line({ kind: 'waiver', name: 'Waiver', days: null, unit_cents: 50, amount_cents: 50 })], 'USD', [{ label: 'Total', value: '$2.50' }]);
		expect(t.columns.map((c) => [c.label, c.align ?? 'left'])).toEqual([['Item', 'left'], ['Qty', 'right'], ['Days', 'right'], ['Per day', 'right'], ['Total', 'right']]);
		expect(t.rows).toEqual([{ cells: ['Tripod', '2', '1', '$1.00', '$2.00'], sub: [] }, { cells: ['Waiver', '1', '', '', '$0.50'], sub: [] }]);
		expect(t.totals).toEqual([{ label: 'Total', value: '$2.50' }]);
	});
	it('on a page the same lines, with what the page adds: a mark under the name, buttons, or cells of its own', () => {
		const rows = [line({ name: 'Tripod', qty: 2, days: 3, unit_cents: 300, amount_cents: 600, codes: '["T-1"]', grp: 'Grip' }), line({ kind: 'waiver', name: 'Waiver', days: null, unit_cents: 50, amount_cents: 50 })];
		expect(linesRows(rows, 'USD')).toEqual([
			{ cells: [], heading: { text: 'Grip', value: '$6.00' } }, { cells: [{ text: 'Tripod', note: 'T-1; 1 not handed over yet' }, 2, 3, '$1.00', '$6.00'] },
			{ cells: [], heading: { text: 'Charges and discounts', value: '$0.50' } }, { cells: ['Waiver', 1, '', '', '$0.50'] }
		]);
		// Every group says what it comes to, so the sums add up to the subtotal.
		expect(linesRows([rows[0], { ...rows[0], name: 'Clamp', amount_cents: 100 }, rows[1]], 'USD')[0].heading).toEqual({ text: 'Grip', value: '$7.00' });
		const act = [{ label: 'Remove', action: 'remove' }] as never;
		expect(linesRows(rows.slice(1), 'USD', () => ({ mark: 'Added by hand', actions: act }))).toEqual([{ cells: [{ text: 'Waiver', note: 'Added by hand' }, 1, '', '', '$0.50'], actions: act }]);
		expect(linesRows(rows.slice(1), 'USD', () => ({ cells: ['mine'] }))).toEqual([{ cells: ['mine'] }]);
	});
	it('the item’s column is the widest: a name has room before a number does', () => {
		const w = linesTable([line({})], 'USD', []).columns.map((c) => c.width!);
		expect(w).toEqual([4.8, 0.6, 0.7, 1.4, 1.6]);
	});
	it('a kept line comes back the same', () => {
		const l = line({ name: 'Lens', qty: 2, days: 3, unit_cents: 900, amount_cents: 1800, codes: '["L-1"]', grp: 'Camera', grp_sort: 2, detail: 'x' });
		expect(shownLine(keptLines([keepLine(l)])![0])).toEqual(shownLine(l));
	});
});

describe('headings', () => {
	it('whatever the lines, every one stands once and the headings add up to all of them', () => {
		let seed = 7;
		const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
		for (let round = 0; round < 200; round++) {
			const rows = Array.from({ length: 1 + rnd(30) }, (_, i) => {
				const g = rnd(5), kind = ['rental', 'late', 'discount', 'service', 'waiver'][rnd(5)];
				return { id: i, shown: shownLine(line({ kind, name: `Gear ${rnd(9)}`, amount_cents: rnd(9000) - (kind === 'discount' ? 9000 : 0), grp: g ? `Group ${g}` : null, grp_sort: g })) };
			});
			const s = sectionsOf(rows);
			expect(s.flatMap((x) => x.rows.map((r) => r.id)).sort((a, b) => a - b)).toEqual(rows.map((r) => r.id));
			expect(s.reduce((n, x) => n + x.amount, 0)).toBe(rows.reduce((n, r) => n + r.shown.amount, 0));
			expect(s.length > 1 ? s.every((x) => x.heading) : !s[0].heading).toBe(true);
		}
	});
	it('gear stands A to Z in its group, other charges last, in the order written', () => {
		const rows = [line({ name: 'Zoom', grp: 'Camera', grp_sort: 2 }), line({ name: 'Stand 10', grp: 'Grip', grp_sort: 1 }), line({ name: 'Stand 9', grp: 'Grip', grp_sort: 1 }), line({ kind: 'waiver', name: 'Waiver' }), line({ kind: 'discount', name: 'A discount', amount_cents: -50 })];
		expect(sectionsOf(rows.map((r) => ({ shown: shownLine(r) }))).map((s) => [s.heading, ...s.rows.map((r) => r.shown.name)])).toEqual([['Grip', 'Stand 9', 'Stand 10'], ['Camera', 'Zoom'], ['Charges and discounts', 'Waiver', 'A discount']]);
	});
	it('the email says the same, one line each', () => {
		expect(linesText([line({ name: 'Camera', qty: 2, days: 3, unit_cents: 13500, amount_cents: 27000 }), line({ kind: 'late', name: 'Late return', days: null, unit_cents: 500, amount_cents: 500 })], 'USD')).toBe('- 2 × Camera, 3 days at $45.00 a day: $270.00\n- Late return: $5.00');
	});
});

describe('what is said once above the lines', () => {
	const day = (day_cents: number | null, off_bp = 0) => ({ day_cents, off_bp });
	it('the percent most lines have off; on a tie the bigger; a line without a price doesn’t count', () => {
		expect(usualOff([])).toBe(0);
		expect(usualOff([day(100, 1500), day(100, 1500), day(100, 2000)])).toBe(1500);
		expect(usualOff([day(100, 1500), day(100, 2000)])).toBe(2000);
		expect(usualOff([day(null, 1500), day(null, 1500), day(100, 500)])).toBe(500);
	});
	it('only a line that differs says so', () => {
		const o = { never: 0, currency: 'USD', usual: 1500 };
		expect(lineDetail({ qty: 1, day_cents: 850, off_bp: 1500, was_cents: 1000 }, o)).toBe('');
		expect(lineDetail({ qty: 1, day_cents: 800, off_bp: 2000, was_cents: 1000 }, o)).toBe('20% off $10.00 a day');
		expect(lineDetail({ qty: 1, day_cents: 1000, off_bp: 0 }, o)).toBe('At the full day rate');
		expect(lineDetail({ qty: 3, day_cents: null }, { ...o, never: 1 })).toBe('No day rate yet. 1 of 3 never went out');
		expect(lineDetail({ qty: 1, day_cents: 1000 }, { never: 1, currency: 'USD', usual: 0 })).toBe('Never went out');
	});
	it('the price list by name, its percent said once', () => {
		expect(ratesWords('Production house', 1500)).toBe('Production house rate: 15% off');
		expect(ratesWords('Production house 15%', 1500)).toBe('Production house 15% off');
		expect(ratesWords('Best 115%', 1500)).toBe('Best 115% rate: 15% off');
		expect(ratesWords(null, 1500)).toBe('');
		expect(ratesWords('Production house', 0)).toBe('');
	});
	it('kept and read back, and nothing made up from what can’t be read', () => {
		for (const raw of [undefined, null, 5, {}, '', '[]', 'null', '7']) expect(readAbout(raw)).toBeNull();
		const a = { from: '2026-12-01T09:00:00Z', to: '2026-12-03T09:00:00Z', days: '2 days', rates: 'Student rate: 10% off' };
		expect(readAbout(JSON.stringify(a))).toEqual(a);
		for (const x of [null, '', 'nope', '[]', '3', 'null', 5]) expect(readAbout(x)).toBeNull();
		expect(readAbout('{"days":4,"rates":""}')).toEqual({});
		// The hand-over, when it was later than the pickup that was booked: a paper from before says the time alone.
		expect(aboutLines({ ...a, handed: 'yes' }, 'UTC', true)[0]).toMatch(/^Handed over /);
		expect(aboutLines(a, 'UTC', true)[0]).not.toMatch(/Handed over/);
		expect(readAbout(JSON.stringify({ ...a, handed: 'yes' }))).toEqual({ ...a, handed: 'yes' });
		expect(aboutLines(a, 'UTC')).toHaveLength(3);
		expect(aboutLines(a, 'UTC', true)).toHaveLength(4);
		expect(aboutLines({ from: a.from, days: '2 days' }, 'UTC')).toEqual(['2 days']);
	});
});

describe('the days in few words', () => {
	const r = { weekDays: 4, weekends: false, minDays: 2, graceHours: 0, latePct: 100, taxPct: 0 };
	it('says what was booked and what is charged only when they differ', () => {
		expect(daysCharged({ days: 3, blocks: 3, weeks: 0, freeWeekend: 0 }, r)).toBe('3 days');
		expect(daysCharged({ days: 2, blocks: 1, weeks: 0, freeWeekend: 0 }, r)).toBe('1 day booked, 2 charged (the 2-day minimum)');
		expect(daysCharged({ days: 4, blocks: 7, weeks: 1, freeWeekend: 0 }, r)).toBe('7 days booked, 4 charged (a week counts as 4 days)');
		expect(daysCharged({ days: 4, blocks: 6, weeks: 0, freeWeekend: 2 }, r)).toBe('6 days booked, 4 charged (2 weekend days free)');
	});
});

describe('on a real booking', () => {
	let s: Store;
	const now = new Date().toISOString();
	beforeEach(async () => {
		process.env.SECRET_KEY = 'test-secret-key-0123456789';
		s = await openStore(await freshWhere('cc-line-parts'));
		useStore(s);
		setPluginSource(() => [pricing]);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${now})`, s);
		await setEnabled('pricing', true, 1, s);
	});
	async function booked(out = true) {
		const ids: Record<string, number> = {};
		for (const [name, cat, n] of [['Camera', 'Camera', 2], ['Stand', 'Grip', 3]] as const) {
			const m = (ids[name] = await modelId(name, cat, s));
			for (let i = 1; i <= n; i++) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${`${name}-${i}`}, 'in_service', ${now})`, s);
			await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '1000' FROM models WHERE id = ${m}`, s);
		}
		const who = (await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES ('Avery', 'avery@example.org', '', ${now})`, s)).lastInsertRowid;
		const from = new Date(Date.now() + 86_400_000);
		const b = await createBooking({ borrowerId: who, pickupAt: from, returnAt: new Date(from.getTime() + 2 * 86_400_000), lines: [{ target: { modelId: ids.Stand }, qty: 2 }, { target: { modelId: ids.Camera }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no booking');
		if (out)
			for (const l of await all<{ id: number; model_id: number; qty: number }>(sql`SELECT id, model_id, qty FROM booking_lines WHERE booking_id = ${b.id}`, s))
				for (const i of await all<{ id: number }>(sql`SELECT id FROM items WHERE model_id = ${l.model_id} ORDER BY id LIMIT ${l.qty}`, s)) await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at) VALUES (${b.id}, ${l.id}, ${i.id}, ${now})`, s);
		const ctx = { db: pluginDb(s), settings: await settingsFor('pricing', s), now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1, terms: {} };
		return { ctx, booking: b.id, ids };
	}
	const inv = async (id: number) => (await get<Invoice>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${id}`, s))!;
	const table = async (ctx: Awaited<ReturnType<typeof booked>>['ctx'], id: number) => (await invoiceSpec(ctx.db, await inv(id), await shownLines(ctx, await inv(id)), { settings: {}, zone: 'UTC', terms: {} })).table!;

	it('names, codes, groups with their sums; the sums are the subtotal', async () => {
		const { ctx, booking } = await booked();
		const r = await createInvoice(ctx, booking);
		if (!r.ok) throw new Error(r.message);
		const t = await table(ctx, r.id);
		expect(t.rows).toEqual([
			{ group: 'Camera', value: '$20.00' },
			{ cells: ['Camera', '1', '2', '$10.00', '$20.00'], sub: ['Camera-1'] },
			{ group: 'Grip', value: '$40.00' },
			{ cells: ['Stand', '2', '2', '$10.00', '$40.00'], sub: ['Stand-1, Stand-2'] }
		]);
		expect((await inv(r.id)).subtotal_cents).toBe(6000);
	});
	it('a package’s pieces are counted first, then the ones beside it, whatever order the lines are in; packages stand first', async () => {
		const { ctx, booking, ids } = await booked();
		const stands = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${booking} AND model_id = ${ids.Stand}`, s))!.id;
		const of = (n: number) => JSON.stringify([{ line: stands, n }]);
		const [beside, box] = await withParts(ctx, [{ ...line({ name: 'Stand' }), target: `m${ids.Stand}`, from_lines: of(1) }, { ...line({ name: 'Grip pack' }), target: 'p1', from_lines: of(1) }], booking);
		expect([beside.codes, box.codes]).toEqual(['["Stand-1"]', '["Stand-2"]']);
		expect([box.grp, box.grp_sort]).toEqual(['Packages', -1]);
		const [none] = await withParts(ctx, [{ ...line({}), target: `m${ids.Stand}`, from_lines: '[{"line":' }], booking);
		expect(none.codes).toBeUndefined();
	});
	it('while only some went out, a line with nothing out says so on paper; the draft keeps no such words', async () => {
		const { ctx, ids, booking } = await booked();
		const made = await createInvoice(ctx, booking);
		if (!made.ok) throw new Error(made.message);
		const id = made.id;
		await run(sql`DELETE FROM assignments WHERE booking_id = ${booking} AND item_id IN (SELECT id FROM items WHERE model_id = ${ids.Stand})`, s);
		const inv = async () => (await get<Invoice>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${id}`, s))!;
		const said = async () => Object.fromEntries((await shownLines(ctx, await inv())).filter((l) => l.kind === 'rental').map((l) => [l.name, l.detail || '']));
		expect(await said()).toMatchObject({ Stand: 'Not handed over yet', Camera: '' });
		expect((await all<{ detail: string | null }>(sql`SELECT detail FROM p_pricing_lines WHERE name = 'Stand'`, s))[0].detail || '').toBe('');
		// Issued, the paper keeps what was true; nothing out at all says nothing on any line.
		await run(sql`DELETE FROM assignments WHERE booking_id = ${booking}`, s);
		expect(await said()).toMatchObject({ Stand: '', Camera: '' });
	});
	it('no codes before it goes out; no headings when gear isn’t grouped, or invoices aren’t', async () => {
		const { ctx, booking } = await booked(false);
		const r = await createInvoice(ctx, booking);
		if (!r.ok) throw new Error(r.message);
		expect(JSON.stringify((await table(ctx, r.id)).rows)).not.toContain('Camera-1');
		await setGroupsInvoices(false, s);
		expect((await table(ctx, r.id)).rows.map((x) => ('cells' in x ? x.cells[0] : 'heading'))).toEqual(['Camera', 'Stand']);
		await setGroupsInvoices(true, s);
		await setGroupBy('none', s);
		expect((await table(ctx, r.id)).rows).toHaveLength(2);
	});
	it('an issued one stays as it was: gear renamed, moved, grouped another way, another piece out', async () => {
		const { ctx, booking, ids } = await booked();
		const r = await createInvoice(ctx, booking);
		if (!r.ok) throw new Error(r.message);
		expect((await issueInvoice(ctx, r.id)).ok).toBe(true);
		const spec = async () => JSON.stringify(await invoiceSpec(ctx.db, await inv(r.id), await shownLines(ctx, await inv(r.id)), { settings: {}, zone: 'UTC', terms: {} }));
		const was = await spec();
		await run(sql`UPDATE models SET name = 'Renamed' WHERE id = ${ids.Camera}`, s);
		await run(sql`UPDATE categories SET name = 'Moved'`, s).catch(() => {});
		await run(sql`UPDATE items SET code = 'Z-' || code`, s);
		await setGroupBy('none', s);
		await run(sql`UPDATE bookings SET return_at = ${new Date(Date.now() + 9 * 86_400_000).toISOString()} WHERE id = ${booking}`, s);
		expect(await spec()).toBe(was);
	});
	it('one issued before lines were short prints as it did: its sentence, its columns, its days', async () => {
		const { ctx, booking } = await booked();
		const r = await createInvoice(ctx, booking);
		if (!r.ok) throw new Error(r.message);
		await issueInvoice(ctx, r.id);
		await run(sql`UPDATE p_pricing_lines SET name = NULL, detail = NULL, codes = NULL, grp = NULL, grp_sort = NULL`, s);
		await run(sql`UPDATE p_pricing_invoices SET about = NULL`, s);
		const spec = await invoiceSpec(ctx.db, await inv(r.id), await shownLines(ctx, await inv(r.id)), { settings: {}, zone: 'UTC', terms: {} });
		expect(spec.table!.columns.map((c) => c.label)).toEqual(['Description', 'Qty', 'Days', 'Rate', 'Amount']);
		expect(spec.table!.rows.every((x) => Array.isArray(x) && /booked|days/.test(x[0]))).toBe(true);
	});
	it('a quote keeps its groups once sent, and its invoice has the same lines with the codes', async () => {
		const { ctx, booking } = await booked();
		const q = await createQuote(ctx, { bookingId: booking });
		if (!q.ok) throw new Error(q.message);
		await sendQuote(ctx, q.id);
		const row = (await get<Quote>(sql`SELECT * FROM p_pricing_quotes WHERE id = ${q.id}`, s))!;
		await setGroupBy('none', s);
		expect((await shownQuoteLines(ctx, row)).map((l) => l.grp)).toEqual(['Grip', 'Camera']);
		await setGroupBy('category', s);
		expect((await acceptQuote(ctx, row.token)).ok).toBe(true);
		const r = await invoiceFromQuote(ctx, q.id);
		if (!r.ok) throw new Error(r.message);
		const rows = linesTable(await shownLines(ctx, await inv(r.id)), 'USD', []).rows;
		expect(rows).toHaveLength(4);
		expect(rows[1]).toEqual({ cells: ['Camera', '1', '2', '$10.00', '$20.00'], sub: ['Camera-1'] });
		// Its lines know their gear, so a consigned piece's owner is paid from a quoted rental too.
		expect((await shownLines(ctx, await inv(r.id))).every((l) => /^m\d+$/.test(l.target ?? ''))).toBe(true);
	});
	it('the API gives the parts beside the label it always gave', async () => {
		const { ctx, booking } = await booked();
		await createInvoice(ctx, booking);
		const answer = JSON.stringify(await apiRoutes.find((x) => x.op === 'listInvoices')!.run(ctx as never, { query: new URLSearchParams(), params: {} } as never));
		const lines = JSON.parse(/"lines":(\[.*?\}\])/.exec(answer)![1]) as Array<{ name: string }>;
		expect(lines.find((x) => x.name === 'Camera')).toMatchObject({ label: expect.stringContaining('Camera'), codes: ['Camera-1'], days: 2, rate_cents: 1000, group: 'Camera' });
	});
});
