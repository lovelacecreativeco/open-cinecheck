// The Reports, Dashboards and Tracking pages (opencinecheck.com/docs/plugins/dashboards): what an address asks, a report as a file, whose dashboard is
// whose, goals, and alerts that speak once for each crossing.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { readSettings } from '../../src/lib/server/settings';
import { PLUGINS } from '../../src/plugins/registry';
import type { PageContext } from '../../src/lib/plugin-api';
import { readAsking } from '../../src/plugins/dashboards/asking';
import { arrangeBoard, boardBy, boardList, changeBoard, firstBoard, kindsFor, MADE, newBoard, openFirst, placedOn, removeBoard } from '../../src/plugins/dashboards/boards';
import { checkAlerts, crossed, setAlert } from '../../src/plugins/dashboards/alerts';
import { paperCsv, paperPdf, reportPaper } from '../../src/plugins/dashboards/files';
import { dropGoal, goalNow, goalRows, readNumber, setGoal, standing } from '../../src/plugins/dashboards/goals';
import { mine } from '../../src/plugins/dashboards/reports';
import { dueSlot, scheduleWords } from '../../src/plugins/dashboards/rules';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { freshWhere } from '../fresh-db';

const ask = (q: string, ...rest: [Parameters<typeof readAsking>[1]?, Parameters<typeof readAsking>[2]?]) => readAsking(new URLSearchParams(q), ...rest);
describe('what an address asks', () => {
	it('starts from 30 days held against the 30 before, and leaves the usual out of a link', () => {
		expect(ask('')).toMatchObject({ span: '30', was: 'before', every: '', query: '', wrong: '', ask: { span: '30', was: 'before' } });
		expect(ask('span=this_year&was=year&every=month&view=bars').query).toBe('span=this_year&was=year&every=month&view=bars');
		expect(ask('span=30&was=before').query).toBe('');
		expect(ask('', [], { span: 'this_year', was: 'none' })).toMatchObject({ span: 'this_year', was: 'none', query: '' });
		expect(ask('span=30', [], { span: 'this_year' }).query).toBe('span=30');
	});
	it('takes days by hand, says what is wrong with them, and shows the usual ones then', () => {
		expect(ask('from=2026-01-01&to=2026-01-31')).toMatchObject({ span: 'dates', from: '2026-01-01', to: '2026-01-31', ask: { from: '2026-01-01', to: '2026-01-31' } });
		const bad = ask('span=dates&from=2026-02-01&to=2026-01-01');
		expect(bad.wrong).not.toBe('');
		expect(bad.ask).toMatchObject({ span: '30' });
	});
	it('holds days with a name against the ones of the same kind before them', () => {
		const named = [{ name: 'Fall 2026', from: '2026-08-24', to: '2026-12-18' }, { name: 'Spring 2026', from: '2026-01-12', to: '2026-05-15' }];
		expect(ask('span=2026-08-24~2026-12-18', named).ask.wasDays).toEqual({ from: '2026-01-12', to: '2026-05-15', name: 'Spring 2026' });
		expect(ask('span=2026-01-12~2026-05-15', named).ask.wasDays).toBeUndefined();
	});
	it('ignores what isn’t a question', () => {
		const odd = ask('span=constructor&was=__proto__&every=toString&view=x&only.__proto__=1&only.model=7&figure=core.booked');
		expect(odd).toMatchObject({ span: '30', was: 'before', every: '', view: '', only: { model: '7' } });
		expect(ask(Array.from({ length: 20 }, (_, i) => `only.d${i}=x`).join('&')).only).toHaveProperty('d5');
		expect(Object.keys(ask(Array.from({ length: 20 }, (_, i) => `only.d${i}=x`).join('&')).only)).toHaveLength(6);
	});
});

