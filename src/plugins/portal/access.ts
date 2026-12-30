// Who of the borrowers may use the portal: an invitation by email, and shutting somebody out (and letting them in again).
// Everybody with an email on their record may sign in unless they are shut out.
import type { PlainContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { intOf, mig } from '../kit.ts';
import { S as Sc } from '../../lib/api-kit.ts';
import type { PageApi } from '../../lib/page-api.ts';

const SHUT = 'p_portal_shut', L = 'p_portal_links';
type Done = { ok: boolean; message: string };
export const accessMigration = mig('004_shut', `CREATE TABLE ${SHUT} (borrower_id INTEGER PRIMARY KEY REFERENCES borrowers(id) ON DELETE CASCADE, at TEXT NOT NULL, staff_id INTEGER);`);
/** When somebody was shut out, or null. */
export const shutOut = async (db: PluginDb, borrowerId: number) => (await db.get<{ at: string }>(`SELECT at FROM ${SHUT} WHERE borrower_id = ?`, borrowerId))?.at ?? null;
const person = (db: PluginDb, id: number) => db.get<{ id: number; name: string; email: string | null }>(`SELECT id, name, email FROM borrowers WHERE id = ?`, id);
const nobody = { ok: false, message: 'That person isn’t on file.' };

/** Emails somebody where they can sign in. The email holds no link that signs them in: they ask for that one themselves. */
export async function invite(ctx: Ctx, id: number, signin: string): Promise<Done> {
	const b = await person(ctx.db, id);
	if (!b) return nobody;
	if (!b.email) return { ok: false, message: 'There is no email address on their record. Add one first.' };
	if (await shutOut(ctx.db, id)) return { ok: false, message: 'They are shut out. Let them in first.' };
	if (!(await ctx.core.autoEmailReady('portal.signin'))) return { ok: false, message: 'Sign-in links can’t be emailed now, so an invitation would lead nowhere. Look at Settings, Email.' };
	const r = await ctx.core.autoEmail('portal.invite', {
		to: b.email, once: `${id}:${ctx.now.toISOString().slice(0, 13)}`, kind: 'portal_invite', about: { entity: 'borrower', id },
		values: { name: b.name, link: `${ctx.core.origin()}${signin}` }
	});
	if (r.did === 'before') return { ok: true, message: 'They were invited a moment ago.' };
	if (r.did !== 'queued' && r.did !== 'taken') return {
		ok: false,
		message: r.did === 'off' ? 'The invitation is turned off under Settings, Email, Automatic emails.' : 'The invitation couldn’t be sent. Look at Settings, Email.'
	};
	await ctx.core.audit('portal_invited', 'borrower', id, {});
	return { ok: true, message: `${b.name} is invited.` };
}
/** Shuts somebody out: signed out everywhere, and no link works or is sent any more. */
export async function shut(ctx: Ctx, id: number, end: (db: PluginDb, now: Date, id: number) => Promise<number>): Promise<Done> {
	const b = await person(ctx.db, id);
	if (!b) return nobody;
	return ctx.core.transaction(async () => {
		const r = await ctx.db.run(`INSERT INTO ${SHUT} (borrower_id, at, staff_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`, id, ctx.now.toISOString(), ctx.staffId);
		if (!r.changes) return { ok: true, message: `${b.name} is shut out already.` };
		await ctx.db.run(`UPDATE ${L} SET used_at = ? WHERE borrower_id = ? AND used_at IS NULL`, ctx.now.toISOString(), id);
		await end(ctx.db, ctx.now, id);
		await ctx.core.audit('portal_shut_out', 'borrower', id, {});
		return { ok: true, message: `${b.name} can’t sign in any more, and is signed out everywhere.` };
	});
}
export async function letIn(ctx: Ctx, id: number): Promise<Done> {
	const b = await person(ctx.db, id);
	if (!b) return nobody;
	if ((await ctx.db.run(`DELETE FROM ${SHUT} WHERE borrower_id = ?`, id)).changes) await ctx.core.audit('portal_let_in', 'borrower', id, {});
	return { ok: true, message: `${b.name} can sign in.` };
}
export const accessEvents = [
	{ type: 'invited', label: 'A customer is invited to the portal (Customer portal plugin)', actions: ['portal_invited'], about: 'borrower' },
	{ type: 'shut_out', label: 'A customer is shut out of the portal (Customer portal plugin)', actions: ['portal_shut_out'], about: 'borrower' },
	{ type: 'let_in', label: 'A customer is let into the portal again (Customer portal plugin)', actions: ['portal_let_in'], about: 'borrower' },
	{ type: 'signed_out', label: 'The staff sign a customer out of the portal (Customer portal plugin)', actions: ['portal_signed_out_by_staff'], about: 'borrower' }
];
export const accessEmails = [{
	key: 'invite', label: 'Invitation to the portal', when: 'The staff press “Invite them”', to: 'The customer', without: 'The button says so and sends nothing.',
	subject: 'Your account with {{business}}',
	body: 'Hello {{name}},\n\nYou can see your bookings and papers with {{business}} online. Open this page, type this email address, and we send you a link to sign in:\n\n{{link}}\n\nThere is no password to remember.',
	placeholders: [{ key: 'name', label: 'their name' }, { key: 'link', label: 'the sign-in page' }]
}];
export const accessActions = (signin: string, end: Parameters<typeof shut>[2]) => {
	const who = (f: FormData) => intOf(f, 'borrower') ?? 0;
	type Act = HookContext & { form: FormData };
	return { invite: (ctx: Act) => invite(ctx, who(ctx.form), signin), shut: (ctx: Act) => shut(ctx, who(ctx.form), end), letIn: (ctx: Act) => letIn(ctx, who(ctx.form)) };
};
const one = { path: '/portal-access/{id}', page: '', id: 'borrower', idOf: 'The borrower.', answers: 'PortalAccess' };
export const pageApi: PageApi = {
	scope: 'portal',
	scopes: [
		{ key: 'portal:read', label: 'Read who may use the customer portal', hint: 'And when they last signed in.', permission: 'portal.use' },
		{ key: 'portal:write', label: 'Invite to the customer portal and shut out', hint: 'An invitation is an email.', permission: 'portal.use' }
	],
	records: [{
		schema: 'PortalAccess', word: 'borrower', table: 'borrowers', path: '/portal-access',
		fields: {
			name: ['t.name', Sc.str], may_sign_in: [
				`CASE WHEN COALESCE(t.email, '') = '' OR EXISTS (SELECT 1 FROM ${SHUT} x WHERE x.borrower_id = t.id) THEN 0 ELSE 1 END`,
				{ ...Sc.yes, description: 'Not without an email address, or shut out.' }
			],
			last_signed_in: ['(SELECT x.last_at FROM p_portal_seen x WHERE x.borrower_id = t.id)', { type: ['string', 'null'], format: 'date-time' }]
		},
		get: { op: 'getPortalAccess', summary: 'Whether a borrower may use the portal' }
	}],
	acts: [
		{ ...one, op: 'inviteToPortal', path: `${one.path}/invite`, action: 'invite', summary: 'Invite a borrower to the portal', description: 'Emails them where to sign in. At most once an hour.' },
		{
			...one, op: 'shutOutOfPortal', path: `${one.path}/shut-out`, action: 'shut', summary: 'Shut a borrower out of the portal',
			description: 'Signs them out everywhere; no sign-in link is sent until `letIntoPortal`.', undoes: true
		},
		{ ...one, op: 'letIntoPortal', path: `${one.path}/let-in`, action: 'letIn', summary: 'Let a borrower into the portal again', undoes: true },
		{ ...one, op: 'signOutOfPortal', path: `${one.path}/sign-out`, action: 'signout', summary: 'Sign a borrower out of the portal everywhere', undoes: true }
	]
};
