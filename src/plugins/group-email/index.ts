// Group email: one message to everyone on a list the records already know ("late now", "picking up on Friday", a class),
// looked over before it goes. Each person gets their own email, so nobody sees another's address. The people shown on
// the preview are the people who get it. It goes a few at a time through the program's own queue, so it can be stopped
// part of the way, and a mail server isn't flooded. It is an automatic email like the others (Settings → Email →
// Automatic emails): switched off there nothing goes, and a workflow may take it over.
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { ApiCall, ApiRoute, ApiScope, Block, HookContext, PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { Bad, fault, fields, intField, notFound, nullable, ok, S, listOf, shape, textField } from '../../lib/api-kit.ts';
import { dayAt, inSiteWords, intOf, kept, mig, notice, parseDay, refuse, str, toDay, when, day as dayWords } from '../kit.ts';

export const ID = 'group-email';
const M = 'p_group_email_messages', P = 'p_group_email_people', EMAIL = `${ID}.message`;
/** The most people one message goes to, how many are handed to the queue in a minute, and how long a preview is good for. */
export const MOST = 1000, A_MINUTE = 30, GOOD_FOR = 60 * 60_000;
const LONG = { subject: 150, message: 5000 } as const;

/** The lists, and what each asks for besides. */
export const LISTS = {
	late: { label: 'Has gear that is late now', needs: null },
	out: { label: 'Has gear out now', needs: null },
	pickup: { label: 'Picks up on a day', needs: 'day' },
	back: { label: 'Brings gear back on a day', needs: 'day' },
	group: { label: 'Is in a class or group', needs: 'group' },
	model: { label: 'Has one kind of gear out or reserved', needs: 'model' },
	recent: { label: 'Had or reserved gear in the last 12 months', needs: null }
} as const;
export type List = keyof typeof LISTS;
/** A list and what it asks for: a day (YYYY-MM-DD), a group's name or a model's id. */
export interface Which { list: List; day?: string; group?: string; model?: number }
interface Person { id: number; name: string; email: string }
interface Message {
	id: number; which: string; label: string; subject: string; body: string; status: 'draft' | 'sending' | 'sent' | 'stopped';
	created_at: string; created_by: number | null; writer: string | null; done_at: string | null
}

/**
 * Everyone on a list now, by name.
 * @param w The list, with the day, group or model it asks for.
 * @returns Each person once, with an address or without.
 */
export async function peopleOn(ctx: Pick<Ctx, 'db' | 'now' | 'zone'>, w: Which): Promise<Person[]> {
	const from = w.day ? parseDay(w.day, ctx.zone)! : ctx.now, to = dayAt(from, 1, 0, 0, ctx.zone), now = ctx.now.toISOString();
	const [on, args]: [string, unknown[]] =
		w.list === 'group' ? ['br.group_name = ?', [w.group]]
		: w.list === 'recent' ? [
			"EXISTS (SELECT 1 FROM bookings b WHERE b.borrower_id = br.id AND b.status <> 'cancelled' AND b.pickup_at > ?)",
			[new Date(ctx.now.getTime() - 365 * 86400_000).toISOString()]
		]
		: [`EXISTS (SELECT 1 FROM bookings b WHERE b.borrower_id = br.id AND ${{
				late: "b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ?", out: "b.status = 'out'",
				pickup: "b.status = 'reserved' AND b.pickup_at >= ? AND b.pickup_at < ?", back: "b.status = 'out' AND b.dropped_at IS NULL AND b.return_at >= ? AND b.return_at < ?",
				model: "b.status IN ('reserved', 'out') AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id AND l.model_id = ?)"
			}[w.list]})`, w.list === 'late' ? [now] : w.list === 'model' ? [w.model] : w.list === 'out' ? [] : [from.toISOString(), to.toISOString()]];
	return (await ctx.db.all<Person>(
		`SELECT br.id, br.name, br.email FROM borrowers br WHERE br.forgotten_at IS NULL AND (${on}) ORDER BY lower(br.name), br.id`, ...args
	)).map((p) => ({ ...p, id: Number(p.id) }));
}
/** The list in words: "Picks up on Fri, Dec 5". */
async function inWords(ctx: Pick<Ctx, 'db' | 'zone'>, w: Which): Promise<string> {
	if (w.list === 'group') return `Is in ${w.group}`;
	if (w.list === 'model') return `Has ${(await ctx.db.get<{ name: string }>('SELECT name FROM models WHERE id = ?', w.model))?.name ?? 'that gear'} out or reserved`;
	if (w.day) return `${LISTS[w.list].label.replace(/ a day$/, '')} ${dayWords(parseDay(w.day, ctx.zone)!, ctx.zone)}`;
	return LISTS[w.list].label;
}
/** One person's copy: {name} is theirs. */
export const personal = (text: string, name: string) => text.replace(/\{name\}/gi, () => name);

/** What is wrong with a message, and with which box, before anything is kept. */
type Trouble = { ok: false; field: 'list' | 'day' | 'group' | 'model' | 'subject' | 'message'; message: string };
/**
 * Writes a message and the people it would go to. Nothing is sent.
 * @param w The list.
 * @param t The subject and the words.
 * @returns The message's id, or what to put right.
 */
export async function draft(ctx: Ctx, w: Which, t: { subject: string; message: string }): Promise<{ ok: true; id: number } | Trouble> {
	const no = (field: Trouble['field'], message: string): Trouble => ({ ok: false, field, message });
	const needs = LISTS[w.list].needs;
	if (needs === 'day' && !(w.day && parseDay(w.day, ctx.zone))) return no('day', 'Choose the day.');
	if (needs === 'group' && !w.group) return no('group', 'Choose the group.');
	if (needs === 'model' && !(w.model && (await ctx.db.get('SELECT 1 AS x FROM models WHERE id = ?', w.model)))) return no('model', 'Choose the gear.');
	if (!t.subject) return no('subject', 'Give it a subject.');
	if (/[\r\n]/.test(t.subject) || t.subject.length > LONG.subject) return no('subject', `Keep the subject on one line, under ${LONG.subject} characters.`);
	if (!t.message) return no('message', 'Write the message.');
	if (t.message.length > LONG.message) return no('message', `Keep the message under ${LONG.message} characters.`);
	const which: Which = { list: w.list, ...(needs === 'day' ? { day: w.day } : needs === 'group' ? { group: w.group } : needs === 'model' ? { model: w.model } : {}) };
	const all = await peopleOn(ctx, which);
	if (!all.length) return no('list', 'Nobody is on that list now.');
	if (all.length > MOST) return no('list', `${all.length} people are on that list, and one message goes to ${MOST} at most. Choose a smaller one.`);
	return await ctx.core.transaction(async () => {
		// One address gets one copy, however many records have it.
		const seen = new Set<string>();
		const id = Number((await ctx.db.run(
			`INSERT INTO ${M} (which, label, subject, body, status, created_at, created_by) VALUES (?, ?, ?, ?, 'draft', ?, ?)`,
			JSON.stringify(which), await inWords(ctx, which), t.subject, t.message, ctx.now.toISOString(), ctx.staffId
		)).lastInsertRowid);
		for (const p of all) {
			const mail = p.email.trim().toLowerCase(), state = !mail ? 'no_address' : seen.has(mail) ? 'same_address' : 'waiting';
			seen.add(mail);
			await ctx.db.run(`INSERT INTO ${P} (message_id, borrower_id, state) VALUES (?, ?, ?)`, id, p.id, state);
		}
		return { ok: true as const, id };
	});
}
/** Lets a draft go. The people are the ones it was shown with. */
export async function letGo(ctx: Ctx, id: number, by: Record<string, number | boolean> = {}): Promise<{ ok: boolean; message: string }> {
	const no = await cantSend(ctx);
	if (no) return { ok: false, message: no };
	const m = await messageOf(ctx.db, id);
	if (!m || m.status !== 'draft') return { ok: false, message: m ? 'That message has gone already.' : 'That message is gone.' };
	if (ctx.now.getTime() - new Date(m.created_at).getTime() > GOOD_FOR) return {
		ok: false, message: 'That list was made over an hour ago and people may have come or gone. Look the message over again first.'
	};
	const n = (await counts(ctx.db, id)).waiting;
	if (!n) return { ok: false, message: 'Nobody on that list has an email address.' };
	const r = await ctx.db.run(`UPDATE ${M} SET status = 'sending' WHERE id = ? AND status = 'draft'`, id);
	if (!r.changes) return { ok: false, message: 'That message has gone already.' };
	await ctx.core.audit('group_email_sent', 'group_email', id, { people: n, ...by });
	return { ok: true, message: `On its way to ${n} ${n === 1 ? 'person' : 'people'}${n > A_MINUTE ? `, ${A_MINUTE} a minute` : ''}.` };
}
/** Stops what hasn't been handed over yet. */
export async function stop(ctx: Ctx, id: number, by: Record<string, number | boolean> = {}): Promise<{ ok: boolean; message: string }> {
	const r = await ctx.db.run(`UPDATE ${M} SET status = 'stopped', done_at = ? WHERE id = ? AND status = 'sending'`, ctx.now.toISOString(), id);
	if (!r.changes) return { ok: false, message: 'It isn’t being sent, so there is nothing to stop.' };
	const n = (await counts(ctx.db, id)).waiting;
	await ctx.core.audit('group_email_stopped', 'group_email', id, { left: n, ...by });
	return { ok: true, message: `Stopped. ${n} ${n === 1 ? 'person doesn’t' : 'people don’t'} get it.` };
}
const messageOf = (db: PluginDb, id: number) => db.get<Message>(`SELECT m.*, s.name AS writer FROM ${M} m LEFT JOIN staff s ON s.id = m.created_by WHERE m.id = ?`, id);
interface Counts { waiting: number; sent: number; no_address: number; same_address: number; failed: number }
const counts = async (db: PluginDb, id: number): Promise<Counts> => {
	const c: Counts = { waiting: 0, sent: 0, no_address: 0, same_address: 0, failed: 0 };
	for (const r of await db.all<{ state: keyof Counts; n: number }>(`SELECT state, count(*) AS n FROM ${P} WHERE message_id = ? GROUP BY state`, id)) c[r.state] = Number(r.n);
	return c;
};
/** Why nothing can go now, or null. */
async function cantSend(ctx: Pick<Ctx, 'core'>): Promise<string | null> {
	if (!(await ctx.core.emailReady())) return 'Email is off. Set it up under Settings → Email.';
	return (await ctx.core.autoEmails()).find((e) => e.id === EMAIL)?.on ? null : 'This email is switched off under Settings → Email → Automatic emails.';
}
/** Hands the next few to the program's queue. Once a minute. */
export async function sendSome(ctx: Pick<HookContext, 'db' | 'core' | 'now'>): Promise<number> {
	let room = A_MINUTE;
	for (const m of await ctx.db.all<Message>(`SELECT * FROM ${M} WHERE status = 'sending' ORDER BY id`)) {
		const next = room > 0
			? await ctx.db.all<Person>(
				`SELECT br.id, br.name, br.email FROM ${P} p JOIN borrowers br ON br.id = p.borrower_id WHERE p.message_id = ? AND p.state = 'waiting' ORDER BY p.borrower_id LIMIT ?`,
				m.id, room
			)
			: [];
		for (const p of next) {
			// `once` keeps a copy from going twice if the program stops between the two writes.
			const r = await ctx.core.autoEmail(EMAIL, {
				to: p.email.trim(), once: `${m.id}:${p.id}`, kind: 'group_email', about: { entity: 'group_email', id: Number(m.id) },
				data: { borrower: Number(p.id) }, values: { subject: personal(m.subject, p.name), message: personal(m.body, p.name), name: p.name }
			});
			// Switched off or not set up since: it waits, and goes on when it is back.
			if (r.did === 'off' || r.did === 'email_off') return A_MINUTE - room;
			await ctx.db.run(
				`UPDATE ${P} SET state = ? WHERE message_id = ? AND borrower_id = ?`,
				r.did === 'queued' || r.did === 'before' || r.did === 'taken' ? 'sent' : r.did === 'no_address' ? 'no_address' : 'failed', m.id,
				p.id
			);
			room--;
		}
		if (!(await ctx.db.get(`SELECT 1 AS x FROM ${P} WHERE message_id = ? AND state = 'waiting' LIMIT 1`, m.id))) await ctx.db.run(
			`UPDATE ${M} SET status = 'sent', done_at = ? WHERE id = ? AND status = 'sending'`, ctx.now.toISOString(), m.id
		);
	}
	return A_MINUTE - room;
}

const HREF = `/p/${ID}` as const;
const SCOPE = 'group-email:write', MAY = `${ID}.use`;
const apiScopes: ApiScope[] = [{ key: SCOPE, label: 'Email groups of people', hint: 'Write to everyone on a list, from Group email. Give it only to a program you trust with that.', permission: MAY }];
const apiSchemas = {
	NewGroupEmail: {
		type: 'object', required: ['list', 'subject', 'message'],
		properties: {
			list: { type: 'string', enum: Object.keys(LISTS), description: Object.entries(LISTS).map(([k, v]) => `\`${k}\`: ${v.label.charAt(0).toLowerCase()}${v.label.slice(1)}`).join('; ') + '.' },
			day: {
				type: 'string', format: 'date', description: 'For `pickup` and `back`.'
			}, group: { type: 'string', description: 'For `group`: its name.' }, model_id: { type: 'integer', description: 'For `model`.' },
			subject: { type: 'string', maxLength: LONG.subject }, message: { type: 'string', maxLength: LONG.message, description: '`{name}` becomes each person’s name, here and in the subject.' }
		}
	},
	GroupEmail: {
		type: 'object',
		properties: {
			id: S.id, list: { type: 'string', description: 'Who it is for, in words.' }, subject: S.str, message: S.str, status: {
				type: 'string', enum: ['draft', 'sending', 'sent', 'stopped'], description: 'A draft has gone to nobody.'
			}, created_at: S.time, done_at: nullable(S.time),
			waiting: { type: 'integer', description: 'People it has still to go to.' }, sent: {
				type: 'integer', description: 'Handed to the email queue. Settings → Email says what became of each.'
			}, no_address: { type: 'integer', description: 'People on the list with no email address.' }
		}
	},
	GroupEmails: { type: 'object', properties: { data: listOf(shape('GroupEmail')) } }
};
const shown = async (db: PluginDb, m: Message) => {
	const c = await counts(db, m.id);
	return {
		id: Number(m.id), list: m.label, subject: m.subject, message: m.body, status: m.status, created_at: m.created_at, done_at: m.done_at,
		waiting: c.waiting, sent: c.sent, no_address: c.no_address
	};
};
const changed = (work: typeof letGo) => async (ctx: HookContext, { id, by }: ApiCall) => {
	if (!(await messageOf(ctx.db, id ?? 0))) return notFound('group email');
	const r = await work(ctx, id!, by);
	return r.ok ? ok(await shown(ctx.db, (await messageOf(ctx.db, id!))!)) : fault(409, 'refused', r.message);
};
const apiRoutes: ApiRoute[] = [
	{
		op: 'listGroupEmails', method: 'GET', path: '/group-emails', scope: SCOPE, permission: MAY, summary: 'The last 50 messages to a group', description: 'From the Group email plugin (404 while it isn’t installed).', ok: { status: 200, schema: 'GroupEmails' },
		run: async (ctx) => ok({ data: await Promise.all((await ctx.db.all<Message>(`SELECT * FROM ${M} ORDER BY id DESC LIMIT 50`)).map((m) => shown(ctx.db, m))) })
	},
	{
		op: 'draftGroupEmail', method: 'POST', path: '/group-emails', scope: SCOPE, permission: MAY, writes: true, summary: 'Write a message to a group', description: 'Nothing is sent: the answer says how many people it would go to. Send it within the hour.', body: 'NewGroupEmail', ok: { status: 201, schema: 'GroupEmail' },
		async run(ctx, { body }) {
			const v = fields(body, ['list', 'day', 'group', 'model_id', 'subject', 'message']);
			if (typeof v.list !== 'string' || !Object.hasOwn(LISTS, v.list)) throw new Bad(`\`list\` is one of ${Object.keys(LISTS).join(', ')}.`, 'list');
			const r = await draft(
				ctx,
				{ list: v.list as List, day: textField(v, 'day', 10), group: textField(v, 'group', 200), model: intField(v, 'model_id', 1, 2_000_000_000, undefined) },
				{ subject: textField(v, 'subject', LONG.subject, true)!, message: textField(v, 'message', LONG.message, true)! }
			);
			return r.ok ? ok(await shown(ctx.db, (await messageOf(ctx.db, r.id))!), 201) : fault(422, 'invalid', r.message, r.field === 'model' ? 'model_id' : r.field);
		}
	},
	{
		op: 'sendGroupEmail', method: 'POST', path: '/group-emails/{id}/send', scope: SCOPE, permission: MAY, writes: true, undoes: true,
		summary: 'Send a message to its group', description: 'It can’t be taken back. It goes to the people it was drafted for.',
		idOf: 'The message.', ok: { status: 200, schema: 'GroupEmail' }, run: changed(letGo)
	},
	{
		op: 'stopGroupEmail', method: 'POST', path: '/group-emails/{id}/stop', scope: SCOPE, permission: MAY, writes: true, undoes: true,
		summary: 'Stop a message part of the way', description: 'Whoever hasn’t been sent it yet doesn’t get it.', idOf: 'The message.',
		ok: { status: 200, schema: 'GroupEmail' }, run: changed(stop)
	}
];

const STATE = { sending: 'Going out', sent: 'Sent', stopped: 'Stopped', draft: 'Not sent' } as const;
const howMany = (c: Counts) =>
	[`${c.sent} sent`, c.waiting ? `${c.waiting} to go` : '', c.no_address ? `${c.no_address} with no address` : '', c.failed ? `${c.failed} couldn’t be sent` : ''].filter(Boolean).join(', ');

export const groupEmail: Plugin = {
	id: ID,
	name: 'Group email',
	description: 'One message to everyone who is late, picks up on a day, is in a class or has the same gear, looked over before it goes.',
	version: 1,
	category: 'People',
	bestFor: ['everyone'],
	icon: 'people',
	adds: [
		'Lists the program keeps by itself: late now, out now, a day’s pick-ups, a group, one kind of gear',
		'A preview with everyone it goes to, before anything is sent', 'A few a minute, each to one person, and a way to stop'
	],
	migrations: [mig('001_messages', `CREATE TABLE ${M} (
		id INTEGER PRIMARY KEY, which TEXT NOT NULL, label TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('draft', 'sending', 'sent', 'stopped')), created_at TEXT NOT NULL, created_by INTEGER, done_at TEXT
	);
	CREATE TABLE ${P} (message_id INTEGER NOT NULL REFERENCES ${M}(id) ON DELETE CASCADE, borrower_id INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE, state TEXT NOT NULL, PRIMARY KEY (message_id, borrower_id))`)],
	autoEmails: [{
		key: 'message', label: 'A message to a group', when: 'Staff write to everyone on a list', to: 'Each person on the list, by themselves', without: 'Nobody can be written to from Group email.',
		subject: '{{subject}}', body: '{{message}}\n\n{{business}}', placeholders: [
			{ key: 'subject', label: 'the subject' }, { key: 'message', label: 'the message' }, { key: 'name', label: 'the person’s name' }
		]
	}],
	events: [
		{ type: `${ID}.sent`, label: 'A message to a group was sent', actions: ['group_email_sent'] },
		{ type: `${ID}.stopped`, label: 'A message to a group was stopped', actions: ['group_email_stopped'] }
	],
	apiScopes,
	apiSchemas,
	apiRoutes,
	menu: [{ label: 'Group email', href: HREF, group: 'communication', icon: 'people' }],
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${M} WHERE status = 'sending'`))!.n);
		return n ? `${n === 1 ? 'A message is' : `${n} messages are`} still going out. Uninstalled, whoever hasn’t been sent it yet waits until it is installed again.` : null;
	},
	hooks: {
		async tick(ctx) {
			await sendSome(ctx);
			// A draft nobody sent holds a list of people for no reason.
			await ctx.db.run(`DELETE FROM ${M} WHERE status = 'draft' AND created_at < ?`, new Date(ctx.now.getTime() - 7 * 86400_000).toISOString());
		}
	},
	pages: inSiteWords({
		'': {
			async load(ctx: PageContext) {
				const from = await messageOf(ctx.db, Number(intOf(ctx.url.searchParams, 'from') ?? 0)), was = from ? (JSON.parse(from.which) as Which) : null;
				const groups = await ctx.db.all<{ g: string }>("SELECT DISTINCT group_name AS g FROM borrowers WHERE group_name <> '' ORDER BY group_name"),
					models = await ctx.db.all<{ id: number; name: string }>('SELECT id, name FROM models ORDER BY lower(name)');
				const no = await cantSend(ctx), blocks: Block[] = no ? [notice('warn', 'Nothing can be sent now', no)] : [];
				const lists = (Object.keys(LISTS) as List[]).filter((k) => (k !== 'group' || groups.length) && (k !== 'model' || models.length));
				const only = (value: List) => ({ showWhen: { field: 'list', value } });
				blocks.push({
					type: 'form', title: from ? 'Change the message' : 'Write to a group', action: 'look', submit: 'Look it over',
					fields: [
						{ name: 'list', label: 'Everyone who', type: 'select', required: true, value: was?.list, options: lists.map((value) => ({ value, label: LISTS[value].label })) },
						{ name: 'pickup_day', label: 'The day they pick up', type: 'date', value: (was?.list === 'pickup' && was.day) || toDay(ctx.now, ctx.zone), optionalText: false, ...only('pickup') },
						{ name: 'back_day', label: 'The day they bring it back', type: 'date', value: (was?.list === 'back' && was.day) || toDay(ctx.now, ctx.zone), optionalText: false, ...only('back') },
						...(groups.length
							? [{
								name: 'group', label: 'The class or group', type: 'select' as const, value: was?.group,
								options: groups.map((g) => ({ value: g.g, label: g.g })), optionalText: false as const, ...only('group')
							}]
							: []),
						...(models.length
							? [{
								name: 'model', label: 'The gear', type: 'select' as const, search: true, value: was?.model,
								options: models.map((m) => ({ value: Number(m.id), label: m.name })), optionalText: false as const, ...only('model')
							}]
							: []),
						{ name: 'subject', label: 'Subject', type: 'text', required: true, value: from?.subject },
						{
							name: 'message', label: 'Message', type: 'textarea', required: true, value: from?.body,
							hint: 'Write {name} where each person’s name goes. For news about bookings, not advertising: there is no way to unsubscribe from it.'
						}
					]
				});
				const past = await ctx.db.all<Message>(`SELECT m.*, s.name AS writer FROM ${M} m LEFT JOIN staff s ON s.id = m.created_by WHERE m.status <> 'draft' ORDER BY m.id DESC LIMIT 50`);
				blocks.push({
					type: 'table', caption: 'Sent before', columns: ['Message', 'To', 'By', 'How it went'], empty: 'Nothing has been sent to a group yet.',
					rows: await Promise.all(
						past.map(async (m) =>
							({ cells: [
								{ text: m.subject, href: `${HREF}/message?id=${m.id}` }, m.label,
								{ text: m.writer ?? 'An app', note: when(m.created_at, ctx.zone) },
								{ text: STATE[m.status], note: howMany(await counts(ctx.db, m.id)) }
							] }))
					)
				});
				return { title: 'Group email', intro: 'One message to everyone on a list. You see who gets it before anything goes.', blocks };
			},
			actions: {
				async look(ctx) {
					const values = kept(ctx.form, ['list', 'pickup_day', 'back_day', 'group', 'model', 'subject', 'message']), list = str(ctx.form, 'list') as List;
					if (!Object.hasOwn(LISTS, list)) return refuse('Choose who it is for.', 'list', values);
					const dayBox = `${list === 'back' ? 'back' : 'pickup'}_day`;
					const r = await draft(
						ctx, { list, day: str(ctx.form, dayBox, 10), group: str(ctx.form, 'group'), model: intOf(ctx.form, 'model') ?? undefined },
						{ subject: str(ctx.form, 'subject', LONG.subject + 1), message: str(ctx.form, 'message', LONG.message + 1).replace(/\r\n/g, '\n') }
					);
					return r.ok ? { redirect: `${HREF}/message?id=${r.id}` } : refuse(r.message, r.field === 'day' ? dayBox : r.field, values);
				}
			}
		},
		message: {
			async load(ctx: PageContext) {
				const m = await messageOf(ctx.db, Number(intOf(ctx.url.searchParams, 'id') ?? 0));
				if (!m) return {
					title: 'Group email',
					blocks: [notice('info', 'That message is gone', 'A message nobody sent is kept for a week.'), { type: 'links', items: [{ label: 'Write another', href: HREF }] }]
				};
				const people = await ctx.db.all<Person & { state: string }>(
					`SELECT br.id, br.name, br.email, p.state FROM ${P} p JOIN borrowers br ON br.id = p.borrower_id WHERE p.message_id = ? ORDER BY lower(br.name), br.id`,
					m.id
				);
				const c = await counts(ctx.db, m.id), first = people.find((p) => p.state === 'waiting') ?? people[0], name = first?.name ?? 'Ada Park', no = m.status === 'draft' ? await cantSend(ctx) : null;
				const say = (s: string) =>
					({
						waiting: m.status === 'draft' ? 'Gets it' : m.status === 'stopped' ? 'Didn’t get it' : 'To go', sent: 'Sent',
						no_address: 'No email address', same_address: 'Same address as someone above', failed: 'Couldn’t be sent'
					})[s] ?? s;
				const blocks: Block[] = [];
				if (no) blocks.push(notice('warn', 'It can’t be sent now', no));
				if (m.status === 'draft') blocks.push(
					!c.waiting
						? notice('warn', 'Nobody on this list has an email address', 'Add one on a person’s page, or call them.')
						: notice(
							'info', `Goes to ${c.waiting} ${c.waiting === 1 ? 'person' : 'people'}`,
							[
								c.no_address ? `${c.no_address} on the list ${c.no_address === 1 ? 'has' : 'have'} no email address.` : '',
								'Each gets their own email. Once it goes it can’t be taken back.'
							].filter(Boolean).join(' ')
						)
				);
				else blocks.push(notice(m.status === 'stopped' ? 'warn' : 'ok', STATE[m.status], `${howMany(c)}. Settings → Email says what became of each.`));
				blocks.push({
					type: 'section', title: m.status === 'draft' ? `As ${name} will read it` : `As ${name} read it`,
					blocks: [{ type: 'facts', items: [{ label: 'Subject', value: personal(m.subject, name) }] }, ...personal(m.body, name).split(/\n{2,}/).map((text) => ({ type: 'text' as const, text }))]
				});
				if (m.status === 'draft' && !no && c.waiting) blocks.push({
					type: 'form', action: 'send', submit: `Send it to ${c.waiting} ${c.waiting === 1 ? 'person' : 'people'}`,
					fields: [{ name: 'id', label: '', type: 'hidden', value: Number(m.id) }]
				});
				if (m.status === 'sending') blocks.push({ type: 'form', action: 'stop', submit: 'Stop the rest', tone: 'danger', fields: [{ name: 'id', label: '', type: 'hidden', value: Number(m.id) }] });
				blocks.push({
					type: 'links',
					items: [
						m.status === 'draft' ? { label: 'Change it', href: `${HREF}?from=${m.id}` } : { label: 'Write another like it', href: `${HREF}?from=${m.id}` },
						{ label: 'Back to Group email', href: HREF }
					]
				});
				blocks.push({
					type: 'table', caption: `${m.label} (${people.length})`, columns: ['Who', 'Email', ''],
					rows: people.map((p) =>
						({ cells: [{ text: p.name, href: `/borrowers/${p.id}` }, p.email || '', { text: say(p.state), ...(p.state === 'no_address' || p.state === 'failed' ? { tone: 'warn' as const } : {}) }] }))
				});
				return { title: m.status === 'draft' ? 'Look it over' : 'A message to a group', blocks };
			},
			actions: {
				send: (ctx) => letGo(ctx, intOf(ctx.form, 'id') ?? 0),
				stop: (ctx) => stop(ctx, intOf(ctx.form, 'id') ?? 0)
			}
		}
	})
};
