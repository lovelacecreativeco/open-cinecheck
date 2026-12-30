// Asking for more time (Customer portal, off until its setting is on). A signed-in customer asks to keep a rental longer.
// If somebody else has the gear by then they are told at once, with the latest day that does work. Otherwise it waits for
// staff: on Home, on the booking's page, and on /p/portal/more-time, where one press gives the time or says no. Nothing
// about the booking changes until staff say yes, and then the return is changed by the core's own rules.
import type { ApiCall, ApiRoute, ApiScope, AutoEmail, Block, HookContext, PageContext, PluginDb, PluginNotice, PublicContext } from '../../lib/plugin-api.ts';
import { fault, fields, isoTime, listOf, notFound, nullable, ok, S, shape, textField } from '../../lib/api-kit.ts';
import { intOf, kept, lw, notice, parseWall, refuse, str, toWall, when } from '../kit.ts';

const ID = 'portal', A = 'p_portal_asks', USE = `${ID}.use`, MAY = 'bookings';
/** Times one rental may be asked about in an hour, refused ones too: each is a real look at what is free. */
export const ASKS_AN_HOUR = 8;
/** How many days back from the day asked for the latest that works is looked for. */
const LOOK_BACK = 14, DAY = 86_400_000;

export const askMigration = `
CREATE TABLE ${A} (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  was_return TEXT NOT NULL, wanted_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', rule TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'given', 'refused', 'withdrawn', 'gone')),
  answer TEXT NOT NULL DEFAULT '', until_at TEXT, decided_by INTEGER REFERENCES staff(id) ON DELETE SET NULL, decided_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX ${A}_booking ON ${A}(booking_id, state);
CREATE INDEX ${A}_state ON ${A}(state);`;

type State = 'open' | 'given' | 'refused' | 'withdrawn' | 'gone';
export interface Ask {
	id: number; booking_id: number; was_return: string; wanted_at: string; note: string; rule: string; state: State; answer: string; until_at: string | null; decided_at: string | null; created_at: string;
	borrower_id: number; name: string; email: string; return_at: string; status: string;
}
const SELECT = `SELECT a.*, b.borrower_id, b.return_at, b.status, br.name, br.email FROM ${A} a JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id`;
/** One ask, with whose rental it is and when it is due now. */
export const askById = (db: PluginDb, id: number) => db.get<Ask>(`${SELECT} WHERE a.id = ?`, id);
const live = (status: string) => status === 'out' || status === 'reserved';

type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone'> & { staffId?: number | null };
type Done = { ok: true; message: string; id?: number } | { ok: false; message: string; field?: string; until?: string };

class Undo extends Error {}
/** What the core would say to this return time, asked for real and taken back. */
async function tryReturn(ctx: Ctx, bookingId: number, at: Date) {
	let r: Awaited<ReturnType<Ctx['core']['changeReturn']>> = { ok: false, message: '' };
	await ctx.core.transaction(async () => {
		r = await ctx.core.changeReturn(bookingId, at);
		throw new Undo();
	}).catch((e) => {
		if (!(e instanceof Undo)) throw e;
	});
	return r;
}
/** The latest return that works, going back a day at a time from `from`; null when no later day does. */
async function latestThatWorks(ctx: Ctx, bookingId: number, due: Date, from: Date): Promise<Date | null> {
	for (let n = 1; n <= LOOK_BACK; n++) {
		const at = new Date(from.getTime() - n * DAY);
		if (at <= due || at <= ctx.now) return null;
		if ((await tryReturn(ctx, bookingId, at)).ok) return at;
	}
	return null;
}

/**
 * A customer asks to keep a rental until `at`. Whose rental it is was checked by the caller.
 * @param note What they want staff to know; may be empty.
 * @returns What to tell them. A refusal because of other bookings never says whose; `until` is a time that does work.
 */
