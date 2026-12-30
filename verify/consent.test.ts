// Custody plus consent against a real SQLite file (level: sampled). Both agreement plugins on, random sequences of the
// real custody steps (db-steps.ts) mixed with signing, paper signatures, handing over what waits and dropping it.
// After every step:
//   - verifyLedger and the custody checks of db-steps hold;
//   - consent-1: every assignment that appeared in this step went out on a booking whose checkout signature covers
//     its gear now (stateOf = signed) and whose borrower has a user agreement for this period;
//   - consent-2: no signature or agreement text row ever changed or went away, and the database refuses to try;
//   - consent-3: a booking signed for its current lines, with free gear, can always be scanned out (liveness).
//   npx vitest run --config verify/vitest.config.ts verify/consent.test.ts
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, type Store } from '../src/lib/server/db.ts';
import { handOverHeld, dropHeld, heldScans, scanOut } from '../src/lib/server/custody.ts';
import { pluginDb, setEnabled, setPluginSource } from '../src/lib/server/plugins.ts';
import { coreFor } from '../src/lib/server/plugin-core.ts';
import { maintenance } from '../src/plugins/maintenance/index.ts';
import { checkoutAgreement, linesPrint, stateOf } from '../src/plugins/checkout-agreement/index.ts';
import { signatureFor, userAgreement } from '../src/plugins/user-agreement/index.ts';
import { periodOf } from '../src/plugins/user-agreement/period.ts';
import type { PageContext } from '../src/lib/plugin-api.ts';
import { checkAfter, openSet, randomStep, rng, world } from './db-steps.ts';
import { freshWhere } from '../tests/fresh-db.ts';

const SEEDS = Number(process.env.SEEDS ?? 8);
const STEPS = Number(process.env.STEPS ?? 200);
const ENOUGH = 20;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const SETTINGS = { renews: '08-01' };
const SIG_TABLES = ['p_checkout_agreement_signatures', 'p_checkout_agreement_texts', 'p_user_agreement_signatures', 'p_user_agreement_texts'];

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const ctx = (s: Store, extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), core: coreFor(1, s), url: new URL('http://x/'), settings: SETTINGS, staffId: 1, terms: {}, zone: 'UTC', now: new Date(), ...extra });

async function signCheckout(s: Store, bookingId: number) {
	const page = checkoutAgreement.pages!.sign;
	const l = await page.load!(ctx(s, { url: new URL(`http://x/?booking=${bookingId}`) })) as { print?: string; text?: { version: number }; sections?: unknown[]; booking?: { borrower: string } };
	if (!l.print || !l.text || !l.booking) return;
	const f: Record<string, string> = { booking: String(bookingId), print: l.print, version: String(l.text.version), name: l.booking.borrower, drawing: PNG };
	l.sections!.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
	await page.actions!.sign({ ...ctx(s), form: form(f) });
}
async function signUser(s: Store, borrowerId: number, paper: boolean) {
	const r = paper ? userAgreement.pages!['']!.actions!.paper : userAgreement.pages!.sign.actions!.sign;
	const name = (await get<{ name: string }>(sql`SELECT name FROM borrowers WHERE id = ${borrowerId}`, s))!.name;
	const text = (await get<{ version: number }>(sql`SELECT max(version) AS version FROM p_user_agreement_texts`, s))!.version;
	const n = ((await userAgreement.pages!.sign.load!(ctx(s, { url: new URL(`http://x/?borrower=${borrowerId}`) }))) as { sections: unknown[] }).sections.length;
	const f: Record<string, string> = { borrower: String(borrowerId), version: String(text), name, no_draw: 'yes', reason: 'Front office binder' };
	for (let i = 0; i < n; i++) f[`agree_${i}`] = 'yes';
	await r({ ...ctx(s), form: form(f) });
}

