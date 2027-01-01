// Holds, strikes and no-shows. A hold stops a person booking or taking gear out until a date (or until lifted).
// Strikes come from gear back later than the grace period and from bookings nobody collected; each has a weight, and
// enough of them place a hold by themselves. A booking nobody collected within the grace period is let go (cancelled
// through the core) so its gear is free for others. A hold's note is for administrators only and is never audited.
import type { Block, FieldBlock, HookContext, PartOf, Plugin, PluginDb, RecordPart, StaffContext } from '../../lib/plugin-api.ts';
import { borrowerField, day, intOf, parseDay, toDay, when, keptBy, numberOr as num } from '../kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { dimensions, figures, reports } from './figures.ts';

export const ID = 'holds';
const H = 'p_holds_holds';
const S = 'p_holds_strikes';

const nowIso = (d: Date) => d.toISOString();

/** The hold in force for a person at `now`, if any. */
export async function activeHold(db: PluginDb, borrowerId: number, now: Date) {
	return db.get<{ id: number; until: string | null; auto: number }>(
		`SELECT id, until, auto FROM ${H} WHERE borrower_id = ? AND lifted_at IS NULL AND (until IS NULL OR until > ?) ORDER BY id DESC LIMIT 1`,
		borrowerId, nowIso(now)
	);
}
/** The oldest a strike may be and still count, or null when they count for good. */
const countsFrom = (settings: Record<string, unknown>, now: Date): string | null => {
	const days = num(settings.strikes_last, 0);
	return days > 0 ? new Date(now.getTime() - days * 86400_000).toISOString() : null;
};
/** Somebody's points: strikes that weren't taken back and, with `from`, aren't older than it. */
export async function strikePoints(db: PluginDb, borrowerId: number, from: string | null = null): Promise<number> {
	return Number((await db.get<{ n: number }>(`SELECT coalesce(sum(weight), 0) AS n FROM ${S} WHERE borrower_id = ? AND removed_at IS NULL AND at > ?`, borrowerId, from ?? ''))?.n ?? 0);
}
const pointsNow = (ctx: Pick<HookContext, 'db' | 'settings' | 'now'>, who: number) => strikePoints(ctx.db, who, countsFrom(ctx.settings, ctx.now));
const holdWords = (h: { until: string | null }, zone: string) => (h.until ? `on hold until ${day(h.until, zone)}` : 'on hold until an administrator lifts it');

/** Add a strike once per booking and kind; place a hold when the points reach the setting. Returns true if added. */
export async function addStrike(
	ctx: Pick<HookContext, 'db' | 'core' | 'settings' | 'now' | 'zone'>, borrowerId: number, bookingId: number | null,
	kind: 'late' | 'no_show' | 'manual', weight: number
): Promise<boolean> {
	if (bookingId !== null && (await ctx.db.get(`SELECT 1 AS x FROM ${S} WHERE booking_id = ? AND kind = ?`, bookingId, kind))) return false;
	const r = await ctx.db.run(`INSERT INTO ${S} (borrower_id, booking_id, kind, weight, at) VALUES (?, ?, ?, ?, ?)`, borrowerId, bookingId, kind, weight, nowIso(ctx.now));
	await ctx.core.audit('strike_added', 'borrower', borrowerId, { kind, weight, booking: bookingId ?? 0 });
	const limit = num(ctx.settings.strikes_to_hold, 3), points = await pointsNow(ctx, borrowerId), who = await personOf(ctx.db, borrowerId);
	if (who)
		await ctx.core.autoEmail(`${ID}.strike`, {
			to: who.email, once: `${r.lastInsertRowid}`, bookingId, kind: 'strike', about: { entity: 'borrower', id: borrowerId },
			values: {
				borrower: who.name, what: whatWords(kind, bookingId), total: `${points} strike point${points === 1 ? '' : 's'}`,
				limit: limit > 0 ? `At ${limit}, booking stops${num(ctx.settings.hold_days, 30) ? ` for ${num(ctx.settings.hold_days, 30)} days` : ''}.` : ''
			},
			data: { strike: Number(r.lastInsertRowid), points, weight }
		});
	if (limit > 0 && points >= limit && !(await activeHold(ctx.db, borrowerId, ctx.now))) {
		const days = num(ctx.settings.hold_days, 30);
		const until = days > 0 ? new Date(ctx.now.getTime() + days * 86400_000).toISOString() : null;
		const h = await ctx.db.run(`INSERT INTO ${H} (borrower_id, until, note, auto, created_at) VALUES (?, ?, '', 1, ?)`, borrowerId, until, nowIso(ctx.now));
		await ctx.core.audit('hold_placed', 'borrower', borrowerId, { auto: 1, days });
		await tellHeld(ctx, borrowerId, Number(h.lastInsertRowid), until, 'It was placed after late returns or missed pick-ups.');
	}
	return r.changes > 0;
}