export async function askFor(ctx: Ctx, bookingId: number, at: Date | null, note: string): Promise<Done> {
	const b = await ctx.db.get<{ status: string; return_at: string; name: string }>(
		`SELECT b.status, b.return_at, br.name FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?`, bookingId
	);
	if (!b || !live(b.status)) return { ok: false, message: 'That rental is over, so its return can’t change.' };
	if (!at) return { ok: false, message: 'Choose a day and a time.', field: 'until' };
	const due = new Date(b.return_at);
	if (at <= due) return { ok: false, message: `Choose a time after ${when(b.return_at, ctx.zone)}, when it is due back now.`, field: 'until' };
	if (at <= ctx.now) return { ok: false, message: 'Choose a time that is still ahead.', field: 'until' };
	if (note.length > 300) return { ok: false, message: 'Keep the note under 300 characters.', field: 'why' };
	const r = await tryReturn(ctx, bookingId, at);
	if (!r.ok && r.why === 'gear') {
		const until = await latestThatWorks(ctx, bookingId, due, at);
		return {
			ok: false, field: 'until', until: until?.toISOString(),
			message: until
				? `Someone else has some of this gear booked by then. You can ask for it until ${when(until.toISOString(), ctx.zone)}.`
				: `Someone else has some of this gear next, so we need it back by ${when(b.return_at, ctx.zone)}.`
		};
	}
	if (!r.ok && r.why !== 'rule') return { ok: false, field: 'until', message: r.message };
	const now = ctx.now.toISOString();
	const id = await ctx.core.transaction(async () => {
		// One open ask a rental: a new one takes its place.
		await ctx.db.run(`UPDATE ${A} SET state = 'withdrawn', decided_at = ? WHERE booking_id = ? AND state = 'open'`, now, bookingId);
		const n = Number((await ctx.db.run(
			`INSERT INTO ${A} (booking_id, was_return, wanted_at, note, rule, created_at) VALUES (?, ?, ?, ?, ?, ?)`, bookingId, b.return_at,
			at.toISOString(), note, r.ok ? '' : r.message.slice(0, 800), now
		)).lastInsertRowid);
		await ctx.core.audit('portal_more_time_asked', 'booking', bookingId, { ask: n, from: b.return_at, to: at.toISOString() });
		return n;
	});
	await ctx.core.notify?.({ role: 'staff', title: `Asked for more time: ${b.name}, #${bookingId}`, href: `/p/${ID}/more-time`, kind: `${ID}.more_time` });
	return { ok: true, id, message: `Asked. Bring it back by ${when(b.return_at, ctx.zone)} unless we say yes.` };
}
/** The customer takes an ask back. */
export async function takeBack(ctx: Ctx, bookingId: number): Promise<Done> {
	const r = await ctx.db.run(`UPDATE ${A} SET state = 'withdrawn', decided_at = ? WHERE booking_id = ? AND state = 'open'`, ctx.now.toISOString(), bookingId);
	return r.changes ? { ok: true, message: 'Taken back. Nothing changes.' } : { ok: false, message: 'It was answered already.' };
}

const CLOSED: Done = { ok: false, message: 'It was answered already, or taken back.' };
async function close(ctx: Ctx, a: Ask, state: 'given' | 'refused', o: { until?: string; answer?: string; by?: number | null }): Promise<boolean> {
	const won = await ctx.db.run(
		`UPDATE ${A} SET state = ?, until_at = ?, answer = ?, decided_by = ?, decided_at = ? WHERE id = ? AND state = 'open'`, state,
		o.until ?? null, o.answer ?? '', o.by ?? null, ctx.now.toISOString(), a.id
	);
	if (!won.changes) return false;
	const due = o.until ?? a.return_at;
	await ctx.core.audit(state === 'given' ? 'portal_more_time_given' : 'portal_more_time_refused', 'booking', a.booking_id, { ask: a.id, until: due });
	await ctx.core.autoEmail(`${ID}.${state === 'given' ? 'more_time_given' : 'more_time_refused'}`, {
		to: a.email, once: String(a.id), bookingId: a.booking_id, data: { until: due },
		values: { name: a.name.split(' ')[0] || a.name, booking: String(a.booking_id), until: when(due, ctx.zone), wanted: when(a.wanted_at, ctx.zone), note: o.answer ?? '' }
	});
	return true;
}
/**
 * Staff say yes: the return time changes, by every rule the booking page asks, or nothing does.
 * @param until Another time than the one asked for; the one asked for when left out.
 */