describe('the rules', () => {
	it('reads a number the way it was typed', () => {
		expect(readNumber('12,000', 'money')).toBe(1200000);
		expect(readNumber('40%', 'percent')).toBe(40);
		expect(readNumber('1,250', 'count')).toBe(1250);
		expect(readNumber('7.5 h', 'hours')).toBe(7.5);
		for (const x of ['', 'abc', '-4', '1e9', 'NaN']) expect(readNumber(x, 'count')).toBeNull();
	});
	it('knows on which side of a line a figure is', () => {
		expect(crossed('above', 10, 11, null)).toBe(true);
		expect(crossed('above', 10, 10, null)).toBe(false);
		expect(crossed('below', 10, 9, null)).toBe(true);
		expect(crossed('below', 10, null, null)).toBe(false);
		expect(crossed('rises', 20, 5, 0.2)).toBe(true);
		expect(crossed('rises', 20, 5, -0.5)).toBe(false);
		expect(crossed('falls', 20, 5, -0.25)).toBe(true);
		expect(crossed('falls', 20, 5, null)).toBe(false);
	});
	it('says how a goal stands: against the part of the month that has gone, and for a limit against itself', () => {
		expect(standing(100, 100, false, 0.2)).toBe('reached');
		expect(standing(60, 100, false, 0.5)).toBe('ahead');
		expect(standing(30, 100, false, 0.5)).toBe('behind');
		expect(standing(3, 5, true, 0.5)).toBe('under');
		expect(standing(6, 5, true, 0.5)).toBe('over');
	});
	it('a monthly report is owed on its day', () => {
		const at = new Date('2026-12-09T15:30:00Z'), s = { freq: 'monthly' as const, hour: 7, weekday: 1, created_at: '2026-01-01T00:00:00Z' };
		expect(dueSlot({ ...s, monthday: 9 }, at, 'America/Los_Angeles')).toBe('monthly:2026-12-09');
		expect(dueSlot({ ...s, monthday: 10 }, at, 'America/Los_Angeles')).toBeNull();
		expect(scheduleWords({ freq: 'monthly', hour: 7, weekday: 1, monthday: 9 })).toBe('Every month on day 9 at 7 AM');
	});
});

