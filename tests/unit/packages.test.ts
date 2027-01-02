// Packages. The pure rules on random cases (seeded): a booking's lines come apart into package and beside, adding up;
// a price shared out adds up to the cent; what is said to fit does fit, and one more doesn't. Then a real database: a
// package books whole or not at all, can't be taken apart, comes off whole, and is charged once at its one price on the
// booking's page, the invoice, a late return and in the shop.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { cancelBooking, changeReturn, createBooking, pickupNow, scanIn, scanOut, setLine, verifyLedger } from '../../src/lib/server/custody';
import { bookingPrice, pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { apart, asks, heldBy, partKey, readPart, roomLeft, shareOut, sizeWords, type PackagePart } from '../../src/plugins/package-kit';
import { addTo, onBooking, packages, packagesPlugin, takeOff } from '../../src/plugins/packages/index';
import { bookingLines, createInvoice, goneOf, lateOf, pricing } from '../../src/plugins/pricing/index';
import { bookingEstimate } from '../../src/plugins/pricing/estimate';
import { createHash } from 'node:crypto';
import { storefront } from '../../src/plugins/storefront/index';
import { supply } from '../../src/plugins/supply/index';
import type { HookContext, PageContext, PublicContext } from '../../src/lib/plugin-api';
import { answered } from '../../src/lib/api-kit';
import { freshWhere } from '../fresh-db';

function rng(seed: number) {
	let x = seed >>> 0;
	return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const part = (modelId: number, qty: number, optionId: number | null = null): PackagePart => ({ modelId, optionId, kitModelId: null, qty, name: `Gear ${modelId}` });

describe('the pure rules', () => {
	it('names what a line is for and reads it back; nothing else is read', () => {
		for (const t of [{ modelId: 4, optionId: null, kitModelId: null }, { modelId: 4, optionId: 9, kitModelId: null }, { modelId: null, optionId: null, kitModelId: 7 }]) expect(readPart(partKey(t))).toEqual(t);
		for (const bad of ['', 'm', 'm0', 'k3o1', 'p4', 'm4o', 'm-1', null]) expect(readPart(bad)).toBeNull();
	});
	it('lines come apart into package and beside, adding up, for 3,000 random bookings', () => {
		const r = rng(41), n = (k: number) => Math.floor(r() * k);
		for (let t = 0; t < 3000; t++) {
			const on = Array.from({ length: n(3) }, () => ({ qty: 1 + n(3), parts: [1, 2, 3].filter(() => r() < 0.6).map((m) => part(m, 1 + n(5), r() < 0.3 ? 1 : null)) }));
			const held = heldBy(on);
			const extra = new Map<string, number>();
			const keys = new Set([...held.keys(), ...['m1', 'm2', 'm3', 'm1o1', 'k1'].filter(() => r() < 0.4)]);
			const lines = [...keys].map((key) => (extra.set(key, n(4)), { key, qty: (held.get(key) ?? 0) + extra.get(key)! }));
			for (const l of apart(lines, on)) {
				expect(l.extra).toBe(extra.get(l.key));
				expect(l.inside + l.extra).toBe(l.qty);
			}
		}
	});
	it('a price shared out adds up to the cent and never goes below nothing', () => {
		const r = rng(7);
		for (let t = 0; t < 3000; t++) {
			const w = Array.from({ length: 1 + Math.floor(r() * 6) }, () => (r() < 0.2 ? 0 : Math.floor(r() * 9999)));
			const c = Math.floor(r() * 100_000);
			const out = shareOut(c, w);
			expect(out.reduce((a, x) => a + x, 0)).toBe(c);
			expect(out.every((x) => Number.isInteger(x) && x >= 0)).toBe(true);
		}
		expect(shareOut(100, [0, 0, 0])).toEqual([34, 33, 33]);
		expect(shareOut(100, [])).toEqual([]);
		expect(shareOut(100, [1, 0])).toEqual([100, 0]);
		expect(shareOut(100, [1, 2])).toEqual([33, 67]);
		expect(shareOut(101, [5, 1, 3])).toEqual([56, 11, 34]);
		expect([sizeWords([part(1, 1)]), sizeWords([part(1, 4)]), sizeWords([part(1, 4), part(2, 2)])]).toEqual(['1 piece', '4 pieces', '6 pieces of 2 kinds']);
	});
	it('says how many fit: that many do, one more doesn’t, whatever else is asked for', () => {
		const r = rng(99), n = (k: number) => Math.floor(r() * k);
		for (let t = 0; t < 3000; t++) {
			const parts = [1, 2, 3].filter((m) => m === 1 || r() < 0.5).flatMap((m) => (r() < 0.3 ? [part(m, 1 + n(3), 1), part(m, 1 + n(3))] : [part(m, 1 + n(4))]));
			const beside = [{ qty: n(3), parts: [part(1 + n(3), 1 + n(4), r() < 0.3 ? 1 : null)] }];
			const free = new Map(['m1', 'm2', 'm3', 'm1o1', 'm2o1', 'm3o1'].map((k) => [k, n(20)]));
			const fits = (q: number) => [...asks([{ qty: q, parts }, ...beside])].every(([k, x]) => !asks([{ qty: 1, parts }]).has(k) || x <= free.get(k)!);
			const most = roomLeft(parts, free, asks(beside));
			if (most > 0) expect(fits(most)).toBe(true);
			expect(fits(most + 1)).toBe(false);
		}
		expect(roomLeft([], new Map())).toBe(0);
	});
	it('what went out and what came back late is charged once: beside first, a package by its last piece', () => {
		const pkg = { id: -1, qty: 2, day_cents: 10_000, parts: [{ line: 5, per: 3 }, { line: 6, per: 1 }] };
		const beside = { id: 5, qty: 1, day_cents: 700, inside: 6 };
		expect(goneOf(pkg, new Map([[5, 4]]))).toBe(2);
		expect(goneOf(pkg, new Map([[6, 1]]))).toBe(1);
		expect(goneOf(pkg, new Map())).toBe(0);
		expect(goneOf(beside, new Map([[5, 6]]))).toBe(0);
		expect(goneOf(beside, new Map([[5, 7]]))).toBe(1);
		// Of 7 pieces 5 are late: the one beside takes the latest; the rest make both packages late, each by its worst.
		expect(lateOf([pkg, beside], new Map([[5, [{ qty: 1, days: 4 }, { qty: 4, days: 2 }]]]))).toEqual([{ qty: 1, dayCents: 700, days: 4 }, { qty: 2, dayCents: 10_000, days: 2 }]);
		expect(lateOf([pkg], new Map([[6, [{ qty: 1, days: 1 }]]]))).toEqual([{ qty: 1, dayCents: 10_000, days: 1 }]);
	});
});

let s: Store, stand: number, lamp: number, tape: number, ada: number;
const AT = '2026-01-01T00:00:00.000Z', DAY = 86_400_000;
const add = async (name: string, code: string, n: number, cents: number | null) => {
	const m = await modelId(name, 'Grip', s);
	for (let i = 1; i <= n; i++) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${`${code}${i}`}, 'in_service', ${AT})`, s);
	if (cents !== null) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, ${String(cents)} FROM models WHERE id = ${m}`, s);
	return m;
};
const form = (o: Record<string, string | number>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, String(v));
	return f;
};
const hook = async (plugin = 'packages'): Promise<HookContext> => ({ db: pluginDb(s), core: coreFor(1, s), now: new Date(), zone: 'UTC', staffId: 1, settings: await settingsFor(plugin, s) }) as HookContext;
const act = async (page: '' | 'package' | 'booking', name: string, v: Record<string, string | number>, staffRole: 'admin' | 'staff' = 'admin') =>
	packagesPlugin.pages![page].actions![name]({ ...(await hook()), url: new URL('http://x/p/packages'), staffRole, terms: {}, form: form(v) } as PageContext & { form: FormData });
