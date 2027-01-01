// Tags (opencinecheck.com/docs/plugins/tags): NFC and RFID tags on gear. The numbers themselves are the core's (an item's and a kit's other
// codes), so a tag scans anywhere a label does, with or without this plugin. This adds the ways to put them on and to
// read them: a phone held to a tag at every scan box, a page for tagging one piece or a shelf of them, and a whole case
// or room read at once with an RFID reader (read-page.ts), by whichever kind of reader the program has (readers.ts).
import type { PageContext, Plugin } from '../../lib/plugin-api.ts';
import { moreOf } from '../../lib/more.ts';
import { sayWord, tagBytes } from '../../lib/tag-number.ts';
import { intOf, mig, timeOnly } from '../kit.ts';
import { apiRoutes, apiSchemas } from './api.ts';
import { READ, readPage } from './read-page.ts';
import { NO_READER, READERS, SPEEDS } from './readers.ts';
import { codesIn, openReads, R, settleWaiting, sweepReads, wantedOn } from './reads.ts';
import { counts, gearOf, ownerOf, sayKind, step, untagged, type Gear } from './tagging.ts';

const ID = 'tags';
const MAY = 'catalog';
const NOT_YOURS = 'Your role can’t change the catalog, so it can’t add or take off tags. Ask an administrator.';

/** A tag read somewhere else, that waits here for a label: “nfc:04A2…”, or nothing. */
const heldTag = (v: unknown) => {
	const t = String(v ?? '').trim().slice(0, 200), w = sayWord(t);
	return w && tagBytes(w.number) ? t : '';
};

/** The gear an address or a form names: `item=3` or `kit=2`. */
async function inHand(ctx: PageContext, from: URLSearchParams | FormData): Promise<Gear | null> {
	const item = intOf(from, 'item'), kit = intOf(from, 'kit');
	return item ? await gearOf(ctx, 'item', item) : kit ? await gearOf(ctx, 'kit', kit) : null;
}

