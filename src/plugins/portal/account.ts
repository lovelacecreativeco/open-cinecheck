// What a customer sees and does in their account, and the page where staff see who uses it.
import { shutOut } from './access.ts';
import type { Block, PageContext, PluginDb, PublicContext } from '../../lib/plugin-api.ts';
import { cap, day, intOf, kept, lw, parseWall, str, toDay, toWall, when } from '../kit.ts';
import { askFor, ASKS_AN_HOUR, forRentals, takeBack } from './more-time.ts';
import { hasWaiting, JOINS_AN_HOUR, joinWaiting, leaveWaiting, rememberAsked, waitingPage } from './waiting.ts';
import { formatMoney as money } from '../../lib/money.ts';
import { apart, partKey, type BookedPackage } from '../package-kit.ts';
import {
	HANDOFF_MINUTES, invoiceWords, LINK_MINUTES, mayOpen, newEmailProblem, newToken, PER_ADDRESS_HOUR, plusDays, plusMinutes, QUOTE_WORDS,
	rentalState, sha, underLimit, type Scope
} from './portal.ts';
import { ID, S, HO, SEEN, BASE, ACCOUNT, COOKIE, type Me, meOf, endSessions, scopeFor, tries, tried, sendLink, head } from './sign-in.ts';

export const SIGNIN = '/account/signin';
/** Problems one person may send in an hour: enough for a whole kit gone wrong, too few to flood the list. */
const REPORTS_AN_HOUR = 20;
const TABS = ['', 'waiting', 'invoices', 'insurance', 'details'] as const;
type Tab = (typeof TABS)[number];

/** The Storefront is installed and has something on it (an empty shop isn't public). */
const shopIsOpen = async (ctx: PublicContext) => (await ctx.core.use<{ open: boolean }>('storefront', 'open'))?.open === true;

// The account pages.
async function accountFrame(ctx: PublicContext, me: Me, tab: Tab) {
	const b = (await ctx.db.get<{ id: number; name: string; email: string; phone: string }>(`SELECT id, name, email, phone FROM borrowers WHERE id = ?`, me.borrowerId))!;
	const scope = await scopeFor(ctx, me.borrowerId);
	const installed = await ctx.core.installed();
	const has = { pricing: installed.includes('pricing'), insurance: installed.includes('insurance'), shop: await shopIsOpen(ctx), waiting: await hasWaiting(ctx, me.borrowerId) };
	const nav = [
		{ label: 'Your rentals', href: ACCOUNT, current: tab === '' },
		...(has.waiting ? [{ label: 'Waiting for gear', href: `${ACCOUNT}/waiting`, current: tab === 'waiting' }] : []),
		...(has.pricing ? [{ label: 'Invoices and quotes', href: `${ACCOUNT}/invoices`, current: tab === 'invoices' }] : []),
		...(has.insurance ? [{ label: 'Insurance', href: `${ACCOUNT}/insurance`, current: tab === 'insurance' }] : []),
		{ label: 'Your details', href: `${ACCOUNT}/details`, current: tab === 'details' }
	];
	// With Holds and strikes: a hold in force says until when and why, so the customer isn't left guessing.
	const hold = await ctx.core.use<{ until: string | null; why: string | null }>('holds', 'holdOf', { borrowerId: b.id });
	return { b, scope, has, frame: { view: 'account' as const, tab, nav, who: { name: b.name }, company: scope.company?.name ?? null, shopHref: has.shop ? true : false, hold } };
}

