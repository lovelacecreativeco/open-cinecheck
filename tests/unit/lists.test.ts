// The lists of bookings (src/lib/plugin-api.md, "Columns on lists"): what is in them, how they narrow and sort, what a plugin puts
// beside each booking, the CSV file, and that the API answers the same.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { bookingList, outList, type Looker } from '../../src/lib/server/booking-lists';
import { listFile } from '../../src/lib/server/list-file';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import type { Plugin } from '../../src/lib/plugin-api';
import { NO_END } from '../../src/lib/no-end';
import { readColumns } from '../../src/lib/list';

let s: Store, admin: number, who: Looker, ids: Record<string, number>, items: number[], ada: number, bo: number;
const H = 3_600_000, now = new Date(), at = (h: number) => new Date(now.getTime() + h * H).toISOString();
const many = (total: number) => Math.min(total, 5000);
const list = (q: string, w = who, cols = '') => bookingList(new URLSearchParams(q), w, readColumns(cols), many, now, s);
const out = (q: string, w = who, cols = '') => outList(new URLSearchParams(q), w, readColumns(cols), many, now, s);
const people = (l: { rows: Array<{ cells: Record<string, { text?: string } | undefined> }> }) => l.rows.map((r) => r.cells.person!.text);
const op = async (o: string, a: Record<string, unknown> = {}) => (await coreFor(1, s).operate!(o, a, admin)) as { data: Array<{ id: number }>; out: Array<Record<string, unknown>>; total: number };
const put = async (query: ReturnType<typeof sql>) => Number((await run(query, s)).lastInsertRowid);

/** Money beside each booking, and whose class it is for; `odd` answers wrongly on purpose. */
const asked: string[][] = [];
const demo = (id: string, hooks: Plugin['hooks']): Plugin => ({ id, name: `The ${id}`, version: '1.0.0', description: '', category: 'extras', migrations: [], hooks } as unknown as Plugin);
const money = demo('money', {
	bookingColumns: (_ctx, e) => {
		asked.push(e.wanted ?? ['all']);
		return [
			{ key: 'owed', label: 'Owed', kind: 'money', shown: true, cells: e.bookingIds.map((bookingId) => ({ bookingId, text: `$${bookingId * 7 % 10}.00`, sort: bookingId * 7 % 10, note: 'estimate' })) },
			{ key: 'class', label: 'Class', kind: 'tags', shown: true, choices: ['Day', 'Night'], cells: e.bookingIds.map((bookingId) => ({ bookingId, tags: [bookingId % 2 ? 'Day' : 'Night'], href: 'https://elsewhere.example/x' })) }
		];
	}
});
const broken = demo('broken', { bookingColumns: () => { throw new Error('no'); } });