export async function give(ctx: Ctx, id: number, until?: Date | null): Promise<Done> {
	const a = await askById(ctx.db, id);
	if (!a || a.state !== 'open') return CLOSED;
	const at = until ?? new Date(a.wanted_at);
	if (at <= new Date(a.return_at)) return { ok: false, field: 'until', message: `Choose a time after ${when(a.return_at, ctx.zone)}, when it is due back now.` };
	return ctx.core.transaction(async (): Promise<Done> => {
		const r = await ctx.core.changeReturn(a.booking_id, at);
		if (!r.ok) return {
			ok: false, field: 'until',
			message: r.why === 'rule' ? `${r.message} To allow it this once, change the return time on the booking’s own page: that answers this too.` : r.message
		};
		if (!(await close(ctx, a, 'given', { until: at.toISOString(), by: ctx.staffId }))) throw new Error('answered twice');
		return { ok: true, message: `#${a.booking_id} is due back ${when(at.toISOString(), ctx.zone)} now.` };
	});
}
/** Staff say no, with a line the customer reads (or none). The return time stays as it is. */
export async function sayNo(ctx: Ctx, id: number, words: string): Promise<Done> {
	const a = await askById(ctx.db, id);
	if (!a || a.state !== 'open') return CLOSED;
	if (words.length > 300) return { ok: false, field: 'words', message: 'Keep it under 300 characters.' };
	return (await close(ctx, a, 'refused', { answer: words, by: ctx.staffId })) ? { ok: true, message: `Said no. #${a.booking_id} is still due back ${when(a.return_at, ctx.zone)}.` } : CLOSED;
}
/** Asks the booking itself has answered: its return was moved that far on its own page, or it is over. */
export async function catchUp(ctx: Ctx): Promise<void> {
	for (const a of await ctx.db.all<Ask>(`${SELECT} WHERE a.state = 'open' AND (b.status NOT IN ('out', 'reserved') OR b.return_at >= a.wanted_at)`)) {
		if (live(a.status)) await close(ctx, a, 'given', { until: a.return_at });
		else await ctx.db.run(`UPDATE ${A} SET state = 'gone', decided_at = ? WHERE id = ? AND state = 'open'`, ctx.now.toISOString(), a.id);
	}
}

// ---- What each side sees. ----
export interface MoreTime { ask: { until: string; note: string } | null; said: { yes: boolean; until: string; words: string } | null; suggest: string }
/** For the customer's own list: what they asked about each live rental, and what was said. */
export async function forRentals(ctx: PublicContext, rows: Array<{ id: number; return_at: string }>): Promise<Map<number, MoreTime>> {
	const out = new Map<number, MoreTime>();
	for (const r of rows) {
		const a = await ctx.db.get<Ask>(`SELECT * FROM ${A} WHERE booking_id = ? AND state <> 'withdrawn' ORDER BY id DESC LIMIT 1`, r.id);
		const from = Math.max(new Date(r.return_at).getTime(), ctx.now.getTime());
		out.set(r.id, {
			ask: a?.state === 'open' ? { until: when(a.wanted_at, ctx.zone), note: a.note } : null,
			said: a?.state === 'given' || a?.state === 'refused' ? { yes: a.state === 'given', until: when(a.until_at ?? a.wanted_at, ctx.zone), words: a.answer } : null,
			suggest: toWall(new Date(from + DAY), ctx.zone)
		});
	}
	return out;
}
const openAsks = async (db: PluginDb) =>
	Number((await db.get<{ n: number }>(
		`SELECT count(*) AS n FROM ${A} a JOIN bookings b ON b.id = a.booking_id WHERE a.state = 'open' AND b.status IN ('out', 'reserved') AND b.return_at < a.wanted_at`
	))!.n);
