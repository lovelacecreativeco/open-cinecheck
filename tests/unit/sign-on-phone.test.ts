// Signing the checkout agreement on one's own phone: the link opens one booking for half an hour, the newest only, and
// what is signed there is held to the same checks as at the counter.
import { sql } from 'kysely';
import { beforeEach, expect, it } from 'vitest';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, setLine } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { checkoutAgreement, stateOf } from '../../src/plugins/checkout-agreement/index';
import { freshWhere } from '../fresh-db';

let s: Store, booking = 0, other = 0, model = 0;
const now = new Date(), later = (min: number) => new Date(now.getTime() + min * 60_000);
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-phone')); useStore(s); setPluginSource(() => [checkoutAgreement]);
	await setEnabled('checkout-agreement', true, null, s);
	model = await modelId('Camcorder', 'Cameras', s);
	await addItems(model, 3, [], null, s);
	const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${now.toISOString()})`, s)).lastInsertRowid);
	const make = async () => {
		const b = await createBooking({ borrowerId: who, pickupAt: later(-60), returnAt: later(1440), lines: [{ target: { modelId: model }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('booking failed');
		return b.id;
	};
	booking = await make(); other = await make();
});
const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
const ctx = (rest = '', at = now) => ({ db: pluginDb(s), core: coreFor(null, s), settings: {}, url: new URL('https://desk.example/x'), rest, now: at, zone: 'UTC', terms: {}, program: 'Desk', staffId: 1, staffRole: 'admin' }) as never;
const page = checkoutAgreement.public!.sign;
type Shown = { missing?: string; booking: { id: number }; print: string; tablePrint: string; termsPrint: string; text: { version: number }; sections: unknown[]; state: string; own: boolean };
const link = async (id = booking) => {
	const r = await checkoutAgreement.pages!.sign.actions!.phone({ ...(ctx() as object), form: form({ booking: String(id) }) } as never) as { ok: boolean; message?: string; phone: { url: string; svg: string } };
	return { ...r, token: r.phone?.url.split('/').pop() ?? '' };
};
const show = async (token: string, at = now) => await page.load(ctx(token, at)) as unknown as Shown;
const sign = async (token: string, over: Record<string, string> = {}, at = now) => {
	const d = await show(token), f: Record<string, string> = { print: d.print ?? '', table_print: d.tablePrint ?? '', terms_print: d.termsPrint ?? '', version: String(d.text?.version ?? 1), name: 'Ada Park', no_draw: 'yes', ...over };
	(d.sections ?? [0, 0, 0]).forEach((_, i) => (f[`agree_${i}`] ??= 'yes'));
	return await page.actions!.sign({ ...(ctx(token, at) as object), form: form(f) } as never) as { ok: boolean; message?: string; redirect?: string; errors?: Record<string, string> };
};

it('is signed on the phone as at the counter, with nobody of the staff on it, once', async () => {
	const l = await link();
	expect(l.phone.url).toBe(`https://desk.example/pub/checkout-agreement/sign/${l.token}`);
	expect(l.phone.svg).toContain('<svg');
	expect(await show(l.token)).toMatchObject({ booking: { id: booking }, state: 'none', own: true });
	expect(await sign(l.token, { agree_0: 'no' })).toMatchObject({ ok: false, errors: { agree_0: expect.any(String) } });
	expect(await sign(l.token, { name: '' })).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
	expect(await sign(l.token)).toEqual({ ok: true, redirect: `/pub/checkout-agreement/sign/${l.token}?done=1` });
	expect((await sign(l.token)).ok).toBe(true);
	expect(await all(sql`SELECT booking_id, name, staff_id, how FROM p_checkout_agreement_signatures`, s)).toEqual([{ booking_id: booking, name: 'Ada Park', staff_id: null, how: 'signed' }]);
	expect((await stateOf(pluginDb(s), booking)).status).toBe('signed');
	expect((await stateOf(pluginDb(s), other)).status).toBe('none');
	expect(await link()).toMatchObject({ ok: false, message: 'It is signed already.' });
});
it('works for half an hour, the newest only, and a made-up one never', async () => {
	const a = await link(), b = await link(), c = await link(other);
	expect(a.token).toHaveLength(32);
	expect((await show(a.token)).missing).toMatch(/run out/);
	expect((await show(b.token)).booking.id).toBe(booking);
	expect((await show(c.token)).booking.id).toBe(other);
	expect((await show(b.token, later(29))).booking.id).toBe(booking);
	expect((await show(b.token, later(31))).missing).toMatch(/run out/);
	expect((await sign(b.token, {}, later(31))).ok).toBe(false);
	for (const x of ['', 'x', 'x'.repeat(32), `${b.token}/`]) expect((await show(x)).missing).toMatch(/run out/);
	expect((await stateOf(pluginDb(s), booking)).status).toBe('none');
	// Only a hash is kept.
	expect(JSON.stringify(await all(sql`SELECT * FROM p_checkout_agreement_links`, s))).not.toContain(b.token);
});
it('is not signed for a list that changed meanwhile, or a booking that closed', async () => {
	const l = await link(), was = await show(l.token);
	await setLine(booking, { modelId: model }, 2, 1, s);
	expect(await sign(l.token, { print: was.print, table_print: was.tablePrint })).toMatchObject({ ok: false, message: expect.stringMatching(/changed while you were signing/) });
	expect((await sign(l.token)).ok).toBe(true);
	const o = await link(other);
	await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${other}`, s);
	expect(await sign(o.token)).toMatchObject({ ok: false, message: expect.stringMatching(/closed/) });
	expect(await link(other)).toMatchObject({ ok: false });
});
it('is an address in the API too', async () => {
	const route = checkoutAgreement.apiRoutes!.find((r) => r.op === 'linkToSignCheckoutAgreement')!;
	const hook = { ...(await hookContext(s, {}, 1)), origin: 'https://desk.example' } as never;
	const a = await route.run(hook, { id: booking, body: '' } as never);
	expect(a.status).toBe(201);
	expect((a.json as { url: string }).url).toMatch(/\/pub\/checkout-agreement\/sign\/[\w-]{32}$/);
	expect((await route.run(hook, { id: 9999, body: '' } as never)).status).toBe(404);
	await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${other}`, s);
	expect((await route.run(hook, { id: other, body: '' } as never)).status).toBe(409);
	expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'checkout_agreement_link'`, s))!.n).toBe(1);
});
