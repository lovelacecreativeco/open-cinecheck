// Counter screen: the three panels (picking up today, due back today, overdue) count and name the same bookings the
// counter would, in the program's words, first names only when asked, and the page knows when it is locked.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { pluginDb } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { counterScreen, screenData, REFRESH_SECONDS, type Screen } from '../../src/plugins/counter-screen/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const NOW = new Date('2026-12-09T15:00:00.000Z');
const h = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
let ids: Record<string, number> = {};

async function borrower(name: string) {
	return (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${name.toLowerCase().replace(/\W/g, '') + '@example.org'}, ${NOW.toISOString()})`, s)).lastInsertRowid;
}
async function booking(who: number, status: string, pickup: string, ret: string, line = true) {
	const id = (await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${who}, ${pickup}, ${ret}, ${status}, ${NOW.toISOString()})`, s)).lastInsertRowid;
	if (line) await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${id}, ${await modelId('Tripod', 'Grip', s)}, 1)`, s);
	return id;
}

const ctx = (settings: Record<string, unknown> = {}, kiosk: string | null = null): PageContext => ({
	db: pluginDb(s), url: new URL('http://x/p/counter-screen/screen'), settings: { firstNames: false, rows: 8, ...settings }, staffId: 1, staffRole: 'staff',
	terms: { booking: 'Rental', bookings: 'Rentals' }, zone: 'UTC', now: NOW, core: coreFor(1, s), kiosk
});

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-counter'));
	const ada = await borrower('Ada Park');
	const ben = await borrower('Ben Ortiz');
	const cy = await borrower('Cy Lee');
	const dee = await borrower('Dee Moss');
	ids = {
		pickup: await booking(ada, 'reserved', h(2), h(26)), // picks up at 5 PM today
		tomorrow: await booking(ben, 'reserved', h(20), h(40)), // tomorrow: not today
		empty: await booking(ben, 'reserved', h(1), h(5), false), // nothing on it: nothing to pick up
		cancelled: await booking(ben, 'cancelled', h(1), h(5)),
		due: await booking(cy, 'out', h(-30), h(5)), // back at 8 PM today
		late: await booking(dee, 'out', h(-50), h(-26)), // due yesterday
		lateToday: await booking(ada, 'out', h(-30), h(-5)), // due at 10 AM today, not back
		back: await booking(cy, 'returned', h(-30), h(3))
	};
});

describe('counter screen', () => {
	it('counts and names pickups, returns due today and overdue bookings like the counter does', async () => {
		const [pick, due, late] = await screenData(ctx());
		expect(pick).toMatchObject({ key: 'pickups', title: 'Picking up today', count: 1, more: 0 });
		expect(pick.entries).toEqual([{ id: ids.pickup, name: 'Ada Park', at: h(2), time: '5 PM' }]);
		expect(due).toMatchObject({ key: 'due', title: 'Due back today', count: 1 });
		expect(due.entries.map((e) => [e.id, e.name, e.time])).toEqual([[ids.due, 'Cy Lee', '8 PM']]);
		expect(late).toMatchObject({ key: 'overdue', title: 'Overdue', count: 2 });
		// Oldest first; yesterday's carries its date, today's only its time.
		expect(late.entries.map((e) => [e.id, e.name, e.time])).toEqual([[ids.late, 'Dee Moss', 'Dec 8'], [ids.lateToday, 'Ada Park', '10 AM']]);
	});

	it('first names only, fewer names with the rest counted, and the program’s words when a panel is empty', async () => {
		const [pick, , late] = await screenData(ctx({ firstNames: true, rows: 1 }));
		expect(pick.entries.map((e) => e.name)).toEqual(['Ada']);
		expect(late.entries.map((e) => e.name)).toEqual(['Dee']);
		expect(late).toMatchObject({ count: 2, more: 1 });
		const counts = await screenData(ctx({ rows: 0 }));
		expect(counts.map((p) => [p.count, p.entries.length, p.more])).toEqual([[1, 0, 1], [1, 0, 1], [2, 0, 2]]);
		await run(sql`UPDATE bookings SET status = 'cancelled'`, s);
		const none = await screenData(ctx());
		expect(none.map((p) => [p.count, p.empty])).toEqual([[0, 'No rentals to pick up today.'], [0, 'Nothing is due back today.'], [0, 'Nothing is overdue.']]);
	});

	it('the screen page carries no email or note, refreshes every minute and knows when it is locked as a kiosk', async () => {
		await run(sql`UPDATE bookings SET note = 'private note'`, s);
		const page = counterScreen.pages!.screen;
		expect(page.kiosk).toBe(true);
		const open = (await page.load!(ctx())) as unknown as Screen;
		expect(open).toMatchObject({ title: 'Counter screen', refresh: REFRESH_SECONDS, locked: false, booking: 'Rental', updated: '3 PM' });
		expect(JSON.stringify(open)).not.toMatch(/@example\.org|private note/);
		const locked = (await page.load!(ctx({}, '/p/counter-screen/screen'))) as unknown as Screen;
		expect(locked.locked).toBe(true);
		// The menu page: the three counts and a way to the screen.
		const menu = (await counterScreen.pages![''].load!(ctx())) as { blocks: Array<{ type: string; items?: Array<{ label: string; value?: number; href?: string }> }> };
		expect(menu.blocks[0].items!.map((i) => [i.label, i.value])).toEqual([['Picking up today', 1], ['Due back today', 1], ['Overdue', 2]]);
		expect(menu.blocks[1].items![0].href).toBe('/p/counter-screen/screen');
	});
});