export async function asksWaiting(ctx: HookContext) {
	const n = await openAsks(ctx.db);
	return n ? { count: n, label: n === 1 ? 'person asks for more time' : 'people ask for more time', href: `/p/${ID}/more-time` as const } : null;
}
export async function asksOnBooking(ctx: HookContext, bookingId: number): Promise<PluginNotice[]> {
	const a = await ctx.db.get<Ask>(`${SELECT} WHERE a.booking_id = ? AND a.state = 'open'`, bookingId);
	if (!a || !live(a.status) || a.return_at >= a.wanted_at) return [];
	return [{ tone: 'warn', title: `Asked for more time: until ${when(a.wanted_at, ctx.zone)}`, text: a.note ? `“${a.note}”` : undefined, action: { label: 'Answer', href: `/p/${ID}/more-time` } }];
}
const WORDS: Record<State, string> = { open: 'Waiting', given: 'Yes', refused: 'No', withdrawn: 'Taken back', gone: 'Over before it was answered' };

/** Staff: who asks for more time, whether it fits, and the two answers. */
export async function moreTimePage(ctx: PageContext) {
	await catchUp(ctx);
	const who = lw(ctx.terms.borrower, 'customer'), may = ctx.can ? ctx.can(MAY) : true, blocks: Block[] = [];
	if (ctx.settings.more_time !== true) blocks.push(
		notice('info', 'Nobody can ask right now', `Turn on “Let them ask for more time” in this plugin’s settings, and a ${who} can ask from their account.`)
	);
	const open = await ctx.db.all<Ask>(`${SELECT} WHERE a.state = 'open' ORDER BY b.return_at, a.id LIMIT 25`), n = await openAsks(ctx.db);
	if (!open.length) blocks.push({ type: 'text', text: 'Nobody is waiting for an answer.' });
	for (const a of open) {
		const r = await tryReturn(ctx, a.booking_id, new Date(a.wanted_at)), id = `ask-${a.id}`;
		blocks.push({
			type: 'section', id, title: `${a.name}, #${a.booking_id}`,
			blocks: [
				{
					type: 'facts',
					items: [
						{ label: 'Due back now', value: `${when(a.return_at, ctx.zone)}${a.return_at < ctx.now.toISOString() ? ' (late)' : ''}` },
						{ label: 'Asks for', value: when(a.wanted_at, ctx.zone) }, ...(a.note ? [{ label: 'What they say', value: a.note }] : []),
						{ label: 'Asked', value: when(a.created_at, ctx.zone) }
					]
				},
				notice(r.ok ? 'ok' : 'warn', r.ok ? 'The gear is free until then' : r.why === 'rule' ? 'A rule says no' : 'It doesn’t fit', r.ok ? undefined : r.message),
				...(may ? [
					{
						type: 'form' as const, id: `give-${a.id}`, action: 'give', submit: 'Yes, until then',
						fields: [
							{ name: 'id', label: 'Ask', type: 'hidden' as const, value: a.id },
							{ name: 'until', label: 'New return time', type: 'datetime' as const, required: true, value: toWall(new Date(a.wanted_at), ctx.zone) }
						]
					},
					{
						type: 'form' as const, id: `no-${a.id}`, action: 'no', submit: 'No', tone: 'quiet' as const,
						fields: [{ name: 'id', label: 'Ask', type: 'hidden' as const, value: a.id }, { name: 'words', label: 'Tell them why', type: 'text' as const, hint: `The ${who} reads this.` }]
					}
				] : [{ type: 'text' as const, text: 'Someone who may change bookings answers this.' }]),
				{ type: 'links', style: 'plain', items: [{ label: `Open #${a.booking_id}`, href: `/bookings/${a.booking_id}` }] }
			]
		});
	}
	if (n > open.length) blocks.push({ type: 'text', text: `${n - open.length} more wait behind these.` });
	const past = await ctx.db.all<Ask & { staff: string | null }>(
		`SELECT a.*, br.name, s.name AS staff FROM ${A} a JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id LEFT JOIN staff s ON s.id = a.decided_by WHERE a.state <> 'open' ORDER BY a.decided_at DESC, a.id DESC LIMIT 25`
	);
	if (past.length) blocks.push({
		type: 'table', caption: 'Answered', columns: ['Who', 'Asked for', 'Answer', 'By'],
		rows: past.map((a) =>
			({ cells: [
				{ text: a.name, note: `#${a.booking_id}`, href: `/bookings/${a.booking_id}` }, when(a.wanted_at, ctx.zone),
				{ text: a.state === 'given' ? `Yes, until ${when(a.until_at!, ctx.zone)}` : WORDS[a.state], note: a.answer || undefined },
				a.staff ?? '—'
			] }))
	});
	return { title: 'Asked for more time', intro: 'Nothing changes until you say yes.', blocks };
}
type Act = (ctx: PageContext & { form: FormData }) => Promise<{ ok: boolean; message: string }>;
const done = (ctx: PageContext & { form: FormData }, r: Done) => (r.ok ? { ok: true, message: r.message } : refuse(r.message, r.field, kept(ctx.form, ['until', 'words'])));
const mayAnswer = (act: Act): Act => async (ctx) => (ctx.can && !ctx.can(MAY) ? { ok: false, message: 'Someone who may change bookings answers this.' } : act(ctx));
export const moreTimeActions: Record<string, Act> = {
	give: mayAnswer(async (ctx) => {
		const at = parseWall(str(ctx.form, 'until'), ctx.zone);
		return at ? done(ctx, await give(ctx, intOf(ctx.form, 'id') ?? 0, at)) : refuse('Choose a day and a time.', 'until');
	}),
	no: mayAnswer(async (ctx) => done(ctx, await sayNo(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'words', 301))))
};