/** What Strikes and holds shows somebody of their own strikes. */
interface StrikesShown {
	limit: number; points: number;
	strikes: Array<{ id: number; what: string; booking: number | null; when: string; points: number; until: string | null; asked: 'kept' | 'waiting' | null }>;
}
export async function loadMe(ctx: PublicContext) {
	const me = await meOf(ctx);
	if (!me) {
		if (ctx.rest === 'waiting') rememberAsked(ctx);
		return { redirect: `${SIGNIN}${ctx.cookies?.get(COOKIE) ? '?again=1' : ''}` };
	}
	const tab = (TABS as readonly string[]).includes(ctx.rest) ? (ctx.rest as Tab) : null;
	if (tab === null) return { missing: 'There is no such page in your account.' };
	const { b, scope, has, frame } = await accountFrame(ctx, me, tab);
	if ((tab === 'waiting' && !has.waiting) || (tab === 'invoices' && !has.pricing) || (tab === 'insurance' && !has.insurance)) return { missing: 'There is no such page in your account.' };
	const title = frame.nav.find((n) => n.current)?.label ?? 'Your account';
	const base = { ...frame, head: head(ctx, title), title };
	if (tab === '') return {
		...base, tab: '' as const, ...(await rentals(ctx, scope, has.shop)), strikes: await ctx.core.use<StrikesShown>('holds', 'strikesOf', { borrowerId: me.borrowerId }),
		steps: (await ctx.core.bookingSteps?.(me.borrowerId)) ?? []
	};
	if (tab === 'waiting') return { ...base, tab: 'waiting' as const, ...(await waitingPage(ctx, me.borrowerId)) };
	if (tab === 'invoices') return { ...base, tab: 'invoices' as const, ...(await invoices(ctx, scope)) };
	if (tab === 'insurance') return { ...base, tab: 'insurance' as const, ...(await certificates(ctx, scope)), today: toDay(ctx.now, ctx.zone) };
	return { ...base, tab: 'details' as const, details: { name: b.name, email: b.email, phone: b.phone }, emailChanged: ctx.url.searchParams.get('email') === 'changed' };
}

async function rentals(ctx: PublicContext, scope: Scope, shop: boolean) {
	const ids = scope.borrowerIds;
	const rows = await ctx.db.all<{ id: number; borrower_id: number; name: string; status: string; pickup_at: string; return_at: string; dropped_at: string | null }>(
		`SELECT b.id, b.borrower_id, br.name, b.status, b.pickup_at, b.return_at, b.dropped_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		 WHERE b.borrower_id IN (${ids.map(() => '?').join(', ')}) AND b.status <> 'draft' ORDER BY b.pickup_at DESC, b.id DESC LIMIT 300`,
		...ids
	);
	const bookingIds = rows.map((r) => r.id);
	const lines = bookingIds.length
		? await ctx.db.all<{ booking_id: number; name: string | null; qty: number }>(
				`SELECT l.booking_id, coalesce(m.name, km.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id WHERE l.booking_id IN (${bookingIds.map(() => '?').join(', ')}) ORDER BY l.id`,
				...bookingIds
			)
		: [];
	// Asking for more time, when it is switched on: about their own rentals that aren't over.
	const asks = await forRentals(ctx, rows.filter((r) => r.borrower_id === scope.me && !r.dropped_at && rentalState(r, ctx.now).bucket !== 'past'));
	const canAsk = ctx.settings.more_time === true, costs = canAsk && (await ctx.core.installed()).includes('pricing');
	// Reporting a problem, when Incidents lets them: on their own rentals that are out.
	const tell = await ctx.core.use<{ bookings: Record<number, { pieces: Array<{ value: string; label: string }>; told: string[] }>; photo: string }>('incidents', 'mayTell', { borrowerId: scope.me });
	const signed = new Set((await ctx.core.use<number[]>('checkout-agreement', 'signedBookings', { bookingIds })) ?? []);
	const out = rows.map((r) => {
		const s = rentalState(r, ctx.now);
		return {
			id: r.id, bucket: s.bucket, status: s.words, tone: s.tone,
			pickup: when(r.pickup_at, ctx.zone), ret: when(r.return_at, ctx.zone),
			gear: lines.filter((l) => l.booking_id === r.id && l.name).map((l) => ({ name: l.name!, qty: l.qty })),
			bookedBy: r.borrower_id === scope.me ? null : r.name,
			record: signed.has(r.id) ? `${BASE}/files/agreement/${r.id}` : null,
			again: shop && lines.some((l) => l.booking_id === r.id && l.name),
			problem: tell?.bookings[r.id] ? { ...tell.bookings[r.id], photo: tell.photo } : null,
			more: asks.has(r.id) ? { can: canAsk, costs, ...asks.get(r.id)! } : null
		};
	});
	return { out: out.filter((r) => r.bucket === 'out'), upcoming: out.filter((r) => r.bucket === 'upcoming').reverse(), past: out.filter((r) => r.bucket === 'past'), shop };
}