const make = async (name: string, price: string, parts: Array<[number, number]>, extra: Record<string, string> = {}) => {
	const id = Number(/id=(\d+)/.exec(String((await act('', 'make', { name, price, ...extra })).redirect))![1]);
	for (const [m, qty] of parts) expect(await act('package', 'part', { id, part: `m${m}`, qty })).toMatchObject({ ok: true });
	return id;
};
const inDays = (n: number) => new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + n * DAY);
const book = (sets: Array<{ id: number; qty: number }>, lines: Array<[number, number]> = [], from = 2, days = 2) =>
	createBooking({ borrowerId: ada, pickupAt: inDays(from), returnAt: inDays(from + days), lines: lines.map(([m, qty]) => ({ target: { modelId: m }, qty })), sets, staffId: 1 }, s);
const booked = async (...a: Parameters<typeof book>) => {
	const r = await book(...a);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const lines = async (id: number) => Object.fromEntries((await all<{ model_id: number; qty: number }>(sql`SELECT model_id, qty FROM booking_lines WHERE booking_id = ${id}`, s)).map((l) => [Number(l.model_id), Number(l.qty)]));

beforeEach(async () => {
	s = await openStore(await freshWhere('packages'));
	useStore(s);
	setPluginSource(() => [pricing, packagesPlugin, storefront]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${AT})`, s);
	for (const p of ['pricing', 'packages', 'storefront']) await setEnabled(p, true, 1, s);
	stand = await add('C-stand', 'ST', 10, 500);
	lamp = await add('Lamp', 'LA', 4, 4000);
	tape = await add('Dolly', 'DO', 1, null);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${AT})`, s)).lastInsertRowid);
});

