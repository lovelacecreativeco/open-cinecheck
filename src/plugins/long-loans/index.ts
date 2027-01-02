// Long loans: gear somebody keeps for months, or with no end date, is asked after now and then: "Still have it?" They
// answer with one press from the email; staff can also just say they have seen it. Who hasn't answered, is bringing it
// back or doesn't have it any more is on Home until somebody deals with it. With email off, or no address, the question is
// still due on its day and staff are the ones who are told. Nothing here changes a booking or gear.
import { sha256 as hash } from '../../lib/server/sha256.ts';
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import { randomBytes } from 'node:crypto';
import type { ApiRoute, ApiScope, Block, BlocksPage, FieldBlock, HookContext, PartOf, Plugin, PluginDb, PublicContext, RecordPart, RowAction } from '../../lib/plugin-api.ts';
import { fault, listOf, notFound, nullable, ok, S, shape } from '../../lib/api-kit.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { cap, day, inSiteWords, lw, mig, notice } from '../kit.ts';

export const ID = 'long-loans';
const A = 'p_long_loans_asks';
const HREF = `/p/${ID}` as const;
const DAY = 86_400_000;
/** The most that are asked in one minute, so switching it on in a big place doesn't send everything at once. */
const AT_ONCE = 50;

/** What came back: they still have it, are bringing it back, or don't have it; `seen` is staff saying so. */
export type Answer = 'yes' | 'returning' | 'gone' | 'seen';
/** Where a loan stands. `asked`: waiting for an answer; `silent`: no answer for as long as Settings says. */
export type State = 'fine' | 'asked' | 'silent' | 'returning' | 'gone';
export interface Loan {
	id: number; borrower_id: number; borrower: string; email: string; pickup_at: string; return_at: string; ask: number | null;
	asked_at: string | null; told: string | null; answer: Answer | null; answered_at: string | null; heard: string | null
}
interface Rules { every: number; longer: number; wait: number }
const rulesOf = (s: Record<string, unknown>): Rules => {
	const n = (k: string, d: number) => (typeof s[k] === 'number' && (s[k] as number) >= 0 ? (s[k] as number) : d);
	return { every: Math.max(7, n('every_days', 90)), longer: n('longer_days', 60), wait: Math.max(1, n('wait_days', 7)) };
};

/** A loan this plugin looks after: no end date, or one that runs longer than the setting. Pure. */
export const isLong = (b: { pickup_at: string; return_at: string }, longer: number): boolean =>
	isNoEnd(b.return_at) || (longer > 0 && Date.parse(b.return_at) - Date.parse(b.pickup_at) > longer * DAY);

/** When somebody last said where it is: the last yes or the last time staff saw it, or else the day it went out. Pure. */
export const lastHeard = (l: Pick<Loan, 'heard' | 'pickup_at'>): string => (l.heard && l.heard > l.pickup_at ? l.heard : l.pickup_at);

/** Where a loan stands now. Pure. */
export function stateOf(l: Pick<Loan, 'ask' | 'asked_at' | 'answer' | 'answered_at'>, wait: number, now: Date): State {
	if (l.ask === null || l.answer === 'yes' || l.answer === 'seen') return 'fine';
	if (l.answer === 'gone') return 'gone';
	const quiet = now.getTime() - Date.parse(l.answered_at ?? l.asked_at!) >= wait * DAY;
	return l.answer === 'returning' ? 'returning' : quiet ? 'silent' : 'asked';
}

/** Whether to ask now: nothing is open, it is long enough since somebody said, and it isn't due back by itself within the
 *  time an answer is given. Pure. */
export function askNow(l: Loan, r: Rules, now: Date): boolean {
	if (stateOf(l, r.wait, now) !== 'fine') return false;
	if (now.getTime() - Date.parse(lastHeard(l)) < r.every * DAY) return false;
	return isNoEnd(l.return_at) || Date.parse(l.return_at) - now.getTime() > r.wait * DAY;
}