/** Every row of the signature and text tables, as text, keyed by table and rowid. */
async function snapshot(s: Store): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	for (const t of SIG_TABLES) for (const row of await s.query<Record<string, unknown>>(`SELECT * FROM ${t}`)) out.set(`${t}:${row.id ?? row.version}`, JSON.stringify(row));
	return out;
}
/** Who and what a booking holds, read here and not by the plugin, so a plugin that calls an old signature current is caught. */
const gearNow = async (s: Store, id: number) => JSON.stringify([
	await s.query('SELECT borrower_id FROM bookings WHERE id = ?', [id]),
	(await s.query<Record<string, number | null>>('SELECT model_id, option_id, kit_model_id, sum(qty) AS qty FROM booking_lines WHERE booking_id = ? AND qty > 0 GROUP BY model_id, option_id, kit_model_id', [id])).map((l) => `${l.model_id}/${l.option_id}/${l.kit_model_id}x${Number(l.qty)}`).sort()
]);
const newestSignature = async (s: Store, id: number) => (await s.query<{ id: number }>('SELECT id FROM p_checkout_agreement_signatures WHERE booking_id = ? ORDER BY id DESC LIMIT 1', [id]))[0]?.id ?? 0;
const assignmentIds = async (s: Store) => new Set((await all<{ id: number }>(sql`SELECT id FROM assignments`, s)).map((a) => a.id));