export interface Docs {
	invoices: Array<{
		id: number; number: string | null; status: string; currency: string;
		lines: Array<{ kind: string; label: string; qty: number; amountCents: number }>; rentalCents: number; otherCents: number;
		subtotalCents: number; taxCents: number; totalCents: number; depositCents: number; paidCents: number; owedCents: number;
		payPath: string; pdfPath: string; bookingId: number | null; borrowerId: number; issuedAt: string | null; dueOn: string | null;
		credits: Array<{ number: string; amountCents: number; at: string; pdfPath: string }>
	}>;
	quotes: Array<{
		id: number; number: string | null; state: string; currency: string; subtotalCents: number; taxCents: number; totalCents: number;
		depositCents: number; validUntil: string; bookingId: number | null; borrowerId: number; pagePath: string; pdfPath: string
	}>;
}
export const documents = async (ctx: Pick<PublicContext, 'core'>, scope: Scope): Promise<Docs> =>
	(await ctx.core.use<Docs>('pricing', 'customerDocuments', { borrowerIds: scope.borrowerIds, invoiceIds: scope.invoiceIds })) ?? { invoices: [], quotes: [] };
async function invoices(ctx: PublicContext, scope: Scope) {
	const d = await documents(ctx, scope);
	const names = await namesOf(ctx.db, scope);
	return {
		invoices: d.invoices
			// The service already keeps to these people; checked again here, so nothing else is ever listed.
			.filter((i) => mayOpen(scope, i.borrowerId, i.id))
			.map((i) => {
				const w = invoiceWords(i);
				const m = (c: number) => money(c, i.currency);
				const firstPay = i.paidCents === 0 && i.depositCents > 0 && i.depositCents < i.owedCents;
				return {
					id: i.id, number: i.number ?? `Invoice ${i.id}`, status: w.words, tone: w.tone, booking: i.bookingId,
					issued: i.issuedAt ? day(i.issuedAt, ctx.zone) : null, due: i.dueOn ? day(`${i.dueOn}T12:00:00Z`, 'UTC') : null,
					lines: i.lines.map((l) => ({ label: l.label, qty: l.qty, amount: m(l.amountCents) })),
					subtotal: m(i.subtotalCents), tax: i.taxCents ? m(i.taxCents) : null, total: m(i.totalCents),
					deposit: i.depositCents ? m(i.depositCents) : null, paid: m(i.paidCents), owed: m(i.owedCents), owes: i.owedCents > 0 && i.status === 'open',
					pay: i.status === 'open' && i.owedCents > 0 && i.payPath ? { href: i.payPath, text: firstPay ? `Pay the ${m(i.depositCents)} deposit` : `Pay ${m(i.owedCents)}` } : null,
					pdf: i.pdfPath, credits: i.credits.map((c) => ({ number: c.number, amount: m(c.amountCents), pdf: c.pdfPath })),
					billedTo: i.borrowerId === scope.me ? null : (names.get(i.borrowerId) ?? scope.company?.name ?? null)
				};
			}),
		quotes: d.quotes
			.filter((q) => mayOpen(scope, q.borrowerId))
			.map((q) => ({
				id: q.id, number: q.number ?? `Quote ${q.id}`, state: q.state, status: QUOTE_WORDS[q.state] ?? q.state, canAccept: q.state === 'sent',
				total: money(q.totalCents, q.currency), deposit: q.depositCents ? money(q.depositCents, q.currency) : null,
				validUntil: day(`${q.validUntil}T12:00:00Z`, 'UTC'), page: q.pagePath, pdf: q.pdfPath,
				forName: q.borrowerId === scope.me ? null : (names.get(q.borrowerId) ?? null)
			}))
	};
}
async function namesOf(db: PluginDb, scope: Scope): Promise<Map<number, string>> {
	const ids = scope.borrowerIds;
	return new Map((await db.all<{ id: number; name: string }>(`SELECT id, name FROM borrowers WHERE id IN (${ids.map(() => '?').join(', ')})`, ...ids)).map((r) => [Number(r.id), r.name]));
}

