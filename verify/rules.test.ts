// Checkout rules (opencinecheck.com/docs/settings/rules), level: sampled. Random rule rows, borrowers in groups, gear in categories, times
// and quantities, against an oracle written here from the spec (not from src/lib/rules.ts):
//   - rules-1: the value that counts is the strictest matching exception, else the default, else no limit; and no
//     checkout passes longer than the ceiling.
//   - rules-2: createBooking with free gear refuses exactly when the oracle finds a broken rule, lists every broken
//     rule by name, writes a booking_refused row for each refusal, and books nothing; otherwise the booking is made.
//   - rules-3: allowing once needs staff, a reason and every refusal shown: without one nothing is written; with
//     them the booking is made and a booking_allowed_once row holds that reason.
//   - rules-4: a change that adds gear (setLine up) is asked the rules for the whole booking, with the time rules for
//     the gear added; refused, nothing changes and a booking_refused row names the change; allowed once only with the
//     refusals shown.
//   Longest checkout and How far ahead count calendar days in the program's zone (from Intl here, not from src/lib/format.ts).
//   npx vitest run --config verify/vitest.config.ts verify/rules.test.ts
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore } from '../src/lib/server/db.ts';
import { addItems, modelId } from '../src/lib/server/catalog.ts';
import { setPluginSource } from '../src/lib/server/plugins.ts';
import { cancelBooking, createBooking, Refusal, refusalKey, setLine } from '../src/lib/server/custody.ts';
import { currentZone } from '../src/lib/format.ts';
import { setRule, syncGroups } from '../src/lib/server/rules.ts';
import { CEILING_DAYS, checkBooking, resolve, type RuleRow, type Scope } from '../src/lib/rules.ts';
import { freshWhere } from '../tests/fresh-db.ts';

const SEEDS = Number(process.env.SEEDS ?? 8);
const STEPS = Number(process.env.STEPS ?? 60);
function rng(seed: number) {
	let x = seed * 2654435761 >>> 0 || 1;
	return () => ((x ^= x << 13), (x ^= x >>> 17), (x ^= x << 5), (x >>> 0) / 4294967296);
}
const pickOf = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
const DAY = 86_400_000, HOUR = 3_600_000;
/** Calendar days between two moments, read in a zone with Intl. */
function oracleDays(a: Date, b: Date, tz: string): number {
	const ymd = (d: Date) => {
		const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
		return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
	};
	return Math.round((ymd(b) - ymd(a)) / DAY);
}

/** The spec, written out: exceptions that match replace the default; the strictest counts; null is no limit. */
function oracleValue(rows: RuleRow[], rule: string, f: { groupId: number | null; categoryId: number | null; modelId: number | null }): number | null {
	const mine = rows.filter((r) => r.rule === rule);
	const hit = mine.filter((r) => (r.scope === 'group' && r.scopeId === f.groupId && f.groupId !== null) || (r.scope === 'category' && r.scopeId === f.categoryId && f.categoryId !== null) || (r.scope === 'model' && r.scopeId === f.modelId && f.modelId !== null));
	if (hit.length) {
		const nums = hit.map((h) => h.value).filter((v): v is number => v !== null);
		return nums.length ? Math.min(...nums) : null;
	}
	return mine.find((r) => r.scope === 'all')?.value ?? null;
}

function randomRows(r: () => number, ids: { groups: number[]; categories: number[]; models: number[] }): RuleRow[] {
	const rows: RuleRow[] = [];
	const keys = ['longest', 'notice', 'ahead', 'items', 'per_model'];
	const seen = new Set<string>();
	for (let i = 0; i < 1 + Math.floor(r() * 7); i++) {
		const rule = pickOf(r, keys);
		const scope: Scope = rule === 'items' ? pickOf(r, ['all', 'group'] as const) : pickOf(r, ['all', 'group', 'category', 'model'] as const);
		const scopeId = scope === 'all' ? null : pickOf(r, scope === 'group' ? ids.groups : scope === 'category' ? ids.categories : ids.models);
		const k = `${rule}/${scope}/${scopeId}`;
		if (seen.has(k)) continue;
		seen.add(k);
		const value = r() < 0.2 ? null : rule === 'longest' ? 1 + Math.floor(r() * 6) : rule === 'notice' ? Math.floor(r() * 72) : rule === 'ahead' ? Math.floor(r() * 20) : 1 + Math.floor(r() * 5);
		rows.push({ rule, scope, scopeId, value });
	}
	if (r() < 0.3) rows.push({ rule: 'counter_notice', scope: 'all', scopeId: null, value: 1 });
	return rows;
}