describe('packages', () => {
	it('are made, copied to the next size up, refused in words, removed and put back', async () => {
		const one = await make('1-ton', '150', [[stand, 4], [lamp, 1]]);
		expect(await act('', 'make', { name: '1-TON', price: '' })).toMatchObject({ ok: false, errors: { name: 'There is a package with that name already.' } });
		expect(await act('', 'make', { name: 'Odd', price: 'lots' })).toMatchObject({ ok: false, values: { name: 'Odd', price: 'lots' } });
		const three = Number(/id=(\d+)/.exec(String((await act('', 'make', { name: '3-ton', price: '400', copy: one })).redirect))![1]);
		await act('package', 'part', { id: three, part: `m${stand}`, qty: 6 });
		const [a, b] = await packages(pluginDb(s));
		expect([a.name, a.dayCents, a.parts.map((p) => p.qty)]).toEqual(['1-ton', 15000, [4, 1]]);
		expect([b.name, b.dayCents, b.parts.map((p) => p.qty)]).toEqual(['3-ton', 40000, [6, 1]]);
		expect(await act('package', 'part', { id: one, part: 'm99999', qty: 1 })).toMatchObject({ ok: false });
		expect(await act('package', 'part', { id: one, part: `m${stand}`, qty: 0 })).toMatchObject({ ok: false });
		await act('package', 'remove', { id: one });
		expect((await packages(pluginDb(s))).map((p) => p.name)).toEqual(['3-ton']);
		await expect(book([{ id: one, qty: 1 }])).rejects.toThrow('isn’t offered any more');
		await act('', 'back', { id: one });
		expect((await packages(pluginDb(s))).map((p) => p.name)).toEqual(['1-ton', '3-ton']);
		for (const page of ['', 'package']) expect(packagesPlugin.pages![page].adminActions).toEqual(Object.keys(packagesPlugin.pages![page].actions!).sort((x, y) => packagesPlugin.pages![page].adminActions!.indexOf(x) - packagesPlugin.pages![page].adminActions!.indexOf(y)));
	});

	it('book whole or not at all, their gear counted with what is added beside', async () => {
		const p = await make('1-ton', '150', [[stand, 4], [lamp, 1]]);
		const id = await booked([{ id: p, qty: 2 }], [[stand, 2]]);
		expect(await lines(id)).toEqual({ [stand]: 10, [lamp]: 2 });
		expect(await onBooking(pluginDb(s), id)).toMatchObject([{ id: p, name: '1-ton', dayCents: 15000, qty: 2 }]);
		// No stand is left for those dates, so the package isn't either, and nothing is kept of the try.
		const no = await book([{ id: p, qty: 1 }]);
		expect(no.ok).toBe(false);
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_packages_on`, s))!.n).toBe(1);
		// Two of a package and three beside it ask for more stands than there are: refused together.
		expect((await book([{ id: p, qty: 2 }], [[stand, 3]], 20)).ok).toBe(false);
		await cancelBooking(id, 1, s);
		expect((await book([{ id: p, qty: 1 }])).ok).toBe(true);
	});

	it('can’t be taken apart on a booking; gear beside can; the package comes off whole', async () => {
		const p = await make('1-ton', '150', [[stand, 4], [lamp, 1]]);
		const id = await booked([{ id: p, qty: 1 }], [[stand, 2]]);
		expect(await setLine(id, { modelId: stand }, 4, 1, s)).toMatchObject({ ok: true });
		expect(await setLine(id, { modelId: stand }, 3, 1, s)).toMatchObject({ ok: false, message: expect.stringContaining('4 of these came with 1-ton') });
		expect(await setLine(id, { modelId: lamp }, 0, 1, s)).toMatchObject({ ok: false });
		expect(await setLine(id, { modelId: stand }, 5, 1, s)).toMatchObject({ ok: true });
		expect(await addTo(await hook(), id, p, 1)).toMatchObject({ ok: true });
		expect(await lines(id)).toEqual({ [stand]: 9, [lamp]: 2 });
		expect(await addTo(await hook(), id, p, 1)).toMatchObject({ ok: false, message: expect.stringMatching(/^C-stand: /) });
		expect(await lines(id)).toEqual({ [stand]: 9, [lamp]: 2 });
		// Changing the package afterwards changes no booking: it comes off with what it was booked with.
		await act('package', 'part', { id: p, part: `m${stand}`, qty: 1 });
		await act('package', 'unpart', { id: p, part: `m${lamp}` });
		expect(await takeOff(await hook(), id, p)).toMatchObject({ ok: true });
		expect(await lines(id)).toEqual({ [stand]: 1 });
		expect(await onBooking(pluginDb(s), id)).toEqual([]);
	});

	it('a package with gear already out stays on, and says what is out', async () => {
		const p = await make('1-ton', '150', [[stand, 2], [lamp, 1]]);
		const id = await booked([{ id: p, qty: 1 }]);
		await pickupNow(id, 1, undefined, s);
		expect(await scanOut(id, 'ST1', 1, undefined, s)).toMatchObject({ ok: true });
		expect(await takeOff(await hook(), id, p)).toMatchObject({ ok: false });
		expect(await onBooking(pluginDb(s), id)).toHaveLength(1);
		expect(await lines(id)).toEqual({ [stand]: 2, [lamp]: 1 });
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('their pages: staff read, administrators change; what is short is named; a booking lists what fits', async () => {
		const p = await make('1-ton', '150', [[stand, 4], [lamp, 1]]);
		const big = await make('Too big', '', [[lamp, 9]]);
		const page = async (key: string, q = '', staffRole = 'admin') => ((await packagesPlugin.pages![key].load!({ ...(await hook()), url: new URL(`http://x/p/packages/${key}${q}`), staffRole, terms: {} } as PageContext)) as any).blocks as any[];
		const kinds = (b: Array<{ type: string; action?: string; caption?: string }>) => b.map((x) => x.action ?? x.caption ?? x.type);
		expect(kinds(await page(''))).toEqual(['Your packages', 'make']);
		expect(kinds(await page('', '', 'staff'))).toEqual(['Your packages']);
		expect((await page(''))[0].rows.map((r: { cells: unknown[] }) => r.cells.slice(1))).toEqual([['$150.00', '5 pieces of 2 kinds', 'No'], [{ text: 'No price yet', tone: 'warn' }, '9 pieces', 'No']]);
		expect(kinds(await page('package', `?id=${p}`))).toEqual(['facts', 'What’s in it', 'part', 'save', 'remove']);
		const read = await page('package', `?id=${p}`, 'staff');
		expect(kinds(read)).toEqual(['facts', 'What’s in it']);
		expect(read[1].rows.some((r: { actions?: unknown }) => r.actions)).toBe(false);
		expect((await page('package', `?id=${big}`))[0]).toMatchObject({ type: 'notice', items: ['Lamp: it needs 9, you have 4 in service'] });
		expect(kinds(await page('package', '?id=999'))).toEqual(['notice']);
		const id = await booked([{ id: p, qty: 1 }], [[stand, 2]]);
		const on = await page('booking', `?id=${id}`);
		expect(kinds(on)).toEqual(['links', 'Packages on this booking', 'fold', 'text', 'on']);
		expect(on[4].fields[1].options.map((o: { label: string }) => o.label)).toEqual(['1-ton (1 free)', 'Too big (none free)']);
		expect(await act('booking', 'on', { id, package: 999, qty: 1 })).toMatchObject({ ok: false, message: 'That package isn’t offered any more.' });
		expect(await act('booking', 'on', { id, package: p, qty: 0 })).toMatchObject({ ok: false });
		expect(await act('booking', 'off', { id, package: p })).toMatchObject({ ok: true });
		expect(await lines(id)).toEqual({ [stand]: 2 });
	});

	it('are one line at one price, the same before the invoice as on it', async () => {
		const p = await make('1-ton', '150', [[stand, 4], [lamp, 1], [tape, 1]]);
		const id = await booked([{ id: p, qty: 1 }], [[stand, 2]]);
		const ctx = await hook('pricing');
		expect((await bookingLines(ctx, id)).map((l) => [l.name, l.qty, l.day_cents])).toEqual([['1-ton', 1, 15000], ['C-stand', 2, 500]]);
		const b = (await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${id}`, s))!;
		const said = await bookingPrice({ borrowerId: ada, pickupAt: new Date(b.pickup_at), returnAt: new Date(b.return_at), gear: [{ key: 's_1', name: '1-ton', setId: p, qty: 1 }, { key: 'm_1', name: 'C-stand', modelId: stand, qty: 2 }] }, s);
		expect(said?.rates.s_1).toContain('$150.00');
		const est = await bookingEstimate(ctx, id);
		const inv = await createInvoice(ctx, id);
		const rows = await all<{ label: string; amount_cents: number }>(sql`SELECT label, amount_cents FROM p_pricing_lines ORDER BY id`, s);
		// Two days: the package once, two stands beside it. The dolly inside has no rate of its own and needs none.
		expect(rows.map((r) => Number(r.amount_cents))).toEqual([30000, 2000]);
		expect(rows[0].label).toContain('1-ton');
		expect(inv).toBeTruthy();
		expect(est?.totalCents).toBe(32000);
		expect(said?.total).toContain('320.00');
		// A changed price is for new bookings; with Packages off the gear is charged piece by piece.
		await act('package', 'save', { id: p, name: '1-ton', words: '', price: '999' });
		expect((await bookingLines(ctx, id))[0].day_cents).toBe(15000);
		await setEnabled('packages', false, 1, s);
		expect((await bookingLines(await hook('pricing'), id)).map((l) => [l.name, l.qty])).toEqual([['C-stand', 6], ['Lamp', 1], ['Dolly', 1]]);
	});

	it('a paid package is shared out over its gear, to the cent', async () => {
		const p = await make('1-ton', '100.01', [[stand, 4], [lamp, 1]]);
		const id = await booked([{ id: p, qty: 1 }], [], 2, 1);
		const ctx = await hook('pricing');
		await createInvoice(ctx, id);
		await run(sql`UPDATE p_pricing_invoices SET status = 'paid', paid_cents = total_cents`, s);
		const inv = (await get<{ id: number }>(sql`SELECT id FROM p_pricing_invoices`, s))!.id;
		const paid = await coreFor(1, s).use<{ lines: Array<{ target: string; qty: number; amountCents: number }> }>('pricing', 'paidRental', { invoiceId: Number(inv) });
		// Stands are 4 × $5, the lamp $40: a third and two thirds.
		expect(paid!.lines).toEqual([{ id: expect.any(Number), target: `m${stand}`, qty: 4, amountCents: 3334 }, { id: expect.any(Number), target: `m${lamp}`, qty: 1, amountCents: 6667 }]);
	});

	it('owners of consigned gear in one package each get the share of their own piece', async () => {
		setPluginSource(() => [pricing, packagesPlugin, storefront, supply]);
		await setEnabled('supply', true, 1, s);
		const p = await make('1-ton', '60', [[stand, 4], [lamp, 1]]);
		const id = await booked([{ id: p, qty: 1 }], [], 2, 1);
		await pickupNow(id, 1, undefined, s);
		for (const [m, code, owner] of [[stand, 'ST1', 'Stan'], [lamp, 'LA1', 'Lana']] as const) {
			const c = (await run(sql`INSERT INTO p_supply_consignments (owner, model_id, units, share_kind, share_bp, start_on, created_at) VALUES (${owner}, ${m}, 1, 'percent', 5000, '2026-01-01', ${AT})`, s)).lastInsertRowid;
			await run(sql`INSERT INTO p_supply_consigned_items (consignment_id, item_id) SELECT CAST(${c} AS INTEGER), id FROM items WHERE code = ${code}`, s);
			expect(await scanOut(id, code, 1, undefined, s)).toMatchObject({ ok: true });
		}
		await createInvoice(await hook('pricing'), id);
		await run(sql`UPDATE p_pricing_invoices SET status = 'paid', paid_cents = total_cents, paid_at = ${AT}`, s);
		const inv = Number((await get<{ id: number }>(sql`SELECT id FROM p_pricing_invoices`, s))!.id);
		await coreFor(1, s).use('supply', 'invoicePaid', { invoiceId: inv });
		// $60: stands 4 × $5 weigh 20, the lamp 40. One stand of four earns half of $5; the lamp half of $40.
		const owed = await all<{ owner: string; share_cents: number; label: string }>(sql`SELECT owner, share_cents, label FROM p_supply_consign_owed ORDER BY owner`, s);
		expect(owed.map((o) => [o.owner, Number(o.share_cents), o.label])).toEqual([['Lana', 2000, '1 × Lamp'], ['Stan', 250, '1 × C-stand']]);
	});

	it('a late package is charged at its own rate, once', async () => {
		const p = await make('1-ton', '150', [[stand, 2], [lamp, 1]]);
		const id = await booked([{ id: p, qty: 1 }]);
		await pickupNow(id, 1, undefined, s);
		for (const c of ['ST1', 'ST2', 'LA1']) expect(await scanOut(id, c, 1, undefined, s)).toMatchObject({ ok: true });
		const due = new Date(Date.now() - 3 * DAY - 3_600_000);
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(due.getTime() - DAY).toISOString()}, return_at = ${due.toISOString()} WHERE id = ${id}`, s);
		for (const c of ['ST1', 'ST2', 'LA1']) expect(await scanIn(c, 1, { bookingId: id }, s)).toMatchObject({ ok: true });
		await createInvoice(await hook('pricing'), id);
		const late = (await all<{ kind: string; amount_cents: number; label: string }>(sql`SELECT kind, amount_cents, label FROM p_pricing_lines ORDER BY id`, s)).filter((l) => /late/i.test(l.kind + l.label));
		expect(late).toHaveLength(1);
		expect(Number(late[0].amount_cents) % 15000).toBe(0);
		expect(Number(late[0].amount_cents)).toBeGreaterThan(0);
	});

	it('refuse a changed return time only for what they always would', async () => {
		const p = await make('1-ton', '150', [[stand, 6]]);
		const id = await booked([{ id: p, qty: 1 }]);
		await booked([{ id: p, qty: 1 }], [], 6, 2);
		expect(await changeReturn(id, inDays(5), 1, undefined, s)).toMatchObject({ ok: true });
		expect(await changeReturn(id, inDays(7), 1, undefined, s)).toMatchObject({ ok: false });
	});
});