const HOLES = [
	{ key: 'name', label: 'their first name' }, { key: 'booking', label: 'the booking’s number' },
	{ key: 'until', label: 'when it is due back now' }, { key: 'wanted', label: 'the time they asked for' }
];
export const askEmails: AutoEmail[] = [
	{
		key: 'more_time_given', label: 'More time: yes', when: 'Staff give somebody the time they asked for', to: 'The customer',
		without: 'They see the answer in their account only.', subject: 'You have it until {{until}}',
		body: 'Hi {{name}},\n\nYes, you can keep #{{booking}} longer. Please bring it back by {{until}}.\n\n{{business}}', placeholders: HOLES
	},
	{
		key: 'more_time_refused', label: 'More time: no', when: 'Staff can’t give somebody more time', to: 'The customer',
		without: 'They see the answer in their account only.', subject: 'We need #{{booking}} back by {{until}}',
		body: 'Hi {{name}},\n\nSorry, we can’t give you #{{booking}} until {{wanted}}. Please bring it back by {{until}}.\n\n{{note}}\n\n{{business}}',
		placeholders: [...HOLES, { key: 'note', label: 'why, when staff say' }]
	}
];
export const askEvents = [
	{ type: `${ID}.more_time_asked`, label: 'Somebody asked to keep gear longer', actions: ['portal_more_time_asked'], about: 'booking' },
	{ type: `${ID}.more_time_given`, label: 'Somebody was given more time', actions: ['portal_more_time_given'], about: 'booking' },
	{ type: `${ID}.more_time_refused`, label: 'Somebody was refused more time', actions: ['portal_more_time_refused'], about: 'booking' }
];