describe('rules-1: which value counts (sampled)', () => {
	it('resolve matches the spec; nothing passes the ceiling', () => {
		for (let seed = 1; seed <= 400; seed++) {
			const r = rng(seed);
			const ids = { groups: [1, 2], categories: [5, 6], models: [9, 10, 11] };
			const rows = randomRows(r, ids);
			for (let i = 0; i < 20; i++) {
				const f = { groupId: pickOf(r, [1, 2, null]), categoryId: pickOf(r, [5, 6, null]), modelId: pickOf(r, [9, 10, 11, null]) };
				for (const rule of ['longest', 'notice', 'ahead', 'items', 'per_model']) {
					const got = resolve(rows, rule, f).value;
					const want = oracleValue(rows, rule, f);
					if (got !== want) throw new Error(`FAIL rules-1 seed ${seed}: ${rule} for ${JSON.stringify(f)} counted ${got}, the spec says ${want} (rows ${JSON.stringify(rows)})`);
				}
				const pickup = new Date('2027-01-01T10:00:00Z');
				const long = checkBooking(rows.filter((x) => x.rule !== 'longest'), { pickupAt: pickup, returnAt: new Date(pickup.getTime() + (CEILING_DAYS + 1) * DAY), now: pickup, byStaff: true, lines: [{ name: 'X', qty: 1, ...f }], groupId: f.groupId });
				if (!long.some((b) => b.rule === 'longest')) throw new Error(`FAIL rules-1 seed ${seed}: a checkout past ${CEILING_DAYS} days passed`);
			}
		}
	});
});