describe('packages in the shop', () => {
	const jar = new Map<string, string>();
	const ctx = async (key: string, rest = '', q = ''): Promise<PublicContext> => ({
		db: pluginDb(s), core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL(`http://shop.test/pub/storefront/${key}${rest ? '/' + rest : ''}${q}`), rest, now: new Date(), zone: 'UTC', terms: {}, program: 'Lumen Rentals',
		cookies: { get: (n) => jar.get(n) ?? null, set: (n, v) => void jar.set(n, v), delete: (n) => void jar.delete(n) }
	});
	const shop = async (key: 'shop' | 'cart', name: string, v: Record<string, string>, rest = '') => storefront.public![key].actions![name]({ ...(await ctx(key, rest)), form: form(v) });
	const look = async (key: string, rest = '', q = '') => (await storefront.public![key].load(await ctx(key, rest, q))) as Record<string, any>;

	it('are one locked line; the same gear added beside is counted with it; booked at the cart’s price', async () => {
		jar.clear();
		const p = await make('3-ton', '300', [[stand, 6], [lamp, 2]]);
		// Only what this is about: all gear is on the shop until it is taken off.
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '0' FROM models WHERE id <> ${stand}`, s);
		const [from, to] = [inDays(3), inDays(5)].map((d) => d.toISOString().slice(0, 10));
		expect((await look('shop')).items).toHaveLength(1);
		await act('package', 'save', { id: p, name: '3-ton', words: 'Lights and stands for a small crew.', price: '300', online: 'yes' });
		const home = await look('shop', 'packages', `?from=${from}&to=${to}`);
		expect(home.items[0]).toMatchObject({ key: `p${p}`, name: '3-ton', dayText: '$300.00 a day', free: 1, inside: ['6 × C-stand', '2 × Lamp'] });
		// Loose gear has its own list.
		expect((await look('shop', '', `?from=${from}&to=${to}`)).items[0]).toMatchObject({ name: 'C-stand', free: 10, inside: null });
		expect(await shop('shop', 'add', { target: `p${p}`, qty: '1', from, to })).toMatchObject({ ok: true });
		// The package holds 6 of the 10 stands: 4 more can be added beside it, and no more.
		expect((await look('shop', '', `?from=${from}&to=${to}`)).items[0]).toMatchObject({ free: 4 });
		expect(await shop('shop', 'add', { target: `m${stand}`, qty: '5', from, to })).toMatchObject({ ok: false, message: expect.stringContaining('Only 4') });
		expect(await shop('shop', 'add', { target: `m${stand}`, qty: '3', from, to })).toMatchObject({ ok: true });
		const cart = await look('cart');
		expect(cart.lines.map((l: { name: string; qty: number; inside: string[] | null }) => [l.name, l.qty, l.inside?.length ?? 0])).toEqual([['3-ton', 1, 2], ['C-stand', 3, 0]]);
		expect(cart.canCheckout).toBe(true);
		const done = await shop('cart', 'checkout', { name: 'Ben Ortiz', email: 'ben@example.org', phone: '', company: '', insurance: 'waiver' }, 'checkout');
		// Nobody can prove an address with no email set up: staff say yes, and then it is booked.
		expect(done).toEqual({ ok: true, redirect: '/pub/storefront/confirm/asked' });
		const held = (await get<{ id: number }>(sql`SELECT id FROM p_storefront_held ORDER BY id DESC LIMIT 1`, s))!.id;
		expect(await storefront.pages![''].actions!.accept({ ...(await ctx('')), staffId: 1, staffRole: 'admin', form: form({ id: String(held) }) } as never)).toMatchObject({ ok: true });
		// The order's page is behind the link in its email, of which only a fingerprint is kept: a known one stands in.
		await run(sql`UPDATE p_storefront_orders SET token_hash = ${createHash('sha256').update('ab'.repeat(24)).digest('hex')} WHERE id = (SELECT max(id) FROM p_storefront_orders)`, s);
		const order = await look('order', 'ab'.repeat(24));
		expect(order.items).toEqual([{ name: '3-ton', qty: 1, inside: ['6 × C-stand', '2 × Lamp'] }, { name: 'C-stand', qty: 3 }]);
		expect(order.money.total).toBe(cart.priceWaiver.total);
		const id = (await get<{ id: number }>(sql`SELECT id FROM bookings ORDER BY id DESC LIMIT 1`, s))!.id;
		expect(await lines(id)).toEqual({ [stand]: 9, [lamp]: 2 });
	});

	it('the API lists them first, then kits and gear, a page at a time, each with what it is and how many are free', async () => {
		const p = await make('3-ton', '300', [[stand, 6], [lamp, 2]], { online: 'yes' });
		await act('package', 'save', { id: p, name: '3-ton', words: 'Lights and stands.', price: '300', online: 'yes' });
		const kit = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Light kit', ${AT})`, s)).lastInsertRowid);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '0' FROM models WHERE id <> ${stand}`, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'kit_model', id, created_at, '1' FROM kit_models WHERE id = ${kit}`, s);
		const call = async (q = '') => answered(async () => storefront.apiRoutes![0].run({ ...(await hook('storefront')), program: 'Lumen Rentals', origin: 'https://rent.example.com' }, { id: null, query: new URLSearchParams(q), body: '', may: () => true, by: {} }));
		const data = async (q = '') => ((await call(q)).json as any).data as Array<Record<string, unknown>>;
		const every = await data();
		expect(every[0]).toMatchObject({ key: `p${p}`, kind: 'package', package_id: p, model_id: null, kit_model_id: null, category: '', words: 'Lights and stands.', includes: ['6 × C-stand', '2 × Lamp'], day_cents: 30000, free: null });
		expect(every.map((x) => [x.kind, x.kit_model_id, x.model_id]).slice(1).sort()).toEqual([['gear', null, stand], ['kit', kit, null]]);
		for (const kind of ['package', 'kit', 'gear']) expect((await data(`kind=${kind}`)).map((x) => x.kind), kind).toEqual([kind]);
		const first = (await call('limit=1')).json;
		expect(first).toMatchObject({ next_after: 1, data: [{ kind: 'package' }] });
		expect((await call('limit=1&after=1')).json).toMatchObject({ next_after: 2, data: [{ key: every[1].key }] });
		expect((await call('limit=2&after=1')).json).toMatchObject({ next_after: null });
		expect((await call('after=0&limit=100')).json).toMatchObject({ next_after: null, data: every });
		for (const [q, field] of [['limit=101', 'limit'], ['limit=0', 'limit'], ['after=-1', 'after'], ['kind=lens', 'kind'], [`from=${inDays(3).toISOString().slice(0, 10)}`, 'to']]) expect(await call(q), q).toMatchObject({ status: 400, json: { error: { field } } });
		const [from, to] = [inDays(3), inDays(5)].map((d) => d.toISOString().slice(0, 10));
		expect((await data(`from=${from}&to=${to}`)).map((x) => [x.kind, x.free]).sort()).toEqual([['gear', 10], ['kit', 0], ['package', 1]]);
	});

	it('off the shop, without a price or removed, they can’t be booked there', async () => {
		jar.clear();
		const p = await make('3-ton', '', [[stand, 6]]);
		const [from, to] = [inDays(3), inDays(5)].map((d) => d.toISOString().slice(0, 10));
		expect(await shop('shop', 'add', { target: `p${p}`, qty: '1', from, to })).not.toMatchObject({ ok: true });
		await act('package', 'save', { id: p, name: '3-ton', words: '', price: '', online: 'yes' });
		expect(await shop('shop', 'add', { target: `p${p}`, qty: '1', from, to })).toMatchObject({ ok: true });
		expect((await look('cart')).canCheckout).toBe(false);
		await act('package', 'remove', { id: p });
		expect((await look('cart')).canCheckout).not.toBe(true);
	});
});
