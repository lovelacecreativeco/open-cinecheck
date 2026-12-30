// Customer portal: a customer signs in with a one-time link emailed to the address on their record (no password) and
// sees their own rentals (upcoming, out now and past, with the signed checkout record when there is one), their
// invoices and quotes (with Pricing: totals, balance, deposit, PDFs, a Pay button, accepting a sent quote), their
// certificates of insurance (with Insurance: expiry, upload a renewal), Book again (with the Storefront: the same gear
// in the cart, for new dates), their details (name and phone; a new email address is proved by a link sent to it)
// and a download of their records. With the CRM, a contact at a company also sees the company's rentals and invoices,
// and the page says so.
//
// What it keeps: a hash of each link and session token, never the token; the borrower's id; when; and, only while an
// email change waits to be confirmed, the new address. The session is its own httpOnly cookie,
// never a staff session. Nothing about a person goes in an address or the audit log (ids and counts only).
import type { PageData } from '../../lib/types/page-data.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { accessActions, accessEmails, accessEvents, accessMigration, pageApi, shutOut } from './access.ts';
import type { HookContext, Plugin, PluginNotice } from '../../lib/plugin-api.ts';
import { cap, intOf, lw, mig, when, keptBy } from '../kit.ts';
import {
	askEmails, askEvents, askMigration, askRoutes, askSchemas, askScopes, asksOnBooking, asksWaiting, catchUp, moreTimeActions,
	moreTimePage
} from './more-time.ts';
import { waitAddress } from './waiting.ts';
import { accountRoutes, accountSchemas } from './visitor.ts';
import { isToken, plusDays, sessionLive, sha } from './portal.ts';
import {
	ID, L, S, HO, TR, SEEN, ACCOUNT, meOf, sessionOf, endSessions, scopeFor, loadSignin, askForLink, loadLink, useLink, takeCode
} from './sign-in.ts';
import { SIGNIN, loadMe, documents, meActions, gearOf, agreementFile, certFile, recordsFile, portalUse, staffPage } from './account.ts';
export { ID, sessionOf, endSessions, scopeFor, askForLink, takeCode, type Elsewhere } from './sign-in.ts';
export { meActions, recordsOf, type Docs } from './account.ts';


const migration = `
CREATE TABLE ${L} (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, borrower_id INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('signin', 'email')), new_email TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE INDEX ${L}_borrower ON ${L}(borrower_id);
CREATE TABLE ${S} (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, borrower_id INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, last_used_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT);
CREATE INDEX ${S}_borrower ON ${S}(borrower_id);
CREATE TABLE ${HO} (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, session_id INTEGER NOT NULL REFERENCES ${S}(id) ON DELETE CASCADE, borrower_id INTEGER NOT NULL,
  lines TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE ${TR} (id INTEGER PRIMARY KEY, k TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX ${TR}_k ON ${TR}(k, at);
CREATE TABLE ${SEEN} (borrower_id INTEGER PRIMARY KEY REFERENCES borrowers(id) ON DELETE CASCADE, first_at TEXT NOT NULL, last_at TEXT NOT NULL);`;

// ---- Sending links. ----
const LINK_HOLES = [{ key: 'link', label: 'the link (leave it in: without it the email is no use)' }, { key: 'minutes', label: 'how long it works' }];