/** Every loan it looks after, the longest unheard of first. The last question of each comes with it. */
async function loans(db: PluginDb, longer: number): Promise<Loan[]> {
	const rows = await db.all<Loan>(
		`SELECT b.id, b.borrower_id, w.name AS borrower, w.email, b.pickup_at, b.return_at, a.id AS ask, a.asked_at, a.told, a.answer, a.answered_at,
		        (SELECT max(h.answered_at) FROM ${A} h WHERE h.booking_id = b.id AND h.answer IN ('yes', 'seen')) AS heard
		 FROM bookings b JOIN borrowers w ON w.id = b.borrower_id LEFT JOIN ${A} a ON a.id = (SELECT max(x.id) FROM ${A} x WHERE x.booking_id = b.id)
		 WHERE b.status = 'out' AND b.dropped_at IS NULL ORDER BY b.id`
	);
	return rows.filter((l) => isLong(l, longer)).map((l) =>
		({ ...l, id: Number(l.id), borrower_id: Number(l.borrower_id), ask: l.ask === null ? null : Number(l.ask) })).sort((x, y) => (lastHeard(x) < lastHeard(y) ? -1 : 1));
}


/** What is still out on it, a line each. */
async function gearOut(core: HookContext['core'], id: number): Promise<string[]> {
	const list = await core.bookingList?.(id, 'due');
	return (list?.groups.flatMap((g) => g.rows) ?? []).map((r) => `${r.qty} × ${r.name}`);
}

/**
 * Asks whoever has it. The question is kept whether or not an email goes, so staff see it is due.
 * @returns What became of the email, as \`core.autoEmail\` says it.
 */
async function ask(ctx: Ctx, l: Loan): Promise<string> {
	const token = randomBytes(24).toString('hex'), origin = ctx.core.origin();
	const id = Number((await ctx.db.run(`INSERT INTO ${A} (booking_id, token_hash, asked_at, asked_by) VALUES (?, ?, ?, ?)`, l.id, hash(token), ctx.now.toISOString(), ctx.staffId)).lastInsertRowid);
	const r = await ctx.core.autoEmail(`${ID}.still`, {
		to: l.email, once: `ask:${id}`, bookingId: l.id, kind: 'long_loan_still', secret: true, data: { since: l.pickup_at, last_heard: lastHeard(l) },
		values: async () => ({
			borrower: l.borrower.split(' ')[0] || l.borrower, booking: String(l.id), since: day(l.pickup_at, ctx.zone), items: (await gearOut(ctx.core, l.id)).map((x) => `- ${x}`).join('\n'),
			link: origin ? `${origin}/pub/${ID}/still/${token}` : 'Reply to this email and tell us.'
		})
	});
	await ctx.db.run(`UPDATE ${A} SET told = ? WHERE id = ?`, r.did, id);
	return r.did;
}

/** Asks about every loan it is time for. Returns how many. */
export async function askDue(ctx: Ctx): Promise<number> {
	const r = rulesOf(ctx.settings), due = (await loans(ctx.db, r.longer)).filter((l) => askNow(l, r, ctx.now)).slice(0, AT_ONCE);
	for (const l of due) await ask(ctx, l);
	return due.length;
}

/** Staff say where it is: whatever was open about it is settled, and the days count again from now. */
async function seen(ctx: Ctx, bookingId: number, by: Record<string, number | boolean> = {}): Promise<void> {
	const at = ctx.now.toISOString();
	await ctx.db.run(`INSERT INTO ${A} (booking_id, asked_at, asked_by, answer, answered_at) VALUES (?, ?, ?, 'seen', ?)`, bookingId, at, ctx.staffId, at);
	await ctx.core.audit('long_loan_seen', 'booking', bookingId, by);
}

const NOT_TOLD: Record<string, string> = { off: 'its email is off', no_address: 'no email address', email_off: 'email isn’t set up', refused: 'the address was refused' };
const STATES: Record<State, { text: string; tone: 'ok' | 'info' | 'warn' }> = {
	fine: { text: 'Fine', tone: 'ok' }, asked: { text: 'Asked', tone: 'info' }, silent: { text: 'No answer', tone: 'warn' }, returning: {
		text: 'Bringing it back', tone: 'info'
	}, gone: { text: 'Doesn’t have it', tone: 'warn' }
};
/** What needs somebody: no answer, an answer that it is gone, or a promise to bring it back that has gone quiet. A question
 *  no email could carry needs them at once. */
