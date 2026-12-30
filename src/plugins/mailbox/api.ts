// Mail in the API: for a person signed in from an app, and for workflows, which act as whoever published them. A key is
// nobody, so it has no mailbox: it reads what people shared, and nothing else.
import type { ApiContext as Ctx } from '../../lib/types/plugin-context.ts';
import { Bad, fault, fields, intField, intParam, like, listOf, MAX_ID, notFound, nullable, ok, oneOf, paged, S, textField } from '../../lib/api-kit.ts';
import type { ApiRoute, ApiScope } from '../../lib/plugin-api.ts';
import { answerOnly, wordsPart } from './mime.ts';
import { labelsOf, tag } from './labels.ts';
import { begin, send } from './send.ts';
import { aboutFor, share, unshare, type Shared, type SharedMail } from './share.ts';
import { act, ACT_WORDS, isFile, wordsFor, type Act } from './sync.ts';
import { B, boxesOf, boxOf, F, folderKind, foldersOf, H, HM, M, piecesOf, went, why, type Box, type Mail } from './store.ts';

const READ = 'mail:read', WRITE = 'mail:write';
/** These lists run from the newest to the oldest, so the next page is what is older. */
const NEWEST = [
	{ name: 'limit', type: 'integer', description: 'How many to answer, 1 to 200 (50 when left out).' },
	{ name: 'after', type: 'integer', description: 'Pass the last answer’s `next_after` to read the next page, the older ones.' }
] as const;
const paging = (q: URLSearchParams) => ({ limit: intParam(q, 'limit', 1, 200) ?? 50, after: intParam(q, 'after', 0) ?? 0 });
export const apiScopes: ApiScope[] = [
	{ key: READ, label: 'Read shared conversations', hint: 'A key reads what people shared out of their mailboxes. Somebody signed in from an app reads their own mail too.', permission: 'mailbox.use' },
	{ key: WRITE, label: 'Send and sort their own mail', hint: 'For a person signed in from an app. A key has no mailbox, so it is refused.', permission: 'mailbox.use' }
];
const DO = [...Object.keys(ACT_WORDS), 'label', 'unlabel'];
const person = { type: 'object', properties: { name: S.str, email: S.str } };
const mailProps = {
	id: S.id, from: person, to: listOf(person), cc: listOf(person), at: S.time,
	text: { type: 'string', description: 'Its words, without the emails it carries along.' },
	earlier: { type: 'string', description: 'What it carries along from before.' },
	files: listOf({ type: 'object', properties: { name: S.str, type: S.str, bytes: S.int } }), draft: S.yes, mine: S.yes
};
const talk = {
	id: { ...S.id, description: 'Its newest email, to ask for the conversation by.' }, mailbox: S.id, folder: S.str, subject: S.str,
	from: person, first_words: S.str, at: S.time, emails: S.int, unread: S.yes, starred: S.yes, files: S.yes, labels: listOf(S.str)
};
export const apiSchemas = {
	Mailboxes: {
		type: 'object',
		properties: {
			mailboxes: listOf({
				type: 'object',
				properties: {
					id: S.id, address: S.str, state: { type: 'string', enum: ['on', 'stopped'] }, problem: S.str, checked_at: nullable(S.time),
					folders: listOf({ type: 'object', properties: { id: S.id, name: S.str, kind: { type: 'string', enum: ['inbox', 'sent', 'drafts', 'archive', 'trash', 'junk', 'other'] } } })
				}
			}),
			labels: { ...listOf(S.str), description: 'This person’s own.' }
		}
	},
	MailConversation: { type: 'object', properties: talk },
	MailConversationWhole: {
		type: 'object',
		properties: {
			id: S.id, mailbox: S.id, subject: S.str, labels: listOf(S.str), emails: listOf({ type: 'object', properties: mailProps }),
			shared: listOf({ type: 'object', properties: { id: S.id, about: S.str } })
		}
	},
	MailStep: {
		type: 'object', required: ['do'],
		properties: {
			do: { type: 'string', enum: DO },
			label: { type: 'string', maxLength: 40, description: 'The label’s name, for `label` and `unlabel`.' },
			folder: { type: 'integer', minimum: 1, description: 'The folder to `move` it to.' }
		}
	},
	MailDone: { type: 'object', properties: { changed: { ...S.int, description: 'How many conversations it changed: 0 when it was so already.' } } },
	NewMail: {
		type: 'object', required: ['to', 'text'],
		properties: {
			to: { type: 'string', maxLength: 10_000, description: 'Addresses with commas between them, with or without names.' },
			cc: { type: 'string', maxLength: 10_000 }, bcc: { type: 'string', maxLength: 10_000 }, subject: { type: 'string', maxLength: 300 },
			text: { type: 'string', maxLength: 100_000 },
			signature: { type: 'boolean', description: 'Put this person’s signature under it. Yes when left out.' }
		}
	},
	MailAnswer: {
		type: 'object', required: ['text'],
		properties: {
			text: { type: 'string', maxLength: 100_000 }, all: { type: 'boolean', description: 'To everybody it went to, not only who wrote.' },
			signature: { type: 'boolean', description: 'Yes when left out.' }
		}
	},
	MailSent: { type: 'object', properties: { message_id: S.str, to: listOf(S.str), copy_kept: { ...S.yes, description: 'It stands with their sent mail.' } } },
	MailAbout: { type: 'object', properties: { about: listOf({ type: 'object', properties: { kind: S.str, id: S.id, label: S.str } }) } },
	MailShare: {
		type: 'object', required: ['kind', 'id'],
		properties: { kind: { type: 'string', maxLength: 40, description: 'As `GET /mail/{id}/about` names it: `booking`, `crm_company`.' }, id: { type: 'integer', minimum: 1 } }
	},
	SharedConversation: {
		type: 'object',
		properties: { id: S.id, subject: S.str, about_kind: S.str, about_id: S.id, about: S.str, shared_by: nullable(S.id), at: { ...S.time, description: 'When its newest email came.' }, emails: S.int }
	},
	SharedConversationWhole: {
		type: 'object',
		properties: {
			id: S.id, subject: S.str, about_kind: S.str, about_id: S.id, about: S.str, shared_by: nullable(S.id), at: S.time,
			emails: listOf({ type: 'object', properties: { id: S.id, from_name: S.str, from_email: S.str, to: S.str, at: S.time, text: S.str, files: { type: 'string', description: 'Their names.' } } })
		}
	}
} as const;

