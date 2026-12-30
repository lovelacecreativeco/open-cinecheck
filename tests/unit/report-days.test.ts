// The days a report counts and the days it is held against: half a term never beside a whole one, no day counted twice,
// clock changes and leap days included. Then the figures themselves, against a count made another way, and the
// Dashboard's page for a term.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { dashboards } from '../../src/plugins/dashboards/index';
import { CARDS, insights } from '../../src/plugins/insights/index';
import { toDay, toWall } from '../../src/plugins/kit';
import { PLUGINS } from '../../src/plugins/registry';
import { against, daysIn, periodOf, readDates } from '../../src/plugins/report-days';
import type { PageContext, ReportNow } from '../../src/lib/plugin-api';
import type { Asking } from '../../src/plugins/dashboards/asking';
import { freshWhere } from '../fresh-db';

const LA = 'America/Los_Angeles';
const wallOf = (d: Date, z = LA) => toWall(d, z);

describe('the days counted', () => {
	const now = new Date('2026-10-14T21:30:20Z'); // Wed, 2:30 PM in Los Angeles
	it('the last days: today as far as it has got, against the same stretch before, up to the same time', () => {
		const p = periodOf({ days: 30 }, now, LA);
		expect([wallOf(p.from), p.to, p.days, p.open]).toEqual(['2026-09-15T00:00', now, 30, true]);
		expect([wallOf(p.before!.from), wallOf(p.before!.to), p.before!.words]).toEqual(['2026-08-16T00:00', '2026-09-14T14:30', 'the 30 days before']);
	});
	it('a term that isn’t over is held against as many days of the one before', () => {
		const p = periodOf({ from: '2026-08-24', to: '2026-12-12', was: { name: 'Spring 2026', from: '2026-01-20', to: '2026-05-15' } }, now, LA);
		expect([wallOf(p.from), p.to, p.days]).toEqual(['2026-08-24T00:00', now, 52]);
		expect([wallOf(p.before!.from), wallOf(p.before!.to), p.before!.words]).toEqual(['2026-01-20T00:00', '2026-03-12T14:30', 'the first 52 days of Spring 2026']);
		// Longer than the one before was: all of it.
		const summer = periodOf({ from: '2026-08-24', to: '2026-12-12', was: { name: 'Summer', from: '2026-07-01', to: '2026-07-31' } }, now, LA);
		expect([wallOf(summer.before!.to), summer.before!.words]).toEqual(['2026-08-01T00:00', 'Summer']);
	});
	it('a term that is over is held against the whole one before', () => {
		const p = periodOf({ from: '2026-01-20', to: '2026-05-15', was: { name: 'Fall 2025', from: '2025-08-25', to: '2025-12-13' } }, now, LA);
		expect([wallOf(p.to), p.open, wallOf(p.before!.from), wallOf(p.before!.to), p.before!.words]).toEqual(['2026-05-16T00:00', false, '2025-08-25T00:00', '2025-12-14T00:00', 'Fall 2025']);
	});
	it('typed dates: over, or still ahead', () => {
		const p = periodOf({ from: '2026-09-01', to: '2026-09-10' }, now, LA);
		expect([wallOf(p.from), wallOf(p.to), p.days, wallOf(p.before!.from), wallOf(p.before!.to), p.before!.words]).toEqual(['2026-09-01T00:00', '2026-09-11T00:00', 10, '2026-08-22T00:00', '2026-09-01T00:00', 'the 10 days before']);
		expect(periodOf({ from: '2026-11-01', to: '2026-11-10' }, now, LA)).toMatchObject({ days: 0, before: null });
	});
	it('says what is wrong with typed dates, and counts the last 30 days instead', () => {
		expect(readDates('2026-02-30', '2026-03-02')).toMatchObject({ ok: false, message: 'Choose a first and a last day.' });
		expect(readDates('2026-03-02', '2026-03-01')).toMatchObject({ ok: false, message: 'The last day is before the first day.' });
		expect(readDates('2000-01-01', '2026-03-01')).toMatchObject({ ok: false, message: 'Count ten years at most.' });
		for (const a of [{ from: 'x', to: 'y' }, { days: 31 }, { from: '2026-03-02', to: '2026-03-01' }, {}]) expect(periodOf(a, now, LA).days).toBe(30);
	});
	it('property: the two stretches never overlap, begin at midnight and hold the same number of days', () => {
		const rnd = (n: number) => Math.floor(Math.random() * n);
		const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
		for (let i = 0; i < 1500; i++) {
			const z = [LA, 'UTC', 'Europe/London', 'Australia/Lord_Howe', 'Asia/Kolkata'][rnd(5)];
			const at = new Date(Date.UTC(2024 + rnd(4), rnd(12), 1 + rnd(28), rnd(24), rnd(60), rnd(60)));
			const today = toDay(at, z), from = plus(today, -rnd(400)), to = plus(from, rnd(200));
			const p = periodOf(rnd(4) ? { from, to } : { days: [7, 30, 90, 365][rnd(4)] }, at, z), said = `${z} ${at.toISOString()} ${from} ${to}`;
			expect(p.before!.to.getTime(), said).toBeLessThanOrEqual(p.from.getTime());
			expect(p.to.getTime(), said).toBeLessThanOrEqual(Math.max(at.getTime(), p.from.getTime()));
			for (const d of [p.from, p.before!.from]) expect(toWall(d, z).slice(11), said).toBe('00:00');
			// Days that aren't over: the last one before goes as far as today has got.
			const want = toWall(p.before!.to, z).slice(0, 11) + toWall(p.to, z).slice(11), got = toWall(p.before!.to, z);
			// In spring an hour of one night isn't there: 01:59 is said as 02:59.
			const skipped = got !== want && !Array.from({ length: 360 }, (_, m) => toWall(new Date(p.before!.to.getTime() + (m - 180) * 60_000), z)).includes(want);
			if (p.open && !p.before!.words.includes('first') && !skipped) expect(got, said).toBe(want);
			const n = (a: Date, b: Date) => daysIn(toDay(a, z), toDay(new Date(b.getTime() - 1), z));
			// At exactly midnight the last day of one that isn't over has only begun: none of it is counted yet.
			if (p.to.getTime() === at.getTime() && toWall(p.to, z).slice(11) === '00:00') continue;
			expect(n(p.from, p.to), said).toBe(p.days);
			if (toWall(p.to, z).slice(11) !== '00:00') expect(n(p.before!.from, p.before!.to), said).toBe(p.days);
		}
	});
	it('a number held against the one before', () => {
		expect(against(1212, 1200, 'the 30 days before')).toBe('12 more than the 30 days before (1,200)');
		expect(against(3, 7.5, 'Spring')).toBe('4.5 fewer than Spring (7.5)');
		expect(against(0, 0, 'Spring')).toBe('The same as Spring');
	});
});