describe('custody plus consent, random sequences (sampled)', () => {
	it(`${SEEDS} seeds × ${STEPS} steps: nothing goes out unsigned, signatures never change`, async () => {
		setPluginSource(() => [maintenance, checkoutAgreement, userAgreement]);
		const counts: Record<string, number> = {};
		// What it is for is a signed booking going out, and that is rare and depends on the clock: it goes on past SEEDS
		// until it has seen enough of them, and fails if they never come.
		for (let seed = 1; seed <= SEEDS || ((counts.newOut ?? 0) < ENOUGH && seed <= SEEDS * 10); seed++) {
			const { s, targets, people } = await world(await freshWhere('cc-consent'));
			await setEnabled('checkout-agreement', true, null, s);
			await setEnabled('user-agreement', true, null, s);
			const r = rng(seed * 104729);
			const signedFor = new Map<number, string>();
			const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
			for (let i = 0; i < STEPS; i++) {
				const before = await openSet(s);
				const ids = await assignmentIds(s);
				const rows = await snapshot(s);
				const bookings = await all<{ id: number; borrower_id: number }>(sql`SELECT id, borrower_id FROM bookings WHERE status IN ('reserved', 'out')`, s);
				const roll = r();
				let name: string;
				let custody: { name: string } | null = null;
				if (roll < 0.15 && bookings.length) {
					const b = pick(bookings).id;
					await signCheckout(s, b);
					const sig = await newestSignature(s, b);
					if (sig && !signedFor.has(sig)) signedFor.set(sig, await gearNow(s, b));
					name = 'signCheckout';
				} else if (roll < 0.25) {
					await signUser(s, pick(people), r() < 0.5);
					name = 'signUser';
				} else if (roll < 0.33 && bookings.length) {
					await handOverHeld(pick(bookings).id, null, new Date(), s);
					name = 'handOverHeld';
				} else if (roll < 0.39 && roll >= 0.36 && bookings.length) {
					// Both agreements signed, then the gear: the way a counter does it.
					const b = pick(bookings);
					await signUser(s, b.borrower_id, true);
					await signCheckout(s, b.id);
					const sig = await newestSignature(s, b.id);
					if (sig && !signedFor.has(sig)) signedFor.set(sig, await gearNow(s, b.id));
					await handOverHeld(b.id, null, new Date(), s);
					name = 'signAndHandOver';
				} else if (roll < 0.36 && bookings.length) {
					const held = await heldScans(pick(bookings).id, s);
					if (held.length) await dropHeld(held[0].booking_id, held[0].id, s);
					name = 'dropHeld';
				} else {
					custody = await randomStep(s, targets, people, r);
					name = custody.name;
				}
				counts[name] = (counts[name] ?? 0) + 1;
				const problems = custody ? await checkAfter(s, before, custody as never) : await checkAfter(s, before, { name });
				// consent-1: anything new went out signed for the gear on its booking now, with this period's agreement.
				const p = periodOf(new Date(), 'UTC', SETTINGS.renews);
				for (const a of await all<{ id: number; booking_id: number; borrower_id: number }>(sql`SELECT a.id, a.booking_id, b.borrower_id FROM assignments a JOIN bookings b ON b.id = a.booking_id`, s)) {
					if (ids.has(a.id)) continue;
					counts.newOut = (counts.newOut ?? 0) + 1;
					if ((await stateOf(pluginDb(s), a.booking_id)).status !== 'signed') problems.push(`consent-1: assignment ${a.id} went out on #${a.booking_id} without a current checkout signature`);
					if (signedFor.get(await newestSignature(s, a.booking_id)) !== await gearNow(s, a.booking_id)) problems.push(`consent-1: assignment ${a.id} went out on #${a.booking_id}, whose gear or borrower changed after it was signed`);
					if (!await signatureFor(pluginDb(s), a.borrower_id, p)) problems.push(`consent-1: assignment ${a.id} went out to borrower ${a.borrower_id} with no user agreement this period`);
				}
				// consent-2: rows only ever added.
				const after = await snapshot(s);
				for (const [k, v] of rows) if (after.get(k) !== v) problems.push(`consent-2: ${k} changed or went away`);
				if (problems.length) throw new Error(`FAIL seed ${seed} step ${i + 1} (${name}): ${problems.join('; ')}`);
			}
			// consent-2: the database itself refuses an edit or a delete of a signature.
			for (const t of SIG_TABLES) {
				if (!(await s.query<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))[0].n) continue;
				const col = t.endsWith('texts') ? 'title' : 'signed_at';
				await expect(s.exec(`UPDATE ${t} SET ${col} = ${col}`)).rejects.toThrow();
				await expect(s.exec(`DELETE FROM ${t}`)).rejects.toThrow();
			}
			await s.close();
		}
		console.log('consent sampled:', JSON.stringify(counts));
		expect(counts.newOut ?? 0).toBeGreaterThanOrEqual(ENOUGH);
	});

	it('consent-3 (liveness): signed for its current lines with free gear, a booking always scans out', async () => {
		setPluginSource(() => [maintenance, checkoutAgreement, userAgreement]);
		const { s, people } = await world(await freshWhere('cc-consent'));
		await setEnabled('checkout-agreement', true, null, s);
		await setEnabled('user-agreement', true, null, s);
		const cam = (await get<{ id: number }>(sql`SELECT id FROM models WHERE name = 'Camcorder'`, s))!.id;
		const codes = (await all<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${cam}`, s)).map((c) => c.code);
		for (const who of people) {
			const b = (await s.exec(`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) VALUES (?, 'reserved', ?, ?, ?)`, [who, new Date(Date.now() - 3600_000).toISOString(), new Date(Date.now() + 2 * 3600_000).toISOString(), new Date().toISOString()])).lastInsertRowid;
			await s.exec(`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (?, ?, 1)`, [b, cam]);
			const first = await scanOut(b, codes[0], null, new Date(), s);
			expect(first.ok).toBe(false);
			await signCheckout(s, b);
			await signUser(s, who, false);
			expect(await linesPrint(pluginDb(s), b)).not.toBe('');
			const out = await handOverHeld(b, null, new Date(), s);
			expect(out.out).toBe(1);
			// Back again so the next person can have it.
			await s.exec(`UPDATE assignments SET in_at = ?, in_how = 'scan' WHERE booking_id = ?`, [new Date().toISOString(), b]);
			await s.exec(`UPDATE bookings SET status = 'returned' WHERE id = ?`, [b]);
		}
	});
});
