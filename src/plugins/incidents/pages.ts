// The pages for incidents and repairs.
import type { Block, FieldBlock, HookContext, PageContext, PluginDb, RowAction } from '../../lib/plugin-api.ts';
import { intOf, when, day } from '../kit.ts';
import { bodyLimitBytes, bytesWords } from '../../lib/images.ts';
import {
	INCIDENT_KINDS, INCIDENT_STATUS, NEXT, REPAIRERS, STATUS_ORDER, TICKET_STATUS, blocks, centsText, chargeDefault, dollars, isKind,
	isStatus, ticketOpen, tone, type IncidentKind, type IncidentStatus, PHOTO_ACCEPT, PHOTO_LIMITS, photoAlt, photoCount, photoHint
} from './rules.ts';
import { followBlocks } from './follow.ts';
import { owedSection } from './owed.ts';
import { ID, T, N, F, K, P, BLOCKING, currencyOf, type Incident, type Ticket, unitWords, getIncident } from './record.ts';

/**
 * The parts written down before, the most common first, to pick from: a part called the same each time can be counted.
 * Typed in capitals once and not the next time, it is offered the way it was written first.
 * @param models Only those of these models; every one without it.
 */
export async function partsKnown(db: PluginDb, models?: number[]): Promise<string[]> {
	if (models && !models.length) return [];
	const of = models ? ` AND coalesce(t.model_id, i.model_id) IN (${models.map(() => '?').join(', ')})` : '';
	const rows = await db.all<{ part: string }>(
		`SELECT f.part FROM (SELECT min(t.id) AS id, count(*) AS n FROM ${T} t LEFT JOIN items i ON i.id = t.item_id WHERE t.part <> ''${of} GROUP BY lower(t.part)) g
		 JOIN ${T} f ON f.id = g.id ORDER BY g.n DESC, lower(f.part) LIMIT 50`, ...(models ?? [])
	);
	return rows.map((r) => r.part);
}
/** The models of these items, or of everything in a kit. */
export async function modelsOf(db: PluginDb, items: number[], kitId: number | null = null): Promise<number[]> {
	const rows = kitId
		? await db.all<{ m: number }>('SELECT DISTINCT model_id AS m FROM items WHERE kit_id = ?', kitId)
		: items.length ? await db.all<{ m: number }>(`SELECT DISTINCT model_id AS m FROM items WHERE id IN (${items.map(() => '?').join(', ')})`, ...items) : [];
	return rows.map((r) => Number(r.m));
}
/** The box for the part, with those written down before. */
export const partField = (suggest: string[], value?: string): FieldBlock =>
	({ name: 'part', label: 'Which part', type: 'text', max: 80, value, suggest, hint: 'Such as HDMI port or leg lock. Reports count what breaks most.' });
export const isAdmin = (ctx: Pick<PageContext, 'staffRole' | 'can'>) => ctx.staffRole === 'admin' || ctx.can?.(`${ID}.admin`) === true;
/** The photos field and its caption, for every form that takes photos. */
const photoFields = (required = false) => [
	{ name: 'photos', label: required ? 'Photos' : 'Photos of the damage', type: 'file' as const, accept: PHOTO_ACCEPT, multiple: true, required, hint: photoHint(bodyLimitBytes(), bytesWords) },
	{ name: 'caption', label: 'Caption', type: 'text' as const, hint: 'A few words for the photos, like “Crack on the lens hood”. Staff only.' }
];

// ---- Pages -------------------------------------------------------------------------------------------------------

export const statusCell = (s: IncidentStatus) => ({ text: INCIDENT_STATUS[s], tone: tone(s) });
const bookingCell = (id: number | null) => (id ? { text: `#${id}`, href: `/bookings/${id}` } : '—');