/** What the portal's page draws, by its `view`, and an account page by its `tab`. */
export type PortalData = PageData<typeof loadSignin> | PageData<typeof loadLink> | PageData<typeof loadMe>;
/** The account's first page. */
export type PortalHome = Extract<PortalData, { tab: '' }>;
/** One rental as the account shows it. */
export type PortalRental = PortalHome['out'][number];
/** What a post to the portal answered, for the form it came from (`_form`). */
export type PortalAnswer = { ok?: boolean; message?: string; sent?: boolean; errors?: Record<string, string>; values?: Record<string, string>; _form?: string } | null;
export const portal: Plugin = withPageApi({
	id: ID,
	name: 'Customer portal',
	description: 'Borrowers sign in with a link emailed to them (no password). They see their bookings, invoices, quotes and insurance, pay what they owe, book the same gear again and keep their details up to date.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [
		{ id: 'waitlist', line: 'borrowers see what they wait for, and join by themselves when you let them' },
		{ id: 'pricing', line: 'borrowers see and pay their quotes and invoices' },
		{ id: 'insurance', line: 'borrowers upload and see their certificates' },
		{ id: 'checkout-agreement', line: 'borrowers download what they signed' },
		{ id: 'crm', line: 'everyone at a company sees its bookings' }, { id: 'holds', line: 'a held borrower sees until when, and why' }
	],
	icon: 'people',
	gearColumns: [{ table: HO, column: 'lines', as: 'json' }],
	adds: [
		'A sign-in page for borrowers: a one-time link by email, no password',
		'Their bookings, invoices and quotes (with Pricing), and certificates (with Insurance)',
		'Book again (with the Storefront), their details and a download of their records',
		'On each borrower’s page: whether they have used it, and Sign them out',
		'If you allow it: asking to keep gear longer, answered by you on Home'
	],
	events: [
		...askEvents,
		...accessEvents,
		{ type: 'signed_in', label: 'A customer signs in to their account (Customer portal plugin)', actions: ['portal_signed_in'], about: 'borrower' },
		{ type: 'email_changed', label: 'A customer changes their own email (Customer portal plugin)', actions: ['portal_email_changed'], about: 'borrower' },
		{ type: 'records_downloaded', label: 'A customer downloads their records (Customer portal plugin)', actions: ['portal_records_downloaded'], about: 'borrower' }
	],
	migrations: [mig('001_portal', migration), mig('002_more_time', askMigration), mig('003_sites', `ALTER TABLE ${L} ADD COLUMN site TEXT;\nALTER TABLE ${S} ADD COLUMN site TEXT;`), accessMigration],
	apiScopes: askScopes,
	apiSchemas: { ...askSchemas, ...accountSchemas },
	apiRoutes: [...askRoutes, ...accountRoutes({ askForLink, takeCode, sessionOf, endSessions, scopeFor, meActions, documents })],
	autoEmails: [
		{
			key: 'signin', label: 'Sign-in link', when: 'A customer asks to sign in', to: 'The customer',
			without: 'Nobody can sign in to their account while this is off.', subject: 'Your sign-in link for {{business}}',
			body: 'Here is your link to sign in to your account with {{business}}:\n\n{{link}}\n\nIt works once, for {{minutes}} minutes. Open it and press “Sign in”.\n\nIf you didn’t ask for it, you can ignore this email: nobody can sign in without the link.',
			placeholders: LINK_HOLES
		},
		{
			key: 'new_address', label: 'Confirm a new email address', when: 'A customer changes the email address on their account',
			to: 'The new address', without: 'Customers can’t change their email address themselves while this is off.',
			subject: 'Confirm your new email address for {{business}}',
			body: 'Press the link below to use this address for your account with {{business}}:\n\n{{link}}\n\nIt works once, for {{minutes}} minutes. Open it and press “Use this address”.\n\nIf you didn’t ask for it, you can ignore this email: nothing changes without the link.',
			placeholders: LINK_HOLES
		},
		{
			key: 'address_changed', label: 'Email address changed', when: 'A customer’s email address was changed', to: 'The old address',
			without: 'Someone whose account was taken over isn’t told while this is off.',
			subject: 'Your email address with {{business}} was changed',
			body: 'The email address on your account with {{business}} was changed to a new one, confirmed from that address.\n\nIf you didn’t do this, call us straight away.',
			placeholders: []
		},
		...accessEmails,
		...askEmails
	],
	settings: [{
		key: 'more_time', label: 'Let them ask for more time', type: 'boolean', default: false,
		hint: 'They ask from their account. Someone else booked the gear: they are told at once. Otherwise you say yes or no, and nothing changes until you do.'
	}],
	menu: [{ label: '{borrower} portal', href: `/p/${ID}`, group: 'people', icon: 'key', sub: [{ label: 'Asked for more time', href: `/p/${ID}/more-time`, whileSetting: 'more_time' }] }],
	provides: {
		/** Can customers sign in: the sign-in email is on, and email is set up. */
		signInReady: (ctx) => ctx.core.autoEmailReady(`${ID}.signin`),
		/** The Storefront asks who a website's visitor is, by the token that site keeps (`{ token, origins }`). */
		sessionByToken: async (ctx, args) => {
			const a = args as { token?: unknown; origins?: unknown }, me = await sessionOf(ctx, a?.token, Array.isArray(a?.origins) ? a.origins.map(String) : []);
			const b = me && (await ctx.db.get<{ name: string; email: string; phone: string }>(`SELECT name, email, phone FROM borrowers WHERE id = ?`, me.borrowerId));
			return me && b ? { ...me, name: b.name, email: b.email, phone: b.phone ?? '' } : null;
		},
		/** What is in one of a customer's own rentals, to book again (`{ borrowerId, bookingId }`). */
		gearOf: (ctx, args) => gearOf(ctx, Number((args as { borrowerId?: unknown })?.borrowerId), Number((args as { bookingId?: unknown })?.bookingId) || null),
		/** The Storefront asks where a customer waits for gear that isn't free (`{ key, qty, from, to }`). Null when they can't. */
		waitFor: async (ctx, args) => {
			const a = args as { key?: unknown; qty?: unknown; from?: unknown; to?: unknown };
			const href = await waitAddress(ctx, { key: String(a?.key ?? ''), qty: Number(a?.qty) || 1, from: String(a?.from ?? ''), to: String(a?.to ?? '') });
			return href ? { href } : null;
		},
		/** The Storefront asks whether a cart's portal session is still signed in, and as whom. */
		sessionBorrower: async (ctx, args) => {
			const id = Number((args as { sessionId?: unknown })?.sessionId);
			if (!Number.isInteger(id) || id < 1) return null;
			const row = await ctx.db.get<{ borrower_id: number; revoked_at: string | null; expires_at: string }>(`SELECT borrower_id, revoked_at, expires_at FROM ${S} WHERE id = ?`, id);
			return sessionLive(row, ctx.now) ? { borrowerId: Number(row!.borrower_id) } : null;
		},
		/** The Storefront takes a handoff once, within its minutes, while its session is live: the gear and the session. */
		takeHandoff: async (ctx, args) => {
			const t = (args as { token?: unknown })?.token;
			if (!isToken(t)) return null;
			const now = ctx.now.toISOString();
			const row = await ctx.db.get<{ id: number; session_id: number; borrower_id: number; lines: string }>(`SELECT id, session_id, borrower_id, lines FROM ${HO} WHERE token_hash = ?`, sha(t));
			if (!row) return null;
			const won = await ctx.db.run(`UPDATE ${HO} SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?`, now, row.id, now);
			if (!won.changes) return null;
			const s = await ctx.db.get<{ revoked_at: string | null; expires_at: string }>(`SELECT revoked_at, expires_at FROM ${S} WHERE id = ?`, row.session_id);
			if (!sessionLive(s, ctx.now)) return null;
			let lines: Array<{ target: string; qty: number }>;
			try {
				lines = (JSON.parse(row.lines) as Array<{ target: string; qty: number }>).filter((l) => /^[mk]\d{1,9}$/.test(String(l?.target)) && Number.isInteger(l.qty) && l.qty > 0).slice(0, 30);
			} catch {
				lines = [];
			}
			return { sessionId: Number(row.session_id), borrowerId: Number(row.borrower_id), lines };
		}
	},
	pages: {
		'': {
			load: staffPage,
			actions: {
				...accessActions(SIGNIN, endSessions),
				async signout(ctx) {
					const who = intOf(ctx.form, 'borrower');
					if (!who) return { ok: false, message: 'No one chosen.' };
					const n = await endSessions(ctx.db, ctx.now, who);
					await ctx.core.audit('portal_signed_out_by_staff', 'borrower', who, { sessions: n });
					return { ok: true, message: n === 1 ? 'Signed out of 1 device.' : `Signed out of ${n} devices.` };
				}
			}
		},
		'more-time': { load: moreTimePage, actions: moreTimeActions }
	},
	public: {
		signin: { load: loadSignin, actions: { send: askForLink } },
		link: { load: loadLink, actions: { use: useLink } },
		me: { load: loadMe, actions: meActions }
	},
	addresses: { [ACCOUNT]: 'me', [SIGNIN]: 'signin' },
	// Signing in takes an emailed link, so with no email there is no Sign in: a link never leads to "not possible".
	siteMenu: async (ctx) =>
		((await meOf(ctx))
			? [{ label: 'My account', href: ACCOUNT, end: true, signIn: true }]
			: (await ctx.core.autoEmailReady(`${ID}.signin`)) ? [{ label: 'Sign in', href: SIGNIN, end: true, signIn: true }] : []),
	publicFiles: { agreement: agreementFile, cert: certFile, records: recordsFile },
	hooks: {
		keepsPerson: (ctx, e) => (e.before ? keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${SEEN} WHERE borrower_id IN (${q}) AND last_at >= ?`, 'signed in since', e.before) : []),
		waiting: asksWaiting,
		bookingNotices: (ctx, e) => asksOnBooking(ctx, e.bookingId),
		async borrowerNotices(ctx, e) {
			const u = await portalUse(ctx.db, e.borrowerId, ctx.now), out = await shutOut(ctx.db, e.borrowerId);
			// Sign-in links go to the oldest record with an email: a second record with the same one never gets them.
			const first = await ctx.db.get<{ id: number; n: number }>(
				`SELECT min(o.id) AS id, count(*) AS n FROM borrowers o JOIN borrowers b ON lower(o.email) = lower(b.email) WHERE b.id = ? AND b.email IS NOT NULL AND b.email <> ''`,
				e.borrowerId
			);
			const shared: PluginNotice[] = first && Number(first.n) > 1
				? Number(first.id) === e.borrowerId
					? [{
						tone: 'warn', title: `Another ${lw(ctx.terms?.borrower, 'customer')} has the same email`,
						text: 'Portal sign-in links for that address come to this record. Give the other record its own address, or merge them.'
					}]
					: [{
						tone: 'warn', title: 'Portal sign-ins go to another record',
						text: `An older ${lw(ctx.terms?.borrower, 'customer')} record has the same email, so a portal sign-in link for it opens that record, never this one. Give this record its own address.`,
						action: { label: 'Open that record', href: `/borrowers/${first.id}` }
					}]
				: [];
			return [...shared, {
				tone: 'info',
				title: out ? 'Shut out of the portal' : u.seen ? 'Has used the portal' : 'Hasn’t used the portal',
				text: out ? 'No sign-in link is sent to them.' : u.seen
					? `Last signed in ${when(u.seen.last_at, ctx.zone)}. ${u.live === 1 ? 'Signed in on 1 device now.' : `Signed in on ${u.live} devices now.`}`
					: 'They can sign in with a link emailed to the address on their record.',
				action: { label: u.live ? 'Sign them out' : `${cap(ctx.terms?.borrower, 'Customer')} portal`, href: `/p/${ID}?borrower=${e.borrowerId}` }
			}];
		},
		async tick(ctx: HookContext) {
			await catchUp(ctx);
			const now = ctx.now.toISOString();
			const day1 = plusDays(ctx.now, -1).toISOString();
			// Links and handoffs go a day after they stop working (a waiting new address with them); tries after a day;
			// sessions 30 days after they end (who has used the portal stays in its own table).
			await ctx.db.run(`DELETE FROM ${L} WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)`, day1, day1);
			await ctx.db.run(`UPDATE ${L} SET new_email = NULL WHERE new_email IS NOT NULL AND expires_at < ?`, now);
			await ctx.db.run(`DELETE FROM ${HO} WHERE expires_at < ?`, day1);
			await ctx.db.run(`DELETE FROM ${TR} WHERE at < ?`, day1);
			const old = plusDays(ctx.now, -30).toISOString();
			await ctx.db.run(`DELETE FROM ${S} WHERE (expires_at < ? OR revoked_at < ?) `, old, old);
		}
	}
}, pageApi);