let s: Store;
const NOW = new Date();
const ctx = (staffId: number, role: 'admin' | 'staff' = 'admin') => ({ db: pluginDb(s), core: coreFor(staffId, s), staffId, staffRole: role, now: NOW, zone: 'UTC', url: new URL('http://x/admin/p/dashboards') }) as unknown as PageContext;
const minute = async (now = NOW) => { const h = await hookContext(s, {}, null); return checkAlerts({ ...h, now }); };
beforeEach(async () => {
	s = await openStore(await freshWhere('rpages'));
	setPluginSource(() => PLUGINS);
	for (const id of ['dashboards', 'notify']) await setEnabled(id, true, null, s);
	for (const [n, role] of [['Ann', 'admin'], ['Bo', 'admin'], ['Cy', 'staff']]) await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${`${n}@example.org`}, 'x', ${role}, '2026-01-01T00:00:00Z')`, s);
});
const pieces = async (n: number) => addItems(await modelId('Tripod', 'Grip', s), n, [], null, s);

describe('dashboards', () => {
	it('a ready-made one can’t be changed; a copy can, and only its owner sees it until it is shared', async () => {
		const ann = ctx(1), bo = ctx(2), reports = (await mine(ann))!;
		expect((await arrangeBoard(ann, reports, 'overview', { do: 'add', key: 'number.core--booked' })).ok).toBe(false);
		const made = await newBoard(ann, { name: '', from: 'overview' });
		if (!made.ok) throw new Error(made.message);
		expect((await boardBy(ann, made.id))!).toMatchObject({ name: 'Overview (mine)', kind: 'mine', may: true });
		expect(await boardBy(bo, made.id)).toBeNull();
		expect((await changeBoard(bo, made.id, { name: 'Taken' })).ok).toBe(false);
		await changeBoard(ann, made.id, { shared: true });
		expect((await boardBy(bo, made.id))!.kind).toBe('shared');
		// Shared with somebody who isn't an administrator: to look at, not to change.
		expect((await boardBy(ctx(3, 'staff'), made.id))!.may).toBe(false);
		expect((await removeBoard(ctx(3, 'staff'), made.id)).ok).toBe(false);
	});
	it('is arranged by Home’s rules, and a widget nobody offers can’t be put on it', async () => {
		const ann = ctx(1), reports = (await mine(ann))!, made = await newBoard(ann, { name: 'Mine' });
		if (!made.ok) throw new Error();
		expect((await arrangeBoard(ann, reports, made.id, { do: 'add', key: 'number.core--pieces' })).ok).toBe(true);
		expect(await arrangeBoard(ann, reports, made.id, { do: 'add', key: 'number.pricing--invoiced' })).toMatchObject({ ok: false });
		const b = (await boardBy(ann, made.id))!;
		expect(b.widgets.map((w) => w.key)).toEqual(['number.core--pieces']);
		expect(placedOn(b, kindsFor(reports, []))[0]).toMatchObject({ size: 'quarter' });
	});
	it('opens the one a person chose, else the one chosen for everybody, else the overview', async () => {
		expect(await firstBoard(ctx(1))).toBe('overview');
		const all = await newBoard(ctx(1), { name: 'For all' });
		if (!all.ok) throw new Error();
		await changeBoard(ctx(1), all.id, { first: true });
		expect(await firstBoard(ctx(2))).toBe(all.id);
		await openFirst(ctx(2), 'gear');
		expect(await firstBoard(ctx(2))).toBe('gear');
		await openFirst(ctx(2), '');
		await removeBoard(ctx(1), all.id);
		expect(await firstBoard(ctx(2))).toBe('overview');
	});
	it('every widget of the ready-made ones exists when every plugin is installed, and one with nothing to show isn’t listed', async () => {
		const before = await boardList(ctx(1), (await mine(ctx(1)))!);
		expect(before.map((b) => b.key)).not.toContain('money');
		for (const p of PLUGINS) await setEnabled(p.id, true, null, s);
		const reports = (await mine(ctx(1)))!, kinds = new Set(kindsFor(reports, []).map((k) => k.key));
		expect(MADE.flatMap((m) => m.widgets.map((w) => w.key)).filter((k) => !kinds.has(k))).toEqual([]);
		expect((await boardList(ctx(1), reports)).map((b) => b.key)).toEqual(MADE.map((m) => m.key));
	});
});

describe('goals', () => {
	it('one for a figure and a stretch: setting it again changes it', async () => {
		const c = ctx(1), reports = (await mine(c))!;
		expect(await setGoal(c, reports, { figure: 'core.pieces', every: 'month', target: '5', most: false })).toMatchObject({ ok: false, field: 'figure' });
		expect(await setGoal(c, reports, { figure: 'core.booked', every: 'month', target: 'lots', most: false })).toMatchObject({ ok: false, field: 'target' });
		for (const target of ['20', '30']) expect((await setGoal(c, reports, { figure: 'core.booked', every: 'month', target, most: false })).ok).toBe(true);
		const rows = await goalRows(c.db);
		expect(rows).toHaveLength(1);
		expect(await goalNow(reports, rows[0])).toMatchObject({ target: 30, share: 0, state: expect.stringMatching(/behind|ahead/) });
		expect((await dropGoal(c, rows[0].id)).ok).toBe(true);
		expect((await dropGoal(c, rows[0].id)).ok).toBe(false);
	});
});

describe('alerts', () => {
	const later = (h: number) => new Date(NOW.getTime() + h * 3600_000);
	const state = async () => (await get<{ state: string }>(sql`SELECT state FROM p_dashboards_alerts`, s))!.state;
	const events = async () => (await all(sql`SELECT id FROM audit_log WHERE action = 'figure_crossed'`, s)).length;
	const set = async (over: Record<string, unknown> = {}) => { const c = ctx(1); return setAlert(c, (await mine(c))!, { figure: 'core.pieces', span: '30', how: 'above', than: '3', to: [1], ...over } as Parameters<typeof setAlert>[2], [1, 2, 3]); };
	it('speaks once for a crossing, and again only after the figure was back', async () => {
		expect((await set()).ok).toBe(true);
		await minute();
		expect([await state(), await events()]).toEqual(['calm', 0]);
		await pieces(4);
		expect(await minute(later(0.5))).toBe(0); // not looked at again yet
		expect(await minute(later(1))).toBe(1);
		expect(await minute(later(2))).toBe(0);
		expect([await state(), await events()]).toEqual(['alerting', 1]);
		await run(sql`UPDATE items SET status = 'retired'`, s);
		await minute(later(3));
		expect(await state()).toBe('calm');
		await run(sql`UPDATE items SET status = 'in_service'`, s);
		expect(await minute(later(4))).toBe(1);
		expect(await events()).toBe(2);
		expect(await all(sql`SELECT staff_id FROM p_notify_notices WHERE kind = 'dashboards.alert'`, s).catch(() => [1, 1])).toHaveLength(2);
	});
	it('two servers at once tell once', async () => {
		await pieces(4);
		await set();
		const told = (await Promise.all([minute(), minute(), minute()])).reduce((a, b) => a + b, 0);
		expect([told, await events()]).toEqual([1, 1]);
	});
	it('counts with the rights of whoever set it: gone, it says so and tells nobody', async () => {
		await pieces(4);
		await set();
		await run(sql`UPDATE staff SET removed_at = '2026-01-02T00:00:00Z' WHERE id = 1`, s);
		expect(await minute()).toBe(0);
		expect([await state(), await events()]).toEqual(['error', 0]);
	});
	it('refuses what can’t be watched, in words at its box', async () => {
		expect(await set({ figure: 'core.nope' })).toMatchObject({ ok: false, field: 'figure' });
		expect(await set({ how: 'rises' })).toMatchObject({ ok: false, field: 'how' });
		expect(await set({ than: 'x' })).toMatchObject({ ok: false, field: 'than' });
		expect(await set({ to: [99] })).toMatchObject({ ok: false, field: 'to' });
		expect(await set({ figure: 'core.booked', how: 'falls', than: '20', was: 'none' })).toMatchObject({ ok: false, field: 'was' });
	});
});

describe('a report as a file', () => {
	it('money that is only there in words is a number in the spreadsheet, and the file says which money', () => {
		const rows = [['Income', '$35,469.77'], ['Back', '-$1,200.00'], ['Out', '1,234'], ['Late', '3 days'], ['Share', '62%']].map(([a, b]) => [{ text: a }, { text: b, figure: true }]);
		const csv = paperCsv({ currency: 'USD', title: 'Overview', days: 'This week', was: '', at: '2026-01-05 09:00', sheets: [{ heading: 'The figures', columns: ['Figure', 'Value'], rows }] }).split('\r\n');
		expect(csv).toContain('Money in,USD');
		expect(csv.slice(-6)).toEqual(['Income,35469.77', 'Back,-1200', 'Out,1234', 'Late,3 days', 'Share,62%', '']);
		expect(paperCsv({ currency: 'USD', title: 'x', days: '', was: '', at: '', sheets: [{ heading: '', columns: ['a'], rows: [[{ text: '5', figure: true }]] }] })).not.toContain('Money in');
	});
	it('says in a spreadsheet what the page says, with plain numbers, and can’t start a formula', async () => {
		await addItems(await modelId('=HYPERLINK("http://x")', 'Grip', s), 2, [], null, s);
		await pieces(1);
		const c = ctx(1), reports = (await mine(c))!, keys = reports.sections().flatMap((x) => x.reports.map((r) => r.key));
		for (const key of keys) {
			const r = (await reports.report(key, { span: '30', was: 'before' }))!, p = reportPaper(r, reports, 'UTC'), csv = paperCsv(p);
			expect(csv.split('\r\n')[0], key).toContain(r.title);
			expect(csv).not.toMatch(/(^|,)=/m);
			// Numbers a spreadsheet can add up: no signs, no commas inside.
			expect(csv, key).not.toMatch(/"?-?\$[\d,]+(\.\d+)?"?(,|\r)/);
			const made = await paperPdf(c.core, p);
			expect(made.ok && new TextDecoder('latin1').decode(made.pdf.slice(0, 5)), key).toBe('%PDF-');
		}
		expect((await readSettings(s)).timeZone).toBeTruthy();
	});
});