async function listRows(ctx: PageContext, where: string, ...params: unknown[]) {
	const rows = await ctx.db.all<Incident & { borrower: string | null }>(
		`SELECT t.*, br.name AS borrower FROM ${T} t LEFT JOIN borrowers br ON br.id = t.borrower_id ${where} ORDER BY t.reported_at DESC, t.id DESC LIMIT 200`,
		...params
	);
	const out = [];
	for (const r of rows)
		out.push({
			cells: [
				{ text: `#${r.id}`, href: `/p/${ID}/incident?id=${r.id}` }, await unitWords(ctx.db, r), INCIDENT_KINDS[r.kind],
				statusCell(r.status), bookingCell(r.booking_id), r.borrower ?? '—', when(r.reported_at, ctx.zone)
			]
		});
	return out;
}
/** The list's columns, in the site's words (Checkout and Student at a school, Rental and Customer at a shop). */
const columnsFor = (t: Record<string, string>) => ['Incident', 'What', 'Kind', 'Status', t.booking || 'Booking', t.borrower || 'Borrower', 'Reported'];

async function countedChoices(db: PluginDb) {
	const rows = await db.all<{ id: number; name: string; option_id: number | null; option: string | null }>(
		`SELECT m.id, m.name, o.id AS option_id, o.name AS option FROM models m LEFT JOIN model_options o ON o.model_id = m.id WHERE m.tracking = 'bulk' ORDER BY lower(m.name), lower(o.name)`
	);
	return rows.map((r) => ({ value: r.option_id ? `o:${r.option_id}` : `m:${r.id}`, label: r.option ? `${r.name} (${r.option})` : r.name }));
}

async function reportForm(ctx: PageContext, values: { booking?: number | null; what?: string; kind?: IncidentKind; part?: string } = {}): Promise<Block> {
	const counted = await countedChoices(ctx.db);
	return {
		type: 'form', id: 'report', action: 'report', title: 'Report damage or a problem', submit: 'Open the incident',
		fields: [
			{ name: 'what', label: 'Scan or type the item or kit code', type: 'scan', value: values.what, hint: 'Or choose counted stock below.' },
			...(counted.length ? [
				{ name: 'counted', label: 'Counted stock', type: 'select' as const, options: [{ value: '', label: 'None' }, ...counted], search: true },
				{ name: 'qty', label: 'How many pieces', type: 'number' as const, min: 1, max: 99999, hint: 'For counted stock only.' }
			] : []),
			{ name: 'kind', label: 'What happened', type: 'select', required: true, value: values.kind, options: Object.entries(INCIDENT_KINDS).map(([value, label]) => ({ value, label })) },
			{ name: 'summary', label: 'What is wrong', type: 'textarea', required: true, hint: 'A few words. Staff only; follow-up notes go on the incident.' },
			partField(await partsKnown(ctx.db), values.part),
			{
				name: 'booking', label: 'Booking number', type: 'number', min: 1, value: values.booking ?? undefined,
				hint: 'Left empty, the booking it last went out on is used when it came back in the last week.'
			},
			...photoFields(),
			{ name: 'force', label: 'If bookings ahead would be left short, take it out of service anyway and flag them', type: 'checkbox' }
		]
	};
}