beforeEach(async () => {
	s = await openStore(await freshWhere('lists'));
	useStore(s);
	asked.length = 0;
	setPluginSource(() => [...PLUGINS, money, broken]);
	admin = await put(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', '2026-01-01T00:00:00.000Z')`);
	who = { id: admin, role: 'admin', all: true, perms: [] };
	const person = (name: string, group: string) => put(sql`INSERT INTO borrowers (name, group_name, phone, created_at) VALUES (${name}, ${group}, '555-0100', '2026-01-01T00:00:00.000Z')`);
	ada = await person('Ada Park', 'Film 1'); bo = await person('Bo Reyes', 'Film 2');
	const light = await modelId('LED panel', 'Lights', s), cam = await modelId('Camera A', 'Cameras', s);
	items = [...await addItems(light, 2, [], null, s), ...await addItems(cam, 2, [], null, s)];
	const booking = async (borrower: number, status: string, from: number, to: number | null, model: number, piece?: number, dropped = false) => {
		const b = await put(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at, updated_at, dropped_at) VALUES (${borrower}, ${at(from)}, ${to === null ? NO_END : at(to)}, ${status}, ${at(-200)}, ${at(-200)}, ${dropped ? at(-1) : null})`);
		const line = await put(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${b}, ${model}, 1)`);
		if (piece) await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at) VALUES (${b}, ${line}, ${piece}, ${at(from)})`, s);
		return b;
	};
	ids = {
		late: await booking(ada, 'out', -100, -72, light, items[0]), out: await booking(bo, 'out', -10, 30, cam, items[2]), dropped: await booking(bo, 'out', -90, -50, light, items[1], true),
		open: await booking(ada, 'out', -5, null, cam, items[3]), soon: await booking(ada, 'reserved', 60, 90, cam), back: await booking(bo, 'returned', -300, -280, light)
	};
});

describe('Bookings', () => {
	const shown = async (q: string) => (await list(q)).rows.map((r) => Number(r.cells.number!.text!.replace(/\D/g, ''))).sort((a, b) => a - b);
	const are = (...k: string[]) => k.map((x) => ids[x]).sort((a, b) => a - b);
	it('opens on what is current, and each view holds what its name says', async () => {
		expect(await shown('')).toEqual(are('late', 'out', 'dropped', 'open', 'soon'));
		expect(await shown('show=overdue')).toEqual(are('late'));
		expect(await shown('show=reserved')).toEqual(are('soon'));
		expect(await shown('show=nonsense')).toEqual(await shown(''));
		expect(await shown('q=reyes')).toEqual(are('out', 'dropped', 'back'));
	});
	it('narrows by class, by category and by days, and says how many each view holds then', async () => {
		expect(await shown('show=all&group=Film+2')).toEqual(are('out', 'dropped', 'back'));
		expect(await shown('show=all&group=Nobody')).toHaveLength(6);
		const lights = (await list('')).narrow.find((c) => c.name === 'category')!.options.find((o) => o.label === 'Lights')!.value;
		const l = await list(`show=all&category=${lights}&group=Film+2`);
		expect([l.total, l.counts.out, l.counts.returned]).toEqual([2, 1, 1]);
		expect(await shown(`show=all&pickup_from=${at(30).slice(0, 10)}`)).toEqual(are('soon'));
	});
	it('sorts by a column of its own and by a plugin’s, and asks a plugin only for what is looked at', async () => {
		expect(people(await list('show=all&sort=-person')).slice(0, 3)).toEqual(['Bo Reyes', 'Bo Reyes', 'Bo Reyes']);
		await setEnabled('money', true, admin, s);
		const l = await list('show=all&sort=-money.owed'), sums = l.rows.map((r) => Number(r.cells['money.owed']!.text!.replace(/[^\d.]/g, '')));
		expect(sums).toEqual([...sums].sort((a, b) => b - a));
		asked.length = 0;
		await list('', who, '-money.owed');
		expect(asked.filter((w) => w[0] !== 'all').flat()).not.toContain('owed');
		expect((await list('sort=nothing')).sort).toBe('');
	});
	it('narrows by a plugin’s tags; the column is gone when the plugin is', async () => {
		await setEnabled('money', true, admin, s);
		const l = await list('show=all&money.class=Day');
		expect(l.rows.length).toBeGreaterThan(0);
		expect(l.rows.every((r) => Number(r.id.replace(/\D/g, '')) % 2 === 1 && r.cells['money.class']!.tags![0] === 'Day')).toBe(true);
		// A plugin can't send staff to another site from a list.
		expect(l.rows[0].cells['money.class']!.href).toBeUndefined();
		await setEnabled('money', false, admin, s);
		const off = await list('show=all&money.class=Day&sort=money.owed');
		expect([off.total, off.sort, off.columns.some((c) => c.key.startsWith('money'))]).toEqual([6, '', false]);
	});
	it('a plugin that fails takes nothing else with it', async () => {
		await setEnabled('broken', true, admin, s);
		expect((await list('show=all')).total).toBe(6);
	});
	it('phone and email only for a role that sees them', async () => {
		const looks: Looker = { id: admin, role: 'staff', all: false, perms: ['reports'] };
		expect((await list('', who)).columns.map((c) => c.key)).toContain('phone');
		expect((await list('', looks)).columns.map((c) => c.key)).not.toContain('phone');
		expect((await out('', looks)).columns.map((c) => c.key)).not.toContain('phone');
	});
});

describe('Who has what', () => {
	it('is one row for each piece, what is late first; left at the counter isn’t late', async () => {
		const l = await out('');
		expect([l.total, l.people, l.late]).toEqual([4, 2, 1]);
		expect(people(l)[0]).toBe('Ada Park');
		expect(l.rows[0].cells.late!.text).toBe('3');
		expect([l.counts.overdue, l.counts.dropped, l.counts.open]).toEqual([1, 1, 1]);
	});
	it('finds by who, what, its label and its booking', async () => {
		expect(people(await out('q=bo+camera'))).toEqual(['Bo Reyes']);
		const code = (await out('show=overdue')).rows[0].cells.code!.text!;
		expect((await out(`q=${encodeURIComponent(code.toLowerCase())}`)).total).toBe(1);
		expect((await out(`q=%23${ids.out}`)).total).toBe(1);
	});
	it('in groups, each says how many of its pieces are out, all of them beside each other', async () => {
		const l = await out('by=person&sort=-due'), heads = l.rows.map((r) => r.under!.label);
		expect(l.rows[0].under!.note).toBe('2 out');
		expect(heads.filter((h, n) => h !== heads[n - 1])).toHaveLength(2);
	});
});

describe('the file', () => {
	it('has the columns on screen, a figure without its words, and what the figure is beside it', async () => {
		await setEnabled('money', true, admin, s);
		const csv = await listFile(await list('show=overdue', who, '-pickup'), 'bookings').text(), [head, row] = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
		expect(head).toContain('Owed,Owed: how sure');
		expect(head).not.toContain('Pickup');
		expect(row).toContain('Ada Park');
		expect(row).toContain('.00,estimate');
	});
	it('is refused in words when rows would be missing', async () => {
		const some = await bookingList(new URLSearchParams('show=all'), who, {}, () => 2, now, s), r = listFile(some, 'bookings');
		expect([r.status, await r.text()]).toEqual([400, expect.stringContaining('Narrow it first')]);
	});
});

describe('the API answers the same', () => {
	it('bookings by class and by category', async () => {
		const group = await op('listBookings', { group: 'Film 2' });
		expect(group.data.map((b) => b.id).sort((a, b) => a - b)).toEqual([ids.out, ids.dropped, ids.back].sort((a, b) => a - b));
		const lights = Number((await list('')).narrow.find((c) => c.name === 'category')!.options.find((o) => o.label === 'Lights')!.value);
		expect((await op('listBookings', { category_id: lights })).data).toHaveLength(3);
	});
	it('what is out, what is late of it, and what one person has', async () => {
		const all = await op('listOut'), late = await op('listOut', { overdue: 'yes' });
		expect(all.total).toBe((await out('')).total);
		expect(late.out).toEqual([expect.objectContaining({ booking_id: ids.late, borrower: 'Ada Park', group: 'Film 1', name: 'LED panel', qty: 1, overdue: true, days_late: 3 })]);
		expect(all.out.find((r) => r.booking_id === ids.dropped)).toMatchObject({ overdue: false, days_late: 0 });
		expect((await op('listOut', { borrower_id: bo })).total).toBe(2);
		expect((await op('listOut', { group: 'Film 1' })).total).toBe(2);
		expect((await op('listOut', { booking_id: ids.soon })).total).toBe(0);
	});
});
