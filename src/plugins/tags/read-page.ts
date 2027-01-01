// The page that reads a whole case or a whole room (/p/tags/read), and the list a reader app sent (opencinecheck.com/docs/plugins/tags).
import type { PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { sayTerms } from '../../lib/terms.ts';
import { sameApp } from '../../lib/addresses.ts';
import { tagBytes } from '../../lib/tag-number.ts';
import { day, intOf, lw, timeOnly, when } from '../kit.ts';
import { heardSoFar } from './heard.ts';
import { codesIn, confirmRead, finish, keepRead, known, openReads, putAway, readMore, R, readOf, resultOf, settle, WAYS, type Read, type Row, type Sorted, type Way } from './reads.ts';
import { MOST_TAGS, NO_READER, numbersIn, readerOf, READERS } from './readers.ts';

export const READ = '/p/tags/read';
export interface OpenAudit { id: number; name: string; found: number; expected: number; started?: string }
const wayOf = (v: unknown): Way => WAYS.find((w) => w === v) ?? 'look';
/** What each way needs, as the page for the same thing by hand asks it. */
const NEEDS: Record<Way, string | null> = { out: 'checkout', in: 'checkin', audit: 'audits.use', look: null };
export const mayDo = (ctx: PageContext, way: Way) => !NEEDS[way] || ctx.can!(NEEDS[way]);
const NOT_YOURS: Record<Way, string> = { out: 'Your role can’t check gear out.', in: 'Your role can’t check gear in.', audit: 'Your role can’t do audits.', look: '' };

/** The text a form brought: typed or pasted, and a file's. A reader left reading says each tag again and again, so it is
 *  far longer than its count of tags; it is taken whole or refused, never cut. */
const MOST_TEXT = 8_000_000;
const TOO_LONG = 'That is more than can be read in one go, so none of it was used. Read part of the gear, send that, then add the rest with Read again.';
async function handed(form: FormData): Promise<string | null> {
	const file = form.get('file');
	const words = String(form.get('tags') ?? ''), list = file && typeof file !== 'string' && file.size ? file : null;
	if (words.length + (list?.size ?? 0) > MOST_TEXT) return null;
	return list ? `${words}\n${await list.text()}` : words;
}
/** The program's own word for a booking, in what is said here. Names of gear and people are left as they are. */
const said = (ctx: PageContext, text: string) => sayTerms(text, { booking: ctx.terms.booking || 'Booking', bookings: ctx.terms.bookings || 'Bookings' });
/** A step that has to be done first (a signature) comes back to this list, not to the booking. */
function stepHref(href: string, id: number): string {
	if (!sameApp(href)) return href;
	const u = new URL(href, 'http://app.invalid');
	if (!/^(\/admin)?\/p\//.test(u.pathname)) return href;
	u.searchParams.set('back', `${READ}?id=${id}`);
	return u.pathname + u.search + u.hash;
}
/** The list as this page says it: in the program's words, and each step with its way back here. */
function worded(ctx: PageContext, a: Sorted, id: number): Sorted {
	const rows = (list: Row[]) =>
		list.map((r) => ({ ...r, words: said(ctx, r.words), look: said(ctx, r.look), held: said(ctx, r.held), ...(r.action ? { action: { ...r.action, href: stepHref(r.action.href, id) } } : {}) }));
	return {
		...a, head: said(ctx, a.head), mind: said(ctx, a.mind), blocked: said(ctx, a.blocked), ready: rows(a.ready), eye: rows(a.eye), refused: rows(a.refused),
		hold: a.hold && { ...a.hold, words: said(ctx, a.hold.words), ...(a.hold.action ? { action: { ...a.hold.action, href: stepHref(a.hold.action.href, id) } } : {}) }
	};
}
/** What a list without a booking is about, for the row that leads back to it: whose gear, or which audit, and how much. */
async function aboutList(ctx: PageContext, r: Read, audits: OpenAudit[] | null): Promise<{ from: string; n: string }> {
	const read = (await known(ctx, codesIn(r))).read;
	const pieces = (n: number, what: string) => `${n} ${n === 1 ? 'piece' : 'pieces'} ${what}`;
	if (r.way === 'audit') return { from: audits?.find((a) => a.id === Number(r.audit_id))?.name ?? '', n: pieces(read.length, 'to record') };
	const out = read.filter((i) => i.booking_id), who = [...new Set(out.map((i) => i.borrower))];
	return { from: who.length === 1 ? `from ${who[0]}` : who.length ? `from ${who.length} people` : '', n: out.length ? pieces(out.length, 'to check in') : 'nothing on it is out' };
}
/** A list says more than its count of tags for this many; looking each tag up takes a moment. */
const MOST_ABOUT = 5;
/** The most bookings the menu lists. */
const MOST_BOOKINGS = 300;
const openAudits = async (ctx: PageContext) => (mayDo(ctx, 'audit') ? await ctx.core.use<OpenAudit[]>('audits', 'openAudits') : null);

const kitOf = async (ctx: PageContext, id: number | null) => (id ? ((await ctx.db.get<{ id: number; name: string }>('SELECT id, name FROM kits WHERE id = ?', id)) ?? null) : null);

export const readPage: PluginPage = {
	async load(ctx) {
		const q = ctx.url.searchParams, id = intOf(q, 'id');
		const kinds = READERS.map((k) => ({ ...k }));
		const reader = readerOf(q.get('reader'))?.id ?? readerOf(ctx.settings.reader)?.id ?? READERS[0].id;
		const about = {
			kinds, reader, set: ctx.settings.reader !== NO_READER, speed: Number(ctx.settings.speed) || 115200, admin: ctx.staffRole === 'admin',
			terms: { booking: ctx.terms.booking || 'Booking', bookings: ctx.terms.bookings || 'Bookings' }
		};
		if (id) {
			const r = await readOf(ctx.db, id);
			if (!r) return { title: 'No such list', ...about, gone: true };
			const b = r.booking_id ? await ctx.core.booking(Number(r.booking_id)) : undefined;
			const audits = r.way === 'audit' ? await openAudits(ctx) : null;
			return {
				title: 'What was read', ...about, may: mayDo(ctx, r.way),
				read: { id: Number(r.id), way: r.way, open: r.status === 'open', source: r.source, reader: r.reader, at: when(r.created_at, ctx.zone), tags: codesIn(r).length, result: resultOf(r) },
				booking: b ? { id: Number(b.id), who: b.borrower } : null,
				audit: r.audit_id ? { id: Number(r.audit_id), name: audits?.find((a) => a.id === Number(r.audit_id))?.name ?? null } : null,
				kit: await kitOf(ctx, r.way === 'look' ? intOf(q, 'kit') : null),
				sorted: worded(ctx, await settle(ctx, r), Number(r.id)), signed: q.has('signed')
			};
		}
		const way = wayOf(q.get('way')), booking = intOf(q, 'booking');
		const b = booking ? await ctx.core.booking(booking) : undefined;
		const kit = await kitOf(ctx, way === 'look' ? intOf(q, 'kit') : null), audits = (await openAudits(ctx)) ?? null;
		const soon = new Date(ctx.now.getTime() + 3 * 86400_000).toISOString();
		const found = way === 'out' && !b
			? await ctx.db.all<{ id: number; borrower: string; pickup_at: string }>(
				`SELECT b.id, br.name AS borrower, b.pickup_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.status IN ('reserved', 'out') AND b.pickup_at < ? AND b.return_at > ? ORDER BY b.pickup_at, b.id LIMIT ${MOST_BOOKINGS + 1}`,
				soon, ctx.now.toISOString()
			)
			: [];
		// Today's first: that is who stands at the counter. Then the days to come, then what was picked up or due before.
		const today = day(ctx.now, ctx.zone), of = (at: string) => (day(at, ctx.zone) === today ? 0 : Date.parse(at) > ctx.now.getTime() ? 1 : 2);
		const bookings = ['Today', 'In the next days', 'Before today'].map((label, n) => ({
			label, options: found.slice(0, MOST_BOOKINGS).filter((x) => of(x.pickup_at) === n).map((x) =>
				({ value: Number(x.id), label: `#${x.id}, ${x.borrower}, ${n ? day(x.pickup_at, ctx.zone) : timeOnly(x.pickup_at, ctx.zone)}` }))
		})).filter((g) => g.options.length);
		const waiting = await openReads(ctx), words = new Map<number, { from: string; n: string }>();
		for (const r of waiting.filter((x) => !x.booking_id && mayDo(ctx, x.way)).slice(0, MOST_ABOUT)) words.set(Number(r.id), await aboutList(ctx, r, audits));
		const audit = way === 'audit' ? audits?.find((a) => a.id === intOf(q, 'audit')) : undefined;
		return {
			title: 'Read many tags', ...about, way, may: mayDo(ctx, way), audits, audit: audit ? { id: audit.id, name: audit.name } : null, ways: WAYS.filter((w) => mayDo(ctx, w)),
			heard: (q.get('heard') ?? '').split(',').filter((x) => tagBytes(x)).slice(0, MOST_TAGS).join('\n'), booking: b
				? { id: Number(b.id), who: b.borrower }
				: null, kit, bookings, cut: found.length > MOST_BOOKINGS ? MOST_BOOKINGS : 0,
			waiting: waiting.map((r) =>
				({
					id: Number(r.id), way: r.way, booking: r.booking_id ? Number(r.booking_id) : null, who: r.who,
					reader: r.source === 'api' ? r.reader || 'an app' : '', tags: codesIn(r).length, at: when(r.created_at, ctx.zone),
					...(words.get(Number(r.id)) ?? { from: '', n: '' })
				}))
		};
	},
	actions: {
		/** While tags still come in: what they come to so far. Nothing is kept or changed. */
		async live(ctx) {
			const r = intOf(ctx.form, 'id') ? await readOf(ctx.db, intOf(ctx.form, 'id')!) : null, way = r?.way ?? wayOf(ctx.form.get('way'));
			if (!mayDo(ctx, way)) return { ok: false, message: NOT_YOURS[way] };
			const text = await handed(ctx.form), codes = text === null ? [] : numbersIn(text);
			const all = r ? [...codesIn(r), ...codes] : codes;
			if (text === null || all.length > MOST_TAGS) return { ok: false, message: TOO_LONG };
			const bookingId = r ? r.booking_id && Number(r.booking_id) : way === 'out' || way === 'in' ? intOf(ctx.form, 'booking') : null;
			return {
				ok: true, message: '',
				heard: await heardSoFar(ctx, {
					way, bookingId, auditId: r ? r.audit_id && Number(r.audit_id) : intOf(ctx.form, 'audit'), kitId: intOf(ctx.form, 'kit'),
					codes: all, ...(r && codes.length ? { fresh: codes } : {}), word: lw(ctx.terms.booking, 'booking')
				})
			};
		},
		async sort(ctx) {
			const way = wayOf(ctx.form.get('way'));
			const text = await handed(ctx.form);
			if (text === null) return { ok: false, message: TOO_LONG };
			const back = { values: { tags: text } };
			if (!mayDo(ctx, way)) return { ok: false, message: NOT_YOURS[way], ...back };
			const booking = way === 'out' || way === 'in' ? intOf(ctx.form, 'booking') : null;
			if (way === 'out' && !booking) return { ok: false, message: `Choose the ${lw(ctx.terms.booking, 'booking')} it goes out on.`, ...back };
			const audit = way === 'audit' ? intOf(ctx.form, 'audit') : null;
			if (way === 'audit' && !(await openAudits(ctx))?.some((a) => a.id === audit)) return { ok: false, message: 'Choose an open audit.', ...back };
			const r = await keepRead(ctx, { way, bookingId: booking, auditId: audit, numbers: numbersIn(text), source: 'page' });
			const kit = way === 'look' ? intOf(ctx.form, 'kit') : null;
			return r.ok ? { redirect: `${READ}?id=${r.id}${kit ? `&kit=${kit}` : ''}` } : { ok: false, message: said(ctx, r.message), ...back };
		},
		async more(ctx) {
			const r = await readOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
			if (!r) return { ok: false, message: 'That list isn’t kept any more.' };
			if (!mayDo(ctx, r.way)) return { ok: false, message: NOT_YOURS[r.way] };
			const text = await handed(ctx.form);
			if (text === null) return { ok: false, message: TOO_LONG };
			const a = await readMore(ctx, r, text);
			return a.fresh ? { redirect: `${READ}?id=${a.fresh}` } : { ok: a.ok, message: a.message };
		},
		async confirm(ctx) {
			const r = await readOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
			if (!r) return { ok: false, message: 'That list isn’t kept any more.' };
			if (!mayDo(ctx, r.way)) return { ok: false, message: NOT_YOURS[r.way] };
			if (resultOf(r)?.away) return { ok: false, message: 'This list was put away. Read the gear again to use it.' };
			if (r.way === 'audit') return { ...(await fillAudit(ctx, r)), did: true };
			const a = await confirmRead(ctx, r, ctx.form.getAll('take').map(String));
			return { ok: a.ok, message: said(ctx, a.message), did: true };
		},
		async putAway(ctx) {
			const r = await readOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
			if (r && !mayDo(ctx, r.way)) return { ok: false, message: NOT_YOURS[r.way] };
			if (r) await putAway(ctx, r);
			return { redirect: READ };
		}
	}
};

/** A walk around the room, into an open audit: every piece read counts as scanned there. The list stays, and says what came of it. */
export async function fillAudit(
	ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'staffId'> | { db: PageContext['db']; core: PageContext['core']; now: Date; staffId: number | null },
	r: Read
): Promise<{ ok: boolean; message: string }> {
	const ids: number[] = [];
	for (const c of codesIn(r)) {
		const f = await ctx.core.findByCode!(c);
		if (f?.kind === 'item') ids.push(Number(f.id));
	}
	const a = await ctx.core.use<{ ok: boolean; message: string; left?: number }>('audits', 'record', { audit: Number(r.audit_id), items: ids });
	if (!a) return { ok: false, message: 'The Inventory audits plugin isn’t installed any more.' };
	if (!a.ok) return a;
	await ctx.db.run(`UPDATE ${R} SET result = ? WHERE id = ?`, JSON.stringify({ done: [], refused: [], said: a.message, left: a.left }), r.id);
	await finish(ctx, r.id);
	return { ok: true, message: a.message };
}