const needsYou = (l: Loan, wait: number, now: Date) => {
	const s = stateOf(l, wait, now);
	return s === 'silent' || s === 'gone' || (s === 'asked' && !!l.told && l.told in NOT_TOLD) || (s === 'returning' && now.getTime() - Date.parse(l.answered_at!) >= wait * DAY);
};

/** What the state means, in a few words under it. */
function stateNote(l: Loan, s: State, zone: string): string {
	if (s === 'fine') return '';
	if (s === 'returning' || s === 'gone') return `Said ${day(l.answered_at!, zone)}`;
	return l.told && NOT_TOLD[l.told] ? `Due ${day(l.asked_at!, zone)}: ${NOT_TOLD[l.told]}` : `Asked ${day(l.asked_at!, zone)}`;
}

/** The loan a public link is about, as it is now. */
const askOf = (db: PluginDb, token: string) =>
	/^[0-9a-f]{48}$/.test(token)
		? db.get<{ id: number; booking_id: number; answer: Answer | null; status: string; pickup_at: string; latest: number; dropped_at: string | null }>(
				`SELECT a.id, a.booking_id, a.answer, b.status, b.pickup_at, b.dropped_at, (SELECT max(x.id) FROM ${A} x WHERE x.booking_id = a.booking_id) AS latest FROM ${A} a JOIN bookings b ON b.id = a.booking_id WHERE a.token_hash = ?`, hash(token)
			)
		: undefined;
const GONE_LINK = 'This link doesn’t work. Check it in the email, or get in touch with us.';
const SAID: Record<'yes' | 'returning' | 'gone', string> = {
	yes: 'Thank you. We have noted that you still have it.', returning: 'Thank you. We have noted that you are bringing it back.', gone: 'Thank you for telling us. We will get in touch about it.'
};

// Opening the link says nothing by itself: mail programs open links to check them. Only a press answers.
async function stillPage(ctx: PublicContext): Promise<(BlocksPage & { staffBack: { label: string; href: string } }) | { missing: string }> {
	const a = await askOf(ctx.db, ctx.rest);
	if (!a) return { missing: GONE_LINK };
	const blocks: Block[] = [], word = lw(ctx.terms.booking, 'booking');
	const back = { staffBack: { label: `The ${word}`, href: `/bookings/${a.booking_id}` } };
	if (a.status !== 'out' || a.dropped_at) return {
		title: 'Everything is back', ...back,
		blocks: [notice('ok', 'Nothing to do', `Everything on ${word} #${a.booking_id} is back with us. Thank you.`)]
	};
	if (Number(a.latest) !== Number(a.id)) return {
		title: 'Already settled', ...back,
		blocks: [notice('ok', 'Nothing to do', `We know where this gear is since we sent this. If something has changed, get in touch with us.`)]
	};
	if (a.answer && a.answer !== 'seen') blocks.push(notice('ok', 'You have answered', `${SAID[a.answer]} If that was wrong, press another answer.`));
	blocks.push({
		type: 'table', caption: 'What you have', columns: [ctx.terms.gear ?? 'Gear'],
		rows: (await gearOut(ctx.core, Number(a.booking_id))).map((text) => ({ cells: [text] })), empty: 'Nothing is out.'
	});
	const press = (action: string, submit: string, tone?: 'quiet') => ({ type: 'form', id: action, action, submit, fields: [], inline: true, ...(tone ? { tone } : {}) }) as Block;
	blocks.push(press('yes', 'Yes, I still have it'), press('returning', 'I’m bringing it back', 'quiet'), press('gone', 'I don’t have it any more', 'quiet'));
	return { title: 'Still have it?', intro: `This gear has been with you since ${day(a.pickup_at, ctx.zone)}, on ${word} #${a.booking_id}. Tell us where it is with one press.`, ...back, blocks };
}
/** One press on the public page: kept once, and again when they change their mind before staff settle it. */
const press = (answer: 'yes' | 'returning' | 'gone') => async (ctx: PublicContext & { form: FormData }) => {
	const a = await askOf(ctx.db, ctx.rest);
	if (!a) return { ok: false, message: GONE_LINK };
	if (a.status !== 'out' || a.dropped_at || Number(a.latest) !== Number(a.id)) return { ok: true, message: 'That is settled already. Thank you.' };
	if (a.answer !== answer) {
		await ctx.db.run(`UPDATE ${A} SET answer = ?, answered_at = ? WHERE id = ?`, answer, ctx.now.toISOString(), a.id);
		await ctx.core.audit('long_loan_answered', 'booking', Number(a.booking_id), { answer });
	}
	return { ok: true, message: SAID[answer] };
};