const personOf = (db: PluginDb, id: number) => db.get<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE id = ? AND forgotten_at IS NULL`, id);
/** What a strike was for, inside a sentence. */
const whatWords = (kind: string, bookingId: number | null) =>
	`${kind === 'late' ? 'gear came back late' : kind === 'no_show' ? 'nobody came to pick up' : 'our staff added it'}${bookingId ? ` (booking #${bookingId})` : ''}`;

/** Tells somebody they are on hold: until when, and why where they may know. The staff note is never in it. */
async function tellHeld(ctx: Pick<HookContext, 'db' | 'core' | 'zone'>, borrowerId: number, holdId: number, until: string | null, why: string): Promise<void> {
	const who = await personOf(ctx.db, borrowerId);
	if (who) await ctx.core.autoEmail(`${ID}.held`, {
		to: who.email, once: String(holdId), kind: 'held', about: { entity: 'borrower', id: borrowerId },
		values: { borrower: who.name, until: until ? `until ${day(until, ctx.zone)}` : 'until we lift it', why }, data: { hold: holdId }
	});
}

type Asks = Pick<HookContext, 'core' | 'settings'>;
/** When a booking nobody collects is let go. With Opening hours only time the room was open counts, and it is kept until
 *  closing time unless the settings say otherwise; null when the room doesn't open again. */
export async function letGoAt(ctx: Asks, pickupAt: string): Promise<Date | null> {
	const hours = num(ctx.settings.no_show_hours, 2);
	const r = (await ctx.core.use('hours', 'collectBy', { pickupAt, hours, toClosing: ctx.settings.until_closing !== false })) as { at: string | null } | null | undefined;
	return r ? (r.at ? new Date(r.at) : null) : new Date(new Date(pickupAt).getTime() + hours * 3600_000);
}

/** Takes a strike back, and a hold those points placed by themselves unless the points still reach it. */
async function takeBack(ctx: Pick<HookContext, 'db' | 'core' | 'settings' | 'now'>, strike: { id: number; borrower_id: number }, why: Record<string, string | number | boolean>): Promise<void> {
	await ctx.db.run(`UPDATE ${S} SET removed_at = ? WHERE id = ?`, nowIso(ctx.now), strike.id);
	await ctx.core.audit('strike_removed', 'borrower', strike.borrower_id, why);
	const limit = num(ctx.settings.strikes_to_hold, 3);
	const h = await activeHold(ctx.db, strike.borrower_id, ctx.now);
	const byStrikes = h && Number(h.auto) === 1 && !(await ctx.db.get<{ note: string }>(`SELECT note FROM ${H} WHERE id = ?`, h.id))?.note;
	if (h && byStrikes && (limit === 0 || (await pointsNow(ctx, strike.borrower_id)) < limit)) {
		await ctx.db.run(`UPDATE ${H} SET lifted_at = ? WHERE id = ?`, nowIso(ctx.now), h.id);
		await ctx.core.audit('hold_lifted', 'borrower', strike.borrower_id, { auto: 1 });
	}
}

/** The answer to somebody who asked about a strike, on its row and in an email. */
async function answered(
	ctx: Pick<HookContext, 'db' | 'core' | 'now'>, x: { id: number; borrower_id: number; booking_id: number | null; kind: string },
	answer: 'taken' | 'kept', staffId: number | null
): Promise<void> {
	await ctx.db.run(`UPDATE ${S} SET answer = ?, answered_at = ?, answered_by = ? WHERE id = ?`, answer, nowIso(ctx.now), staffId, x.id);
	const who = await personOf(ctx.db, x.borrower_id);
	if (who) await ctx.core.autoEmail(`${ID}.answered`, {
		to: who.email, once: String(x.id), bookingId: x.booking_id, kind: 'strike_answered', about: { entity: 'borrower', id: x.borrower_id },
		values: { borrower: who.name, what: whatWords(x.kind, x.booking_id), answer: answer === 'taken' ? 'We looked at it again and took it back.' : 'We looked at it again, and it stays.' },
		data: { strike: x.id, answer }
	});
}

/** Reserved, with gear on it, none of which ever went out. */
const NEVER_OUT = `b.status = 'reserved' AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id) AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id)
		 AND NOT EXISTS (SELECT 1 FROM bulk_moves bm WHERE bm.booking_id = b.id)`;

/** Let go of bookings nobody collected, and strike late returns. What the tick runs. */
export async function sweep(ctx: Pick<HookContext, 'db' | 'core' | 'settings' | 'now' | 'zone'>): Promise<{ released: number; late: number }> {
	const now = ctx.now.getTime();
	const grace = num(ctx.settings.no_show_hours, 2) * 3600_000;
	let released = 0, late = 0;
	// Uncollected: still reserved, nothing out, and past the time they could still come (open time only, so a booking whose
	// pick-up fell in a break waits for the room to open). Within a week of that: no burst on install.
	for (const b of await ctx.db.all<{ id: number; borrower_id: number; pickup_at: string; name: string; email: string }>(
		`SELECT b.id, b.borrower_id, b.pickup_at, br.name, br.email FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.pickup_at <= ? AND b.pickup_at > ? AND ${NEVER_OUT}`,
		new Date(now - grace).toISOString(), new Date(now - 67 * 86400_000).toISOString()
	)) {
		const by = await letGoAt(ctx, b.pickup_at);
		if (!by || by.getTime() > now || by.getTime() <= now - 7 * 86400_000) continue;
		if (!(await ctx.core.cancelBooking(b.id, { told: true })).ok) continue;
		released++;
		await ctx.core.audit('booking_released_no_show', 'booking', b.id, {});
		const w = num(ctx.settings.no_show_weight, 1);
		if (w > 0) await addStrike(ctx, b.borrower_id, b.id, 'no_show', w);
		await ctx.core.autoEmail(`${ID}.let_go`, {
			to: b.email, once: `${b.id}/${b.pickup_at}`, bookingId: b.id, kind: 'let_go',
			values: { borrower: b.name, booking: String(b.id), pickup: when(b.pickup_at, ctx.zone) }
		});
	}
	// Late: something still out past the return time plus grace, or something that came back after it. Gear dropped off
	// and not scanned yet came back when it was dropped off.
	const lateGrace = num(ctx.settings.late_minutes, 60) * 60_000;
	const w = num(ctx.settings.late_weight, 1);
	if (w > 0) {
		const rows = await ctx.db.all<{ id: number; borrower_id: number; return_at: string; in_at: string | null }>(
			`SELECT b.id, b.borrower_id, b.return_at, coalesce(a.in_at, CASE WHEN b.dropped_at >= a.out_at THEN b.dropped_at END) AS in_at FROM bookings b JOIN assignments a ON a.booking_id = b.id WHERE b.return_at > ? AND b.return_at <= ?`,
			new Date(now - 30 * 86400_000).toISOString(), new Date(now - lateGrace).toISOString()
		);
		// Counted stock (opencinecheck.com/docs/catalog/counted-stock): still out is late as an item is; otherwise the last count back is when it came back.
		const counted = await ctx.db.all<{ id: number; borrower_id: number; return_at: string; dropped_at: string | null; open: number; last: string | null }>(
			`SELECT b.id, b.borrower_id, b.return_at, b.dropped_at, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) AS open, max(CASE WHEN bm.kind <> 'out' THEN bm.at END) AS last
			 FROM bookings b JOIN bulk_moves bm ON bm.booking_id = b.id WHERE b.return_at > ? AND b.return_at <= ? GROUP BY b.id, b.borrower_id, b.return_at, b.dropped_at`,
			new Date(now - 30 * 86400_000).toISOString(), new Date(now - lateGrace).toISOString()
		);
		for (const c of counted) rows.push({ id: c.id, borrower_id: c.borrower_id, return_at: c.return_at, in_at: Number(c.open) > 0 ? c.dropped_at : c.last });
		const lateOnes = new Map<number, number>();
		for (const r of rows) {
			const due = new Date(r.return_at).getTime() + lateGrace;
			if (r.in_at === null ? now > due : new Date(r.in_at).getTime() > due) lateOnes.set(r.id, r.borrower_id);
		}
		// A return recorded at its real earlier time (src/lib/earlier.ts) that wasn't late after all: its strike goes, and
		// so does a hold those points placed by themselves, unless the points still reach it.
		for (const b of await ctx.db.all<{ id: number; booking_id: number; borrower_id: number }>(
			`SELECT st.id, st.booking_id, st.borrower_id FROM ${S} st WHERE st.kind = 'late' AND st.removed_at IS NULL AND st.booking_id IS NOT NULL
			 AND (EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = st.booking_id AND a.in_recorded_at IS NOT NULL) OR EXISTS (SELECT 1 FROM bulk_moves bm WHERE bm.booking_id = st.booking_id AND bm.recorded_at IS NOT NULL))`
		)) {
			if (lateOnes.has(b.booking_id) || !rows.some((r) => r.id === b.booking_id)) continue;
			await takeBack(ctx, b, { booking: b.booking_id, came_back_on_time: true });
		}
		for (const [id, who] of lateOnes) if (await addStrike(ctx, who, id, 'late', w)) late++;
	}
	return { released, late };
}

const mig = (d: 'sqlite' | 'postgres') => {
	const id = d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY';
	return `CREATE TABLE ${H} (
	${id},
	borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
	until TEXT,
	note TEXT NOT NULL DEFAULT '',
	auto INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	created_by INTEGER,
	lifted_at TEXT,
	lifted_by INTEGER
);
CREATE INDEX ${H}_who ON ${H}(borrower_id);
CREATE TABLE ${S} (
	${id},
	borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
	booking_id INTEGER REFERENCES bookings(id),
	kind TEXT NOT NULL CHECK (kind IN ('late', 'no_show', 'manual')),
	weight INTEGER NOT NULL,
	at TEXT NOT NULL,
	removed_at TEXT
);
CREATE INDEX ${S}_who ON ${S}(borrower_id);
CREATE UNIQUE INDEX ${S}_once ON ${S}(booking_id, kind) WHERE booking_id IS NOT NULL;`;
};

/** Asked about, and waiting for an answer. */
const ASKED = `asked_at IS NOT NULL AND answer IS NULL AND removed_at IS NULL`;
/** What people ask about a strike, and the answer. One question for each strike. */
const askMig = `ALTER TABLE ${S} ADD COLUMN asked_at TEXT;
ALTER TABLE ${S} ADD COLUMN asked_why TEXT;
ALTER TABLE ${S} ADD COLUMN answer TEXT CHECK (answer IN ('taken', 'kept'));
ALTER TABLE ${S} ADD COLUMN answered_at TEXT;
ALTER TABLE ${S} ADD COLUMN answered_by INTEGER;`;

const KIND_WORDS: Record<string, string> = { late: 'Late return', no_show: 'Not collected', manual: 'Added by staff' };
const strikeCell = (x: { booking_id: number | null; kind: string }) => (x.booking_id ? { text: `${KIND_WORDS[x.kind]} (#${x.booking_id})`, href: `/bookings/${x.booking_id}` } : KIND_WORDS[x.kind]);
const UNSTRIKE = 'Remove this strike? A hold that strikes placed by themselves goes too, once the points are under the limit.';
const HOLD_BOXES: FieldBlock[] = [
	{ name: 'until', label: 'Until', type: 'date', hint: 'Leave empty to hold until you lift it.' },
	{ name: 'note', label: 'Why (administrators only)', type: 'textarea', hint: 'Never shown to other staff or written to the audit log.' }
];
const POINTS: FieldBlock = { name: 'weight', label: 'Points', type: 'number', value: 1, min: 1, max: 10, required: true };
/** How many strikes stand on a person's own page. The rest are one link away. */
const ON_PAGE = 10;

/** On a person's own page: why they are held and the press that lifts it, their strikes, and a hold or a strike by hand. That they
 *  are held, and how many points they have, stands at the top of the page already (`borrowerNotices`). */
async function personPart(ctx: StaffContext, e: PartOf): Promise<RecordPart | null> {
	if (e.kind !== 'borrower') return null;
	const admin = ctx.staffRole === 'admin', now = await activeHold(ctx.db, e.id, ctx.now), from = countsFrom(ctx.settings, ctx.now);
	const h = now && (await ctx.db.get<{ note: string; created_at: string }>(`SELECT note, created_at FROM ${H} WHERE id = ?`, now.id));
	const rows = await ctx.db.all<{ id: number; booking_id: number | null; kind: string; weight: number; at: string; asked_at: string | null; asked_why: string | null; answer: string | null }>(
		`SELECT id, booking_id, kind, weight, at, asked_at, asked_why, answer FROM ${S} WHERE borrower_id = ? AND removed_at IS NULL ORDER BY at DESC, id DESC LIMIT ?`, e.id, ON_PAGE + 1
	);
	if (!h && !rows.length && !admin) return null;
	const me: FieldBlock = { name: 'borrower', label: '', type: 'hidden', value: e.id }, blocks: Block[] = [];
	if (h) {
		const why = admin && h.note ? h.note : Number(now.auto) ? '' : 'Placed by staff';
		blocks.push({ type: 'facts', items: [{ label: 'On hold since', value: when(h.created_at, ctx.zone) }, ...(why ? [{ label: 'Why', value: why }] : [])] });
		if (admin) blocks.push({ type: 'form', action: 'lift', submit: 'Lift the hold', fields: [{ name: 'id', label: '', type: 'hidden', value: now.id }] });
	}
	if (rows.length)
		blocks.push({
			type: 'table', caption: 'Strikes', columns: ['What', 'Points', 'When'],
			rows: rows.slice(0, ON_PAGE).map((x) => {
				const asked = !!x.asked_at && !x.answer, cell = strikeCell(x);
				return {
					cells: [
						asked ? { ...(typeof cell === 'string' ? { text: cell } : cell), note: `They asked about it: ${x.asked_why ?? ''}` } : cell,
						from && x.at <= from ? `${x.weight}, no longer counts` : x.weight, when(x.at, ctx.zone)
					],
					actions: !admin ? undefined : asked
						? [{ label: 'Take it back', action: 'unstrike', values: { id: x.id } }, { label: 'Keep it', action: 'keep', values: { id: x.id } }]
						: [{ label: 'Remove', action: 'unstrike', values: { id: x.id }, confirm: UNSTRIKE }]
				};
			})
		});
	if (admin) {
		if (!h) blocks.push({ type: 'fold', title: 'Put on hold', blocks: [{ type: 'form', action: 'hold', submit: 'Put on hold', fields: [me, ...HOLD_BOXES] }] });
		blocks.push({ type: 'fold', title: 'Add a strike', blocks: [{ type: 'form', action: 'strike', submit: 'Add the strike', fields: [me, POINTS] }] });
	}
	return {
		title: 'Holds and strikes', blocks,
		link: rows.length > ON_PAGE ? { label: 'All their strikes', href: `/p/${ID}?borrower=${e.id}` } : { label: 'Everyone on hold', href: `/p/${ID}` }
	};
}

export const holds: Plugin = withPageApi({
	id: ID,
	name: 'Holds, strikes and no-shows',
	description: 'Put someone on hold so they can’t book or take gear out. Late returns and bookings nobody collected add strikes; enough strikes place a hold. Uncollected bookings are let go so the gear is free.',
	version: 1,
	category: 'People',
	bestFor: ['education', 'rental'],
	worksWith: [{ id: 'semesters', line: 'anyone with gear still out after a term is held until it is back' }, { id: 'portal', line: 'a held borrower sees until when, and why, when they sign in' }],
	icon: 'alert',
	adds: [
		'Holds that refuse booking and checkout, with an end date or until lifted',
		'Strikes for late returns and no-shows, with weights; a hold after N points',
		'Uncollected bookings let go after a grace period, counted in opening hours, and put back in one press'
	],
	migrations: [{ name: '001_holds', sql: mig('sqlite'), postgres: mig('postgres') }, { name: '002_asked', sql: askMig }],
	settings: [
		{ key: 'no_show_hours', label: 'Let go of an uncollected booking this many hours after pick-up', type: 'number', default: 2, min: 1, max: 72 },
		{ key: 'until_closing', label: 'Keep it until closing time that day', type: 'boolean', default: true, hint: 'With the Opening hours plugin. Time the room was closed never counts.' },
		{ key: 'no_show_weight', label: 'Strike weight for a booking nobody collected (0: no strike)', type: 'number', default: 1, min: 0, max: 10 },
		{ key: 'late_minutes', label: 'Grace period before a return counts as late (minutes)', type: 'number', default: 60, min: 0, max: 1440 },
		{ key: 'late_weight', label: 'Strike weight for a late return (0: no strike)', type: 'number', default: 1, min: 0, max: 10 },
		{ key: 'strikes_to_hold', label: 'Points that place a hold (0: never)', type: 'number', default: 3, min: 0, max: 50 },
		{ key: 'hold_days', label: 'Days that hold lasts (0: until lifted)', type: 'number', default: 30, min: 0, max: 365 },
		{
			key: 'strikes_last', label: 'Days a strike counts (0: for good)', type: 'number', default: 0, min: 0, max: 3650,
			hint: 'After that it stays on the list and adds no points. A hold already placed runs its own time.'
		},
		{
			key: 'show_strikes', label: 'Show people their strikes', type: 'boolean', default: false,
			hint: 'In their account, with the Customer portal. They can ask about each one once, and you take it back or keep it.'
		}
	],
	autoEmails: [{
		key: 'strike', label: 'A strike', when: 'Somebody gets a strike', to: 'The borrower', on: false,
		subject: 'A strike on your account', body: 'Hi {{borrower}},\n\nYou got a strike: {{what}}. You have {{total}} now. {{limit}}\n\nIf that isn’t right, reply to this email.',
		placeholders: [
			{ key: 'borrower', label: 'their name' }, { key: 'what', label: 'what it was for' }, { key: 'total', label: 'their points now' },
			{ key: 'limit', label: 'what happens at the limit' }
		]
	}, {
		key: 'held', label: 'On hold', when: 'Somebody is put on hold, by staff or by their strikes', to: 'The borrower', on: false,
		subject: 'Your account is on hold', body: 'Hi {{borrower}},\n\nYour account is on hold {{until}}, so nothing can be booked or picked up. {{why}}\n\nWhat you have out now is due back as before. To ask about it, reply to this email.',
		placeholders: [{ key: 'borrower', label: 'their name' }, { key: 'until', label: 'until when' }, { key: 'why', label: 'why, when strikes placed it' }]
	}, {
		key: 'answered', label: 'Answer about a strike', when: 'You take back or keep a strike somebody asked about', to: 'The borrower', on: false,
		subject: 'About your strike', body: 'Hi {{borrower}},\n\nYou asked about a strike: {{what}}. {{answer}}',
		placeholders: [{ key: 'borrower', label: 'their name' }, { key: 'what', label: 'what it was for' }, { key: 'answer', label: 'the answer' }]
	}, {
		key: 'let_go', label: 'Not collected', when: 'A booking nobody collected is let go', to: 'The borrower', on: false,
		subject: 'Booking #{{booking}} wasn’t picked up', body: 'Hi {{borrower}},\n\nYour booking #{{booking}} was to be picked up {{pickup}}. Nobody came for it, so it is cancelled and the gear is free for others.\n\nIf you still need it, reply to this email.',
		placeholders: [{ key: 'borrower', label: 'their name' }, { key: 'booking', label: 'its number' }, { key: 'pickup', label: 'the pick-up time' }]
	}],
	menu: [{ label: 'Holds and strikes', href: `/p/${ID}`, group: 'people', icon: 'alert' }],
	events: [
		{ type: 'strike_kept', label: 'Somebody asked about a strike, and it stays (Holds, strikes and no-shows plugin)', actions: ['strike_kept'], about: 'borrower' },
		{ type: 'hold_placed', label: 'Someone is put on hold (Holds plugin)', actions: ['hold_placed'], about: 'borrower' },
		{ type: 'strike_added', label: 'A strike is added (Holds plugin)', actions: ['strike_added'], about: 'borrower' },
		{ type: 'hold_lifted', label: 'A hold is lifted (Holds, strikes and no-shows plugin)', actions: ['hold_lifted'], about: 'borrower' },
		{ type: 'strike_removed', label: 'A strike is taken off (Holds, strikes and no-shows plugin)', actions: ['strike_removed'], about: 'borrower' },
		{ type: 'strike_asked_about', label: 'Somebody asks about a strike (Holds, strikes and no-shows plugin)', actions: ['strike_asked_about'], about: 'borrower' },
		{ type: 'no_show', label: 'A booking nobody picked up is released (Holds, strikes and no-shows plugin)', actions: ['booking_released_no_show'], about: 'booking' }
	],
	// Other plugins ask: Semesters holds someone still out after a term. Places no second hold over one in force.
	provides: {
		/** The hold in force for a person, in words a customer can read: until when, and why if it came from strikes.
		 *  The staff note stays with staff. */
		holdOf: async (ctx, args) => {
			const who = Number((args as { borrowerId?: unknown })?.borrowerId);
			if (!Number.isInteger(who) || who < 1) return null;
			const h = await activeHold(ctx.db, who, ctx.now);
			if (!h) return null;
			return { until: h.until ? day(h.until, ctx.zone) : null, why: h.auto ? 'It was placed after late returns or missed pick-ups.' : null };
		},
		/** Somebody's strikes, in words they may read. Null when they aren't shown them. */
		strikesOf: async (ctx, args) => {
			const who = Number((args as { borrowerId?: unknown })?.borrowerId);
			if (ctx.settings.show_strikes !== true || !Number.isInteger(who) || who < 1) return null;
			const from = countsFrom(ctx.settings, ctx.now), last = num(ctx.settings.strikes_last, 0);
			const rows = await ctx.db.all<{ id: number; booking_id: number | null; kind: string; weight: number; at: string; asked_at: string | null; answer: string | null }>(
				`SELECT id, booking_id, kind, weight, at, asked_at, answer FROM ${S} WHERE borrower_id = ? AND removed_at IS NULL AND at > ? ORDER BY at DESC, id DESC LIMIT 25`, who, from ?? ''
			);
			return {
				limit: num(ctx.settings.strikes_to_hold, 3), points: await strikePoints(ctx.db, who, from),
				strikes: rows.map((r) =>
					({
						id: Number(r.id), what: KIND_WORDS[r.kind], booking: r.booking_id === null ? null : Number(r.booking_id),
						when: day(r.at, ctx.zone), points: Number(r.weight),
						until: last ? day(new Date(new Date(r.at).getTime() + last * 86400_000), ctx.zone) : null,
						asked: r.answer === 'kept' ? 'kept' : r.asked_at ? 'waiting' : null
					}))
			};
		},
		/** Somebody asks to have a strike looked at again: once for each, with a reason. */
		askAbout: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { borrowerId?: unknown; strike?: unknown; why?: unknown };
			const why = String(a.why ?? '').replace(/\s+/g, ' ').trim();
			if (ctx.settings.show_strikes !== true) return { ok: false, message: 'Please ask us about it: it can’t be done here right now.' };
			const x = await ctx.db.get<{ id: number; asked_at: string | null }>(
				`SELECT id, asked_at FROM ${S} WHERE id = ? AND borrower_id = ? AND removed_at IS NULL`, Number(a.strike) || 0,
				Number(a.borrowerId) || 0
			);
			if (!x) return { ok: false, message: 'That strike isn’t on your account any more.' };
			if (x.asked_at) return { ok: false, message: 'You have asked about this one already.' };
			if (why.length < 3) return { ok: false, field: 'why', message: 'Say what happened, so we can look at it.' };
			if (why.length > 500) return { ok: false, field: 'why', message: 'Keep it under 500 characters.' };
			await ctx.db.run(`UPDATE ${S} SET asked_at = ?, asked_why = ? WHERE id = ? AND asked_at IS NULL`, nowIso(ctx.now), why, x.id);
			await ctx.core.audit('strike_asked_about', 'borrower', Number(a.borrowerId), { strike: Number(x.id) });
			return { ok: true, message: 'Thank you. We will look at it and answer here. Until then it stays.' };
		},
		place: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { borrowerId?: unknown; note?: unknown; days?: unknown };
			const who = Number(a.borrowerId);
			if (!Number.isInteger(who) || who < 1) return { placed: false };
			const now = ctx.now;
			if (await activeHold(ctx.db, who, now)) return { placed: false };
			const days = Number(a.days);
			const until = Number.isInteger(days) && days > 0 ? new Date(now.getTime() + days * 86400_000).toISOString() : null;
			const h = await ctx.db.run(`INSERT INTO ${H} (borrower_id, until, note, auto, created_at) VALUES (?, ?, ?, 1, ?)`, who, until, String(a.note ?? '').slice(0, 200), now.toISOString());
			await ctx.core.audit('hold_placed', 'borrower', who, { auto: 1, days: Number.isInteger(days) ? days : 0 });
			await tellHeld(ctx, who, Number(h.lastInsertRowid), until, '');
			return { placed: true };
		}
	},
	dimensions, figures, reports,
	hooks: {
		recordParts: personPart,
		keepsPerson: (ctx, e) =>
			keptBy(
				ctx.db, e.borrowerIds,
				(q) => `SELECT borrower_id FROM ${H} WHERE borrower_id IN (${q}) AND lifted_at IS NULL AND (until IS NULL OR until > ?)`,
				'a hold on their borrowing', ctx.now.toISOString()
			),
		async forgetPerson(ctx, e) {
			await ctx.db.run(`UPDATE ${H} SET note = '' WHERE borrower_id = ?`, e.borrowerId);
			await ctx.db.run(`UPDATE ${S} SET asked_why = NULL WHERE borrower_id = ?`, e.borrowerId);
		},
		async waiting(ctx) {
			if (ctx.staffRole !== 'admin') return null;
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${S} WHERE ${ASKED}`))?.n ?? 0);
			return n ? { count: n, label: n === 1 ? 'A strike somebody asked about' : 'Strikes people asked about', href: `/p/${ID}` } : null;
		},
		async beforeBooking(ctx, e) {
			const h = await activeHold(ctx.db, e.borrowerId, ctx.now);
			// Put back after nobody came: a hold only that strike placed goes with it (afterReopen), so it doesn't stand in the way.
			if (h && e.reopens && Number(h.auto) === 1) {
				const x = await ctx.db.get<{ weight: number }>(`SELECT weight FROM ${S} WHERE booking_id = ? AND kind = 'no_show' AND removed_at IS NULL`, e.reopens);
				if (x
					&& (await pointsNow(ctx, e.borrowerId)) - Number(x.weight) < num(ctx.settings.strikes_to_hold, 3)
					&& !(await ctx.db.get<{ note: string }>(`SELECT note FROM ${H} WHERE id = ?`, h.id))?.note) return { ok: true };
			}
			return h ? { ok: false, reason: `They are ${holdWords(h, ctx.zone)}, so they can’t book. An administrator can lift it on their page.` } : { ok: true };
		},
		async beforeCheckout(ctx, e) {
			const b = await ctx.core.booking(e.bookingId);
			const h = b ? await activeHold(ctx.db, b.borrower_id, ctx.now) : undefined;
			return h
				? { ok: false, reason: `${b!.borrower} is ${holdWords(h, ctx.zone)}, so nothing can go out to them.`, action: { label: 'Open their page', href: `/borrowers/${b!.borrower_id}` } }
				: { ok: true };
		},
		async borrowerNotices(ctx, e) {
			const h = await activeHold(ctx.db, e.borrowerId, ctx.now);
			const pts = await pointsNow(ctx, e.borrowerId);
			const out = [];
			if (h) out.push({
				tone: 'error' as const, title: `On hold${h.until ? ` until ${day(h.until, ctx.zone)}` : ''}`,
				text: h.auto ? 'Placed after too many strikes.' : undefined
			});
			if (pts) out.push({
				tone: 'warn' as const, title: `${pts} strike point${pts === 1 ? '' : 's'}`,
				text: num(ctx.settings.strikes_to_hold, 3) ? `A hold at ${num(ctx.settings.strikes_to_hold, 3)}.` : undefined
			});
			return out;
		},
		async bookingSteps(ctx, e) {
			const h = await activeHold(ctx.db, e.borrowerId, ctx.now);
			return [h
				? {
					done: false,
					label: h.until ? `Your account is on hold until ${day(h.until, ctx.zone)}` : 'Your account is on hold until we lift it',
					text: `${Number(h.auto) === 1 ? 'It was placed after late returns or missed pick-ups. ' : ''}What you have out now isn’t affected. To ask about it, reply to any email from us.`
				}
				: { done: true, label: 'Your account isn’t on hold' }];
		},
		async bookingNotices(ctx, e) {
			if (e.status === 'cancelled') {
				const last = await ctx.db.get<{ action: string }>(
					`SELECT action FROM audit_log WHERE entity = 'booking' AND entity_id = ? AND action IN ('booking_released_no_show', 'booking_reopened') ORDER BY id DESC LIMIT 1`,
					e.bookingId
				);
				return last?.action === 'booking_released_no_show'
					? [{ tone: 'info' as const, title: 'Nobody collected it', text: 'It was let go so the gear is free for others. Put it back on this page if they came after all: the strike goes too.' }]
					: [];
			}
			const b = e.status === 'reserved'
				? await ctx.db.get<{ pickup_at: string }>(`SELECT b.pickup_at FROM bookings b WHERE b.id = ? AND b.pickup_at < ? AND ${NEVER_OUT}`, e.bookingId, nowIso(ctx.now))
				: undefined;
			const by = b && (await letGoAt(ctx, b.pickup_at));
			return by && by > ctx.now ? [{ tone: 'warn' as const, title: 'Not picked up yet', text: `It is let go ${when(by, ctx.zone)} if nobody comes.` }] : [];
		},
		// Put back: they came after all, so the strike for not coming goes.
		async afterReopen(ctx, e) {
			const x = await ctx.db.get<{ id: number; borrower_id: number }>(`SELECT id, borrower_id FROM ${S} WHERE booking_id = ? AND kind = 'no_show' AND removed_at IS NULL`, e.bookingId);
			if (x) await takeBack(ctx, x, { booking: e.bookingId, put_back: true });
		},
		async tick(ctx) {
			await sweep(ctx);
		}
	},
	pages: {
		'': {
			adminActions: ['hold', 'lift', 'strike', 'unstrike', 'keep'],
			async load(ctx) {
				const admin = ctx.staffRole === 'admin';
				const who = intOf(ctx.url.searchParams, 'borrower');
				const filt = who ? ' AND x.borrower_id = ?' : '';
				const args = who ? [who] : [];
				const holdsNow = await ctx.db.all<{ id: number; borrower_id: number; name: string; until: string | null; note: string; auto: number; created_at: string }>(
					`SELECT x.id, x.borrower_id, br.name, x.until, x.note, x.auto, x.created_at FROM ${H} x JOIN borrowers br ON br.id = x.borrower_id WHERE x.lifted_at IS NULL AND (x.until IS NULL OR x.until > ?)${filt} ORDER BY x.id DESC`,
					ctx.now.toISOString(), ...args
				);
				const strikes = await ctx.db.all<{
					id: number; borrower_id: number; name: string; booking_id: number | null; kind: string; weight: number; at: string;
					asked_at: string | null; asked_why: string | null; answer: string | null
				}>(
					`SELECT x.id, x.borrower_id, br.name, x.booking_id, x.kind, x.weight, x.at, x.asked_at, x.asked_why, x.answer FROM ${S} x JOIN borrowers br ON br.id = x.borrower_id WHERE x.removed_at IS NULL${filt} ORDER BY x.at DESC LIMIT 200`,
					...args
				);
				const blocks: Block[] = [];
				if (who) blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Everyone', href: `/p/${ID}` }, { label: 'Their page', href: `/borrowers/${who}` }] });
				const from = countsFrom(ctx.settings, ctx.now);
				const asked = strikes.filter((x) => x.asked_at && !x.answer);
				if (asked.length)
					blocks.push({
						type: 'table', caption: 'Asked about', columns: ['Who', 'What', 'They say'],
						rows: asked.map((x) => ({
							cells: [{ text: x.name, href: `/borrowers/${x.borrower_id}` }, strikeCell(x), x.asked_why ?? ''],
							actions: admin ? [{ label: 'Take it back', action: 'unstrike', values: { id: x.id } }, { label: 'Keep it', action: 'keep', values: { id: x.id } }] : undefined
						}))
					});
				blocks.push({
					type: 'table', caption: 'On hold now', columns: ['Who', 'Until', 'Why'], empty: 'Nobody is on hold.',
					rows: holdsNow.map((h) => ({
						cells: [
							{ text: h.name, href: `/borrowers/${h.borrower_id}` }, h.until ? day(h.until, ctx.zone) : 'Until lifted',
							h.auto ? 'Too many strikes' : admin ? h.note || 'Placed by staff' : 'Placed by staff'
						],
						actions: admin ? [{ label: 'Lift the hold', action: 'lift', values: { id: h.id }, confirm: `Lift ${h.name}’s hold? They can book again at once.` }] : undefined
					}))
				});
				blocks.push({
					type: 'table', caption: 'Strikes', columns: ['Who', 'What', 'Points', 'When'], empty: 'No strikes.',
					rows: strikes.map((x) => ({
						cells: [{ text: x.name, href: `/borrowers/${x.borrower_id}` }, strikeCell(x), from && x.at <= from ? `${x.weight}, no longer counts` : x.weight, when(x.at, ctx.zone)],
						actions: admin
							? [{ label: 'Remove', action: 'unstrike', values: { id: x.id }, confirm: UNSTRIKE }]
							: undefined
					}))
				});
				if (admin) {
					blocks.push({
						type: 'fold', id: 'add-hold', title: 'Put someone on hold',
						blocks: [{
							type: 'form', action: 'hold', submit: 'Put on hold',
							fields: [await borrowerField(ctx.core, ctx.terms, { value: who ?? undefined }), ...HOLD_BOXES]
						}]
					});
					blocks.push({
						type: 'fold', id: 'add-strike', title: 'Add a strike by hand',
						blocks: [{
							type: 'form', action: 'strike', submit: 'Add the strike',
							fields: [await borrowerField(ctx.core, ctx.terms, { value: who ?? undefined }), POINTS]
						}]
					});
				}
				return {
					title: 'Holds and strikes',
					intro: `Someone on hold can’t book or take gear out. ${num(ctx.settings.strikes_to_hold, 3) ? `${num(ctx.settings.strikes_to_hold, 3)} strike points place a hold by themselves.` : 'Strikes never place a hold by themselves.'}`,
					blocks
				};
			},
			actions: {
				async hold(ctx) {
					const who = intOf(ctx.form, 'borrower');
					if (!who) return { ok: false, message: 'Choose who.', errors: { borrower: 'Choose who.' } };
					const untilText = String(ctx.form.get('until') ?? '');
					const until = untilText ? parseDay(untilText, ctx.zone) : null;
					if (untilText && (!until || untilText <= toDay(ctx.now, ctx.zone))) return {
						ok: false, message: 'Choose a day after today, or leave it empty.', errors: { until: 'A day after today, or empty.' }
					};
					if (await activeHold(ctx.db, who, ctx.now)) return { ok: false, message: 'They are already on hold.' };
					const h = await ctx.db.run(
						`INSERT INTO ${H} (borrower_id, until, note, auto, created_at, created_by) VALUES (?, ?, ?, 0, ?, ?)`, who,
						until?.toISOString() ?? null, String(ctx.form.get('note') ?? '').trim().slice(0, 1000), ctx.now.toISOString(), ctx.staffId
					);
					await ctx.core.audit('hold_placed', 'borrower', who, { auto: 0 });
					await tellHeld(ctx, who, Number(h.lastInsertRowid), until?.toISOString() ?? null, '');
					return { ok: true, message: 'On hold. They can’t book or take gear out until it ends.' };
				},
				async lift(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const h = await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM ${H} WHERE id = ?`, id);
					const r = await ctx.db.run(`UPDATE ${H} SET lifted_at = ?, lifted_by = ? WHERE id = ? AND lifted_at IS NULL`, ctx.now.toISOString(), ctx.staffId, id);
					if (r.changes) await ctx.core.audit('hold_lifted', 'borrower', h!.borrower_id, {});
					return { ok: r.changes > 0, message: r.changes ? 'Lifted.' : 'That hold was already lifted.' };
				},
				async strike(ctx) {
					const who = intOf(ctx.form, 'borrower');
					const w = intOf(ctx.form, 'weight') ?? 0;
					if (!who) return { ok: false, message: 'Choose who.', errors: { borrower: 'Choose who.' } };
					if (w < 1 || w > 10) return { ok: false, message: 'Points from 1 to 10.', errors: { weight: 'From 1 to 10.' } };
					await addStrike(ctx, who, null, 'manual', w);
					return { ok: true, message: 'Strike added.' };
				},
				async unstrike(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const x = await ctx.db.get<{
						id: number; borrower_id: number; booking_id: number | null; kind: string; asked_at: string | null; answer: string | null
					}>(`SELECT id, borrower_id, booking_id, kind, asked_at, answer FROM ${S} WHERE id = ? AND removed_at IS NULL`, id);
					if (!x) return { ok: false, message: 'That strike was already removed.' };
					const held = await activeHold(ctx.db, x.borrower_id, ctx.now);
					await takeBack(ctx, x, {});
					if (x.asked_at) await answered(ctx, x, 'taken', ctx.staffId);
					return { ok: true, message: `Removed.${held && !(await activeHold(ctx.db, x.borrower_id, ctx.now)) ? ' The hold it led to is lifted.' : ''}` };
				},
				async keep(ctx) {
					const x = await ctx.db.get<{ id: number; borrower_id: number; booking_id: number | null; kind: string }>(
						`SELECT id, borrower_id, booking_id, kind FROM ${S} WHERE id = ? AND ${ASKED}`, intOf(ctx.form, 'id') ?? 0
					);
					if (!x) return { ok: false, message: 'That one is answered already.' };
					await answered(ctx, x, 'kept', ctx.staffId);
					await ctx.core.audit('strike_kept', 'borrower', x.borrower_id, { strike: Number(x.id) });
					return { ok: true, message: 'Kept. Their account says so.' };
				}
			}
		}
	}
}, pageApi);
