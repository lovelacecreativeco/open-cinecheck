// The department plugins against a real database (level: sampled). Every new plugin installed, random sequences of
// their real steps mixed with the core's own custody steps (db-steps.ts). After every step:
//   - custody-db holds with the plugins on: verifyLedger is empty and the custody checks of db-steps pass;
//   - rooms-1: no two approved bookings of one room overlap in time (approvals are also fired two at a time);
//   - productions-1: with "require" on, every assignment made in the step is on a booking linked to an approved production;
//   - quick-1: a quick checkout never has more units out, or waiting to go out, than its item limit;
//   - handoff-1: after a successful hand-over the booking is the new borrower's, exactly one booking_transferred row
//     was written, and its checkout signature (if any) is no longer current;
//   - time-1: nobody has two open shifts, and two clock-ins at once make at most one.
//   - lab-1: nobody is checked in to two labs (or twice) at once, and nobody is in without agreeing to the rules.
//   npx vitest run --config verify/vitest.config.ts verify/plugins.test.ts       (TEST_PG=… for Postgres)
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, run } from '../src/lib/server/db.ts';
import { scanOutAdding, verifyLedger } from '../src/lib/server/custody.ts';
import { pluginDb, saveSettings, setEnabled, setPluginSource } from '../src/lib/server/plugins.ts';
import { coreFor } from '../src/lib/server/plugin-core.ts';
import { PLUGINS } from '../src/plugins/registry.ts';
import { approveRequest, requestRoom } from '../src/plugins/rooms/index.ts';
import { approveProduction, productions } from '../src/plugins/productions/index.ts';
import { startQuick, unitsOut, returnChoices } from '../src/plugins/quick-checkout/index.ts';
import { decideHandoff, handOver, requestHandoff } from '../src/plugins/handoff/index.ts';
import { clock } from '../src/plugins/time-tracking/index.ts';
import { checkIn, checkOut } from '../src/plugins/lab-checkin/index.ts';
import { checkoutAgreement, stateOf } from '../src/plugins/checkout-agreement/index.ts';
import type { PageContext } from '../src/lib/plugin-api.ts';
import { checkAfter, openSet, randomStep, rng, world } from './db-steps.ts';
import { freshWhere } from '../tests/fresh-db.ts';

const SEEDS = Number(process.env.SEEDS ?? 6);
const STEPS = Number(process.env.STEPS ?? 150);
const H = 3600_000;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const form = (v: Record<string, string | number>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, String(x));
	return f;
};

