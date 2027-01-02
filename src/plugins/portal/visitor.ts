// The customer's account for somebody else's page (opencinecheck.com/docs/developers/shop-api): signing in by an emailed link that opens your own
// site, and their rentals, invoices, quotes and certificates. The same functions as /account answer, so a customer sees
// and does here what they may there and nothing more. Their session is made for one site and works nowhere else: not on
// another site with a key of its own, and not as this portal's cookie.
import type { ApiContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { ApiAnswer, ApiCall, ApiRoute, HookContext, PublicContext } from '../../lib/plugin-api.ts';
import { Bad, fault, fields, isoTime, listOf, nullable, ok, S, shape as named, textField } from '../../lib/api-kit.ts';
import { toDay, toWall } from '../kit.ts';
import { certificate, ownReturn, refusal, SESSION_HEADER, withParam } from '../visitor-kit.ts';
import type * as Main from './index.ts';
import { forRentals } from './more-time.ts';
import { mayOpen, rentalState, type Scope } from './portal.ts';

type Deps = Pick<typeof Main, 'askForLink' | 'takeCode' | 'sessionOf' | 'endSessions' | 'scopeFor' | 'meActions'> & { documents: (ctx: HookContext, scope: Scope) => Promise<Main.Docs> };
type Json = Record<string, unknown>;

const CENTS = { type: 'integer', description: 'In cents.' };
const DAY = { type: 'string', format: 'date' };
const URL_TEXT = { type: 'string', description: 'Opens without signing in: whoever has it can open it.' };
export const accountSchemas = {
	ShopSignIn: {
		type: 'object', required: ['email', 'return_to'],
		properties: { email: S.str, return_to: { type: 'string', description: 'A page on a site the website key is for. The emailed link opens it with `?code=` in its address.' } }
	},
	ShopSignInSent: { type: 'object', properties: { sent: S.yes, message: { type: 'string', description: 'The same whether or not the address is on file, so nobody learns who is a customer.' } } },
	ShopCode: { type: 'object', required: ['code'], properties: { code: S.str } },
	ShopSession: { type: 'object', properties: { token: { type: 'string', description: 'Send it as `X-Session`. Keep it like a password.' }, expires_at: S.time, me: named('ShopMe') } },
	ShopMe: {
		type: 'object',
		properties: {
			name: S.str, email: S.str, phone: S.str,
			company: nullable({ type: 'string', description: 'With the CRM plugin: the company whose rentals and invoices they see too.' }),
			hold: nullable({ type: 'object', description: 'They can’t book until it is lifted.', properties: { until: nullable(S.str), why: nullable(S.str) } }),
			steps: listOf({ type: 'object', properties: { label: S.str, text: S.str, for: S.str } })
		}
	},
	ShopMeChange: { type: 'object', properties: { name: { type: 'string', maxLength: 120 }, phone: { type: 'string', maxLength: 40 } } },
	ShopNewEmail: { type: 'object', required: ['email'], properties: { email: S.str } },
	ShopDone: { type: 'object', properties: { done: S.yes, message: S.str } },
	ShopRental: {
		type: 'object',
		properties: {
			id: S.id, state: { type: 'string', enum: ['out', 'upcoming', 'past'] }, status: { type: 'string', description: 'In words for the customer.' }, pickup_at: S.time, return_at: S.time,
			gear: listOf({ type: 'object', properties: { name: S.str, qty: S.int } }),
			booked_by: nullable({ type: 'string', description: 'A colleague’s name, when it isn’t their own.' }),
			more_time: nullable({
				type: 'object', description: 'When they may ask to keep it longer.',
				properties: { asked_until: nullable({ type: 'string', description: 'What they asked for, in words, while it waits for an answer.' }), answer: nullable(S.str) }
			})
		}
	},
	ShopRentals: { type: 'object', properties: { data: listOf(named('ShopRental')) } },
	ShopAskTime: { type: 'object', required: ['until'], properties: { until: { type: 'string', format: 'date-time' }, why: { type: 'string', maxLength: 300 } } },
	ShopInvoice: {
		type: 'object',
		properties: {
			id: S.id, number: nullable(S.str), status: {
				type: 'string', enum: ['draft', 'open', 'paid', 'void']
			}, currency: S.str, rental_id: nullable(S.id), issued_at: nullable(S.time), due_on: nullable(DAY),
			lines: listOf({ type: 'object', properties: { label: S.str, qty: { type: 'number' }, amount_cents: CENTS } }),
			subtotal_cents: CENTS, tax_cents: CENTS, total_cents: CENTS, deposit_cents: CENTS, paid_cents: CENTS, owed_cents: CENTS, pay_url: nullable(URL_TEXT), pdf_url: nullable(URL_TEXT)
		}
	},
	ShopQuote: {
		type: 'object',
		properties: {
			id: S.id, number: nullable(S.str),
			state: { type: 'string', description: 'sent (they can accept it), accepted, declined or expired.' }, currency: S.str,
			total_cents: CENTS, deposit_cents: CENTS, valid_until: DAY, page_url: URL_TEXT, pdf_url: URL_TEXT
		}
	},
	ShopDocuments: { type: 'object', properties: { invoices: listOf(named('ShopInvoice')), quotes: listOf(named('ShopQuote')) } },
	ShopCertificates: {
		type: 'object',
		properties: { data: listOf({ type: 'object', properties: { id: S.id, insurer: S.str, policy: S.str, coverage_cents: CENTS, expires_on: DAY, expired: S.yes } }) }
	},
	NewShopCertificate: {
		type: 'object', required: ['insurer', 'policy', 'coverage', 'expires', 'file_base64'],
		properties: {
			insurer: S.str, policy: S.str, coverage: { type: 'string', description: 'What it covers, like 1,000,000.' }, expires: DAY,
			file_name: S.str, file_base64: { type: 'string', description: 'A PDF, JPEG or PNG of up to 3 MB, as base64.' }
		}
	}
};

const visitor = { scope: 'any', visitor: 'only', tool: false } as const;
const signedIn = { ...visitor, headers: [{ ...SESSION_HEADER, required: true }] } as const;

/** The routes, with the portal's own functions handed in (index.ts makes them, and reads this file). */
export function accountRoutes(d: Deps): ApiRoute[] {
	type Me = NonNullable<Awaited<ReturnType<Deps['sessionOf']>>>;
	const mine = (work: (ctx: Ctx, me: Me, call: ApiCall) => Promise<ApiAnswer>) => async (ctx: Ctx, call: ApiCall) => {
		const me = await d.sessionOf(ctx, call.headers?.['x-session'], call.site?.origins ?? []);
		return me ? work(ctx, me, call) : fault(401, 'signed_out', 'They aren’t signed in, or not any more. Send them through sign-in again.');
	};
	/** Press one of the account page's buttons for them. */
	const press = async (ctx: Ctx, me: Me, action: string, form: Record<string, string>, extra?: (f: FormData) => void) => {
		const f = new FormData();
		for (const [k, v] of Object.entries(form)) f.set(k, v);
		extra?.(f);
		return d.meActions[action]({ ...ctx, as: me, form: f } as unknown as PublicContext & { form: FormData });
	};
	const done = (r: Json, rename: Record<string, string> = {}) =>
		(r.ok ? ok({ done: true, message: String(r.message ?? '') }) : refusal(/several (times|links)? ?this hour/.test(String(r.message)) ? { ...r, code: 'too_many' } : r, rename));
	async function meOut(ctx: Ctx, borrowerId: number) {
		const b = (await ctx.db.get<{ name: string; email: string; phone: string | null }>(`SELECT name, email, phone FROM borrowers WHERE id = ?`, borrowerId))!;
		const hold = await ctx.core.use<{ until: string | null; why: string | null }>('holds', 'holdOf', { borrowerId });
		return {
			name: b.name, email: b.email, phone: b.phone ?? '', company: (await d.scopeFor(ctx, borrowerId)).company?.name ?? null, hold: hold && { until: hold.until, why: hold.why },
			steps: ((await ctx.core.bookingSteps?.(borrowerId)) ?? []).filter((x) => !x.done).map((x) => ({ label: x.label, text: x.text ?? '', for: x.for ?? '' }))
		};
	}
	const wordsOf = (body: string, name: string) => textField(fields(body, [name]), name, 200, true)!;

	return [
		{
			...visitor, op: 'askShopSignIn', method: 'POST', path: '/shop/sign-in', summary: 'Email a customer a sign-in link', writes: true, body: 'ShopSignIn',
			description: 'With a website key (opencinecheck.com/docs/developers/shop-api). The link opens `return_to` with `code` in its address, works once and for 15 minutes. The answer is the same whoever asks. 429 after ten an hour from one network.',
			ok: { status: 200, schema: 'ShopSignInSent' },
			async run(ctx, call) {
				const v = fields(call.body, ['email', 'return_to']), page = ownReturn(call, v.return_to), f = new FormData();
				f.set('email', textField(v, 'email', 200, true)!);
				const r = await d.askForLink({ ...ctx, program: ctx.program ?? '', network: call.network, form: f }, { site: new URL(page).origin, at: (code) => withParam(page, 'code', code) });
				return r.ok ? ok({ sent: true, message: String(r.message) }) : refusal(r);
			}
		},
		{
			...visitor, op: 'startShopSession', method: 'POST', path: '/shop/session', summary: 'Sign in with the code from the link', writes: true, once: false, body: 'ShopCode',
			description: 'With a website key for the site the link opened. Send the code when the customer presses a button: some mail programs open links by themselves. The session lasts 30 days, on that site only.',
			ok: { status: 201, schema: 'ShopSession' },
			async run(ctx, call) {
				const r = await d.takeCode(ctx, wordsOf(call.body, 'code'), call.site?.origins ?? []);
				return r
					? ok({ token: r.token, expires_at: r.expires.toISOString(), me: await meOut(ctx, r.borrowerId) }, 201)
					: fault(409, 'refused', 'This link has been used or has expired. Ask for a new one.');
			}
		},
		{
			...signedIn, op: 'endShopSession', method: 'DELETE', path: '/shop/session', summary: 'Sign out', writes: true, undoes: true, ok: { status: 200, schema: 'ShopDone' },
			run: mine(async (ctx, me) => {
				await d.endSessions(ctx.db, ctx.now, me.borrowerId, me.sessionId);
				return ok({ done: true, message: 'You are signed out.' });
			})
		},
		{
			...signedIn, op: 'getShopMe', method: 'GET', path: '/shop/me', summary: 'Who is signed in',
			description: 'Their details, whether something keeps them from booking, and what they still have to do first.',
			ok: { status: 200, schema: 'ShopMe' }, run: mine(async (ctx, me) => ok(await meOut(ctx, me.borrowerId)))
		},
		{
			...signedIn, op: 'changeShopMe', method: 'PATCH', path: '/shop/me', summary: 'Change their name or phone', writes: true, undoes: true, body: 'ShopMeChange', ok: { status: 200, schema: 'ShopMe' },
			run: mine(async (ctx, me, { body }) => {
				const v = fields(body, ['name', 'phone']), now = await meOut(ctx, me.borrowerId);
				const r = await press(ctx, me, 'details', { name: textField(v, 'name', 200) ?? now.name, phone: textField(v, 'phone', 60) ?? now.phone });
				return r.ok ? ok(await meOut(ctx, me.borrowerId)) : refusal(r);
			})
		},
		{
			...signedIn, op: 'changeShopEmail', method: 'POST', path: '/shop/me/email', summary: 'Ask to use another email address',
			description: 'We email a link to the new address. Nothing changes until it is opened, on the shop’s own page.', writes: true,
			body: 'ShopNewEmail', ok: { status: 200, schema: 'ShopDone' },
			run: mine(async (ctx, me, { body }) => done(await press(ctx, me, 'email', { new_email: wordsOf(body, 'email') }), { new_email: 'email' }))
		},
		{
			...signedIn, op: 'listShopRentals', method: 'GET', path: '/shop/me/rentals', summary: 'Their rentals', description: 'The newest 100 first. To book one again, start a cart with `again`.', ok: { status: 200, schema: 'ShopRentals' },
			run: mine(async (ctx, me) => {
				const scope = await d.scopeFor(ctx, me.borrowerId), q = scope.borrowerIds.map(() => '?').join(', ');
				const rows = await ctx.db.all<{ id: number; borrower_id: number; name: string; status: string; pickup_at: string; return_at: string; dropped_at: string | null }>(
					`SELECT b.id, b.borrower_id, br.name, b.status, b.pickup_at, b.return_at, b.dropped_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.borrower_id IN (${q}) AND b.status <> 'draft' ORDER BY b.pickup_at DESC, b.id DESC LIMIT 100`,
					...scope.borrowerIds
				);
				const lines = rows.length
					? await ctx.db.all<{ booking_id: number; name: string; qty: number }>(
						`SELECT l.booking_id, coalesce(m.name, km.name, 'Gear') AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id WHERE l.booking_id IN (${rows.map(() => '?').join(', ')}) ORDER BY l.id`,
						...rows.map((r) => r.id)
					)
					: [];
				const asks = ctx.settings.more_time === true
					? await forRentals(ctx as unknown as PublicContext, rows.filter((r) => Number(r.borrower_id) === me.borrowerId && !r.dropped_at && rentalState(r, ctx.now).bucket !== 'past'))
					: null;
				return ok({
					data: rows.map((r) => {
						const s = rentalState(r, ctx.now), a = asks?.get(r.id);
						return {
							id: Number(r.id), state: s.bucket, status: s.words, pickup_at: r.pickup_at, return_at: r.return_at,
							gear: lines.filter((l) => l.booking_id === r.id).map((l) => ({ name: l.name, qty: Number(l.qty) })),
							booked_by: Number(r.borrower_id) === me.borrowerId ? null : r.name,
							more_time: a ? { asked_until: a.ask?.until ?? null, answer: a.said ? `${a.said.yes ? 'Yes' : 'No'}${a.said.words ? `: ${a.said.words}` : ''}` : null } : null
						};
					})
				});
			})
		},
		{
			...signedIn, op: 'askShopMoreTime', method: 'POST', path: '/shop/me/rentals/{id}/more-time', idOf: 'The rental: its `id` from their list.', summary: 'Ask to keep a rental longer', writes: true, body: 'ShopAskTime', ok: { status: 200, schema: 'ShopDone' },
			description: 'Only an ask: nothing changes until staff say yes. Refused while the Customer portal’s “Let them ask for more time” is off.',
			run: mine(async (ctx, me, { id, body }) => {
				const v = fields(body, ['until', 'why']);
				return done(await press(ctx, me, 'moreTime', { booking: String(id), until: toWall(isoTime(v.until, 'until'), ctx.zone), why: textField(v, 'why', 301) ?? '' }));
			})
		},
		{
			...signedIn, op: 'dropShopMoreTime', method: 'DELETE', path: '/shop/me/rentals/{id}/more-time',
			idOf: 'The rental: its `id` from their list.', summary: 'Take back asking for more time', writes: true, undoes: true,
			ok: { status: 200, schema: 'ShopDone' },
			run: mine(async (ctx, me, { id }) => done(await press(ctx, me, 'moreTimeBack', { booking: String(id) })))
		},
		{
			...signedIn, op: 'listShopDocuments', method: 'GET', path: '/shop/me/documents', summary: 'Their invoices and quotes', description: 'With the Pricing plugin; empty without it. Paying happens on `pay_url`, our own page.', ok: { status: 200, schema: 'ShopDocuments' },
			run: mine(async (ctx, me) => {
				const scope = await d.scopeFor(ctx, me.borrowerId), docs = await d.documents(ctx, scope), at = (path: string) => (path ? ctx.origin + path : null);
				return ok({
					invoices: docs.invoices.filter((i) => mayOpen(scope, i.borrowerId, i.id)).map((i) => ({
						id: i.id, number: i.number, status: i.status, currency: i.currency, rental_id: i.bookingId, issued_at: i.issuedAt, due_on: i.dueOn, lines: i.lines.map((l) =>
							({ label: l.label, qty: l.qty, amount_cents: l.amountCents })),
						subtotal_cents: i.subtotalCents, tax_cents: i.taxCents, total_cents: i.totalCents, deposit_cents: i.depositCents, paid_cents: i.paidCents, owed_cents: i.owedCents, pay_url: i.status === 'open' && i.owedCents > 0
							? at(i.payPath)
							: null, pdf_url: at(i.pdfPath)
					})),
					quotes: docs.quotes.filter((x) => mayOpen(scope, x.borrowerId)).map((x) =>
						({
							id: x.id, number: x.number, state: x.state, currency: x.currency, total_cents: x.totalCents, deposit_cents: x.depositCents,
							valid_until: x.validUntil, page_url: at(x.pagePath), pdf_url: at(x.pdfPath)
						}))
				});
			})
		},
		{
			...signedIn, op: 'acceptShopQuote', method: 'POST', path: '/shop/me/quotes/{id}/accept',
			idOf: 'The quote: its `id` from their documents.', summary: 'Accept a quote', writes: true, ok: { status: 200, schema: 'ShopDone' },
			run: mine(async (ctx, me, { id }) => done(await press(ctx, me, 'accept', { quote: String(id) })))
		},
		{
			...signedIn, op: 'listShopCertificates', method: 'GET', path: '/shop/me/certificates', summary: 'Their certificates of insurance', description: 'With the Insurance plugin; empty without it.', ok: {
				status: 200, schema: 'ShopCertificates'
			},
			run: mine(async (ctx, me) => {
				const scope = await d.scopeFor(ctx, me.borrowerId), today = toDay(ctx.now, ctx.zone);
				const list = (await ctx.core.use<Array<{
					id: number; insurer: string; policy: string; coverageCents: number; expiresOn: string
				}>>('insurance', 'certificatesOf', { borrowerIds: [scope.me], companyIds: scope.company ? [scope.company.id] : [] })) ?? [];
				return ok({ data: list.map((c) => ({ id: c.id, insurer: c.insurer, policy: c.policy, coverage_cents: c.coverageCents, expires_on: c.expiresOn, expired: c.expiresOn < today })) });
			})
		},
		{
			...signedIn, op: 'addShopCertificate', method: 'POST', path: '/shop/me/certificates', summary: 'Send a certificate of insurance', writes: true, body: 'NewShopCertificate', ok: { status: 200, schema: 'ShopDone' },
			run: mine(async (ctx, me, { body }) => {
				const v = fields(body, ['insurer', 'policy', 'coverage', 'expires', 'file_name', 'file_base64']);
				if (v.file_base64 === undefined) throw new Bad('Send the file itself as `file_base64`.', 'file_base64');
				return done(await press(ctx, me, 'cert', {}, (f) => certificate(v, f)), { certificate: 'file_base64' });
			})
		}
	];
}