interface CertOut { id: number; holder: string; holderId: number; insurer: string; policy: string; coverageCents: number; expiresOn: string; expired: boolean; hasFile: boolean }
async function certificates(ctx: PublicContext, scope: Scope) {
	const list = (await ctx.core.use<CertOut[]>('insurance', 'certificatesOf', { borrowerIds: [scope.me], companyIds: scope.company ? [scope.company.id] : [] })) ?? [];
	const today = toDay(ctx.now, ctx.zone);
	const soon = toDay(plusDays(ctx.now, 30), ctx.zone);
	return {
		certs: list.map((c) => ({
			id: c.id, insurer: c.insurer, policy: c.policy, coverage: money(c.coverageCents), expires: day(`${c.expiresOn}T12:00:00Z`, 'UTC'),
			status: c.expiresOn < today ? 'Expired' : c.expiresOn <= soon ? 'Expires soon' : 'Valid', tone: c.expiresOn < today ? 'error' : c.expiresOn <= soon ? 'warn' : 'ok',
			company: c.holder === 'company' ? (scope.company?.name ?? null) : null, file: c.hasFile ? `${BASE}/files/cert/${c.id}` : null
		}))
	};
}

// The account's actions: each checks the session first.
const SIGNED_OUT = { ok: true, redirect: `${SIGNIN}?again=1` };