const shown = (l: Loan, r: Rules, now: Date) => ({
	booking_id: l.id, borrower_id: l.borrower_id, since: l.pickup_at, return_at: isNoEnd(l.return_at)
		? null
		: l.return_at, last_heard: lastHeard(l), state: stateOf(l, r.wait, now), needs_you: needsYou(l, r.wait, now), asked_at: l.ask === null || l.answer === 'seen'
		? null
		: l.asked_at
});
const apiScopes: ApiScope[] = [
	{ key: `${ID}:read`, label: 'Read long loans', hint: 'Who still has what, from Long loans.', permission: `${ID}.use` },
	{ key: `${ID}:write`, label: 'Settle long loans', hint: 'Ask after a loan, or say it was seen.', permission: `${ID}.use` }
];
const apiSchemas = {
	LongLoan: {
		type: 'object',
		properties: {
			booking_id: S.id, borrower_id: S.id, since: S.time, return_at: { ...nullable(S.time), description: 'Null for a loan with no end date.' }, last_heard: {
				...S.time, description: 'When somebody last said where it is, or the day it went out.'
			},
			state: {
				type: 'string', enum: Object.keys(STATES), description: '`silent`: asked, and no answer for as long as the plugin’s setting.'
			}, needs_you: { ...S.yes, description: 'It is on Home’s list for staff.' }, asked_at: nullable(S.time)
		}
	},
	LongLoans: { type: 'object', properties: { data: listOf(shape('LongLoan')) } }
};
const one = async (ctx: HookContext, id: number | null) => (await loans(ctx.db, rulesOf(ctx.settings).longer)).find((l) => l.id === id);
const apiRoutes: ApiRoute[] = [
	{
		op: 'listLongLoans', method: 'GET', path: '/long-loans', scope: `${ID}:read`, permission: `${ID}.use`, summary: 'Loans with no end date, and long ones', description: 'From the Long loans plugin (404 while it isn’t installed). The one nobody has said anything about for longest comes first.', ok: { status: 200, schema: 'LongLoans' },
		run: async (ctx) => ok({ data: (await loans(ctx.db, rulesOf(ctx.settings).longer)).map((l) => shown(l, rulesOf(ctx.settings), ctx.now)) })
	},
	{
		op: 'seenLongLoan', method: 'POST', path: '/long-loans/{id}/seen', scope: `${ID}:write`, permission: `${ID}.use`, writes: true, undoes: true, summary: 'Say the gear was seen', description: 'Whatever was open about it is settled, and the days count again from now.', idOf: 'The booking.', ok: { status: 200, schema: 'LongLoan' },
		async run(ctx, { id, by }) {
			if (!(await one(ctx, id))) return notFound('long loan');
			await seen(ctx, id!, by);
			return ok(shown((await one(ctx, id))!, rulesOf(ctx.settings), ctx.now));
		}
	},
	{
		op: 'askLongLoan', method: 'POST', path: '/long-loans/{id}/ask', scope: `${ID}:write`, permission: `${ID}.use`, writes: true, summary: 'Ask now whether they still have it', description: 'The same email the plugin sends by itself; 409 when it can’t go or a question is open.', idOf: 'The booking.', ok: { status: 200, schema: 'LongLoan' },
		async run(ctx, { id }) {
			const l = await one(ctx, id);
			if (!l) return notFound('long loan');
			const no = await cantAsk(ctx, l);
			if (no) return fault(409, 'refused', no);
			await ask(ctx, l);
			return ok(shown((await one(ctx, id))!, rulesOf(ctx.settings), ctx.now));
		}
	}
];
/** Why asking now would be no use, or null. */
async function cantAsk(ctx: Ctx, l: Loan): Promise<string | null> {
	if (stateOf(l, rulesOf(ctx.settings).wait, ctx.now) === 'asked' && !(l.told && l.told in NOT_TOLD)) return 'They were asked, and there is still time to answer.';
	if (!l.email) return 'They have no email address on record.';
	return (await ctx.core.autoEmailReady(`${ID}.still`)) ? null : 'That email is off, or email isn’t set up (Settings → Email).';
}

