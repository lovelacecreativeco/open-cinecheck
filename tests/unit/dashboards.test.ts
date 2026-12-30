// Scheduled reports: when a run is owed, and the claim that makes each run send
// once however many try at once (a property over random runs), then a scheduled report end to end with a test outbox.
import { sendWaiting } from '../../src/lib/server/email-queue';
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { dashboards, claimRun, runSchedules } from '../../src/plugins/dashboards/index';
import { insights } from '../../src/plugins/insights/index';
import { dueSlot, idsFrom, readSchedule, scheduleWords } from '../../src/plugins/dashboards/rules';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

describe('when a scheduled run is owed', () => {
	const made = '2026-01-01T00:00:00Z';
	it('daily from its hour, local time; weekly on its day only; never before the schedule existed', () => {
		// 2026-12-09 is a Wednesday. 15:30 UTC is 7:30 AM in Los Angeles.
		const at = new Date('2026-12-09T15:30:00Z');
		expect(dueSlot({ freq: 'daily', hour: 7, weekday: 1, created_at: made }, at, 'America/Los_Angeles')).toBe('daily:2026-12-09');
		expect(dueSlot({ freq: 'daily', hour: 8, weekday: 1, created_at: made }, at, 'America/Los_Angeles')).toBeNull();
		expect(dueSlot({ freq: 'weekly', hour: 7, weekday: 3, created_at: made }, at, 'America/Los_Angeles')).toBe('weekly:2026-12-09');
		expect(dueSlot({ freq: 'weekly', hour: 7, weekday: 4, created_at: made }, at, 'America/Los_Angeles')).toBeNull();
		expect(dueSlot({ freq: 'daily', hour: 7, weekday: 1, created_at: '2026-12-09T15:10:00Z' }, at, 'America/Los_Angeles')).toBeNull();
		expect(dueSlot({ freq: 'daily', hour: 24, weekday: 1, created_at: made }, at, 'UTC')).toBeNull();
		expect(scheduleWords({ freq: 'weekly', hour: 13, weekday: 1 })).toBe('Every Monday at 1 PM');
		expect(idsFrom('3,3,x,-1,7')).toEqual([3, 7]);
	});
	it('reads a schedule, refusing a typed address or a report not offered', () => {
		const f = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null, getAll: () => [] });
		expect(readSchedule(f({ report: 'insights:all', days: '7', freq: 'weekly', hour: '8', weekday: '1', to_2: 'yes' }), { reports: ['insights:all'], staffIds: [1, 2] })).toEqual({ ok: true, value: { report: 'insights:all', days: 7, freq: 'weekly', hour: 8, weekday: 1, recipients: [2] } });
		const bad = readSchedule(f({ report: 'insights:nope', days: '5', freq: 'hourly', hour: '25', to_9: 'yes', to: 'someone@example.org' }), { reports: ['insights:all'], staffIds: [1, 2] });
		expect(bad).toEqual({ ok: false, errors: { report: expect.any(String), days: expect.any(String), freq: expect.any(String), hour: expect.any(String), to: expect.any(String) } });
	});
});

let s: Store;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: String(outbox.length) }; } } };

describe('scheduled reports against a database', () => {
	let admin = 0;
	beforeEach(async () => {
		s = await openStore(await freshWhere('dash'));
		outbox.length = 0;
		admin = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin One', 'admin@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
		setPluginSource(() => [insights, dashboards, mailer]);
		for (const id of ['mailer', 'insights', 'dashboards']) await setEnabled(id, true, null, s);
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	});

	it('property: N claimers of one run at once → exactly one wins, for every run', async () => {
		const db = pluginDb(s);
		for (let round = 0; round < 40; round++) {
			const n = 2 + Math.floor(Math.random() * 15);
			const schedule = 1 + Math.floor(Math.random() * 5);
			const slot = `daily:2026-12-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}:${round}`;
			const wins = (await Promise.all(Array.from({ length: n }, () => claimRun(db, schedule, slot, new Date().toISOString())))).filter(Boolean).length;
			expect(wins, `round ${round}: ${n} claimers`).toBe(1);
			expect(await claimRun(db, schedule, slot, new Date().toISOString())).toBe(false);
		}
	});

	it('property: concurrent minute jobs send each owed run once, with the CSV attached', async () => {
		await run(sql`INSERT INTO p_dashboards_schedules (report, title, days, freq, hour, weekday, recipients, active, created_at) VALUES ('insights:all', 'Every Insights card', 7, 'daily', 0, 1, ${String(admin)}, 1, '2026-01-01T00:00:00Z')`, s);
		const ctx = () => ({ db: pluginDb(s), core: coreFor(null, s), now: new Date(), zone: 'UTC', settings: {}, staffId: null });
		for (let k = 0; k < 5; k++) await Promise.all(Array.from({ length: 2 + Math.floor(Math.random() * 6) }, () => runSchedules(ctx())));
		await sendWaiting(s);
		expect(outbox).toHaveLength(1);
		expect(outbox[0].to).toBe('admin@example.org');
		expect(outbox[0].attachments?.[0]).toMatchObject({ type: 'text/csv', filename: 'insights-all-7-days.csv' });
		const csv = new TextDecoder().decode(outbox[0].attachments![0].content);
		expect(csv.split('\r\n')[0]).toBe('Measure,Value');
		expect(csv).toContain('Items out now,0');
		expect(await all(sql`SELECT status, sent FROM p_dashboards_runs`, s)).toEqual([{ status: 'sent', sent: 1 }]);
	});

	it('a paused schedule and an uninstalled report send nothing', async () => {
		await run(sql`INSERT INTO p_dashboards_schedules (report, title, days, freq, hour, weekday, recipients, active, created_at) VALUES ('insights:all', 'x', 7, 'daily', 0, 1, ${String(admin)}, 0, '2026-01-01T00:00:00Z')`, s);
		const ctx = { db: pluginDb(s), core: coreFor(null, s), now: new Date(), zone: 'UTC', settings: {}, staffId: null };
		expect(await runSchedules(ctx)).toBe(0);
		await run(sql`UPDATE p_dashboards_schedules SET active = 1`, s);
		await setEnabled('insights', false, null, s);
		expect(await runSchedules(ctx)).toBe(1);
		expect(outbox).toHaveLength(0);
		expect(await all(sql`SELECT status FROM p_dashboards_runs`, s)).toEqual([{ status: 'failed' }]);
	});
});