export const meActions: Record<string, (ctx: PublicContext & { form: FormData }) => Promise<Record<string, unknown>>> = {
	async signout(ctx) {
		const me = await meOf(ctx);
		if (me) await endSessions(ctx.db, ctx.now, me.borrowerId, me.sessionId);
		ctx.cookies?.delete(COOKIE);
		return { ok: true, redirect: `${SIGNIN}?out=1` };
	},
	async signoutAll(ctx) {
		const me = await meOf(ctx);
		if (me) {
			const n = await endSessions(ctx.db, ctx.now, me.borrowerId);
			await ctx.core.audit('portal_signed_out_everywhere', 'borrower', me.borrowerId, { sessions: n });
		}
		ctx.cookies?.delete(COOKIE);
		return { ok: true, redirect: `${SIGNIN}?ended=1` };
	},
	async details(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const values = { name: str(ctx.form, 'name', 200), phone: str(ctx.form, 'phone', 60) };
		const r = await ctx.core.updateBorrower(me.borrowerId, values);
		if (!r.ok) return { ok: false, message: 'Check your details.', errors: { [r.field === 'phone' ? 'phone' : 'name']: r.message }, values };
		return { ok: true, message: r.changed.length ? 'Saved. Your details are up to date.' : 'Nothing changed.' };
	},
	async email(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const next = str(ctx.form, 'new_email', 200).toLowerCase();
		const cur = (await ctx.db.get<{ email: string }>(`SELECT email FROM borrowers WHERE id = ?`, me.borrowerId))?.email ?? '';
		const why = newEmailProblem(next, cur);
		if (why) return { ok: false, message: 'Check the new address.', errors: { new_email: why }, values: { new_email: next } };
		if (!(await ctx.core.autoEmailReady(`${ID}.new_address`))) return {
			ok: false, message: 'We can’t send email right now. Please get in touch with us to change your address.', values: { new_email: next }
		};
		const k = `e:${me.borrowerId}`;
		if (!underLimit(await tries(ctx.db, k), ctx.now, PER_ADDRESS_HOUR)) return {
			ok: false, message: 'You have asked for several links this hour. Wait an hour, then try again.', values: { new_email: next }
		};
		await tried(ctx.db, k, ctx.now);
		const sent = await sendLink(ctx, me.borrowerId, next, 'email', next);
		if (!sent) return { ok: false, message: 'We couldn’t send the email. Check the address, or try again later.', values: { new_email: next } };
		return { ok: true, message: `We have emailed a link to ${next}. Press it within ${LINK_MINUTES} minutes to start using that address. Until then we keep using ${cur || 'the address we have'}.` };
	},
	async accept(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const scope = await scopeFor(ctx, me.borrowerId);
		const r = await ctx.core.use<{ ok: boolean; message: string }>('pricing', 'acceptQuoteFor', { quoteId: intOf(ctx.form, 'quote'), borrowerIds: scope.borrowerIds });
		return r ?? { ok: false, message: 'Quotes can’t be accepted here right now.' };
	},
	async cert(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const f = ctx.form;
		const values = { insurer: str(f, 'insurer'), policy: str(f, 'policy', 60), coverage: str(f, 'coverage', 30), expires: str(f, 'expires', 10) };
		const file = f.get('certificate');
		const bytes = file && typeof file === 'object' && 'arrayBuffer' in file && (file as File).size > 0 ? new Uint8Array(await (file as File).arrayBuffer()) : null;
		const r = await ctx.core.use<{ ok: boolean; errors?: Record<string, string> }>('insurance', 'addCertificate', {
			...values, file: bytes ? { name: (file as File).name, bytes } : null, borrowerId: me.borrowerId
		});
		if (!r) return { ok: false, message: 'Certificates can’t be uploaded here right now. Please email it to us.', values };
		if (!r.ok) return {
			ok: false, message: 'Check the certificate’s details.',
			errors: Object.fromEntries(Object.entries(r.errors ?? {}).map(([k, m]) => [k === 'file' ? 'certificate' : k, m])), values
		};
		return { ok: true, message: 'Thank you. Your certificate is uploaded and is now on your account.' };
	},
	async again(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const lines = await gearOf(ctx, me.borrowerId, intOf(ctx.form, 'booking'));
		return lines ? handoff(ctx, me, lines) : { ok: false, message: 'That rental isn’t one of yours.' };
	},
	async moreTime(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		if (ctx.settings.more_time !== true) return { ok: false, message: 'Please ask us for more time: it can’t be done here right now.' };
		const id = intOf(ctx.form, 'booking'), values = kept(ctx.form, ['until', 'why']), why = str(ctx.form, 'why', 301);
		// Their own rental only: a colleague's is seen, never changed.
		const mine = id ? await ctx.db.get<{ id: number }>(`SELECT id FROM bookings WHERE id = ? AND borrower_id = ?`, id, me.borrowerId) : undefined;
		if (!mine) return { ok: false, message: 'That rental isn’t one of yours.' };
		const k = `m:${me.borrowerId}`;
		if (!underLimit(await tries(ctx.db, k), ctx.now, ASKS_AN_HOUR)) return { ok: false, message: 'You have asked several times this hour. Wait an hour, or get in touch with us.', values };
		await tried(ctx.db, k, ctx.now);
		const r = await askFor({ ...ctx, staffId: null }, id!, parseWall(str(ctx.form, 'until'), ctx.zone), why);
		if (r.ok) return { ok: true, message: r.message };
		// The latest that does work is filled in, so asking for it is one press.
		return { ok: false, message: r.message, ...(r.field ? { errors: { [r.field]: r.message } } : {}), values: r.until ? { ...values, until: toWall(new Date(r.until), ctx.zone) } : values };
	},
	async moreTimeBack(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const id = intOf(ctx.form, 'booking');
		const mine = id ? await ctx.db.get<{ id: number }>(`SELECT id FROM bookings WHERE id = ? AND borrower_id = ?`, id, me.borrowerId) : undefined;
		return mine ? takeBack({ ...ctx, staffId: null }, id!) : { ok: false, message: 'That rental isn’t one of yours.' };
	},
	async problem(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const values = kept(ctx.form, ['piece', 'kind', 'words']), k = `p:${me.borrowerId}`, file = ctx.form.get('photo');
		if (!underLimit(await tries(ctx.db, k), ctx.now, REPORTS_AN_HOUR)) return { ok: false, message: 'You have sent several this hour. Wait an hour, or get in touch with us.', values };
		await tried(ctx.db, k, ctx.now);
		const photo = file && typeof file === 'object' && 'arrayBuffer' in file && (file as File).size > 0 ? new Uint8Array(await (file as File).arrayBuffer()) : null;
		const r = await ctx.core.use<{ ok: boolean; message: string; field?: string }>('incidents', 'tell', { ...values, photo, borrowerId: me.borrowerId, bookingId: intOf(ctx.form, 'booking') });
		if (!r) return { ok: false, message: 'Please tell us yourself: it can’t be done here right now.', values };
		return { ok: r.ok, message: r.message, ...(r.field ? { errors: { [r.field]: r.message } } : {}), ...(r.ok ? {} : { values }) };
	},
	async aboutStrike(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const values = kept(ctx.form, ['why']), k = `s:${me.borrowerId}`;
		if (!underLimit(await tries(ctx.db, k), ctx.now, ASKS_AN_HOUR)) return { ok: false, message: 'You have asked several times this hour. Wait an hour, or get in touch with us.', values };
		await tried(ctx.db, k, ctx.now);
		const r = await ctx.core.use<{ ok: boolean; message: string; field?: string }>('holds', 'askAbout', {
			borrowerId: me.borrowerId, strike: intOf(ctx.form, 'strike'), why: str(ctx.form, 'why', 501)
		});
		if (!r) return { ok: false, message: 'Please ask us about it: it can’t be done here right now.', values };
		return { ok: r.ok, message: r.message, ...(r.field ? { errors: { [r.field]: r.message } } : {}), ...(r.ok ? {} : { values }) };
	},
	async wait(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		const k = `w:${me.borrowerId}`;
		if (!underLimit(await tries(ctx.db, k), ctx.now, JOINS_AN_HOUR)) return {
			ok: false, message: 'You have tried several times this hour. Wait an hour, or get in touch with us.',
			values: kept(ctx.form, ['gear', 'qty', 'from', 'to'])
		};
		await tried(ctx.db, k, ctx.now);
		return joinWaiting(ctx, me.borrowerId);
	},
	async stopWaiting(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		return leaveWaiting(ctx, me.borrowerId);
	},
	async shop(ctx) {
		const me = await meOf(ctx);
		if (!me) return SIGNED_OUT;
		return handoff(ctx, me, []);
	}
};
/** What is in one of their rentals, as the shop's cart takes it (or one of their company's). Null when it isn't theirs. */
export async function gearOf(ctx: Pick<PublicContext, 'db' | 'core'>, borrowerId: number, id: number | null): Promise<Array<{ target: string; qty: number }> | null> {
	const b = id ? await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM bookings WHERE id = ?`, id) : undefined;
	if (!b || !mayOpen(await scopeFor(ctx, borrowerId), b.borrower_id)) return null;
	const rows = await ctx.db.all<{ model_id: number | null; option_id: number | null; kit_model_id: number | null; qty: number }>(
		`SELECT model_id, option_id, kit_model_id, qty FROM booking_lines WHERE booking_id = ? ORDER BY id`, id
	);
	// A package goes back in the cart whole, with the gear they added beside it.
	const on = (await ctx.core.use<BookedPackage[]>('packages', 'onBooking', { bookingId: id! })) ?? [];
	const beside = apart(
		rows.map((l) => ({ target: l.model_id ? `m${l.model_id}` : `k${l.kit_model_id}`, key: partKey({ modelId: l.model_id, optionId: l.option_id, kitModelId: l.kit_model_id }), qty: Number(l.qty) })),
		on
	);
	return [...on.map((p) => ({ target: `p${p.id}`, qty: p.qty })), ...beside.filter((l) => l.extra > 0).map((l) => ({ target: l.target, qty: l.extra }))];
}
/** Hand the signed-in customer to the shop: a one-time token the Storefront takes (takeHandoff) to fill its cart and
 *  link it to this session, so an order placed from it books at once. */
async function handoff(ctx: PublicContext, me: Me, lines: Array<{ target: string; qty: number }>) {
	if (!(await shopIsOpen(ctx))) return { ok: false, message: 'Booking online isn’t open right now. Call us to book.' };
	const t = newToken();
	await ctx.db.run(
		`INSERT INTO ${HO} (token_hash, session_id, borrower_id, lines, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`, sha(t),
		me.sessionId, me.borrowerId, JSON.stringify(lines.slice(0, 30)), ctx.now.toISOString(),
		plusMinutes(ctx.now, HANDOFF_MINUTES).toISOString()
	);
	return { ok: true, redirect: `/pub/storefront/cart/portal/${t}` };
}

// ---- Files: each checks the session and that the record is theirs. ----
export async function agreementFile(ctx: PublicContext) {
	const me = await meOf(ctx);
	const id = /^\d{1,9}$/.test(ctx.rest) ? Number(ctx.rest) : 0;
	const nope = { missing: 'There is no signed record here for you. Sign in to your account and open it from your rentals.' };
	if (!me || !id) return nope;
	const b = await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM bookings WHERE id = ?`, id);
	if (!b || !mayOpen(await scopeFor(ctx, me.borrowerId), b.borrower_id)) return nope;
	const r = await ctx.core.use<{ b64: string }>('checkout-agreement', 'recordFor', { bookingId: id });
	if (!r) return nope;
	return { filename: `checkout-record-${id}.pdf`, type: 'application/pdf', body: Buffer.from(r.b64, 'base64') };
}
export async function certFile(ctx: PublicContext) {
	const me = await meOf(ctx);
	const id = /^\d{1,9}$/.test(ctx.rest) ? Number(ctx.rest) : 0;
	const nope = { missing: 'There is no certificate here for you. Sign in to your account and open it from Insurance.' };
	if (!me || !id) return nope;
	const scope = await scopeFor(ctx, me.borrowerId);
	const f = await ctx.core.use<{ filename: string; type: string; b64: string }>('insurance', 'certificateFile', { id, borrowerIds: [scope.me], companyIds: scope.company ? [scope.company.id] : [] });
	if (!f) return nope;
	return { filename: f.filename, type: f.type, body: Buffer.from(f.b64, 'base64') };
}
/** Everything kept about the signed-in customer, as JSON: their own record only (not their company's). */
export async function recordsOf(ctx: Pick<PublicContext, 'db' | 'core' | 'now' | 'zone'>, borrowerId: number) {
	const b = await ctx.db.get<{ name: string; email: string; phone: string; group_name: string; created_at: string }>(
		`SELECT name, email, phone, group_name, created_at FROM borrowers WHERE id = ?`, borrowerId
	);
	const bookings = await ctx.db.all<{ id: number; status: string; pickup_at: string; return_at: string; created_at: string }>(
		`SELECT id, status, pickup_at, return_at, created_at FROM bookings WHERE borrower_id = ? ORDER BY id`, borrowerId
	);
	const lines = bookings.length
		? await ctx.db.all<{ booking_id: number; name: string | null; qty: number }>(
				`SELECT l.booking_id, coalesce(m.name, km.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id WHERE l.booking_id IN (${bookings.map(() => '?').join(', ')}) ORDER BY l.id`,
				...bookings.map((x) => x.id)
			)
		: [];
	const docs = (await ctx.core.use<Docs>('pricing', 'customerDocuments', { borrowerIds: [borrowerId] })) ?? null;
	const certs = (await ctx.core.use<CertOut[]>('insurance', 'certificatesOf', { borrowerIds: [borrowerId] })) ?? null;
	const waits = await ctx.core.use<{ entries: Array<{ gear: string; qty: number; from: string; to: string; joined: string }> }>('waitlist', 'forPerson', { borrowerId });
	const sessions = await ctx.db.all<{ created_at: string; last_used_at: string; expires_at: string; revoked_at: string | null }>(
		`SELECT created_at, last_used_at, expires_at, revoked_at FROM ${S} WHERE borrower_id = ? ORDER BY id`, borrowerId
	);
	return {
		madeAt: ctx.now.toISOString(),
		about: b ? { name: b.name, email: b.email, phone: b.phone, company: b.group_name, onFileSince: b.created_at } : null,
		rentals: bookings.map((x) =>
			({
				number: x.id, status: x.status, pickup: x.pickup_at, return: x.return_at, made: x.created_at,
				gear: lines.filter((l) => l.booking_id === x.id).map((l) => ({ name: l.name ?? '', qty: l.qty }))
			})),
		invoices: docs?.invoices.filter((i) => i.borrowerId === borrowerId).map((i) =>
			({
				number: i.number, status: i.status, currency: i.currency, totalCents: i.totalCents, depositCents: i.depositCents,
				paidCents: i.paidCents, owedCents: i.owedCents, issued: i.issuedAt, booking: i.bookingId, lines: i.lines
			})) ?? [],
		quotes: docs?.quotes.map((q) => ({ number: q.number, state: q.state, currency: q.currency, totalCents: q.totalCents, validUntil: q.validUntil, booking: q.bookingId })) ?? [],
		certificates: certs?.filter((c) => c.holder === 'borrower').map((c) => ({ insurer: c.insurer, policy: c.policy, coverageCents: c.coverageCents, expiresOn: c.expiresOn })) ?? [],
		waitingFor: (waits?.entries ?? []).map((w) => ({ gear: w.gear, howMany: w.qty, from: w.from, to: w.to, joined: w.joined })),
		portalSessions: sessions.map((x) => ({ signedIn: x.created_at, lastUsed: x.last_used_at, ends: x.expires_at, endedEarly: x.revoked_at }))
	};
}
export async function recordsFile(ctx: PublicContext) {
	const me = await meOf(ctx);
	if (!me) return { missing: 'Sign in to your account to download your records.' };
	await ctx.core.audit('portal_records_downloaded', 'borrower', me.borrowerId, {});
	return { filename: 'your-records.json', type: 'application/json', body: JSON.stringify(await recordsOf(ctx, me.borrowerId), null, 2) };
}