export async function listPage(ctx: PageContext) {
	const show = ctx.url.searchParams.get('show') ?? 'live', mine = show === 'mine';
	const filter: IncidentStatus | 'all' | 'live' = isStatus(show) ? show : show === 'all' ? 'all' : 'live';
	const yours = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T} WHERE assigned_to = ? AND status IN ${BLOCKING}`, ctx.staffId))?.n ?? 0);
	const rows = mine
		? await listRows(ctx, `WHERE t.assigned_to = ? AND t.status IN ${BLOCKING}`, ctx.staffId)
		: filter === 'all' ? await listRows(ctx, '') : filter === 'live' ? await listRows(ctx, `WHERE t.status IN ${BLOCKING}`) : await listRows(ctx, 'WHERE t.status = ?', filter);
	const counts = await ctx.db.all<{ status: IncidentStatus; n: number }>(`SELECT status, count(*) AS n FROM ${T} GROUP BY status`);
	const n = (s: IncidentStatus) => Number(counts.find((c) => c.status === s)?.n ?? 0);
	const blocks: Block[] = [
		...(ctx.url.searchParams.has('deleted') ? [{ type: 'notice' as const, tone: 'ok' as const, title: 'The incident is deleted.' }] : []),
		{
			type: 'links', style: 'choices', label: 'Incidents',
			items: [{ label: 'List', href: `/p/${ID}`, current: true }, { label: 'Board by status', href: `/p/${ID}/board` }, { label: 'What is owed', href: `/p/${ID}/owed` }]
		},
		// How many of each is in the chips themselves, not in a row of tiles repeating them.
		{
			type: 'links', style: 'choices', label: 'Show',
			items: [
				{ label: 'Still open', href: `/p/${ID}`, current: filter === 'live' && !mine, count: n('open') + n('investigating') + n('waiting_repair') },
				...(yours || mine ? [{ label: 'Yours', href: `/p/${ID}?show=mine`, current: mine, count: yours }] : []),
				...STATUS_ORDER.map((s) => ({ label: INCIDENT_STATUS[s], href: `/p/${ID}?show=${s}`, current: filter === s, count: n(s) })),
				{ label: 'All', href: `/p/${ID}?show=all`, current: filter === 'all', count: counts.reduce((t, c) => t + Number(c.n), 0) }
			]
		},
		{
			type: 'table',
			caption: mine ? 'Yours to follow up' : filter === 'live' ? 'Incidents still open' : filter === 'all' ? 'Every incident' : `${INCIDENT_STATUS[filter as IncidentStatus]} incidents`,
			columns: columnsFor(ctx.terms), tags: [2], rows,
			empty: filter === 'live' ? 'Nothing is open. Gear reported damaged shows here until it is repaired.' : 'None.'
		},
		{
			type: 'fold', id: 'report-fold', title: 'Report damage or a problem', open: ctx.url.searchParams.has('report'),
			blocks: [await reportForm(ctx, {
				booking: intOf(ctx.url.searchParams, 'booking'), what: (ctx.url.searchParams.get('item') ?? '').slice(0, 40) || undefined,
				kind: isKind(ctx.url.searchParams.get('kind')) ? (ctx.url.searchParams.get('kind') as IncidentKind) : undefined
			})]
		}
	];
	return { title: 'Incidents', intro: 'Damage, losses and problems with gear. While an incident is open the gear is out of service: it can’t be booked or go out.', blocks };
}

export async function boardPage(ctx: PageContext) {
	const since = new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString();
	const blocksOut: Block[] = [{
		type: 'links', style: 'choices', label: 'Incidents',
		items: [{ label: 'List', href: `/p/${ID}` }, { label: 'Board by status', href: `/p/${ID}/board`, current: true }, { label: 'What is owed', href: `/p/${ID}/owed` }]
	}];
	for (const s of STATUS_ORDER) {
		const rows = blocks(s) ? await listRows(ctx, 'WHERE t.status = ?', s) : await listRows(ctx, 'WHERE t.status = ? AND t.closed_at >= ?', s, since);
		// One table per status, its caption the column's name and count (a titled box round it said the name twice).
		blocksOut.push({ type: 'table', caption: `${INCIDENT_STATUS[s]} (${rows.length})${blocks(s) ? '' : ', the last 30 days'}`, columns: columnsFor(ctx.terms), tags: [2], rows, empty: 'None.' });
	}
	return { title: 'Incidents by status', intro: 'Every incident under its status. Open, investigating and waiting on repair keep the gear out of service.', blocks: blocksOut };
}

const WHERE_IT_IS: Record<string, string> = { in_service: 'In service', maintenance: 'Out of service', retired: 'Retired', lost: 'Lost' };
async function locationWords(db: PluginDb, i: Incident): Promise<string> {
	if (i.item_id) {
		const r = await db.get<{ status: string; out: number }>(
			`SELECT i.status, (SELECT count(*) FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out FROM items i WHERE i.id = ?`,
			i.item_id
		);
		if (!r) return 'Deleted';
		if (Number(r.out)) return 'Out with someone';
		return WHERE_IT_IS[r.status] ?? r.status;
	}
	if (i.kit_id) {
		const r = await db.get<{ status: string }>(`SELECT status FROM kits WHERE id = ?`, i.kit_id);
		return !r ? 'Deleted' : (WHERE_IT_IS[r.status] ?? r.status);
	}
	return i.held ? 'In repair (counted)' : 'In service';
}

export async function incidentPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id');
	const i = id ? await getIncident(ctx.db, id) : undefined;
	if (!i) return { title: 'Incident', blocks: [{ type: 'notice', tone: 'error', title: 'That incident isn’t here.', action: { label: 'All incidents', href: `/p/${ID}` } }] satisfies Block[] };
	const what = await unitWords(ctx.db, i);
	const borrower = i.borrower_id ? await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, i.borrower_id) : undefined;
	const told = Number((await ctx.db.get<{ from_account: number }>(`SELECT from_account FROM ${T} WHERE id = ?`, i.id))?.from_account) === 1;
	const reporter = (await ctx.core.staff()).find((s) => s.id === i.reported_by);
	const flags = await ctx.db.all<{ booking_id: number; what: string; needs: number; free: number; borrower: string }>(
		`SELECT f.booking_id, f.what, f.needs, f.free, br.name AS borrower FROM ${F} f JOIN bookings b ON b.id = f.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE f.incident_id = ? AND b.status IN ('reserved', 'out') ORDER BY b.pickup_at`,
		i.id
	);
	const notes = await ctx.db.all<{ at: string; staff_name: string; text: string }>(`SELECT at, staff_name, text FROM ${N} WHERE incident_id = ? ORDER BY at DESC, id DESC`, i.id);
	const tickets = await ctx.db.all<Ticket & { charged_cents: number | null; quote_id: number | null }>(`SELECT * FROM ${K} WHERE incident_id = ? ORDER BY id`, i.id);
	const out: Block[] = [{ type: 'links', style: 'plain', items: [{ label: 'All incidents', href: `/p/${ID}` }, { label: 'Board by status', href: `/p/${ID}/board` }] }];
	if (ctx.url.searchParams.get('opened') === '1') out.push({
		type: 'notice', tone: 'ok', title: `Incident #${i.id} opened.`,
		text: i.held
			? `${what} is ${i.kind === 'loss' && !i.model_id ? 'marked lost' : 'out of service'}: it can’t be booked or go out until the incident is resolved.`
			: `${what} is out with someone now; ${i.kind === 'loss' ? 'checked in after all, it is back and the incident closes' : 'it goes out of service when it is checked in'}.`
	});
	if (flags.length && blocks(i.status))
		out.push({
			type: 'notice', tone: 'warn', title: flags.length === 1 ? 'A booking ahead is short because of this' : `${flags.length} bookings ahead are short because of this`,
			text: 'Each one is flagged on its page. Swap in another model or other times there, or finish the repair before it starts.',
			items: flags.map((f) => `#${f.booking_id} (${f.borrower}) needs ${f.needs} × ${f.what}, ${f.free} free`)
		}, { type: 'links', items: flags.map((f) => ({ label: `Open booking #${f.booking_id}`, href: `/bookings/${f.booking_id}` })) });
	out.push({
		type: 'facts', items: [
			{ label: 'What', value: what }, { label: 'Kind', value: INCIDENT_KINDS[i.kind] }, { label: 'Status', value: INCIDENT_STATUS[i.status] }, {
				label: 'Where it is', value: await locationWords(ctx.db, i)
			},
			{ label: 'Booking', value: i.booking_id ? `#${i.booking_id}` : 'None' }, { label: 'Borrower', value: borrower?.name ?? 'Not known' },
			{
				label: 'Reported',
				value: `${when(i.reported_at, ctx.zone)}${reporter ? ` by ${reporter.name}` : told ? ` by ${borrower?.name ?? 'the borrower'}, from their account` : ''}${i.source === 'return' ? ', when it came back' : ''}`
			}, {
				label: 'Whose to follow up', value: (await ctx.core.staff()).find((s) => s.id === i.assigned_to)?.name ?? 'Nobody yet'
			}, { label: 'What is wrong', value: i.summary }, ...(i.part ? [{ label: 'Which part', value: i.part }] : [])
		]
	});
	out.push({
		type: 'fold', id: 'part-fold', title: i.part ? 'Change the part' : 'Say which part it is',
		blocks: [{
			type: 'form', id: 'part', action: 'part', submit: 'Save the part', inline: true,
			fields: [
				{ name: 'id', label: 'Incident', type: 'hidden', value: i.id },
				partField(await partsKnown(ctx.db, i.model_id ? [i.model_id] : await modelsOf(ctx.db, i.item_id ? [i.item_id] : [], i.kit_id)), i.part)
			]
		}]
	});
	const follow = await followBlocks(ctx, i, isAdmin(ctx));
	out.push(...follow.forms);
	if (i.booking_id) out.push({ type: 'links', style: 'plain', items: [{ label: `Open booking #${i.booking_id}`, href: `/bookings/${i.booking_id}` }] });
	const next = NEXT[i.status];
	if (next.length)
		out.push({
			type: 'form', id: 'status', action: 'status', title: 'Change the status', submit: 'Change the status', inline: true,
			fields: [
				{ name: 'id', label: 'Incident', type: 'hidden', value: i.id },
				{
					name: 'to', label: 'New status', type: 'select', required: true,
					options: next.map((s) =>
						({
							value: s,
							label: s === 'resolved' ? (i.kind === 'loss' ? 'It turned up (back in service)' : 'Resolved (back in service)') : s === 'written_off' ? 'Written off (retired)' : INCIDENT_STATUS[s]
						}))
				}
			]
		});
	else if (i.status === 'written_off') out.push({ type: 'text', muted: true, text: 'Written off is final.' });
	if (i.status === 'waiting_repair') out.push({ type: 'text', muted: true, text: 'It is resolved when its repair ticket is done: the gear goes back in service then.' });

	// Lost gear: who pays comes before photos and repairs, which it seldom has.
	if (i.kind === 'loss') out.push(await owedSection(ctx, i, isAdmin(ctx)));
	// Damage photos.
	const photos = await ctx.db.all<{ id: number; w: number; h: number; caption: string; staff_id: number | null }>(
		`SELECT id, w, h, caption, staff_id FROM ${P} WHERE incident_id = ? ORDER BY id`, i.id
	);
	const admin = isAdmin(ctx);
	const pBlocks: Block[] = [{
		type: 'pictures', label: `Photos of incident #${i.id}`, empty: 'No photos yet.',
		items: photos.map((ph, n) => {
			const alt = photoAlt(ph, n + 1, i.id);
			return {
				src: `/p/${ID}/files/photo?id=${ph.id}`, href: `/p/${ID}/files/photo?id=${ph.id}`, alt, w: ph.w, h: ph.h, ...(ph.caption ? { caption: ph.caption } : {}),
				actions: admin || ph.staff_id === ctx.staffId
					? [{ label: 'Remove', action: 'removePhoto', values: { photo: ph.id }, name: `Remove ${alt}`, confirm: 'Remove this photo? It can’t be brought back.', tone: 'danger' as const }]
					: []
			};
		})
	}];
	if (photos.length < PHOTO_LIMITS.perIncident) pBlocks.push({
		type: 'form', id: 'photos-add', action: 'addPhotos', title: 'Add photos', submit: 'Add the photos', tone: 'quiet',
		fields: [{ name: 'id', label: 'Incident', type: 'hidden', value: i.id }, ...photoFields(true)]
	});
	else pBlocks.push({ type: 'text', muted: true, text: `An incident keeps up to ${PHOTO_LIMITS.perIncident} photos. Remove one to add another.` });
	out.push({ type: 'section', id: 'photos', title: 'Photos', note: photos.length ? `${photoCount(photos.length)}, staff only` : 'Staff only', blocks: pBlocks });

	// Repair tickets.
	const cur = await currencyOf(ctx);
	const tBlocks: Block[] = [];
	if (tickets.length)
		tBlocks.push({
			type: 'table', caption: 'Repair tickets', columns: ['Ticket', 'Who repairs it', 'Estimate', 'Actual', 'Due', 'Status', 'Charged'],
			rows: tickets.map((t) => ({
				cells: [
					`#${t.id}`,
					t.repairer === 'supplier' ? t.repairer_name || 'A supplier' : `In house${t.repairer_name ? ` (${t.repairer_name})` : ''}`,
					dollars(t.estimate_cents, cur) || '—', dollars(t.actual_cents, cur) || '—', t.due_on ? day(`${t.due_on.slice(0, 10)}T12:00:00Z`, 'UTC') : '—',
					{ text: TICKET_STATUS[t.status], tone: t.status === 'done' ? 'ok' : t.status === 'cancelled' ? 'danger' : 'info' },
					t.invoice_id ? { text: dollars(t.charged_cents, cur), href: `/p/pricing/invoice?id=${t.invoice_id}` } : '—'
				],
				actions: ticketOpen(t.status)
					? ([
							...(t.status !== 'in_progress' ? [{ label: 'Being repaired', action: 'ticketStatus', values: { ticket: t.id, to: 'in_progress' } }] : []),
							...(t.status !== 'waiting_parts' ? [{ label: 'Waiting on parts', action: 'ticketStatus', values: { ticket: t.id, to: 'waiting_parts' } }] : []),
							{ label: 'Done: back in service', action: 'ticketStatus', values: { ticket: t.id, to: 'done' } },
							{ label: 'Cancel the ticket', action: 'ticketStatus', values: { ticket: t.id, to: 'cancelled' }, confirm: 'Cancel this repair ticket? The gear stays out of service.', tone: 'danger' }
						] as RowAction[])
					: []
			}))
		});
	const canQuote = (await ctx.core.installed()).includes('pricing');
	for (const t of tickets) {
		const inner: Block[] = [];
		if (ticketOpen(t.status))
			inner.push({
				type: 'form', id: `ticket-${t.id}`, action: 'saveTicket', submit: 'Save the ticket',
				fields: [{ name: 'ticket', label: 'Ticket', type: 'hidden', value: t.id }, ...ticketFields(t)]
			});
		if (t.parts) inner.push({ type: 'facts', items: [{ label: 'Parts', value: t.parts }] });
		if (!t.invoice_id && i.booking_id)
			inner.push({
				type: 'form', id: `charge-${t.id}`, action: 'charge', title: 'Charge the borrower', submit: 'Add it to their invoice',
				tone: 'quiet',
				fields: [
					{ name: 'ticket', label: 'Ticket', type: 'hidden', value: t.id },
					{ name: 'amount', label: 'Amount', type: 'text', max: 20, value: centsText(chargeDefault(t)), hint: 'The actual cost, else the estimate. Goes on the booking’s invoice as a draft (Pricing).' }
				]
			});
		if (t.repairer === 'supplier' && !t.order_ref && ticketOpen(t.status))
			inner.push({
				type: 'form', id: `order-${t.id}`, action: 'order', title: 'Order the repair', submit: 'Make a purchase order', tone: 'quiet',
				fields: [{ name: 'ticket', label: 'Ticket', type: 'hidden', value: t.id }]
			});
		inner.push({
			type: 'links',
			items: [
				{ label: 'The ticket on paper (PDF)', href: `/p/${ID}/files/repair.pdf?id=${t.id}&view=1`, print: true },
				...(t.quote_id ? [{ label: 'Open its quote', href: `/p/pricing/quote?id=${t.quote_id}` }] : [])
			]
		});
		if (!t.invoice_id && !t.quote_id && i.borrower_id && canQuote) inner.push({
			type: 'form', id: `quote-${t.id}`, action: 'quote', submit: 'Make a quote for it', tone: 'quiet',
			fields: [{ name: 'ticket', label: 'Ticket', type: 'hidden', value: t.id }]
		});
		if (t.order_ref) inner.push({ type: 'facts', items: [{ label: 'Purchase order', value: t.order_ref }] });
		if (inner.length) tBlocks.push({ type: 'fold', id: `t-${t.id}`, title: `Ticket #${t.id}: costs, charge, order`, blocks: inner });
	}
	if (blocks(i.status)) tBlocks.push({
		type: 'fold', id: 'new-ticket', title: 'Open a repair ticket', open: !tickets.length && i.kind !== 'loss',
		blocks: [{ type: 'form', id: 'ticket-new', action: 'ticket', submit: 'Open the repair ticket', fields: [{ name: 'id', label: 'Incident', type: 'hidden', value: i.id }, ...ticketFields(null)] }]
	});
	if (!tBlocks.length) tBlocks.push({ type: 'text', muted: true, text: 'No repair tickets.' });
	out.push({ type: 'section', id: 'tickets', title: 'Repair', blocks: tBlocks });

	if (i.kind !== 'loss') out.push(await owedSection(ctx, i, admin));
	out.push({
		type: 'section', id: 'notes', title: 'Follow-up notes', note: 'Staff only',
		blocks: [
			{ type: 'table', caption: 'Notes', columns: ['When', 'Who', 'Note'], rows: notes.map((n) => ({ cells: [when(n.at, ctx.zone), n.staff_name, n.text] })), empty: 'No notes yet.' },
			{
				type: 'form', id: 'note', action: 'note', submit: 'Add the note',
				fields: [
					{ name: 'id', label: 'Incident', type: 'hidden', value: i.id },
					{ name: 'text', label: 'Note', type: 'textarea', required: true, hint: 'Never shown to the borrower and never in the audit log.' }
				]
			}
		]
	});
	out.push(...follow.last);
	return { title: `Incident #${i.id}: ${what}`, blocks: out };
}