const NOBODY = 'A key has no mailbox. Sign in from an app, or read what was shared (`GET /shared-mail`).';
const nobody = () => fault(409, 'refused', NOBODY);
/** A person's email by its number, with the mailbox it is in. Somebody else's isn't there. */
async function mailOf(ctx: Ctx, id: number): Promise<{ box: Box; mail: Mail & { kind: string } } | null> {
	const mail = await ctx.db.get<Mail & { kind: string }>(
		`SELECT m.*, f.kind FROM ${M} m JOIN ${B} b ON b.id = m.box_id JOIN ${F} f ON f.id = m.folder_id WHERE m.id = ? AND b.staff_id = ?`, id,
		ctx.staffId ?? 0
	),
		box = mail && (await boxOf(ctx.db, ctx.staffId, Number(mail.box_id)));
	return box && mail ? { box, mail } : null;
}
const names = async (ctx: Ctx, box: Box, thread: string) => {
	const on = new Set((await ctx.db.all<{ label_id: number }>(`SELECT label_id FROM p_mailbox_tagged WHERE box_id = ? AND thread = ?`, box.id, thread)).map((r) => Number(r.label_id)));
	return (await labelsOf(ctx.db, ctx.staffId)).filter((l) => on.has(l.id)).map((l) => l.name);
};
const sent = (r: Awaited<ReturnType<typeof send>>) =>
	(r.ok ? ok({ message_id: r.id, to: r.to, copy_kept: r.kept }) : fault(r.field ? 422 : 409, r.field ? 'invalid' : 'refused', r.message, r.field === 'body' ? 'text' : r.field));