// ---- Staff side. ----
export async function portalUse(db: PluginDb, borrowerId: number, now: Date) {
	const seen = await db.get<{ first_at: string; last_at: string }>(`SELECT first_at, last_at FROM ${SEEN} WHERE borrower_id = ?`, borrowerId);
	const live = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${S} WHERE borrower_id = ? AND revoked_at IS NULL AND expires_at > ?`, borrowerId, now.toISOString()))?.n ?? 0);
	return { seen: seen ?? null, live };
}
export async function staffPage(ctx: PageContext) {
	const who = intOf(ctx.url.searchParams, 'borrower');
	const blocks: Block[] = [];
	if (who) {
		const b = await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, who);
		if (!b) return { title: `${cap(ctx.terms.borrower, 'Customer')} portal`, blocks: [{ type: 'notice', tone: 'warn', title: 'That person isn’t on file.' }] as Block[] };
		const u = await portalUse(ctx.db, who, ctx.now);
		blocks.push({ type: 'heading', text: b.name });
		blocks.push({ type: 'facts', items: [
			{ label: 'Used the portal', value: u.seen ? `Yes, first on ${day(u.seen.first_at, ctx.zone)}` : 'Not yet' },
			{ label: 'Last signed in', value: u.seen ? when(u.seen.last_at, ctx.zone) : '—' },
			{ label: 'Signed in now on', value: u.live === 1 ? '1 device' : `${u.live} devices` }
		] });
		const out = await shutOut(ctx.db, who),
			press = (action: string, submit: string, more: object = {}): Block =>
				({ type: 'form', id: action, action, submit, fields: [{ name: 'borrower', label: 'Borrower', type: 'hidden', value: who }], ...more });
		if (out) blocks.push({ type: 'notice', tone: 'warn', title: `Shut out since ${day(out, ctx.zone)}`, text: 'No sign-in link is sent to them.' }, press('letIn', 'Let them in again'));
		else blocks.push(press('invite', 'Invite them by email', { tone: 'quiet' }), {
			type: 'fold', id: 'shut-fold', title: 'Shut them out',
			blocks: [
				{ type: 'text', text: 'They are signed out everywhere and get no sign-in link until you let them in again. Their bookings stay as they are.' },
				press('shut', 'Shut them out', { tone: 'danger' })
			]
		});
		if (u.live) blocks.push({ type: 'form', action: 'signout', submit: 'Sign them out everywhere', tone: 'danger', fields: [{ name: 'borrower', label: 'Borrower', type: 'hidden', value: who }] });
		blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Back to their page', href: `/borrowers/${who}` }] });
		return { title: `${cap(ctx.terms.borrower, 'Customer')} portal`, blocks };
	}
	const used = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${SEEN}`))?.n ?? 0);
	const month = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${SEEN} WHERE last_at > ?`, plusDays(ctx.now, -30).toISOString()))?.n ?? 0);
	// The program's own words for the people who sign in ("Students sign in…" at a school).
	const people = cap(ctx.terms.borrowers, 'Customers');
	blocks.push({ type: 'stats', items: [{ label: `${people} who have used it`, value: used }, { label: 'Used it in the last 30 days', value: month }] });
	blocks.push({
		type: 'text',
		text: `${people} sign in at ${ctx.core.origin() || ''}${SIGNIN} with a link emailed to the address on their record. Each ${lw(ctx.terms.borrower, 'customer')}’s page here says whether they have used it, and lets you sign them out.`
	});
	if (ctx.settings.more_time === true) blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Asked for more time', href: `/p/${ID}/more-time` }] });
	blocks.push({ type: 'copy', label: 'The sign-in page’s address', value: `${ctx.core.origin() || ''}${SIGNIN}`, hint: 'Put it on your website and in your emails.' });
	return { title: `${cap(ctx.terms.borrower, 'Customer')} portal`, blocks };
}