function ticketFields(t: Ticket | null) {
	return [
		{
			name: 'repairer', label: 'Who repairs it', type: 'select' as const, required: true, value: t?.repairer ?? 'in_house',
			options: Object.entries(REPAIRERS).map(([value, label]) => ({ value, label }))
		},
		{ name: 'repairer_name', label: 'Name (the supplier, or who in house)', type: 'text' as const, value: t?.repairer_name ?? '' },
		{ name: 'estimate', label: 'Estimated cost', type: 'text' as const, value: centsText(t?.estimate_cents ?? null), hint: 'An amount, like 120 or 85.50.' },
		{ name: 'actual', label: 'Actual cost', type: 'text' as const, value: centsText(t?.actual_cents ?? null) },
		{ name: 'parts', label: 'Parts', type: 'textarea' as const, value: t?.parts ?? '', hint: 'One part a line.' },
		{ name: 'due', label: 'Due back from repair', type: 'date' as const, value: t?.due_on ?? '' }
	];
}

export async function returnedPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'booking');
	const b = id ? await ctx.core.booking(id) : undefined;
	if (!b) return {
		title: 'Report damage on returned gear',
		blocks: [{ type: 'notice', tone: 'error', title: 'That booking isn’t here.', action: { label: 'All incidents', href: `/p/${ID}` } }] satisfies Block[]
	};
	const note = await signoffIssues(ctx, b.id);
	const items = await ctx.db.all<{ item_id: number; code: string; model: string; in_at: string; incident: number | null }>(
		`SELECT a.item_id, i.code, m.name AS model, a.in_at, (SELECT max(t.id) FROM ${T} t WHERE t.item_id = a.item_id AND t.booking_id = a.booking_id) AS incident
		 FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id WHERE a.booking_id = ? AND a.in_at IS NOT NULL ORDER BY a.in_at DESC, i.code`,
		b.id
	);
	const counted = await ctx.db.all<{ model_id: number; option_id: number | null; name: string; option: string | null; n: number }>(
		`SELECT bm.model_id, bm.option_id, m.name, o.name AS option, sum(bm.qty) AS n FROM bulk_moves bm JOIN models m ON m.id = bm.model_id LEFT JOIN model_options o ON o.id = bm.option_id
		 WHERE bm.booking_id = ? AND bm.kind = 'damaged' GROUP BY bm.model_id, bm.option_id, m.name, o.name`,
		b.id
	);
	const out: Block[] = [{ type: 'links', style: 'plain', items: [{ label: `Back to booking #${b.id}`, href: `/bookings/${b.id}` }, { label: 'All incidents', href: `/p/${ID}` }] }];
	if (note) out.push({ type: 'notice', tone: 'warn', title: 'The return was signed off with issues', text: note });
	out.push({
		type: 'facts',
		items: [{ label: 'Booking', value: `#${b.id}` }, { label: 'Borrower', value: b.borrower }, { label: 'Status', value: b.status === 'returned' ? 'Everything is back' : b.status }]
	});
	out.push({
		type: 'table', caption: 'Came back on this booking', columns: ['Item', 'Back', 'Incident'], empty: 'Nothing has come back on this booking yet.',
		rows: items.map((r) => ({
			cells: [`${r.model} (${r.code})`, when(r.in_at, ctx.zone), r.incident ? { text: `#${r.incident}`, href: `/p/${ID}/incident?id=${r.incident}` } : '—'],
			actions: r.incident
				? []
				: [
					{ label: `Damaged: open an incident`, action: 'fromReturn', values: { booking: b.id, item: r.item_id, kind: 'damage' } },
					{ label: 'A problem: open an incident', action: 'fromReturn', values: { booking: b.id, item: r.item_id, kind: 'problem' } }
				]
		}))
	});
	if (counted.length) {
		const rows = [];
		for (const c of counted) {
			const told = await ctx.db.get<{ n: number }>(
				`SELECT coalesce(sum(qty), 0) AS n FROM ${T} WHERE booking_id = ? AND model_id = ? AND coalesce(option_id, 0) = ? AND source = 'return'`,
				b.id, c.model_id, c.option_id ?? 0
			);
			const left = Number(c.n) - Number(told?.n ?? 0);
			rows.push({
				cells: [`${c.name}${c.option ? ` (${c.option})` : ''}`, String(c.n), left > 0 ? `${left} not reported` : 'Reported'],
				actions: left > 0 ? [{ label: `Open an incident for ${left}`, action: 'fromReturn', values: { booking: b.id, model: c.model_id, option: c.option_id ?? 0, qty: left, kind: 'damage' } }] : []
			});
		}
		out.push({ type: 'table', caption: 'Counted back damaged (already in repair)', columns: ['Counted stock', 'Damaged', 'Incident'], rows });
	}
	out.push({
		type: 'text', muted: true,
		text: 'One press opens the incident with the sign-off’s note as what is wrong, and takes the gear out of service. If that leaves bookings ahead short, they are named and flagged.'
	});
	// The same report with words and photos of the damage: one item at a time.
	const open = items.filter((r) => !r.incident);
	if (open.length)
		out.push({
			type: 'form', id: 'returned-photos', action: 'reportReturned', title: 'Report damage with photos', submit: 'Open the incident',
			fields: [
				{ name: 'booking', label: 'Booking', type: 'hidden', value: b.id },
				{
					name: 'item', label: 'Which item', type: 'select', required: true,
					options: [...(open.length > 1 ? [{ value: '', label: 'Choose the item' }] : []), ...open.map((r) => ({ value: r.item_id, label: `${r.model} (${r.code})` }))]
				},
				{
					name: 'kind', label: 'What happened', type: 'select', required: true, value: 'damage',
					options: [{ value: 'damage', label: INCIDENT_KINDS.damage }, { value: 'problem', label: INCIDENT_KINDS.problem }]
				},
				{ name: 'summary', label: 'What is wrong', type: 'textarea', required: true, value: note ?? '', hint: 'A few words. Staff only.' },
				partField(await partsKnown(ctx.db, await modelsOf(ctx.db, open.map((r) => r.item_id)))),
				...photoFields()
			]
		});
	return { title: `Report damage on booking #${b.id}`, blocks: out };
}

/** The return sign-off's note when it said the gear came back with issues (the Checkout agreement plugin), or null. */
export async function signoffIssues(ctx: Pick<HookContext, 'db' | 'core'>, bookingId: number): Promise<string | null> {
	if (!(await ctx.core.installed()).includes('checkout-agreement')) return null;
	const r = await ctx.db.get<{ note: string }>(`SELECT note FROM p_checkout_agreement_signoffs WHERE booking_id = ? AND kind = 'return' AND condition = 'issues' ORDER BY id DESC LIMIT 1`, bookingId);
	return r ? r.note || 'Issues noted.' : null;
}
