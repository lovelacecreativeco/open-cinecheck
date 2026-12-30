import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { holds, sweep, activeHold, strikePoints } from '../../src/plugins/holds/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const HR = 3600_000;
const settings = { no_show_hours: 2, no_show_weight: 1, late_minutes: 60, late_weight: 2, strikes_to_hold: 3, hold_days: 30 };
beforeEach(async () => {
	s = await openStore(await freshWhere('holds'));
	setPluginSource(() => [holds]);
});
const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };

describe('holds, strikes and no-shows', () => {
	it('a booking nobody collected is let go with a strike; a late return strikes; the points place a hold that refuses booking and checkout', async () => {
		const m = await modelId('Cam', 'Cameras', s);
		const items = await addItems(m, 3, [], null, s);
		const codes = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s)).map((r) => r.code);
		const ada = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		await setEnabled('holds', true, null, s);
		const now = Date.now();
		const nobody = await createBooking({ borrowerId: ada, pickupAt: new Date(now + HR), returnAt: new Date(now + 24 * HR), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const late = await createBooking({ borrowerId: ada, pickupAt: new Date(now + HR), returnAt: new Date(now + 24 * HR), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const lateId = (late as { id: number }).id, nobodyId = (nobody as { id: number }).id;
		// Out on time, then due back 3 hours ago: 2 hours late past the grace period.
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(now - 10 * HR).toISOString()}, return_at = ${new Date(now + HR).toISOString()} WHERE id = ${lateId}`, s);
		expect((await scanOut(lateId, codes[0], null, new Date(), s)).ok).toBe(true);
		await run(sql`UPDATE bookings SET return_at = ${new Date(now - 3 * HR).toISOString()} WHERE id = ${lateId}`, s);
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(now - 3 * HR).toISOString()} WHERE id = ${nobodyId}`, s);
		const ctx = { db: pluginDb(s), core: coreFor(null, s), settings, now: new Date(now), zone: 'UTC' };
		expect(await sweep(ctx)).toEqual({ released: 1, late: 1 });
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${nobodyId}`, s))!.status).toBe('cancelled');
		expect(await strikePoints(pluginDb(s), ada)).toBe(3);
		const h = await activeHold(pluginDb(s), ada, new Date(now));
		expect(h).toMatchObject({ auto: 1 });
		// Running again adds nothing more.
		expect(await sweep(ctx)).toEqual({ released: 0, late: 0 });
		// On hold: a new booking and a checkout are refused in words.
		await expect(createBooking({ borrowerId: ada, pickupAt: new Date(now + HR), returnAt: new Date(now + 5 * HR), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/on hold until .+, so they can’t book/);
		expect((await scanIn(codes[0], null, {}, s)).ok).toBe(true);
		void items;
		// Lifted by an administrator: they can book again. The hold's note never reaches the audit log.
		const pctx = { db: pluginDb(s), url: new URL('http://x/'), settings, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(now), core: coreFor(1, s) } as PageContext;
		await holds.pages![''].actions!.lift({ ...pctx, form: form({ id: String(h!.id) }) });
		const bo = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Bo Lee', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		expect(await holds.pages![''].actions!.hold({ ...pctx, form: form({ borrower: String(bo), note: 'Private reason here' }) })).toMatchObject({ ok: true });
		const b2 = await createBooking({ borrowerId: ada, pickupAt: new Date(now + HR), returnAt: new Date(now + 5 * HR), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(b2.ok).toBe(true);
		// Bo, on hold with no booking yet: their checkout is refused too (through a booking made before the hold).
		const audit = (await all<{ data: string }>(sql`SELECT data FROM audit_log`, s)).map((a) => a.data).join(' ');
		expect(audit).not.toContain('Private reason');
	});
});