let s: Store;
const NOW = new Date('2026-10-14T21:30:00Z');
const ago = (days: number, h = 0) => new Date(NOW.getTime() - days * 86_400_000 + h * 3600_000).toISOString();
const ctx = (extra: Partial<PageContext> = {}) => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'admin', terms: { bookings: 'Rentals', gear: 'Gear' }, now: NOW, zone: 'UTC', core: coreFor(1, s), ...extra }) as unknown as PageContext;
const card = async (key: string, from = ago(30), to = NOW) => (await CARDS.find((c) => c.key === key)!.value(ctx(), { from: new Date(from), to })) as unknown as { kind: string; items: Array<{ label: string; value: number; shown?: string }>; rows: Array<Array<string | number | { text: string }>>; hint?: string; columns: string[] };
let who = 0;
/** A piece out from `from` to `to` days ago (null: still out), as a booking would leave it. */
async function out(item: number, from: number, to: number | null, made = from) {
	const b = Number((await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${who}, ${ago(from)}, ${ago(to ?? -1)}, ${to === null ? 'out' : 'returned'}, ${ago(made)})`, s)).lastInsertRowid);
	const l = Number((await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) SELECT ${b}, model_id, 1 FROM items WHERE id = ${item}`, s)).lastInsertRowid);
	await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, in_at, in_how) VALUES (${b}, ${l}, ${item}, ${ago(from)}, ${to === null ? null : ago(to)}, ${to === null ? null : 'scan'})`, s);
}
const gear = async (name: string, category: string, n: number, days: number, cents?: number) => {
	const m = await modelId(name, category, s);
	await run(sql`UPDATE models SET created_at = ${ago(days)} WHERE id = ${m}`, s);
	const ids = (await addItems(m, n, [], null, s)).map((x) => Number(typeof x === 'object' ? (x as { id: number }).id : x));
	await run(sql`UPDATE items SET created_at = ${ago(days)} WHERE model_id = ${m}`, s);
	if (cents) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('core', 'value', 'model', ${m}, ${ago(days)}, ${String(cents)})`, s);
	return ids;
};