describe('rules-2 and rules-3: at the counter (sampled, real database)', () => {
	it('refused exactly when a rule is broken, every rule listed and on record; allowed once only with a reason', async () => {
		for (let seed = 1; seed <= SEEDS; seed++) {
			const s = await openStore(await freshWhere(`verify-rules-${seed}`));
			useStore(s);
			setPluginSource(() => []);
			const r = rng(seed * 7919);
			const staffId = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
			const groupNames = ['Seniors', 'Juniors', ''];
			const borrowers: number[] = [];
			for (let i = 0; i < 4; i++) borrowers.push(Number((await run(sql`INSERT INTO borrowers (name, group_name, created_at) VALUES (${'B' + i}, ${groupNames[i % 3]}, ${new Date().toISOString()})`, s)).lastInsertRowid));
			await syncGroups(s);
			const models = [await modelId('Camera', 'Cameras', s), await modelId('Tripod', 'Grip', s), await modelId('Light', 'Grip', s)];
			for (const m of models) await addItems(m, 40, [], null, s);
			const groups = (await all<{ id: number }>(sql`SELECT id FROM borrower_groups ORDER BY id`, s)).map((g) => Number(g.id));
			const categories = (await all<{ id: number }>(sql`SELECT id FROM categories ORDER BY id`, s)).map((c) => Number(c.id));
			const rows = randomRows(r, { groups, categories, models });
			for (const x of rows) await setRule(x.rule, x.scope, x.scopeId, x.value, staffId, s);
			const groupOf = new Map<number, number | null>();
			for (const b of borrowers) groupOf.set(b, (await get<{ id: number }>(sql`SELECT g.id FROM borrowers b JOIN borrower_groups g ON lower(g.name) = lower(trim(b.group_name)) WHERE b.id = ${b}`, s))?.id ?? null);
			const catOf = new Map<number, number>();
			for (const m of models) catOf.set(m, Number((await get<{ c: number }>(sql`SELECT category_id AS c FROM models WHERE id = ${m}`, s))!.c));
			for (let step = 0; step < STEPS; step++) {
				const borrowerId = pickOf(r, borrowers);
				const byStaff = r() < 0.6;
				const now = new Date();
				const pickupAt = new Date(now.getTime() + Math.floor(r() * 30 * 24) * HOUR + HOUR);
				const returnAt = new Date(pickupAt.getTime() + (1 + Math.floor(r() * 8 * 24)) * HOUR);
				const chosen = [...new Set(Array.from({ length: 1 + Math.floor(r() * 3) }, () => pickOf(r, models)))];
				const lines = chosen.map((m) => ({ target: { modelId: m }, qty: 1 + Math.floor(r() * 4) }));
				// The oracle, from the spec.
				const g = groupOf.get(borrowerId)!;
				const want: string[] = [];
				const facts = lines.map((l) => ({ groupId: g, categoryId: catOf.get(l.target.modelId)!, modelId: l.target.modelId, qty: l.qty }));
				const lim = (rule: string) => facts.map((f) => oracleValue(rows, rule, f)).filter((v): v is number => v !== null);
				const longest = Math.min(CEILING_DAYS, ...lim('longest'));
				if (oracleDays(pickupAt, returnAt, currentZone()) > longest) want.push('Longest checkout');
				const counter = rows.some((x) => x.rule === 'counter_notice' && x.value === 1);
				const notice = lim('notice');
				if ((!byStaff || counter) && notice.length && pickupAt.getTime() - now.getTime() < Math.min(...notice) * HOUR - 60_000) want.push('Notice before pickup');
				const ahead = lim('ahead');
				if (ahead.length && oracleDays(now, pickupAt, currentZone()) > Math.min(...ahead)) want.push('How far ahead');
				const items = oracleValue(rows, 'items', { groupId: g, categoryId: null, modelId: null });
				if (items !== null && facts.reduce((n, f) => n + f.qty, 0) > items) want.push('Most items on one checkout');
				for (const f of facts) {
					const v = oracleValue(rows, 'per_model', f);
					if (v !== null && f.qty > v) want.push('Most of one model');
				}
				const before = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'booking_refused'`, s))!.n);
				const bookingsBefore = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n);
				const input = { borrowerId, pickupAt, returnAt, lines, staffId: byStaff ? staffId : null };
				const got = await createBooking(input, s).catch((e) => e);
				const fail = (m: string) => {
					throw new Error(`FAIL rules-2 seed ${seed} step ${step}: ${m} (rows ${JSON.stringify(rows)}, lines ${JSON.stringify(facts)}, staff ${byStaff})`);
				};
				// Within a minute of a notice limit the clock may tip either way: skip the borderline.
				const border = notice.length && Math.abs(pickupAt.getTime() - now.getTime() - Math.min(...notice) * HOUR) < 120_000;
				if (border) {
					if (!(got instanceof Refusal) && got?.ok) await cancelBooking(got.id, staffId, s);
					continue;
				}
				if (want.length) {
					if (!(got instanceof Refusal)) fail(`booked though the spec breaks ${want.join(', ')}`);
					const listed = (got as Refusal).refused!.map((x) => x.source);
					if (JSON.stringify([...listed].sort()) !== JSON.stringify([...want].sort())) fail(`listed ${listed.join(', ')}, the spec breaks ${want.join(', ')}`);
					const after = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'booking_refused'`, s))!.n);
					if (after !== before + 1) fail('the refusal is not on record');
					if (Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n) !== bookingsBefore) fail('a refused booking was written');
					// rules-3 (staff bookings: notice may not apply to staff): no reason or no staff: nothing; a reason: made
					// and on record.
					if (!byStaff) continue;
					// Every refusal shown, so only the missing reason or staff can be what refuses it.
					const shown = (got as Refusal).refused!.map(refusalKey);
					for (const bad of [{ ...input, staffId, allowOnce: { reason: '  ', seen: shown } }, { ...input, staffId: null, allowOnce: { reason: 'ok', seen: shown } }]) {
						const x = await createBooking(bad, s).catch((e) => e);
						if (!(x instanceof Refusal)) throw new Error(`FAIL rules-3 seed ${seed} step ${step}: allowed once without staff and a reason`);
					}
					const reason = `reason ${seed}.${step}`;
					const unseen = await createBooking({ ...input, staffId, allowOnce: { reason, seen: shown.slice(1) } }, s).catch((e) => e);
					if (!(unseen instanceof Refusal)) throw new Error(`FAIL rules-3 seed ${seed} step ${step}: allowed once though a refusal was never shown`);
					const ok = await createBooking({ ...input, staffId, allowOnce: { reason, seen: shown } }, s);
					if (!ok.ok) throw new Error(`FAIL rules-3 seed ${seed} step ${step}: allowed once but not made: ${JSON.stringify(ok)}`);
					const rec = await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_allowed_once' AND entity_id = ${ok.id}`, s);
					if (!rec || JSON.parse(rec.data).reason !== reason) throw new Error(`FAIL rules-3 seed ${seed} step ${step}: allowed once with no record of the reason`);
					await cancelBooking(ok.id, staffId, s);
				} else {
					if (got instanceof Refusal) fail(`refused (${got.message}) though the spec breaks nothing`);
					if (!got.ok) fail(`not made: ${JSON.stringify(got)}`);
					// rules-4: add one more of a model (maybe new): asked items and per_model for the whole booking, longest and
					// ahead for that model.
					const add = pickOf(r, models);
					const had = lines.find((l) => l.target.modelId === add)?.qty ?? 0;
					const after = facts.some((f) => f.modelId === add) ? facts.map((f) => (f.modelId === add ? { ...f, qty: f.qty + 1 } : f)) : [...facts, { groupId: g, categoryId: catOf.get(add)!, modelId: add, qty: 1 }];
					const addedF = { groupId: g, categoryId: catOf.get(add)!, modelId: add };
					const want4: string[] = [];
					const lg = oracleValue(rows, 'longest', addedF);
					if (oracleDays(pickupAt, returnAt, currentZone()) > Math.min(CEILING_DAYS, lg ?? CEILING_DAYS)) want4.push('Longest checkout');
					const ah = oracleValue(rows, 'ahead', addedF);
					if (ah !== null && oracleDays(new Date(), pickupAt, currentZone()) > ah) want4.push('How far ahead');
					if (items !== null && after.reduce((n, f) => n + f.qty, 0) > items) want4.push('Most items on one checkout');
					for (const f of after) {
						const v = oracleValue(rows, 'per_model', f);
						if (v !== null && f.qty > v) want4.push('Most of one model');
					}
					const refBefore = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'booking_refused' AND entity_id = ${got.id}`, s))!.n);
					const res = await setLine(got.id, { modelId: add, optionId: null }, had + 1, staffId, s);
					const fail4 = (m: string) => {
						throw new Error(`FAIL rules-4 seed ${seed} step ${step}: ${m} (rows ${JSON.stringify(rows)}, after ${JSON.stringify(after)})`);
					};
					const qtyNow = Number((await get<{ q: number }>(sql`SELECT coalesce(sum(qty), 0) AS q FROM booking_lines WHERE booking_id = ${got.id} AND model_id = ${add}`, s))!.q);
					if (want4.length) {
						if (res.ok) fail4(`gear added though the spec breaks ${want4.join(', ')}`);
						const listed = ((res as { refused?: Array<{ source: string }> }).refused ?? []).map((x) => x.source);
						if (JSON.stringify([...listed].sort()) !== JSON.stringify([...want4].sort())) fail4(`listed ${listed.join(', ')}, the spec breaks ${want4.join(', ')}`);
						if (qtyNow !== had) fail4('a refused change was written');
						const refAfter = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'booking_refused' AND entity_id = ${got.id}`, s))!.n);
						if (refAfter !== refBefore + 1) fail4('the refused change is not on record');
						const keys = (res as { refused: Array<{ source: string; message: string }> }).refused.map(refusalKey);
						if ((await setLine(got.id, { modelId: add, optionId: null }, had + 1, staffId, s, { reason: 'once', seen: keys.slice(1) })).ok) fail4('allowed once though a refusal was never shown');
						if (!(await setLine(got.id, { modelId: add, optionId: null }, had + 1, staffId, s, { reason: 'once', seen: keys })).ok) fail4('allowed once with every refusal shown, but not changed');
					} else if (!res.ok) fail4(`refused (${(res as { message: string }).message}) though the spec breaks nothing`);
					await cancelBooking(got.id, staffId, s);
				}
			}
		}
		expect(true).toBe(true);
	}, 300_000);
});