const sharedRow = (h: Shared) =>
	({ id: Number(h.id), subject: h.subject, about_kind: h.about_kind, about_id: Number(h.about_id), about: h.about_label, shared_by: h.shared_by === null ? null : Number(h.shared_by), at: h.last_at });
const flag = (v: unknown, field: string, d: boolean) => { if (v === undefined) return d; if (typeof v !== 'boolean') throw new Bad(`\`${field}\` must be true or false.`, field); return v; };

export const apiRoutes: ApiRoute[] = [
	{ op: 'listMailboxes', method: 'GET', path: '/mailboxes', scope: READ, summary: 'List your mailboxes', description: 'Those of the person who asks, with their folders and labels.', ok: { status: 200, schema: 'Mailboxes' }, async run(ctx) {
		if (ctx.staffId === null) return nobody();
		const boxes = await boxesOf(ctx.db, ctx.staffId);
		return ok({
			mailboxes: await Promise.all(
				boxes.map(async (b) =>
					({
						id: Number(b.id), address: b.address, state: b.state, problem: b.problem, checked_at: b.checked_at,
						folders: (await foldersOf(ctx.db, Number(b.id))).map((f) => ({ id: Number(f.id), name: f.name, kind: f.kind }))
					}))
			),
			labels: (await labelsOf(ctx.db, ctx.staffId)).map((l) => l.name)
		});
	} },
	{ op: 'listMailConversations', method: 'GET', path: '/mailboxes/{id}/conversations', scope: READ, summary: 'List conversations in a mailbox', description: 'Of one folder, the inbox when none is named, the last that came in first. What is kept here: the last 30 days before it was connected, and all since.', query: [
		{ name: 'folder', type: 'integer', description: 'Only this folder of `GET /mailboxes`.' },
		{ name: 'show', type: 'string', values: ['unread', 'starred', 'files'], description: 'Only these.' },
		{ name: 'q', type: 'string', description: 'Words in the subject, the first words, or who wrote.' }, ...NEWEST
	], ok: { status: 200, schema: 'MailConversation', list: true }, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const box = await boxOf(ctx.db, ctx.staffId, c.id!), { limit, after } = paging(c.query);
		if (!box) return notFound('mailbox');
		const want = intParam(c.query, 'folder'), folder = want ? (await foldersOf(ctx.db, c.id!)).find((f) => Number(f.id) === want) : await folderKind(ctx.db, c.id!, 'inbox');
		if (!folder) return want ? notFound('folder') : ok({ data: [], next_after: null });
		const show = oneOf(c.query, 'show', ['unread', 'starred', 'files']), q = (c.query.get('q') ?? '').trim().toLowerCase().slice(0, 100), args: Array<string | number> = [Number(folder.id)];
		const fits = `m.folder_id = ?${show === 'unread' ? ' AND m.seen = 0' : show === 'starred' ? ' AND m.starred = 1' : show === 'files' ? ' AND m.files > 0' : ''}`;
		if (q) args.push(like(q), like(q), like(q), like(q));
		// By when it came, not by its number: older mail can be read in after newer.
		const last = after ? await ctx.db.get<{ at: string }>(`SELECT at FROM ${M} WHERE id = ?`, after) : null;
		const rows = await ctx.db.all<Mail>(
			`SELECT m.* FROM ${M} m WHERE ${fits}${q ? ` AND (lower(m.subject) LIKE ? ESCAPE '\\' OR lower(m.from_name) LIKE ? ESCAPE '\\' OR m.from_email LIKE ? ESCAPE '\\' OR lower(m.first_words) LIKE ? ESCAPE '\\')` : ''} AND NOT EXISTS (SELECT 1 FROM ${M} x WHERE x.folder_id = m.folder_id AND x.thread = m.thread AND (x.at > m.at OR (x.at = m.at AND x.id > m.id)))${last ? ' AND (m.at < ? OR (m.at = ? AND m.id < ?))' : ''} ORDER BY m.at DESC, m.id DESC LIMIT ?`,
			...args, ...(last ? [last.at, last.at, after] : []), limit + 1
		);
		return ok(
			paged(
				await Promise.all(
					rows.map(async (m) => {
						const all = await ctx.db.all<Mail>(`SELECT * FROM ${M} WHERE folder_id = ? AND thread = ? ORDER BY at`, folder.id, m.thread);
						return {
							id: Number(m.id), mailbox: Number(box.id), folder: folder.name, subject: all[0]?.subject || m.subject,
							from: { name: m.from_name, email: m.from_email }, first_words: m.first_words, at: m.at, emails: all.length,
							unread: all.some((x) => !Number(x.seen)), starred: all.some((x) => Number(x.starred)),
							files: all.some((x) => Number(x.files)), labels: await names(ctx, box, m.thread)
						};
					})
				),
				limit
			)
		);
	} },
	{ op: 'getMailConversation', outside: true, method: 'GET', path: '/mail/{id}', scope: READ, summary: 'Read a conversation', description: 'Every email of the conversation this one is in, oldest first, fetched from the mail server. Reading it here doesn’t mark it as read.', idOf: 'The number of any email in it.', ok: {
		status: 200, schema: 'MailConversationWhole'
	}, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const at = await mailOf(ctx, c.id!);
		if (!at) return notFound('email');
		const list = await ctx.db.all<Mail & { kind: string }>(
			`SELECT m.*, f.kind FROM ${M} m JOIN ${F} f ON f.id = m.folder_id WHERE m.box_id = ? AND m.thread = ?${['trash', 'junk'].includes(at.mail.kind) ? '' : " AND f.kind NOT IN ('trash', 'junk')"} ORDER BY m.at, m.id`,
			at.box.id, at.mail.thread
		),
			mails = [...Map.groupBy(list, (m) => m.message_id).values()].map((l) => l[0]).slice(-50);
		let words: Map<number, string>;
		try { words = await wordsFor(ctx, at.box, mails); } catch (e) { return fault(409, 'refused', why(e)); }
		return ok({
			id: c.id!, mailbox: Number(at.box.id), subject: mails[0].subject, labels: await names(ctx, at.box, at.mail.thread),
			shared: (await ctx.db.all<Shared>(`SELECT * FROM ${H} WHERE box_id = ? AND thread = ? ORDER BY id`, at.box.id, at.mail.thread)).map((h) => ({ id: Number(h.id), about: h.about_label })),
			emails: mails.map((m) => {
				const s = answerOnly(words.get(Number(m.id)) ?? m.first_words), p = went(m), pieces = piecesOf(m), own = wordsPart(pieces);
				return {
					id: Number(m.id), from: { name: m.from_name, email: m.from_email }, to: p.to, cc: p.cc, at: m.at, text: s.said, earlier: s.before,
					files: pieces.filter((x) => isFile(x, own)).map((x) => ({ name: x.filename || x.type, type: x.type, bytes: x.size })),
					draft: m.kind === 'drafts', mine: m.from_email === at.box.address
				};
			})
		});
	} },
	{ op: 'changeMailConversation', outside: true, method: 'POST', path: '/mail/{id}/do', scope: WRITE, writes: true, undoes: true, summary: 'Sort a conversation', description: 'Star it, mark it as read or unread, archive it, move it to the trash, to junk or to another folder, put a label on it or take one off. The mail server does it first.', idOf: 'The number of any email in it.', body: 'MailStep', ok: { status: 200, schema: 'MailDone' }, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const b = fields(c.body, ['do', 'label', 'folder']), what = textField(b, 'do', 20, true)!, at = await mailOf(ctx, c.id!);
		if (!DO.includes(what)) throw new Bad(`\`do\` must be one of ${DO.join(', ')}.`, 'do');
		if (!at) return notFound('email');
		if (what === 'label' || what === 'unlabel') {
			const name = textField(b, 'label', 40), l = (await labelsOf(ctx.db, ctx.staffId)).find((x) => x.name.toLowerCase() === (name ?? '').toLowerCase());
			if (!l) throw new Bad('That isn’t one of their labels. `GET /mailboxes` lists them.', 'label');
			const r = await tag(ctx, at.box, [at.mail.thread], l.id, what === 'label');
			return r.ok ? ok({ changed: r.count }) : fault(409, 'refused', r.message);
		}
		const to = intField(b, 'folder', 1, MAX_ID, undefined);
		if (what === 'move' && !to) throw new Bad('Say which folder.', 'folder');
		const r = await act(ctx, at.box, Number(at.mail.folder_id), [at.mail.thread], what as Act, to);
		return r.ok ? ok({ changed: r.count }) : fault(409, 'refused', r.message);
	} },
	{ op: 'sendMail', outside: true, method: 'POST', path: '/mailboxes/{id}/send', scope: WRITE, writes: true, summary: 'Send an email from your own address', description: 'By the person’s own mail server, and kept with their sent mail. Send an `Idempotency-Key`, so asking twice sends once.', body: 'NewMail', ok: { status: 200, schema: 'MailSent' }, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const b = fields(c.body, ['to', 'cc', 'bcc', 'subject', 'text', 'signature']),
			box = await boxOf(ctx.db, ctx.staffId, c.id!),
			text = textField(b, 'text', 100_000, true)!,
			sign = flag(b.signature, 'signature', true);
		if (!box) return notFound('mailbox');
		return sent(
			await send(
				ctx, c.id!,
				{
					to: textField(b, 'to', 10_000) ?? '', cc: textField(b, 'cc', 10_000) ?? '', bcc: textField(b, 'bcc', 10_000) ?? '',
					subject: textField(b, 'subject', 300) ?? '', body: sign && box.signature ? `${text}\n\n${box.signature}` : text, files: [],
					carry: [], answers: null, draft: null
				},
				crypto.randomUUID()
			)
		);
	} },
	{ op: 'answerMail', outside: true, method: 'POST', path: '/mail/{id}/answer', scope: WRITE, writes: true, summary: 'Answer an email', description: 'From the mailbox it is in, in the same conversation, with the email it answers quoted under it.', body: 'MailAnswer', ok: { status: 200, schema: 'MailSent' }, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const b = fields(c.body, ['text', 'all', 'signature']),
			text = textField(b, 'text', 100_000, true)!,
			all = flag(b.all, 'all', false),
			sign = flag(b.signature, 'signature', true),
			at = await mailOf(ctx, c.id!);
		if (!at) return notFound('email');
		try {
			const w = (await begin(ctx, sign ? at.box : { ...at.box, signature: '' }, { how: all ? 'all' : 'reply', mail: at.mail })).values;
			return sent(await send(ctx, Number(at.box.id), { ...w, body: `${text}${w.body}`, files: [] }, crypto.randomUUID()));
		} catch (e) { return fault(409, 'refused', why(e)); }
	} },
	{ op: 'findMailAbout', method: 'GET', path: '/mail/{id}/about', scope: READ, summary: 'What a conversation may be about', description: 'Bookings, and companies, people or deals where the CRM is on, of the addresses in it. `q` looks for others.', query: [{
		name: 'q', type: 'string', description: 'A name, or a booking’s number.'
	}], ok: { status: 200, schema: 'MailAbout' }, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const at = await mailOf(ctx, c.id!);
		return at
			? ok({ about: (await aboutFor(ctx, await others(ctx, at.box, at.mail.thread), (c.query.get('q') ?? '').slice(0, 80))).map(({ kind, id, label }) => ({ kind, id, label })) })
			: notFound('email');
	} },
	{ op: 'shareMail', outside: true, method: 'POST', path: '/mail/{id}/share', scope: WRITE, writes: true, summary: 'Share a conversation with the team', description: 'Copies it, for one record it is about. Everybody who may open Mailboxes can read it then, and what comes later in it.', body: 'MailShare', ok: {
		status: 200, schema: 'SharedConversation'
	}, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const b = fields(c.body, ['kind', 'id']), kind = textField(b, 'kind', 40, true)!, id = intField(b, 'id', 1, MAX_ID, 0), at = await mailOf(ctx, c.id!);
		if (!at) return notFound('email');
		const label = kind === 'booking' ? await aboutFor(ctx, [], String(id)) : await aboutFor(ctx, await others(ctx, at.box, at.mail.thread)),
			a = label.find((x) => x.kind === kind && x.id === id) ?? (await aboutFor(ctx, [], `#${id}`)).find((x) => x.kind === kind && x.id === id);
		if (!a) throw new Bad('Nothing of that kind has this number. `GET /mail/{id}/about` lists what it may be about.', 'id');
		const r = await share(ctx, at.box, at.mail.thread, a);
		if (!r.ok) return fault(409, 'refused', r.message);
		return ok(await sharedNow(ctx, r.id));
	} },
	{ op: 'listSharedMail', method: 'GET', path: '/shared-mail', scope: READ, summary: 'List shared conversations', description: 'What people shared out of their mailboxes, the last that was shared first.', query: [
		{ name: 'about_kind', type: 'string', description: 'Only about this kind of record.' },
		{ name: 'about_id', type: 'integer', description: 'And this one of them.' }, ...NEWEST
	], ok: { status: 200, schema: 'SharedConversation', list: true }, async run(ctx, c) {
		const { limit, after } = paging(c.query), kind = c.query.get('about_kind'), id = intParam(c.query, 'about_id'), w: string[] = [], args: Array<string | number> = [];
		if (kind) { w.push('h.about_kind = ?'); args.push(kind); }
		if (id) { w.push('h.about_id = ?'); args.push(id); }
		if (after) { w.push('h.id < ?'); args.push(after); }
		const rows = await ctx.db.all<Shared & { n: number }>(
			`SELECT h.*, (SELECT count(*) FROM ${HM} m WHERE m.shared_id = h.id) AS n FROM ${H} h${w.length ? ` WHERE ${w.join(' AND ')}` : ''} ORDER BY h.id DESC LIMIT ?`,
			...args, limit + 1
		);
		return ok(paged(rows.map((h) => ({ ...sharedRow(h), emails: Number(h.n) })), limit));
	} },
	{ op: 'getSharedMail', method: 'GET', path: '/shared-mail/{id}', scope: READ, summary: 'Read a shared conversation', ok: { status: 200, schema: 'SharedConversationWhole' }, async run(ctx, c) {
		const h = await ctx.db.get<Shared>(`SELECT * FROM ${H} WHERE id = ?`, c.id!);
		return h
			? ok({
				...sharedRow(h),
				emails: (await ctx.db.all<SharedMail>(`SELECT * FROM ${HM} WHERE shared_id = ? ORDER BY at, id`, c.id!)).map((m) =>
					({ id: Number(m.id), from_name: m.from_name, from_email: m.from_email, to: m.to_words, at: m.at, text: m.words, files: m.file_names }))
			})
			: notFound('shared conversation');
	} },
	{ op: 'stopSharingMail', method: 'DELETE', path: '/shared-mail/{id}', scope: WRITE, writes: true, undoes: true, summary: 'Stop sharing a conversation', description: 'Takes the copy away for everybody. Whoever shared it may, and an administrator.', ok: {
		status: 200, schema: 'SharedConversation'
	}, async run(ctx, c) {
		if (ctx.staffId === null) return nobody();
		const now = await sharedNow(ctx, c.id!);
		if (!now) return notFound('shared conversation');
		const r = await unshare(ctx, c.id!, !!c.can?.('mailbox.admin'));
		return r.ok ? ok(now) : fault(403, 'not_allowed', r.message);
	} }
];
/** Everybody in a conversation but its owner. */
async function others(ctx: Ctx, box: Box, thread: string): Promise<string[]> {
	const l = await ctx.db.all<Mail>(`SELECT * FROM ${M} WHERE box_id = ? AND thread = ?`, box.id, thread);
	return [...new Set(l.flatMap((m) => { const p = went(m); return [m.from_email, ...p.to.map((x) => x.email), ...p.cc.map((x) => x.email)]; }))].filter((e) => e && e !== box.address);
}
async function sharedNow(ctx: Ctx, id: number) {
	const h = await ctx.db.get<Shared & { n: number }>(`SELECT h.*, (SELECT count(*) FROM ${HM} m WHERE m.shared_id = h.id) AS n FROM ${H} h WHERE h.id = ?`, id);
	return h ? { ...sharedRow(h), emails: Number(h.n) } : null;
}