async function oneSeed(seed: number, withAgreement: boolean) {
	const { s, targets, people } = await world(await freshWhere('vp'));
	// More loose gear than the core's world, so quick checkouts can reach their limit.
	const light = Number((await get<{ id: number }>(sql`SELECT id FROM models WHERE name = 'Tripod'`, s))!.id);
	const { addItems } = await import('../src/lib/server/catalog.ts');
	await addItems(light, 4, [], null, s);
	setPluginSource(() => PLUGINS);
	for (const [name, role] of [['Admin One', 'admin'], ['Admin Two', 'admin'], ['Worker', 'staff']] as const)
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.replace(' ', '.') + '@x.org'}, 'x', ${role}, ${new Date().toISOString()})`, s);
	// The checkout agreement holds every scan until a signature: on in half the runs, so the others reach real checkouts.
	for (const id of ['rooms', 'productions', 'quick-checkout', 'handoff', 'time-tracking', 'lab-checkin', ...(withAgreement ? ['checkout-agreement'] : [])]) await setEnabled(id, true, 1, s);
	const quickSettings = { maxItems: 2, maxDays: 2, returnHour: 23 };
	let require = false;
	const ctx = (id: number, extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: { prefix: 'P', require, ...quickSettings }, staffId: id, staffRole: id === 3 ? 'staff' : 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(id, s), ...extra });
	const db = pluginDb(s);
	const rooms = [1, 2].map((n) => n);
	for (const n of rooms) await db.run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES (?, ?)`, `Room ${n}`, new Date().toISOString());
	const labs: number[] = [];
	for (const n of ['Edit lab', 'Sound lab']) labs.push((await db.run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES (?, ?)`, n, new Date().toISOString())).lastInsertRowid);
	const sign = async (bookingId: number) => {
		const p = await checkoutAgreement.pages!.sign.load!(ctx(1, { url: new URL(`http://x/?booking=${bookingId}`) })) as { print?: string; text?: { version: number }; sections?: unknown[]; booking?: { borrower: string } };
		if (!p.print || !p.text || !p.booking) return;
		const f: Record<string, string> = { booking: String(bookingId), print: p.print, version: String(p.text.version), name: p.booking.borrower, drawing: PNG };
		(p.sections ?? []).forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		await checkoutAgreement.pages!.sign.actions!.sign({ ...ctx(1), form: form(f) });
	};
	const r = rng(seed);
	const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
	const base = Date.now() + 24 * H;
	const problems: string[] = [];

	for (let step = 0; step < STEPS && !problems.length; step++) {
		const before = await openSet(s);
		const maxAssign = Number((await get<{ n: number }>(sql`SELECT coalesce(max(id), 0) AS n FROM assignments`, s))!.n);
		const roll = r();
		let name = '';
		if (roll < 0.25) {
			const st = await randomStep(s, targets, people, r);
			name = `core:${st.name}`;
			problems.push(...(await checkAfter(s, before, st)).map((p) => `${name}: ${p}`));
		} else if (roll < 0.4) {
			name = 'rooms';
			const kind = r();
			if (kind < 0.5) {
				const start = base + Math.floor(r() * 12) * H / 2;
				await requestRoom(ctx(pick([1, 3, 3])), { roomId: pick(rooms), borrowerId: null, who: 'x', purpose: '', start: new Date(start), end: new Date(start + (1 + Math.floor(r() * 4)) * H / 2) });
			} else {
				const waiting = (await db.all<{ id: number }>(`SELECT id FROM p_rooms_requests WHERE status = 'pending'`)).map((x) => x.id);
				if (waiting.length) await Promise.all([approveRequest(ctx(1), pick(waiting)), approveRequest(ctx(2), pick(waiting))]);
			}
		} else if (roll < 0.55) {
			name = 'productions';
			const k = r();
			if (k < 0.15) {
				require = !require;
				await saveSettings('productions', form({ require: require ? 'yes' : '', prefix: 'P' }), 1, s);
			}
			else if (k < 0.3) {
				// A scan on any live booking while the rule may be on.
				const bookings = (await all<{ id: number }>(sql`SELECT id FROM bookings WHERE status IN ('reserved', 'out')`, s)).map((b) => b.id);
				const labels = [...(await all<{ code: string }>(sql`SELECT code FROM items WHERE kit_id IS NULL`, s)), ...(await all<{ code: string }>(sql`SELECT code FROM kits`, s))].map((x) => x.code);
				if (bookings.length) await scanOutAdding(pick(bookings), pick(labels), 1, new Date(), s);
			} else if (k < 0.5) await productions.pages![''].actions!.create({ ...ctx(3), form: form({ title: 'Film', borrower: pick(people), starts_on: '', ends_on: '', about: '' }) });
			else if (k < 0.7) {
				const w = (await db.all<{ id: number }>(`SELECT id FROM p_productions_items WHERE status = 'submitted'`)).map((x) => x.id);
				if (w.length) await approveProduction(ctx(pick([1, 2])), pick(w));
			} else {
				const bookings = (await all<{ id: number }>(sql`SELECT id FROM bookings WHERE status IN ('reserved', 'out')`, s)).map((b) => b.id);
				const prods = (await db.all<{ id: number }>(`SELECT id FROM p_productions_items WHERE status = 'approved'`)).map((x) => x.id);
				if (bookings.length && prods.length) await productions.pages!.link.actions![r() < 0.8 ? 'link' : 'unlink']({ ...ctx(1), form: form({ booking: pick(bookings), production: pick(prods) }) });
			}
		} else if (roll < 0.7) {
			name = 'quick';
			const quick = (await db.all<{ booking_id: number }>(`SELECT q.booking_id FROM p_quick_checkout_bookings q JOIN bookings b ON b.id = q.booking_id WHERE b.status IN ('reserved', 'out')`)).map((x) => x.booking_id);
			if (!quick.length || r() < 0.3) {
				const c = returnChoices(new Date(), 'UTC', quickSettings);
				if (c.length) await startQuick(ctx(3), pick(people), pick(c).value, '');
			} else {
				// A run of scans on one quick checkout, so its limit is actually reached.
				const labels = [...(await all<{ code: string }>(sql`SELECT code FROM items WHERE kit_id IS NULL`, s)), ...(await all<{ code: string }>(sql`SELECT code FROM kits`, s))].map((x) => x.code);
				const q = pick(quick);
				for (let i = 0; i < 3; i++) await scanOutAdding(q, pick(labels), 3, new Date(), s);
			}
		} else if (roll < 0.85) {
			name = 'handoff';
			const live = await all<{ id: number; borrower_id: number }>(sql`SELECT id, borrower_id FROM bookings WHERE status IN ('reserved', 'out')`, s);
			const k = r();
			if (k < 0.15 && live.length && withAgreement) await sign(pick(live).id);
			else if (k < 0.45 && live.length) {
				const b = pick(live);
				await requestHandoff(ctx(pick([1, 3])), { bookingId: b.id, to: pick(people), planned: new Date(), note: '' });
			} else if (k < 0.65) {
				const w = (await db.all<{ id: number }>(`SELECT id FROM p_handoff_requests WHERE status = 'pending'`)).map((x) => x.id);
				if (w.length) await decideHandoff(ctx(pick([1, 2])), pick(w), r() < 0.8);
			} else {
				const ok = await db.all<{ id: number; booking_id: number; to_borrower: number }>(`SELECT id, booking_id, to_borrower FROM p_handoff_requests WHERE status = 'approved'`);
				if (ok.length) {
					const h = pick(ok);
					if (withAgreement && r() < 0.7) await sign(h.booking_id); // so the stale check has a signature to test
					const signedBefore = withAgreement && (await stateOf(db, h.booking_id)).status === 'signed';
					const auditBefore = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'booking_transferred' AND entity_id = ${h.booking_id}`, s))!.n);
					const results = await Promise.all([handOver(ctx(1), h.id), handOver(ctx(3), h.id)]);
					const auditAfter = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'booking_transferred' AND entity_id = ${h.booking_id}`, s))!.n);
					const won = results.filter((x) => x.ok).length;
					if (won > 1) problems.push('handoff-1: one handoff was handed over twice');
					if (won === 1) {
						const now = await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${h.booking_id}`, s);
						if (now?.borrower_id !== h.to_borrower) problems.push(`handoff-1: booking ${h.booking_id} isn't the new borrower's`);
						if (auditAfter !== auditBefore + 1) problems.push(`handoff-1: ${auditAfter - auditBefore} transfer rows for one hand-over`);
						if (signedBefore && (await stateOf(db, h.booking_id)).status === 'signed') problems.push(`handoff-1: booking ${h.booking_id}'s signature still counts after the handoff`);
					} else if (auditAfter !== auditBefore) problems.push('handoff-1: a refused hand-over wrote a transfer row');
				}
			}
		} else if (roll < 0.92) {
			name = 'lab';
			const who = pick(people);
			const k = r();
			if (k < 0.3) await Promise.all([checkIn(ctx(3), pick(labs), who, true), checkIn(ctx(1), pick(labs), who, true)]);
			else if (k < 0.6) {
				const agreed = r() < 0.85;
				const inNow = () => db.all<{ id: number }>(`SELECT id FROM p_lab_checkin_visits WHERE borrower_id = ? AND out_at IS NULL ORDER BY id`, who);
				const was = await inNow();
				const got = await checkIn(ctx(3), pick(labs), who, agreed);
				const is = await inNow();
				if (!agreed && (got.ok || JSON.stringify(is) !== JSON.stringify(was))) problems.push(`lab-1: borrower ${who} got in without agreeing`);
				if (was.length && (got.ok || JSON.stringify(is) !== JSON.stringify(was))) problems.push(`lab-1: borrower ${who} was in a lab and a second check-in went through`);
				if (agreed && !was.length && !got.ok) problems.push(`lab-1: borrower ${who} agreed, was in no lab, and was refused: ${got.message}`);
			}
			else await checkOut(ctx(3), { borrower: who });
		} else {
			name = 'time';
			const who = pick([1, 2, 3]);
			if (r() < 0.3) await Promise.all([clock(ctx(who), 'in'), clock(ctx(who), 'in')]);
			else {
				const dir = r() < 0.5 ? 'in' : 'out';
				const open = () => db.get<{ id: number }>(`SELECT id FROM p_time_tracking_shifts WHERE staff_id = ? AND out_at IS NULL`, who);
				const was = await open();
				const got = await clock(ctx(who), dir);
				if (dir === 'in' && was && (got.ok || (await open())?.id !== was.id)) problems.push(`time-1: staff ${who} was clocked in and a second clock-in went through`);
			}
		}

		// After every step.
		problems.push(...(await verifyLedger(s)).map((p) => `custody: ${p}`));
		const overlaps = await all<{ a: number; b: number }>(sql`SELECT x.id AS a, y.id AS b FROM p_rooms_requests x JOIN p_rooms_requests y ON x.room_id = y.room_id AND x.id < y.id WHERE x.status = 'approved' AND y.status = 'approved' AND x.start_at < y.end_at AND y.start_at < x.end_at`, s);
		if (overlaps.length) problems.push(`rooms-1: approved ${overlaps[0].a} and ${overlaps[0].b} overlap`);
		if (require) {
			const bad = await all<{ id: number }>(sql`SELECT a.id FROM assignments a WHERE a.id > ${maxAssign} AND NOT EXISTS (SELECT 1 FROM p_productions_links l JOIN p_productions_items p ON p.id = l.production_id WHERE l.booking_id = a.booking_id AND p.status = 'approved')`, s);
			if (bad.length) problems.push(`productions-1: assignment ${bad[0].id} went out with no approved production linked`);
		}
		for (const q of await db.all<{ booking_id: number; max_items: number }>(`SELECT booking_id, max_items FROM p_quick_checkout_bookings`)) {
			// What is out plus what waits for a signature: the borrower never signs for more.
			const held = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM held_scans WHERE booking_id = ?`, q.booking_id))?.n ?? 0);
			const n = (await unitsOut(db, q.booking_id)) + held;
			if (n > q.max_items) problems.push(`quick-1: quick checkout ${q.booking_id} has ${n} out or waiting, limit ${q.max_items}`);
		}
		const twoOpen = await all<{ staff_id: number }>(sql`SELECT staff_id FROM p_time_tracking_shifts WHERE out_at IS NULL GROUP BY staff_id HAVING count(*) > 1`, s);
		if (twoOpen.length) problems.push(`time-1: staff ${twoOpen[0].staff_id} has two open shifts`);
		const twoIn = await all<{ borrower_id: number }>(sql`SELECT borrower_id FROM p_lab_checkin_visits WHERE out_at IS NULL GROUP BY borrower_id HAVING count(*) > 1`, s);
		if (twoIn.length) problems.push(`lab-1: borrower ${twoIn[0].borrower_id} is checked in twice`);
		if (problems.length) problems.unshift(`seed ${seed}, step ${step} (${name})`);
	}
	// The database holds both promises by itself, whatever the code before it does.
	const at = new Date().toISOString();
	const twice = async (what: string, sqlText: string, args: unknown[]) => {
		await db.run(sqlText, ...args).catch(() => {});
		if (await db.run(sqlText, ...args).then(() => true, () => false)) problems.push(what);
	};
	await twice('time-1: the database took a second open shift', `INSERT INTO p_time_tracking_shifts (staff_id, in_at, note) VALUES (?, ?, '')`, [2, at]);
	await twice('lab-1: the database took a second open visit', `INSERT INTO p_lab_checkin_visits (lab_id, borrower_id, in_at, rules_seen, staff_id) VALUES (?, ?, ?, '', 1)`, [labs[0], people[0], at]);
	await s.close();
	return problems;
}

describe('department plugins keep their promises with custody', () => {
	for (let seed = 1; seed <= SEEDS; seed++) it(`seed ${seed}${seed % 2 ? ', with the checkout agreement' : ''}`, async () => expect(await oneSeed(seed * 7919, seed % 2 === 1)).toEqual([]));
});