describe('the figures', () => {
	afterEach(() => void vi.useRealTimers());
	beforeEach(async () => {
		// A plugin that asks another one hands over no clock: the other reads the time itself.
		vi.useFakeTimers({ toFake: ['Date'], now: NOW });
		s = await openStore(await freshWhere('rd'));
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin One', 'a1@example.org', 'x', 'admin', ${ago(500)})`, s);
		setPluginSource(() => PLUGINS);
		for (const id of ['insights', 'dashboards']) await setEnabled(id, true, 1, s);
		who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${ago(500)})`, s)).lastInsertRowid);
	});

	it('gear nobody took out: here before the days began, not out in them, the dearest first', async () => {
		const [used] = await gear('Used camera', 'Cameras', 2, 300, 500_000);
		const [long] = await gear('Long loan', 'Cameras', 1, 300);
		await gear('Dusty light', 'Lights', 3, 300, 20_000);
		await gear('Old tripod', 'Grip', 1, 300);
		await gear('New lens', 'Lenses', 1, 10, 900_000);
		const [gone] = await gear('Retired case', 'Cases', 1, 300);
		await run(sql`UPDATE items SET status = 'retired' WHERE id = ${gone}`, s);
		await out(used, 20, 18);
		await out(long, 60, 5); // went out before the days began and came back in them: used
		const c = await card('never_out');
		expect(c.columns).toEqual(['Model', 'Category', 'Here', 'Last out', 'Worth']);
		expect(c.rows.map((r) => (r[0] as { text: string }).text)).toEqual(['Dusty light', 'Old tripod']);
		expect(c.rows[0].slice(1)).toEqual(['Lights', 3, 'Never', '$600.00']);
		expect(c.rows[1].slice(1)).toEqual(['Grip', 1, 'Never', 'Not set']);
	});

	it('share of the time out is hours out over hours here, a piece counting only since it came', async () => {
		const [a] = await gear('Camera', 'Cameras', 2, 300);
		const [b] = await gear('Fresh light', 'Lights', 1, 10);
		await out(a, 40, 15); // 15 of the 30 days, of two pieces: a quarter
		await out(b, 5, null); // 5 of its 10 days
		expect((await card('time_out')).items).toEqual([{ label: 'Lights', value: 50, shown: '50%' }, { label: 'Cameras', value: 25, shown: '25%' }]);
	});

	it('property: that share matches adding up the hours one by one', async () => {
		const ids = [...(await gear('A', 'One', 3, 200)), ...(await gear('B', 'Two', 2, 12))];
		const spans: Array<[number, number, number | null]> = [];
		for (const id of ids) {
			let t = id === ids[3] || id === ids[4] ? 12 : 60;
			while (t > 1) {
				const from = t - Math.random() * 6, to = from - Math.random() * 9;
				if (from <= 0) break;
				const back = to <= 0 ? null : to;
				spans.push([id, from, back]);
				await out(id, from, back);
				if (back === null) break;
				t = back;
			}
		}
		const share = (which: number[], here: number) => {
			let hours = 0;
			for (let h = 0; h < 30 * 24; h++) { const d = (h + 0.5) / 24; hours += spans.filter(([id, f, b]) => which.includes(id) && f >= d && (b ?? 0) <= d).length; }
			return (hours / (which.length * here * 24)) * 100;
		};
		const got = new Map((await card('time_out')).items.map((x) => [x.label, x.value]));
		expect(Math.abs(got.get('One')! - share(ids.slice(0, 3), 30))).toBeLessThan(0.6);
		expect(Math.abs(got.get('Two')! - share(ids.slice(3), 12))).toBeLessThan(1.2);
	});

	it('what the gear is worth: every piece, however many, and says what has no value', async () => {
		await gear('Clamp', 'Grip', 2300, 100, 1000);
		await gear('Unknown', 'Grip', 2, 100);
		const [lost] = await gear('Camera', 'Cameras', 2, 100, 250_050);
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${lost}`, s);
		const c = await card('worth');
		expect(c.items).toEqual([{ label: 'Grip', value: 23_000, shown: '$23,000.00' }, { label: 'Cameras', value: 2500.5, shown: '$2,500.50' }]);
		expect(c.hint).toBe('$25,500.50 in all, at replacement value. Lost and retired pieces aren’t in it. 2 pieces have no value set.');
	});

	it('a count is held against the days before only when the program was in use then', async () => {
		const [a] = await gear('Camera', 'Cameras', 1, 300);
		await out(a, 3, 2);
		const value = (args: object) => insights.provides!.value!({ ...ctx(), } as never, { key: 'bookings', ...args }) as Promise<{ value: number; before?: { value: number; words: string }; hint?: string }>;
		expect(await value({ days: 7 })).toMatchObject({ value: 1 });
		expect((await value({ days: 7 })).before).toBeUndefined();
		await out(a, 100, 99);
		expect((await value({ days: 7 })).before).toEqual({ value: 0, words: 'the 7 days before' });
		expect((await value({ from: '2026-07-01', to: '2026-07-31' })).before).toBeUndefined();
		// How things stand now isn't a count of those days, and says so.
		const now = (await insights.provides!.value!(ctx() as never, { key: 'items_out', from: '2026-07-01', to: '2026-07-31' })) as { hint: string; before?: unknown };
		expect(now.hint).toMatch(/^How it is now/);
		expect(now.before).toBeUndefined();
	});

	it('a report offers the terms, counts one against the term before, and the old file still answers', async () => {
		await setEnabled('semesters', true, 1, s);
		const term = (name: string, a: string, b: string) => run(sql`INSERT INTO p_semesters_terms (name, first_day, last_day, return_by, created_at) VALUES (${name}, ${a}, ${b}, ${b}, ${ago(400)})`, s);
		await term('Spring 2026', '2026-01-20', '2026-05-15');
		await term('Fall 2026', '2026-08-24', '2026-12-12');
		await term('Spring 2027', '2027-01-20', '2027-05-15');
		const [a, b] = await gear('Camera', 'Cameras', 2, 400);
		const day = (d: string) => (NOW.getTime() - Date.parse(`${d}T18:00:00Z`)) / 86_400_000;
		await out(a, day('2025-12-01'), day('2025-12-02'));
		for (const d of ['2026-01-22', '2026-02-10', '2026-04-20']) await out(a, day(d), day(d) - 1); // two in the first 52 days
		await out(b, day('2026-09-10'), day('2026-09-10') - 1);
		const open = async (q: string) => (await dashboards.pages!.report!.load!(ctx({ url: new URL(`http://x/p/dashboards/report?name=core.bookings${q}`) }))) as unknown as { asking: Asking; spans: Array<{ label: string; options: Array<{ value: string; label: string }> }>; report: ReportNow };
		const plain = await open('');
		expect(plain.spans.find((g) => g.label === 'By name')!.options).toEqual([{ value: '2026-08-24~2026-12-12', label: 'Fall 2026' }, { value: '2026-01-20~2026-05-15', label: 'Spring 2026' }]);
		expect(plain.report.days).toMatchObject({ words: 'last 30 days', was: { words: 'the 30 days before' } });
		for (const q of ['&span=2026-08-24~2026-12-12', '&from=2026-08-24&to=2026-12-12']) {
			const fall = await open(q);
			expect(fall.asking.span).toBe('2026-08-24~2026-12-12');
			expect(fall.report.days).toMatchObject({ words: 'Fall 2026', dates: 'Aug 24 to Dec 12', was: { from: '2026-01-20', words: 'the first 52 days of Spring 2026' } });
			expect(fall.report.figures.find((f) => f.key === 'core.booked')).toMatchObject({ value: 1, was: 2, label: 'Bookings made' });
		}
		// A term without a name of its own days: any two dates, held against as many before.
		expect((await open('&from=2026-10-01&to=2026-10-07')).report.days).toMatchObject({ words: 'Oct 1 to Oct 7', was: { words: 'the 7 days before' } });
		const bad = await open('&from=2026-12-12&to=2026-08-24');
		expect(bad.asking).toMatchObject({ wrong: 'The last day is before the first day.', from: '2026-12-12', to: '2026-08-24' });
		expect(bad.report.days.words).toBe('last 30 days');
		const file = (await dashboards.files!['figures.csv']!.make(ctx({ url: new URL('http://x/p/dashboards/files/figures.csv?from=2026-08-24&to=2026-12-12') }))) as { filename: string; body: string };
		expect(file.filename).toBe('insights-all-2026-08-24-to-2026-10-14.csv');
		expect(file.body).toContain('Rentals booked,1\r\n"Rentals booked, the first 52 days of Spring 2026",2\r\n');
	});
});
