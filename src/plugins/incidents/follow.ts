// Following an incident up: whose it is, the booking it happened on, a paper for whoever repairs it, a quote for the one
// who pays, and taking one away that was opened by mistake.
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { Block, PageContext, Plugin, PluginFileOut } from '../../lib/plugin-api.ts';
import { cap, day, intOf, lw, mig, refuse, toDay } from '../kit.ts';
import { INCIDENT_KINDS, REPAIRERS, TICKET_STATUS, blocks, chargeDefault } from './rules.ts';
import { getIncident, setIncidentStatus, unitWords, type Incident, type Ticket } from './record.ts';

const ID = 'incidents', T = 'p_incidents_incidents', K = 'p_incidents_tickets', OPEN = `('open', 'investigating', 'waiting_repair')`;
type Answer = { ok: boolean; message: string; field?: string; action?: { label: string; href: string } };
export const followMigration = mig('006_follow', `ALTER TABLE ${T} ADD COLUMN assigned_to INTEGER; ALTER TABLE ${K} ADD COLUMN quote_id INTEGER;`);
const gone = { ok: false, message: 'That incident isn’t here.' };

/** Whose it is to follow up; null for nobody's. They hear of it under the bell. */
export async function assign(ctx: Ctx, id: number, to: number | null): Promise<Answer> {
	const i = await getIncident(ctx.db, id), who = to === null ? null : (await ctx.core.staff()).find((s) => s.id === to);
	if (!i) return gone;
	if (who === undefined) return { ok: false, field: 'staff', message: 'Choose somebody from the list.' };
	if ((i.assigned_to ?? null) === to) return { ok: true, message: who ? `It is ${who.name}’s already.` : 'It is nobody’s already.' };
	await ctx.db.run(`UPDATE ${T} SET assigned_to = ? WHERE id = ?`, to, id);
	await ctx.core.audit('incident_assigned', 'incident', id, who ? { staff: who.id } : {});
	if (who && who.id !== ctx.staffId) await ctx.core.notify?.({
		staffIds: [who.id], title: `For you: incident #${id}, ${await unitWords(ctx.db, i)}`.slice(0, 140), href: `/p/${ID}/incident?id=${id}`,
		kind: `${ID}.assigned`
	});
	return { ok: true, message: who ? `It is ${who.name}’s to follow up.` : 'It is nobody’s now.' };
}
/** The booking it happened on, and with it who had the gear; null takes both off. */
export async function link(ctx: Ctx, id: number, bookingId: number | null): Promise<Answer> {
	return ctx.core.transaction(async () => {
		const i = await getIncident(ctx.db, id);
		if (!i) return gone;
		if (i.booking_id === bookingId) return { ok: true, message: 'Nothing to change.' };
		// Who pays was settled from the booking: that isn't moved to somebody else behind their back.
		if (await ctx.db.get(`SELECT 1 AS x FROM p_incidents_owed WHERE incident_id = ?`, id)) return { ok: false, message: 'What is owed for it is written down already, so its booking stays.' };
		if (await ctx.db.get(
			`SELECT 1 AS x FROM ${K} WHERE incident_id = ? AND (invoice_id IS NOT NULL OR quote_id IS NOT NULL)`, id
		)) return { ok: false, message: 'A repair of it was billed or quoted already, so its booking stays.' };
		const b = bookingId === null ? null : await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM bookings WHERE id = ?`, bookingId);
		if (b === undefined) return { ok: false, field: 'booking', message: 'No booking has that number.' };
		await ctx.db.run(`UPDATE ${T} SET booking_id = ?, borrower_id = ? WHERE id = ?`, bookingId, b?.borrower_id ?? null, id);
		await ctx.core.audit(b ? 'incident_linked' : 'incident_unlinked', 'incident', id, {
			booking: bookingId ?? i.booking_id ?? 0, ...(bookingId && i.booking_id && Number(i.booking_id) !== bookingId ? { was_booking: Number(i.booking_id) } : {})
		});
		return { ok: true, message: b ? `It happened on booking #${bookingId}.` : 'It is on no booking now.' };
	});
}
/** Takes one away that was opened by mistake: its gear goes back in service first. One with a repair or money on it stays. */
export async function remove(ctx: Ctx, id: number): Promise<Answer> {
	return ctx.core.transaction(async () => {
		const i = await getIncident(ctx.db, id);
		if (!i) return gone;
		if (i.status === 'written_off') return { ok: false, message: 'Its gear was written off, so the incident stays to say why.' };
		if (await ctx.db.get(
			`SELECT 1 AS x FROM ${K} WHERE incident_id = ? UNION SELECT 1 FROM p_incidents_owed WHERE incident_id = ?`, id, id
		)) return { ok: false, message: 'It has a repair or money owed on it, so it stays. Set its status to Resolved instead.' };
		const back = blocks(i.status) ? await setIncidentStatus(ctx, id, 'resolved', { internal: true }) : null;
		if (back && !back.ok) return back;
		for (const t of ['notes', 'flags', 'photos']) await ctx.db.run(`DELETE FROM p_incidents_${t} WHERE incident_id = ?`, id);
		await ctx.db.run(`DELETE FROM ${T} WHERE id = ?`, id);
		await ctx.core.audit('incident_deleted', 'incident', id, { kind: i.kind });
		return { ok: true, message: `Incident #${id} is deleted.` };
	});
}
/** A draft quote for what a repair costs, to whoever had the gear. Once a ticket. */
export async function quoteRepair(ctx: Ctx, ticketId: number): Promise<Answer> {
	return ctx.core.transaction(async () => {
		const t = await ctx.db.get<Ticket & { quote_id: number | null }>(`SELECT * FROM ${K} WHERE id = ?`, ticketId);
		if (!t) return { ok: false, message: 'That ticket isn’t here.' };
		const i = (await getIncident(ctx.db, t.incident_id))!, cents = chargeDefault(t), open = (id: number) => ({ label: 'Open the quote', href: `/p/pricing/quote?id=${id}` });
		if (t.quote_id) return { ok: true, message: 'It has a quote already.', action: open(Number(t.quote_id)) };
		if (!i.borrower_id) return { ok: false, message: 'Nobody is on this incident to quote to. Say which booking it happened on first.' };
		if (!cents) return { ok: false, message: 'Give the ticket an estimated or actual cost first.' };
		if (!ctx.staffId) return { ok: false, message: 'A person does this, not a key: it is made as them.' };
		if (!ctx.core.operate || !(await ctx.core.installed()).includes('pricing')) return { ok: false, message: 'Quotes need the Pricing and invoices plugin.' };
		const until = toDay(new Date(ctx.now.getTime() + 30 * 86_400_000), ctx.zone);
		const q = (await ctx.core.operate('createQuote', { borrower_id: i.borrower_id, valid_until: until }, ctx.staffId)) as { id: number };
		await ctx.core.operate('addQuoteLine', { id: q.id, label: `Repair of ${await unitWords(ctx.db, i)} (incident #${i.id})`.slice(0, 200), qty: 1, days: 1, rate_cents: cents }, ctx.staffId);
		await ctx.db.run(`UPDATE ${K} SET quote_id = ? WHERE id = ?`, q.id, ticketId);
		await ctx.core.audit('repair_quoted', 'incident', i.id, { ticket: ticketId, quote: q.id });
		return { ok: true, message: 'A draft quote is made. Look it over, then send it.', action: open(q.id) };
	});
}
/** The repair ticket on paper, to go with the gear. Costs are ours: they aren't on it. */
export async function repairPaper(ctx: PageContext): Promise<PluginFileOut> {
	const t = await ctx.db.get<Ticket>(`SELECT * FROM ${K} WHERE id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0), i = t && (await getIncident(ctx.db, t.incident_id));
	if (!t || !i) return { filename: 'no-repair.txt', type: 'text/plain', body: '', missing: 'There is no such repair ticket.' };
	const what = await unitWords(ctx.db, i), number = `Repair #${t.id}`, parts = String(t.parts ?? '').split('\n').map((p) => p.trim()).filter(Boolean);
	const out = await ctx.core.document({
		kind: 'repair-ticket', ref: t.id, title: 'Repair ticket', number, stamp: {
			text: TICKET_STATUS[t.status].toUpperCase(), tone: t.status === 'done' ? 'ok' : t.status === 'cancelled' ? 'danger' : 'info'
		},
		parties: [{ label: 'Who repairs it', lines: [t.repairer_name || REPAIRERS[t.repairer]].filter(Boolean) }],
		facts: [
			{ label: 'Opened', value: day(t.opened_at, ctx.zone) },
			...(t.due_on ? [{ label: 'Due back', value: day(`${t.due_on}T12:00:00Z`, 'UTC') }] : []),
			{ label: 'Incident', value: `#${i.id}, ${INCIDENT_KINDS[i.kind].toLowerCase()}` },
			...(i.part ? [{ label: 'Which part', value: i.part }] : [])
		],
		intro: `${what}\n\n${i.summary}`,
		...(parts.length ? { table: { columns: [{ label: 'Parts' }], rows: parts.map((p) => [p]) } } : {})
	});
	return out.ok ? { filename: `repair-${t.id}.pdf`, type: 'application/pdf', body: out.pdf } : { filename: 'repair-not-made.txt', type: 'text/plain', body: out.message };
}

const hidden = (id: number) => ({ name: 'id', label: 'Incident', type: 'hidden' as const, value: id });
/** On the incident's page: whose it is, its booking, and deleting it. */
export async function followBlocks(ctx: PageContext, i: Incident, admin: boolean): Promise<{ whose: string; forms: Block[]; last: Block[] }> {
	const staff = await ctx.core.staff(), whose = staff.find((s) => s.id === i.assigned_to)?.name ?? 'Nobody yet';
	return {
		whose,
		forms: [{
			type: 'fold', id: 'whose', title: i.assigned_to ? 'Give it to somebody else' : 'Say whose it is to follow up', blocks: [{
				type: 'form', id: 'assign', action: 'assign', submit: 'Save', inline: true,
				fields: [
					hidden(i.id),
					{
						name: 'staff', label: 'Who', type: 'select', search: staff.length > 10, value: i.assigned_to ?? '',
						options: [{ value: '', label: 'Nobody' }, ...staff.map((s) => ({ value: s.id, label: s.id === ctx.staffId ? `${s.name} (you)` : s.name }))]
					}
				]
			}]
		}, {
			type: 'fold', id: 'link-fold', title: i.booking_id ? 'It happened on another booking' : 'Say which booking it happened on', blocks: [{
				type: 'form', id: 'link', action: 'link', submit: 'Save', inline: true,
				fields: [
					hidden(i.id),
					{
						name: 'booking', label: `${cap(ctx.terms.booking, 'Booking')} number`, type: 'number', min: 1, value: i.booking_id ?? '',
						hint: `Leave blank for none. The ${lw(ctx.terms.borrower, 'borrower')} follows.`
					}
				]
			}]
		}],
		last: admin && i.status !== 'written_off' ? [{
			type: 'fold', id: 'delete', title: 'Delete the incident', note: 'It was opened by mistake', blocks: [
				{ type: 'text', text: 'Its gear goes back in service, and its notes and photos go for good.' },
				{ type: 'form', id: 'remove', action: 'remove', submit: 'Delete it', tone: 'danger', fields: [hidden(i.id)] }
			]
		}] : []
	};
}
export const followActions = (admin: (ctx: PageContext) => boolean) => {
	const say = (r: Answer) => (r.ok ? { ...r } : refuse(r.message, r.field));
	type Act = PageContext & { form: FormData };
	return {
		assign: async (ctx: Act) => say(await assign(ctx, intOf(ctx.form, 'id') ?? 0, intOf(ctx.form, 'staff'))),
		link: async (ctx: Act) => say(await link(ctx, intOf(ctx.form, 'id') ?? 0, intOf(ctx.form, 'booking'))),
		quote: async (ctx: Act) => say(await quoteRepair(ctx, intOf(ctx.form, 'ticket') ?? 0)),
		async remove(ctx: Act) {
			if (!admin(ctx)) return { ok: false, message: 'Only an administrator can delete an incident.' };
			const r = await remove(ctx, intOf(ctx.form, 'id') ?? 0);
			return r.ok ? { redirect: `/p/${ID}?deleted=1` } : r;
		}
	};
};
/** What somebody leaving still follows up, and to whom it goes. */
export const followHooks: Pick<NonNullable<Plugin['hooks']>, 'staffHolds' | 'staffLeaves'> = {
	async staffHolds(ctx, e) {
		const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T} WHERE assigned_to = ? AND status IN ${OPEN}`, e.staffId))?.n ?? 0);
		return n ? [{ key: 'incidents', count: n, label: n === 1 ? '1 incident to follow up' : `${n} incidents to follow up`, then: 'give' as const, href: `/p/${ID}` }] : [];
	},
	async staffLeaves(ctx, e) {
		if (!e.keys.includes('incidents')) return [];
		const r = await ctx.db.all<{ id: number }>(`SELECT id FROM ${T} WHERE assigned_to = ? AND status IN ${OPEN}`, e.staffId);
		for (const { id } of r) await assign(ctx, Number(id), e.to?.id ?? null);
		return r.length ? [`${r.length === 1 ? '1 incident is' : `${r.length} incidents are`} ${e.to ? `${e.to.name}’s` : 'nobody’s'} to follow up now.`] : [];
	}
};
