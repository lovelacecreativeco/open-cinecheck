import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { buildIcs, foldLine, icsDate, icsEscape, icsTime, parseIcs, summaryOf } from '../../src/plugins/calendar/ics';
import { addDays, calendar, feedEvents, feedFor, makeFeed, mondayOf, tokenHash } from '../../src/plugins/calendar/index';
import { freshWhere } from '../fresh-db';

const bytes = (s: string) => new TextEncoder().encode(s).length;

describe('the iCalendar builder', () => {
	it('escapes backslashes, semicolons, commas and every kind of newline', () => {
		expect(icsEscape('a\\b;c,d\ne\r\nf\rg')).toBe('a\\\\b\\;c\\,d\\ne\\nf\\ng');
	});

	it('folds at 75 octets with a space, never splitting a character', () => {
		const long = 'SUMMARY:' + 'é'.repeat(100) + 'x'.repeat(50);
		const folded = foldLine(long);
		const parts = folded.split('\r\n');
		expect(parts.length).toBeGreaterThan(1);
		for (const p of parts) expect(bytes(p)).toBeLessThanOrEqual(75);
		for (const p of parts.slice(1)) expect(p.startsWith(' ')).toBe(true);
		expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(long);
		expect(foldLine('SHORT:x')).toBe('SHORT:x');
	});

	it('writes CRLF lines and reads back the times, summary and description', () => {
		const start = new Date('2026-12-08T17:00:00Z');
		const end = new Date('2026-12-10T01:30:00Z');
		const text = buildIcs({
			name: 'Harbor, Camera; Room',
			now: new Date('2026-12-01T00:00:00Z'),
			events: [{ uid: 'booking-7@example.org', start, end, summary: 'Ada Park: 2 × HD Light, the big one; really', description: 'Line one\nLine two, with \\ a slash ' + 'x'.repeat(120), url: 'https://example.org/bookings/7' }]
		});
		expect(text.endsWith('\r\n')).toBe(true);
		expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
		for (const line of text.split('\r\n')) expect(bytes(line)).toBeLessThanOrEqual(75);
		expect(text).toContain('X-WR-CALNAME:Harbor\\, Camera\\; Room');
		const [e] = parseIcs(text);
		expect(e.UID).toBe('booking-7@example.org');
		expect(icsDate(e.DTSTART)?.toISOString()).toBe(start.toISOString());
		expect(icsDate(e.DTEND)?.toISOString()).toBe(end.toISOString());
		expect(e.DTSTART).toBe('20261208T170000Z');
		expect(e.SUMMARY).toBe('Ada Park: 2 × HD Light, the big one; really');
		expect(e.DESCRIPTION).toBe('Line one\nLine two, with \\ a slash ' + 'x'.repeat(120));
		expect(e.URL).toBe('https://example.org/bookings/7');
		expect(icsTime(new Date('2027-01-02T03:04:05Z'))).toBe('20270102T030405Z');
	});

	it('says the first model, or how many items', () => {
		expect(summaryOf('Ada', [{ name: 'Light', qty: 1 }])).toBe('Ada: Light');
		expect(summaryOf('Ada', [{ name: 'Light', qty: 3 }])).toBe('Ada: 3 × Light');
		expect(summaryOf('Ada', [{ name: 'Light', qty: 2 }, { name: 'Stand', qty: 3 }])).toBe('Ada: 5 items');
		expect(summaryOf('Ada', [])).toBe('Ada: no gear yet');
	});

	it('weeks start on Monday in the zone', () => {
		expect(mondayOf('2026-12-10', new Date(), 'America/Los_Angeles')).toBe('2026-12-07');
		expect(mondayOf('2026-12-07', new Date(), 'UTC')).toBe('2026-12-07');
		expect(mondayOf('2026-12-13', new Date(), 'UTC')).toBe('2026-12-07');
		expect(mondayOf('nonsense', new Date('2026-12-09T12:00:00Z'), 'UTC')).toBe('2026-12-07');
		expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
	});
});

describe('the calendar feed', () => {
	let s: Store;
	beforeEach(async () => {
		s = await openStore(await freshWhere('cal'));
		setPluginSource(() => [calendar]);
		await setEnabled('calendar', true, null, s);
	});

	it('serves reserved bookings by token hash only; revoked or unknown answers the same', async () => {
		const m = await modelId('HD Light', 'Lights', s);
		await addItems(m, 2, [], null, s);
		const ada = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const now = Date.now();
		const b = await createBooking({ borrowerId: ada, pickupAt: new Date(now + 3600_000), returnAt: new Date(now + 86400_000), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		if (!b.ok) throw new Error('not booked');
		const db = pluginDb(s);
		const { token } = await makeFeed(db, 'Phone', null, new Date());
		expect(token).toMatch(/^[0-9a-f]{48}$/);
		const stored = await db.all<{ token_hash: string }>('SELECT token_hash FROM p_calendar_feeds');
		expect(stored).toEqual([{ token_hash: tokenHash(token) }]);
		expect(await feedFor(db, token)).toBeTruthy();
		expect(await feedFor(db, 'f'.repeat(48))).toBeUndefined();
		const events = await feedEvents(db, new Date(), 'https://gear.example.org');
		expect(events).toHaveLength(1);
		expect(events[0].uid).toBe(`booking-${b.id}@gear.example.org`);
		expect(events[0].summary).toBe('Ada Park: 2 × HD Light');
		const file = await calendar.publicFiles!.feed({ db, core: coreFor(null, s), settings: {}, url: new URL('http://x/'), rest: `${token}.ics`, now: new Date(), zone: 'UTC', terms: {}, program: 'Harbor' });
		expect('body' in file && parseIcs(String(file.body))[0].UID).toBe(`booking-${b.id}@cinecheck.invalid`);
		await db.run('UPDATE p_calendar_feeds SET revoked_at = ?', new Date().toISOString());
		const gone = await calendar.publicFiles!.feed({ db, core: coreFor(null, s), settings: {}, url: new URL('http://x/'), rest: `${token}.ics`, now: new Date(), zone: 'UTC', terms: {}, program: 'Harbor' });
		const unknown = await calendar.publicFiles!.feed({ db, core: coreFor(null, s), settings: {}, url: new URL('http://x/'), rest: `${'a'.repeat(48)}.ics`, now: new Date(), zone: 'UTC', terms: {}, program: 'Harbor' });
		expect(gone).toEqual(unknown);
		expect('missing' in gone).toBe(true);
	});
});