/** On the booking itself: when somebody last said where its gear is, and the press that says it was seen. */
async function loanPart(ctx: HookContext, e: PartOf): Promise<RecordPart | null> {
	const l = e.kind === 'booking' ? await one(ctx, e.id) : undefined;
	if (!l) return null;
	const ready = !(await cantAsk(ctx, l)), id: FieldBlock = { name: 'id', label: '', type: 'hidden', value: l.id };
	return {
		title: 'A long loan', link: { label: 'Long loans', href: HREF }, blocks: [
			{ type: 'facts', items: [{ label: 'Last heard of', value: day(lastHeard(l), ctx.zone) }] },
			{ type: 'form', action: 'seen', submit: 'Seen today', fields: [id] },
			...(ready ? [{ type: 'form' as const, action: 'ask', submit: 'Ask now by email', tone: 'quiet' as const, fields: [id] }] : [])
		]
	};
}

export const longLoans: Plugin = {
	id: ID,
	name: 'Long loans',
	description: 'Asks people who keep gear for months whether they still have it, and shows who hasn’t answered.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	icon: 'clock',
	adds: [
		'“Still have it?” by email every few months, answered with one press',
		'A list of loans with no end date and long ones, with when each was last heard of',
		'Who hasn’t answered, or doesn’t have it any more, on Home'
	],
	migrations: [mig('001_asks', `CREATE TABLE ${A} (
		id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, token_hash TEXT UNIQUE, told TEXT,
		asked_at TEXT NOT NULL, asked_by INTEGER, answer TEXT CHECK (answer IN ('yes', 'returning', 'gone', 'seen')), answered_at TEXT
	);
	CREATE INDEX ${A}_booking ON ${A}(booking_id, id);`)],
	settings: [
		{ key: 'every_days', label: 'Ask again after this many days', type: 'number', default: 90, min: 7, max: 730, hint: 'Counted from when somebody last said where the gear is.' },
		{ key: 'longer_days', label: 'Also ask about loans longer than this many days', type: 'number', default: 60, min: 0, max: 366, hint: '0: only loans with no end date.' },
		{ key: 'wait_days', label: 'Days to answer before it goes on Home', type: 'number', default: 7, min: 1, max: 60 }
	],
	autoEmails: [{
		key: 'still', on: false, label: 'Still have it?', when: 'A loan with no end date, or a long one, hasn’t been heard of for a while', to: 'Whoever has it', without: 'The question is on Home for staff instead.',
		subject: 'Do you still have the gear on booking #{{booking}}?', body: 'Hi {{borrower}},\n\nYou have had this gear since {{since}}:\n{{items}}\n\nDo you still have it? Answer with one press:\n{{link}}\n\n{{business}}',
		placeholders: [
			{ key: 'borrower', label: 'their first name' }, { key: 'booking', label: 'its number' }, { key: 'since', label: 'when it went out' },
			{ key: 'items', label: 'what is still out, a line each' }, { key: 'link', label: 'the link to answer (leave it in)' }
		]
	}],
	events: [
		{ type: `${ID}.answered`, label: 'Somebody answered “Still have it?”', actions: ['long_loan_answered'], about: 'booking' },
		{ type: `${ID}.seen`, label: 'Staff saw the gear of a long loan', actions: ['long_loan_seen'], about: 'booking' }
	],
	apiScopes,
	apiSchemas,
	apiRoutes,
	menu: [{ label: 'Long loans', href: HREF, group: 'counter', icon: 'clock', under: '/bookings' }],
	hooks: {
		recordParts: loanPart,
		async tick(ctx) {
			await askDue(ctx);
		},
		async waiting(ctx) {
			const r = rulesOf(ctx.settings), n = (await loans(ctx.db, r.longer)).filter((l) => needsYou(l, r.wait, ctx.now)).length;
			return n ? { count: n, label: n === 1 ? 'long loan to look into' : 'long loans to look into', href: HREF } : null;
		},
		async bookingNotices(ctx, e) {
			if (e.status !== 'out') return [];
			const r = rulesOf(ctx.settings), l = (await loans(ctx.db, r.longer)).find((x) => x.id === e.bookingId);
			if (!l) return [];
			// With nothing open about it, its tray below says all there is (loanPart).
			const s = stateOf(l, r.wait, ctx.now);
			return s === 'fine' ? [] : [{ tone: STATES[s].tone === 'warn' ? 'warn' : 'info', title: `Still have it? ${STATES[s].text}`, text: `${stateNote(l, s, ctx.zone)}.` }];
		}
	},
	pages: inSiteWords({
		'': {
			async load(ctx) {
				const r = rulesOf(ctx.settings), all = await loans(ctx.db, r.longer), needs = all.filter((l) => needsYou(l, r.wait, ctx.now)), rest = all.filter((l) => !needs.includes(l));
				const columns = ['Who', cap(ctx.terms.booking, 'Booking'), 'Out since', 'Due back', 'Last heard of', 'Where it stands'];
				const row = (l: Loan) => {
					const s = stateOf(l, r.wait, ctx.now), about = `${l.borrower}, #${l.id}`;
					const actions: RowAction[] = [{ label: 'Seen', action: 'seen', values: { id: l.id }, name: `Seen: ${about}` }];
					if (l.email && !(s === 'asked' && !(l.told && l.told in NOT_TOLD))) actions.push({ label: 'Ask now', action: 'ask', values: { id: l.id }, name: `Ask now: ${about}` });
					return {
						cells: [
							{ text: l.borrower, href: `/borrowers/${l.borrower_id}` }, { text: `#${l.id}`, href: `/bookings/${l.id}` },
							day(l.pickup_at, ctx.zone), day(l.return_at, ctx.zone), day(lastHeard(l), ctx.zone),
							{ ...STATES[s], note: stateNote(l, s, ctx.zone) || undefined }
						],
						actions
					};
				};
				const on = await ctx.core.autoEmailReady(`${ID}.still`);
				return {
					title: 'Long loans',
					intro: `Loans with no end date${r.longer ? `, and those longer than ${r.longer} days` : ''}. Each is asked after every ${r.every} days.`,
					blocks: [
						...(on
							? []
							: [{
								...notice('info', 'Nobody is emailed', '“Still have it?” is off, or email isn’t set up. When a question is due it is listed here and on Home, for you to ask in person.'),
								action: { label: 'Automatic emails', href: '/settings/email/automatic' }
							} as Block]),
						...(needs.length ? [{ type: 'table' as const, caption: 'To look into', columns, first: true, rows: needs.map(row) }] : []),
						{ type: 'table', caption: needs.length ? 'The others' : 'Every long loan', columns, empty: 'Nobody has gear on a long loan.', rows: rest.map(row) },
						{ type: 'text', muted: true, text: 'Seen: you know where the gear is, and the days count again from today.' }
					]
				};
			},
			actions: {
				async seen(ctx) {
					const l = await one(ctx, Number(ctx.form.get('id')));
					if (!l) return { ok: false, message: 'That gear is back, or isn’t a long loan any more.' };
					await seen(ctx, l.id);
					return { ok: true, message: `Noted: the gear with ${l.borrower} was seen today.` };
				},
				async ask(ctx) {
					const l = await one(ctx, Number(ctx.form.get('id')));
					if (!l) return { ok: false, message: 'That gear is back, or isn’t a long loan any more.' };
					const no = await cantAsk(ctx, l);
					if (no) return { ok: false, message: no };
					await ask(ctx, l);
					return { ok: true, message: `Asked ${l.borrower} by email.` };
				}
			}
		}
	}),
	public: { still: { load: stillPage, actions: { yes: press('yes'), returning: press('returning'), gone: press('gone') } } }
};
