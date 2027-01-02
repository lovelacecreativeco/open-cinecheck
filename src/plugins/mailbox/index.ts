// Mailboxes: each person's own email, read, answered and sorted beside the work it is about. The mail stays at its mail
// service; what is shown of it here is only ever shown to its owner, until they share a conversation (share.ts).
import { plural as count } from '../../lib/format.ts';
import type { HookContext, Plugin } from '../../lib/plugin-api.ts';
import { intOf } from '../kit.ts';
import { apiRoutes, apiSchemas, apiScopes } from './api.ts';
import { homeWidgets, newest } from './home.ts';
import { conversationPdf, labelsPage, listPage, readPage, settingsPage, sharedPage, templatesPage, writePage } from './pages.ts';
import { sendAs } from './send.ts';
import { sharedAbout } from './share.ts';
import { fileFrom, tick } from './sync.ts';
import { B, boxesOf, boxOf, H, ID, keepBox, letGo, M, migrations, type Mail } from './store.ts';

export const mailbox: Plugin = {
	id: ID,
	name: 'Mailboxes',
	description: 'Your own email inside the program: read, answer and sort it here, and share a conversation on the booking, company or deal it is about.',
	version: 1,
	category: 'Connections',
	bestFor: ['rental', 'everyone'],
	worksWith: [
		{ id: 'crm', line: 'a shared conversation stands on the company, the person or the deal, and an email becomes one of them' },
		{ id: 'google', line: 'people connect Gmail with a sign-in' }, { id: 'microsoft', line: 'people connect Outlook with a sign-in' },
		{ id: 'pricing', line: 'invoices and quotes go from your own address when you choose' }
	],
	icon: 'mail',
	adds: [
		'Gmail, Outlook, iCloud and any mail service with IMAP, one or several for each person',
		'Private: only its owner sees a mailbox, administrators included', 'Labels with rules, templates, search, drafts and files',
		'Sharing one conversation with the team, about a booking, a company or a deal'
	],
	settings: [
		{
			key: 'every', label: 'Minutes between looks for new email', type: 'number', default: 2, min: 1, max: 60,
			hint: 'For everybody’s mailboxes. Some mail services slow down who asks more often than every two minutes.'
		},
		{
			key: 'own_servers', label: 'Mail servers on your own network', type: 'textarea', default: '',
			hint: 'One a line, with its port: mail.example.org:993. People can only connect to mail servers on the internet, on the usual ports with encryption, except these. Put “plain” after one that has no encryption.'
		}
	],
	migrations,
	menu: [{
		label: 'Mailboxes', href: `/p/${ID}`, group: 'communication', icon: 'mail',
		sub: async (ctx: HookContext) =>
			((await boxesOf(ctx.db, ctx.staffId)).length
				? [
					// Its folders stand on the page itself, one beside the other.
					{ label: 'Shared', href: `/p/${ID}/shared` },
					{ label: 'Labels', href: `/p/${ID}/labels` }, { label: 'Templates', href: `/p/${ID}/templates` },
					{ label: 'Settings', href: `/p/${ID}/settings` }
				]
				: [{ label: 'Shared', href: `/p/${ID}/shared` }])
	}],
	pages: {
		'': { ...listPage, actions: { ...listPage.actions, connect: settingsPage.actions!.connect } }, read: readPage, write: writePage,
		settings: settingsPage, labels: labelsPage, templates: templatesPage, shared: sharedPage
	},
	files: {
		'conversation.pdf': { make: conversationPdf },
		file: {
			async make(ctx) {
				const mail = await ctx.db.get<Mail>(`SELECT m.* FROM ${M} m JOIN ${B} b ON b.id = m.box_id WHERE m.id = ? AND b.staff_id = ?`, intOf(ctx.url.searchParams, 'mail') ?? 0, ctx.staffId),
					box = mail && (await boxOf(ctx.db, ctx.staffId, Number(mail.box_id)));
				const got = box ? await fileFrom(ctx, box, mail, ctx.url.searchParams.get('part') ?? '').catch(() => null) : null;
				if (!got) return {
					filename: 'missing.txt', type: 'text/plain', body: '',
					missing: 'That file couldn’t be fetched. The email may have been moved or deleted at the mail service, or it is more than 25 MB.'
				};
				return { filename: got.p.filename || 'file', type: got.p.type === 'application/pdf' ? 'application/pdf' : 'application/octet-stream', body: new Uint8Array(got.bytes) };
			}
		}
	},
	events: [
		{ type: 'shared', label: 'A conversation is shared with the team', actions: ['mail_shared'] },
		{ type: 'shared_mail_came', label: 'An email comes in to a shared conversation', actions: ['mail_shared_in'] },
		{ type: 'labeled', label: 'An email gets a label that tells workflows', actions: ['mail_labeled'] },
		{ type: 'sent', label: 'Somebody sends an email from their mailbox', actions: ['mail_sent'] }
	],
	apiRoutes, apiScopes, apiSchemas,
	homeWidgets,
	provides: {
		/** A link to write to somebody (`{ name, email, subject }`) from the own mailbox of whoever is looking: `{ label, href }`,
		 *  or null when they have none here. */
		writeTo: async (ctx, args) => {
			const a = (args ?? {}) as Record<string, unknown>, email = String(a.email ?? '').slice(0, 200), name = String(a.name ?? '').replace(/[<>"\r\n]/g, ' ').trim().slice(0, 120);
			if (!email.includes('@') || !(await boxesOf(ctx.db, ctx.staffId)).some((b) => b.state === 'on')) return null;
			return {
				label: `Write to ${name || email}`,
				href: `/p/${ID}/write?${new URLSearchParams({ to: name ? `"${name}" <${email}>` : email, ...(a.subject ? { subject: String(a.subject).slice(0, 200) } : {}) })}`
			};
		},
		/** Records that were deleted for good (`{ about: [{ kind, id }] }`): what was shared about them goes, and stays in the mailbox it came from. */
		forgetAbout: async (ctx, args) => {
			const a = (args as { about?: unknown })?.about;
			let gone = 0;
			for (const x of Array.isArray(a) ? a : []) if (typeof x?.kind === 'string' && Number.isInteger(x.id)) gone += (await ctx.db.run(
				`DELETE FROM ${H} WHERE about_kind = ? AND about_id = ?`, x.kind, x.id
			)).changes;
			return { gone };
		},
		/** The conversations people shared about these records (`{ about: [{ kind, id }] }`), for a page that shows them:
		 *  `[{ id, subject, from, at, mails, href }]`, the newest first. */
		conversations: async (ctx, args) => {
			const a = (args as { about?: unknown })?.about, about = Array.isArray(a) ? a.filter((x): x is { kind: string; id: number } => !!x && typeof x.kind === 'string' && Number.isInteger(x.id)) : [];
			return (await sharedAbout(ctx.db, about)).map((h) => ({ id: Number(h.id), subject: h.subject, from: h.from_name, at: h.last_at, mails: Number(h.mails), href: `/p/${ID}/shared?id=${h.id}` }));
		}
	},
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${B}`))?.n ?? 0);
		return n
			? `${count(n, 'mailbox is', 'mailboxes are')} connected. While this is off nothing is read or sent from here, and the mail itself stays at the mail service. Passwords stay here, encrypted, until people disconnect or you delete this plugin’s records.`
			: null;
	},
	hooks: {
		tick: (ctx) => tick(ctx),
		sendAs: (ctx, e) => (ctx.staffId === null ? null : sendAs(ctx, e)),
		async ownMailConnected(ctx, e) {
			const w = (await ctx.core.ownMail?.())?.find((x) => x.id === e.provider);
			return !!w
				&& (await keepBox(ctx, {
					address: e.address, name: (await ctx.core.staff()).find((s) => s.id === ctx.staffId)?.name ?? '', provider: e.provider,
					secret: e.refresh, login: e.address, imap: w.imap, smtp: w.smtp, keepsSent: w.keepsSent
				})).ok;
		},
		async waiting(ctx) {
			const { count: n } = await newest({ db: ctx.db, staffId: ctx.staffId ?? 0 }, 'm.seen = 0 AND m.bulk = 0', 1);
			return n ? { count: n, label: n === 1 ? 'unread conversation' : 'unread conversations', href: `/p/${ID}?show=unread` } : null;
		},
		bookingLinks: async (ctx, e) => (await sharedAbout(ctx.db, [{ kind: 'booking', id: e.bookingId }], 5)).map((h) => ({ label: `Email: ${h.subject}`, href: `/p/${ID}/shared?id=${h.id}` as const })),
		async staffHolds(ctx, e) {
			const boxes = await boxesOf(ctx.db, e.staffId), shared = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${H} WHERE shared_by = ?`, e.staffId))?.n ?? 0);
			return [
				{
					key: 'boxes', count: boxes.length, label: `${count(boxes.length, 'mailbox', 'mailboxes')} of their own connected here`,
					then: 'end' as const, ticked: true, hint: 'The list and the password are deleted here. Nothing changes at the mail service.'
				},
				{
					key: 'shared', count: shared, label: count(shared, 'conversation they shared', 'conversations they shared'),
					then: 'look' as const, href: `/p/${ID}/shared`, hint: 'These stay as they are, but nothing new is added to them.'
				}
			];
		},
		async staffLeaves(ctx, e) {
			// Their mailbox is theirs, not the program's: it goes even when nobody ticked it.
			const boxes = await boxesOf(ctx.db, e.staffId);
			for (const b of boxes) { await letGo(Number(b.id)); await ctx.db.run(`DELETE FROM ${B} WHERE id = ?`, b.id); }
			return boxes.length ? [`${count(boxes.length, 'mailbox', 'mailboxes')} of theirs disconnected`] : [];
		}
	}
};
