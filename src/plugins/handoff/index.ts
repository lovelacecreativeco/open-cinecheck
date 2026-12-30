// Equipment handoff: one borrower passes their booking (and anything out on it) to another on a planned day. Staff
// ask; an administrator approves; then one press hands it over and the booking is the new borrower's. With the
// checkout agreement installed, the new borrower signs again (a signature names who it covers).
import type { Block, HookContext, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { lw, borrowerField, cap, intOf, kept, mig, parseWall, refuse, str, toWall, when, keptBy } from '../kit.ts';

const H = 'p_handoff_requests';
interface Req {
	done_at: string | null; id: number; booking_id: number; from_borrower: number; to_borrower: number; from_name: string; to_name: string;
	planned_at: string; note: string; status: string; /** The labels of what goes, with commas. Empty: all of it. */ labels: string; new_booking: number | null; created_by: number | null; created_at: string; booking_status: string
}

const SELECT = `SELECT h.*, f.name AS from_name, t.name AS to_name, b.status AS booking_status FROM ${H} h JOIN borrowers f ON f.id = h.from_borrower JOIN borrowers t ON t.id = h.to_borrower JOIN bookings b ON b.id = h.booking_id`;
/** A handoff still to do: waiting or approved, on a booking that can still be passed on (a returned or cancelled
 *  booking's handoff is over, whatever its row says). */
const LIVE = `h.status IN ('pending', 'approved') AND b.status IN ('reserved', 'out')`;
const openFor = (db: HookContext['db'], bookingId: number) => db.get<Req>(`${SELECT} WHERE h.booking_id = ? AND ${LIVE} ORDER BY h.id DESC LIMIT 1`, bookingId);

/** What is out on a booking and has a label: loose items, and kits as one. */
async function piecesOut(ctx: Pick<PageContext, 'core'>, bookingId: number): Promise<Array<{ code: string; name: string }>> {
	const list = await ctx.core.bookingList!(bookingId, 'due');
	return (list?.groups ?? []).flatMap((g) => g.rows).filter((r) => !r.counted).flatMap((r) => r.codes.map((code) => ({ code, name: r.name })));
}
/** The most pieces with a tick box: a longer list is passed on by scanning. */
const TICKS = 100;
/** What of a booking a request is for, in words. */
const partWords = (r: Req) => (r.labels ? `${r.labels.split(',').length} of it` : '');

/** Ask to pass a booking on. An administrator's own request is approved at once; anyone else's waits. */
export async function requestHandoff(
	ctx: Pick<PageContext, 'db' | 'core' | 'staffId' | 'staffRole' | 'now'>,
	input: { bookingId: number; to: number; planned: Date; note: string; labels?: string[] }
): Promise<{ ok: true; id: number; message: string } | { ok: false; message: string; field?: string }> {
	return await ctx.core.transaction(async () => {
		const b = await ctx.core.booking(input.bookingId);
		if (!b || !['reserved', 'out'].includes(b.status)) return { ok: false as const, message: 'Only a booking that’s reserved or out can be passed on.' };
		if (b.borrower_id === input.to) return { ok: false as const, message: 'Choose someone other than who has it now.', field: 'borrower' };
		if (!(await ctx.core.borrowers()).some((x) => x.id === input.to)) return { ok: false as const, message: 'Choose someone from the list.', field: 'borrower' };
		if (await openFor(ctx.db, b.id)) return { ok: false as const, message: 'This booking already has a handoff waiting. Cancel that one first.' };
		if (input.planned.getTime() < ctx.now.getTime() - 86_400_000) return { ok: false as const, message: 'That time has already passed.', field: 'planned' };
		if (input.planned.getTime() > new Date(b.return_at).getTime()) return { ok: false as const, message: 'The handoff has to be before the booking is due back.', field: 'planned' };
		const labels = input.labels ?? [];
		if (labels.length) {
			if (b.status !== 'out') return { ok: false as const, message: 'Only what is out can be passed on piece by piece.' };
			const out = new Set((await piecesOut(ctx, b.id)).map((x) => x.code));
			const gone = labels.find((x) => !out.has(x));
			if (gone) return { ok: false as const, message: `${gone} isn’t out on it any more. Choose again.` };
		}
		// A program's key is nobody: what it asks for waits for a person, whatever else the key may do.
		const status = ctx.staffRole === 'admin' && ctx.staffId !== null ? 'approved' : 'pending';
		const id = (await ctx.db.run(`INSERT INTO ${H} (booking_id, from_borrower, to_borrower, planned_at, note, labels, status, created_by, created_at, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b.id, b.borrower_id, input.to, input.planned.toISOString(), input.note, labels.join(','), status, ctx.staffId, ctx.now.toISOString(), status === 'approved' ? ctx.staffId : null, status === 'approved'
				? ctx.now.toISOString()
				: null)).lastInsertRowid;
		return { ok: true as const, id, message: status === 'approved' ? 'Approved. Hand it over when they meet.' : 'Asked. An administrator approves it.' };
	});
}

export async function decideHandoff(ctx: Pick<PageContext, 'db' | 'core' | 'staffId' | 'now'>, id: number, approve: boolean): Promise<{ ok: boolean; message: string }> {
	return await ctx.core.transaction(async () => {
		const r = await ctx.db.get<Req>(`${SELECT} WHERE h.id = ?`, id);
		if (!r || r.status !== 'pending') return { ok: false, message: 'That handoff isn’t waiting any more.' };
		if (r.created_by === ctx.staffId && (approve || ctx.staffId !== null)) return { ok: false, message: ctx.staffId === null ? 'A person has to decide on a handoff a program asked for.' : 'Someone else has to decide on a handoff you asked for.' };
		await ctx.db.run(`UPDATE ${H} SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'`, approve ? 'approved' : 'denied', ctx.staffId, ctx.now.toISOString(), id);
		return { ok: true, message: approve ? `Approved: ${r.from_name} to ${r.to_name}.` : 'Turned down.' };
	});
}

/** One press: the booking (and anything out on it) becomes the new borrower's. Checked and written together. */
export async function handOver(
	ctx: Pick<PageContext, 'db' | 'core' | 'staffId' | 'now'> & { terms?: Record<string, string> }, id: number
): Promise<{ ok: boolean; message: string; action?: { label: string; href: string } }> {
	return await ctx.core.transaction(async () => {
		const r = await ctx.db.get<Req>(`${SELECT} WHERE h.id = ?`, id);
		if (!r || r.status !== 'approved') return { ok: false, message: 'Only an approved handoff can be handed over.' };
		const b = await ctx.core.booking(r.booking_id);
		if (!b || b.borrower_id !== r.from_borrower) return { ok: false, message: 'The booking isn’t with the person it was coming from any more.' };
		const some = r.labels ? r.labels.split(',') : null;
		const t: { ok: boolean; message: string; bookingId?: number; action?: { label: string; href: string } } = some
			? await ctx.core.handOverSome!(r.booking_id, r.to_borrower, some)
			: await ctx.core.transferBooking(r.booking_id, r.to_borrower);
		if (!t.ok) return t;
		await ctx.db.run(`UPDATE ${H} SET status = 'done', done_at = ?, done_by = ?, new_booking = ? WHERE id = ?`, ctx.now.toISOString(), ctx.staffId, t.bookingId ?? null, id);
		if (some) return { ok: true, message: t.message, action: { label: `Open ${lw(ctx.terms?.booking, 'booking')} #${t.bookingId}`, href: `/bookings/${t.bookingId}` } };
		return { ok: true, message: `Handed over: ${lw(ctx.terms?.booking, 'booking')} #${r.booking_id} is ${r.to_name}’s now.` };
	});
}

// A handoff that's done shows when it was handed over, not when it was planned.
const row = (r: Req, ctx: PageContext, actions: Array<{ label: string; action: string; values: Record<string, number>; confirm?: string; tone?: 'danger' }>) => ({
	cells: [{ text: `#${r.booking_id}${r.labels ? ` (${partWords(r)})` : ''}`, href: `/bookings/${r.new_booking ?? r.booking_id}` }, r.from_name, r.to_name, when(r.status === 'done' && r.done_at ? r.done_at : r.planned_at, ctx.zone), r.note || '—'],
	actions
});

export const handoff: Plugin = withPageApi({
	id: 'handoff',
	name: 'Equipment handoff',
	description: 'Pass a booking from one borrower to another on a planned day: asked by staff, approved by an administrator, then handed over with one press.',
	version: 1,
	category: 'Checkout',
	bestFor: ['education', 'high-school', 'higher-ed'],
	icon: 'swap',
	adds: [
		'“Pass it to someone else” on each reserved or out booking', 'Approve or turn down handoffs (administrators)',
		'Pass on all of it, or only what you tick',
		'Hand over in one press. With the checkout agreement on, the new borrower signs'
	],
	migrations: [
		mig('001_handoff', `CREATE TABLE ${H} (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id), from_borrower INTEGER NOT NULL REFERENCES borrowers(id), to_borrower INTEGER NOT NULL REFERENCES borrowers(id), planned_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'done', 'cancelled')), created_by INTEGER, created_at TEXT NOT NULL, decided_by INTEGER, decided_at TEXT, done_by INTEGER, done_at TEXT);
CREATE INDEX ${H}_booking ON ${H}(booking_id, status)`),
		mig('002_some', `ALTER TABLE ${H} ADD COLUMN labels TEXT NOT NULL DEFAULT '';
ALTER TABLE ${H} ADD COLUMN new_booking INTEGER REFERENCES bookings(id)`)
	],
	menu: [{ label: 'Handoffs', href: '/p/handoff', group: 'counter', icon: 'swap', under: '/bookings' }],
	pages: {
		'': {
			adminActions: ['approve', 'deny'],
			async load(ctx) {
				const open = await ctx.db.all<Req>(`${SELECT} WHERE ${LIVE} ORDER BY h.planned_at`);
				const done = await ctx.db.all<Req>(`${SELECT} WHERE h.status = 'done' ORDER BY h.done_at DESC LIMIT 30`);
				// What became of the ones you asked for: a turned-down handoff doesn't vanish.
				const mine = await ctx.db.all<Req>(`${SELECT} WHERE h.created_by = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 30`, ctx.staffId);
				const said = (st: string) =>
					({
						text: st === 'pending' ? 'Waiting' : st === 'approved' ? 'Approved' : st === 'done' ? 'Handed over' : st === 'denied' ? 'Turned down' : 'Cancelled',
						tone: st === 'done' || st === 'approved' ? ('ok' as const) : st === 'pending' ? ('warn' as const) : ('info' as const)
					});
				const cols = [cap(ctx.terms.booking, 'Booking'), 'From', 'To', 'Planned', 'Note'];
				// Only an administrator or the person who asked may cancel a handoff.
				const mayCancel = (r: Req) => ctx.staffRole === 'admin' || r.created_by === ctx.staffId;
				const cancel = (r: Req) => ({ label: 'Cancel', action: 'cancel', values: { id: r.id }, confirm: `Cancel the handoff from ${r.from_name} to ${r.to_name}?`, tone: 'danger' as const });
				const blocks: Block[] = [
					{
						type: 'table', caption: 'Ready to hand over', columns: cols, empty: 'None approved yet.',
						rows: open.filter((r) => r.status === 'approved').map((r) => row(r, ctx, [{ label: 'Hand over now', action: 'handOver', values: { id: r.id } }, ...(mayCancel(r) ? [cancel(r)] : [])]))
					},
					{
						type: 'table', caption: 'Waiting for approval', columns: cols, empty: 'Nothing is waiting.',
						rows: open.filter((r) => r.status === 'pending').map((r) =>
							row(
								r, ctx,
								ctx.staffRole === 'admin' && r.created_by !== ctx.staffId
									? [
										{ label: 'Approve', action: 'approve', values: { id: r.id } },
										{ label: 'Turn down', action: 'deny', values: { id: r.id }, confirm: 'Turn down this handoff?', tone: 'danger' as const }
									]
									: mayCancel(r) ? [cancel(r)] : []
							))
					},
					{
						type: 'fold', title: 'Handed over lately', note: `${done.length}`,
						blocks: [{ type: 'table', caption: 'Handed over', columns: [...cols.slice(0, 3), 'Handed over', ...cols.slice(4)], empty: 'None lately.', rows: done.map((r) => row(r, ctx, [])) }]
					},
					{
						type: 'fold', id: 'mine', title: 'Your requests', note: `${mine.length}`,
						blocks: [{
							type: 'table', caption: 'Your last 30 handoffs', columns: [cap(ctx.terms.booking, 'Booking'), 'From', 'To', 'Status'],
							empty: 'None yet.',
							rows: mine.map((r) => ({ cells: [{ text: `#${r.booking_id}`, href: `/bookings/${r.booking_id}` }, r.from_name, r.to_name, said(r.status)] }))
						}]
					},
					{ type: 'text', muted: true, text: `To start one, open the ${lw(ctx.terms.booking, 'booking')} and choose “Pass it to someone else”.` },
					{ type: 'links', items: [{ label: `Open ${lw(ctx.terms.bookings, 'bookings')}`, href: '/bookings' }] }
				];
				return {
					title: 'Handoffs',
					intro: `A ${lw(ctx.terms.booking, 'booking')} passed from one ${lw(ctx.terms.borrower, 'borrower')} to another. Once an administrator approves it, hand it over with one press when both people are here.`,
					blocks
				};
			},
			actions: {
				approve: async (ctx) => await decideHandoff(ctx, intOf(ctx.form, 'id') ?? 0, true),
				deny: async (ctx) => await decideHandoff(ctx, intOf(ctx.form, 'id') ?? 0, false),
				// Held by another plugin (the new borrower hasn't signed the user agreement): the answer carries the way to
				// fix it ("Sign now"), which the page draws as a link beside the words.
				handOver: async (ctx) => await handOver(ctx, intOf(ctx.form, 'id') ?? 0),
				async cancel(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const h = await ctx.db.get<{ created_by: number | null }>(`SELECT created_by FROM ${H} WHERE id = ?`, id);
					if (h && ctx.staffRole !== 'admin' && h.created_by !== ctx.staffId) return { ok: false, message: 'Only an administrator or the person who asked can cancel a handoff.' };
					const r = await ctx.db.run(`UPDATE ${H} SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ? AND status IN ('pending', 'approved')`, ctx.staffId, ctx.now.toISOString(), id);
					return r.changes ? { ok: true, message: 'Cancelled.' } : { ok: false, message: 'That handoff is already over.' };
				}
			}
		},
		new: {
			async load(ctx) {
				const b = await ctx.core.booking(intOf(ctx.url.searchParams, 'booking') ?? 0);
				const word = lw(ctx.terms.booking, 'booking');
				if (!b) return { title: 'No such booking', blocks: [{ type: 'notice', tone: 'error', title: `That ${word} isn’t here.` }] };
				const open = await openFor(ctx.db, b.id);
				const blocks: Block[] = [
					{ type: 'links', items: [{ label: `Back to ${word} #${b.id}`, href: `/bookings/${b.id}` }] },
					{
						type: 'facts',
						items: [
							{ label: 'With', value: b.borrower },
							{ label: 'Status', value: b.status === 'out' ? `Out (${b.units_out} ${b.units_out === 1 ? 'item' : 'items'})` : 'Reserved' },
							{ label: 'Due back', value: when(b.return_at, ctx.zone) }
						]
					}
				];
				if (open) blocks.push({
					type: 'notice', tone: 'info',
					title: `A handoff to ${open.to_name} is ${open.status === 'pending' ? 'waiting for approval' : 'approved'}`,
					action: { label: 'See handoffs', href: '/p/handoff' }
				});
				else if (!['reserved', 'out'].includes(b.status)) blocks.push({ type: 'notice', tone: 'info', title: `This ${word} can’t be passed on now.` });
				else {
					// One thing out is all of it: nothing to choose from.
					const out = b.status === 'out' ? await piecesOut(ctx, b.id) : [], some = out.length > 1 && out.length <= TICKS;
					blocks.push({
						type: 'form', id: 'ask', title: 'Pass it to someone else', action: 'ask', submit: ctx.staffRole === 'admin' ? 'Approve the handoff' : 'Ask for approval',
						...(some ? { layout: 'groups' as const, submitCount: ctx.staffRole === 'admin' ? { none: `Approve: pass on all ${out.length}`, some: `Approve: pass on {n} of ${out.length}` } : { none: `Ask to pass on all ${out.length}`, some: `Ask to pass on {n} of ${out.length}` } } : {}),
						fields: [
							{ name: 'booking', label: '', type: 'hidden', value: b.id },
							await borrowerField(ctx.core, ctx.terms, { label: `New ${lw(ctx.terms.borrower, 'borrower')}` }),
							{ name: 'planned', label: 'When they meet', type: 'datetime', required: true, value: toWall(ctx.now, ctx.zone) },
							{ name: 'note', label: 'Note', type: 'text', max: 300, hint: 'Why, or where they meet.' },
							...(some
								? [
									...out.map((x) => ({ name: `take_${x.code}`, label: `${x.name} (${x.code})`, type: 'checkbox' as const, group: 'What goes' }))
								]
								: [])
						]
					});
				}
				return {
					title: `Pass #${b.id} to someone else`,
					intro: `Tick what goes, or nothing for all of it. Everything, out or not, then becomes the new ${lw(ctx.terms.borrower, 'borrower')}’s; what you tick goes on a ${word} of its own, due at the same time. Counted gear stays then: count it back and out.`,
					blocks
				};
			},
			actions: {
				async ask(ctx) {
					const values = kept(ctx.form, ['borrower', 'planned', 'note', ...[...ctx.form.keys()].filter((k) => k.startsWith('take_'))]);
					const bookingId = intOf(ctx.form, 'booking') ?? 0, to = intOf(ctx.form, 'borrower');
					if (!to) return refuse('Choose who takes it.', 'borrower', values);
					const planned = parseWall(str(ctx.form, 'planned', 20), ctx.zone);
					if (!planned) return refuse('Enter when they meet.', 'planned', values);
					const ticked = [...ctx.form.keys()].filter((k) => k.startsWith('take_') && ctx.form.get(k)).map((k) => k.slice(5));
					// Nothing ticked is all of it, which the page and its button say.
					const r = await requestHandoff(ctx, { bookingId, to, planned, note: str(ctx.form, 'note', 300), labels: ticked });
					return r.ok ? { redirect: `/p/handoff?id=${r.id}` } : refuse(r.message, r.field, values);
				}
			}
		}
	},
	hooks: {
		keepsPerson: (ctx, e) =>
			keptBy(ctx.db, e.borrowerIds, (q) => `SELECT to_borrower AS borrower_id FROM ${H} WHERE to_borrower IN (${q}) AND status IN ('pending', 'approved')`, 'gear about to be handed to them'),
		async forgetPerson(ctx, e) {
			await ctx.db.run(`UPDATE ${H} SET note = '' WHERE from_borrower = ? OR to_borrower = ?`, e.borrowerId, e.borrowerId);
		},
		async waiting(ctx) {
			if (ctx.staffRole !== 'admin') return null;
			const n = Number((await ctx.db.get<{ n: number }>(
				`SELECT count(*) AS n FROM ${H} h WHERE status = 'pending' AND (created_by IS NULL OR created_by <> ?) AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = h.booking_id AND b.status IN ('reserved', 'out'))`,
				ctx.staffId
			))?.n ?? 0);
			return n ? { count: n, label: n === 1 ? 'handoff to decide' : 'handoffs to decide', href: '/p/handoff' } : null;
		},
		bookingLinks: async (ctx, e) =>
			(['reserved', 'out'].includes(e.status) && !(await openFor(ctx.db, e.bookingId)) ? [{ label: 'Pass it to someone else', href: `/p/handoff/new?booking=${e.bookingId}` }] : []),
		async bookingNotices(ctx, e) {
			const r = await openFor(ctx.db, e.bookingId);
			if (!r) return [];
			return [{
				tone: 'info', title: r.status === 'pending' ? `Handoff to ${r.to_name} waiting for approval` : `Handoff to ${r.to_name} approved`,
				text: `Planned ${when(r.planned_at, ctx.zone)}.`,
				action: { label: r.status === 'approved' ? 'Hand it over' : 'See handoffs', href: '/p/handoff' }
			}];
		}
	}
}, pageApi);