// ---- The API. ----
export const askScopes: ApiScope[] = [
	{ key: 'more-time:read', label: 'Read who asks for more time', hint: 'From the Customer portal.', permission: USE },
	{ key: 'more-time:write', label: 'Answer who asks for more time', hint: 'Say yes, which changes the return time, or no.', permission: MAY }
];
export const askSchemas = {
	MoreTime: {
		type: 'object',
		properties: {
			id: S.id, booking_id: S.id, borrower_id: S.id, return_at: { ...S.time, description: 'When it is due back now.' }, wanted_at: S.time, note: S.str,
			status: { type: 'string', enum: Object.keys(WORDS) }, until: nullable(S.time), answer: S.str, created_at: S.time, decided_at: nullable(S.time)
		}
	},
	MoreTimeList: { type: 'object', properties: { data: listOf(shape('MoreTime')) } },
	MoreTimeYes: { type: 'object', properties: { until: { type: 'string', format: 'date-time', description: 'Another time than the one asked for.' } } },
	MoreTimeNo: { type: 'object', properties: { answer: { type: 'string', maxLength: 300, description: 'Why. The customer reads it.' } } }
};
const shown = (a: Ask) =>
	({
		id: Number(a.id), booking_id: Number(a.booking_id), borrower_id: Number(a.borrower_id), return_at: a.return_at, wanted_at: a.wanted_at,
		note: a.note, status: a.state, until: a.until_at, answer: a.answer, created_at: a.created_at, decided_at: a.decided_at
	});
const act = (work: (ctx: HookContext, id: number, call: ApiCall) => Promise<Done>) => async (ctx: HookContext, call: ApiCall) => {
	if (!(await askById(ctx.db, call.id ?? 0))) return notFound('ask');
	const r = await work(ctx, call.id!, call);
	return r.ok ? ok(shown((await askById(ctx.db, call.id!))!)) : fault(409, 'refused', r.message);
};
/** The fields sent, when any were: both answers may be sent with nothing in them. */
const sent = (body: string, names: string[]): Record<string, unknown> => (/^\s*(\{\s*\})?\s*$/.test(body ?? '') ? {} : fields(body, names));
const change = { method: 'POST', scope: 'more-time:write', permission: MAY, writes: true, undoes: true, idOf: 'The ask: the `id` from the list.', ok: { status: 200, schema: 'MoreTime' } } as const;
export const askRoutes: ApiRoute[] = [
	{
		op: 'listMoreTime', method: 'GET', path: '/more-time', scope: 'more-time:read', permission: USE, summary: 'Who asks for more time', description: 'Customers who asked to keep a rental longer, from the Customer portal (404 while it isn’t installed). Those waiting for an answer, the soonest due first; at most 100.', ok: { status: 200, schema: 'MoreTimeList' },
		run: async (ctx) =>
			ok({ data: (await ctx.db.all<Ask>(`${SELECT} WHERE a.state = 'open' AND b.status IN ('out', 'reserved') AND b.return_at < a.wanted_at ORDER BY b.return_at, a.id LIMIT 100`)).map(shown) })
	},
	{
		...change, op: 'giveMoreTime', path: '/more-time/{id}/give', summary: 'Give somebody more time',
		description: 'Changes the return time by the same rules as the booking’s page (409 and why, when one says no).', body: 'MoreTimeYes',
		run: act((ctx, id, { body }) => { const v = sent(body, ['until']); return give(ctx, id, v.until === undefined ? null : isoTime(v.until, 'until')); })
	},
	{
		...change, op: 'refuseMoreTime', path: '/more-time/{id}/refuse', summary: 'Say no to more time', body: 'MoreTimeNo',
		run: act((ctx, id, { body }) => { const v = sent(body, ['answer']); return sayNo(ctx, id, textField(v, 'answer', 300) ?? ''); })
	}
];