export const tags: Plugin = {
	id: ID,
	name: 'Tags (NFC and RFID)',
	description: 'Put NFC or RFID tags on gear and cases. Tap one with an Android phone, or read a whole case at once with an RFID reader.',
	version: 1,
	category: 'Gear care',
	bestFor: ['everyone'],
	icon: 'tap',
	adds: [
		'A whole case read at once with an RFID reader, checked against the booking before anything changes',
		'“Tap tags” beside “Use camera” at check-out and check-in, on an Android phone', '“Add a tag” on every item’s and kit’s page',
		'A page for tagging a whole shelf, one label and one tag after another',
		'A link on each tag, so an iPhone held to it opens the gear’s page'
	],
	settings: [
		{
			key: 'reader', label: 'RFID reader that reads many tags at once', type: 'text', default: NO_READER,
			options: [{ value: NO_READER, label: 'None' }, ...READERS.map((k) => ({ value: k.id, label: k.name }))],
			hint: `None: tags are read one at a time, with a phone or a USB reader, and each counts as a scan. ${READERS.map((k) => `${k.name}: ${k.line}`).join(' ')} Any one device can use another: choose it on the page that reads.`
		},
		{
			key: 'speed', label: 'Speed of a reader on a serial port', type: 'text', default: '115200',
			options: SPEEDS.map((v) => ({ value: v, label: `${v} baud` })),
			hint: 'Only for a reader that sends text over USB. Its manual says which.', showWhen: { field: 'reader', value: 'serial' }
		},
		{
			key: 'keys_confirm', label: 'A program with a key may confirm its own lists', type: 'boolean', default: false,
			hint: 'Off: a list a reader app sends waits until a person confirms it here, or in an app they signed in to. On: the app can check gear out and in by itself.'
		}
	],
	events: [
		{ type: 'read', label: 'A list of tags is read (Tags (NFC and RFID) plugin)', actions: ['tags_read'], about: 'tag_read' }
	],
	migrations: [mig('001_reads', `CREATE TABLE ${R} (
		id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, created_by INTEGER, source TEXT NOT NULL, reader TEXT NOT NULL DEFAULT '', way TEXT NOT NULL,
		booking_id INTEGER REFERENCES bookings(id) ON DELETE CASCADE, audit_id INTEGER, codes TEXT NOT NULL, status TEXT NOT NULL, done_at TEXT, done_by INTEGER, result TEXT NOT NULL DEFAULT ''
	)`), mig('002_looked_at', `ALTER TABLE ${R} ADD COLUMN looked_at TEXT`)],
	worksWith: [{ id: 'audits', line: 'one walk with an RFID reader records a whole shelf in an open audit' }],
	provides: {
		/** For an open audit's page: where to record a whole shelf in it at once. Nothing while no such reader is in use. */
		auditLink: (ctx, args) => {
			const audit = Number((args as { audit?: unknown } | null)?.audit);
			return ctx.settings.reader === NO_READER || !Number.isInteger(audit) ? null : { label: 'Read tags', href: `${READ}?way=audit&audit=${audit}` };
		}
	},
	apiRoutes,
	apiSchemas,
	menu: [{ label: 'Tags', href: `/p/${ID}`, group: 'catalog', icon: 'tap', sub: [{ label: 'Read many tags', href: `/p/${ID}/read` }] }],
	scanWay: 'Tap tags',
	pages: {
		'': {
			async load(ctx) {
				const n = await counts(ctx.db);
				const kind = ctx.url.searchParams.get('show') === 'items' || (!ctx.url.searchParams.has('show') && n.kits === n.taggedKits) ? 'item' : 'kit';
				const more = moreOf(ctx.url, kind === 'item' ? n.items - n.taggedItems : n.kits - n.taggedKits, 'more', undefined, ctx.rowsAtATime);
				const left = await untagged(ctx.db, kind, more.shown);
				const may = ctx.can!(MAY);
				return { title: 'Tags', may, counts: n, kind, more, left: left.rows, many: ctx.settings.reader !== NO_READER, admin: ctx.staffRole === 'admin' };
			}
		},
		read: readPage,
		add: {
			async load(ctx) {
				return {
					title: 'Add a tag', may: ctx.can!(MAY), gear: await inHand(ctx, ctx.url.searchParams), many: ctx.settings.reader !== NO_READER,
					one: ctx.url.searchParams.has('item') || ctx.url.searchParams.has('kit'), held: heldTag(ctx.url.searchParams.get('tag'))
				};
			},
			actions: {
				/** One thing read: a label puts its gear in hand, a tag goes on what is in hand. */
				async read(ctx) {
					const had = await inHand(ctx, ctx.form);
					if (!ctx.can!(MAY)) return { ok: false, message: NOT_YOURS, gear: had };
					return { ...(await step(ctx, had, String(ctx.form.get('code') ?? ''), { one: ctx.form.has('one'), held: heldTag(ctx.form.get('held')) || undefined })) };
				},
				/** Which kind a short number is, when the guess was wrong. */
				async kind(ctx) {
					const had = await inHand(ctx, ctx.form);
					if (!ctx.can!(MAY)) return { ok: false, message: NOT_YOURS, gear: had };
					if (!had) return { ok: false, message: 'That isn’t in the catalog any more.', gear: null };
					return { ...(await sayKind(ctx, had, String(ctx.form.get('tag') ?? ''), ctx.form.get('to') === 'rfid' ? 'rfid' : 'nfc')) };
				},
				async off(ctx) {
					const had = await inHand(ctx, ctx.form);
					if (!ctx.can!(MAY)) return { ok: false, message: NOT_YOURS, gear: had };
					if (!had) return { ok: false, message: 'That isn’t in the catalog any more.', gear: null };
					const gone = await ctx.core.removeCode!(ownerOf(had), String(ctx.form.get('tag') ?? ''));
					return { ok: gone, message: gone ? 'Taken off. The tag can go on something else now.' : 'That tag was taken off already.', gear: await gearOf(ctx, had.kind, had.id) };
				}
			}
		}
	},
	hooks: {
		async bookingLinks(ctx, e) {
			if (ctx.settings.reader === NO_READER) return [];
			const to = (way: 'out' | 'in', label: string) => ({ label, href: `${READ}?way=${way}&booking=${e.bookingId}`, beside: way === 'out' ? ('checkout' as const) : ('checkin' as const) });
			const more = (e.status === 'reserved' || e.status === 'out') && [...(await wantedOn(ctx, e.bookingId)).values()].some((w) => w.n > 0 && w.by === 'read');
			// A list that was read and not finished: the way back to it, beside the way to read again.
			const open = e.status === 'reserved' || e.status === 'out' ? await openReads(ctx, { bookingId: e.bookingId, most: 5 }) : [];
			const back = (way: 'out' | 'in') => open.filter((r) => r.way === way).slice(0, 1).map((r) => {
				const n = codesIn(r).length;
				return {
					label: `Open the list of ${n} ${n === 1 ? 'tag' : 'tags'} read at ${timeOnly(r.created_at, ctx.zone)}`,
					href: `${READ}?id=${r.id}`, beside: way === 'out' ? ('checkout' as const) : ('checkin' as const)
				};
			});
			return [...(e.status === 'out' ? [...back('in'), to('in', 'Read tags to check in')] : []), ...(more ? [...back('out'), to('out', 'Read tags to check out')] : [])];
		},
		async waiting(ctx) {
			const n = Number((await ctx.db.get<{ n: number }>(
				`SELECT count(DISTINCT CASE WHEN booking_id IS NULL THEN -id ELSE booking_id * 2 + CASE WHEN way = 'out' THEN 1 ELSE 0 END END) AS n FROM ${R} WHERE status = 'open' AND source = 'api'`
			))!.n);
			return n ? { count: n, label: n === 1 ? 'A list of tags to check' : 'Lists of tags to check', href: `${READ}` } : null;
		},
		async tick(ctx) {
			await sweepReads(ctx);
			await settleWaiting({ ...ctx, staffId: null });
			// A list for a booking that is over has nothing to wait for.
			await ctx.db.run(`UPDATE ${R} SET status = 'done', done_at = ? WHERE status = 'open' AND booking_id IN (SELECT id FROM bookings WHERE status NOT IN ('reserved', 'out'))`, ctx.now.toISOString());
		},
		async recordLinks(ctx, e) {
			const has = (await ctx.core.codesOf!(ownerOf(e))).some((c) => c.kind);
			return [{ label: has ? 'Its tags' : 'Add a tag', href: `/p/${ID}/add?${e.kind}=${e.id}` }];
		},
		/** A reader that reads many hears the next shelf too, and types into whatever box has the cursor. So its tags only ever
		 *  make a list that a person looks at. A tap (NFC) is one tag somebody chose. */
		beforeScan(ctx, e) {
			if (ctx.settings.reader === NO_READER || e.tag !== 'rfid' || (e.way === 'in' && e.found === 'kit')) return null;
			return {
				verdict: 'Nothing has changed yet',
				message: 'That is an RFID tag, and a reader can hear the next shelf too. Look at the list of what was read, then confirm it.',
				list: { label: 'See what was read', href: `${READ}?way=${e.way}${e.bookingId ? `&booking=${e.bookingId}` : ''}` }
			};
		},
		scanLinks(ctx, e) {
			if (e.found === 'kit') return ctx.settings.reader === NO_READER ? [] : [{ label: 'Read this case', href: `${READ}?way=look&kit=${e.id}` }];
			return !e.found && e.tag && e.may(MAY) ? [{ label: 'Put this tag on something', href: `/p/${ID}/add?tag=${encodeURIComponent(`${e.tag}:${e.code}`)}` }] : [];
		}
	}
};
