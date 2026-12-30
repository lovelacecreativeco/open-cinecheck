// The list of invoices and an invoice’s own page.
import type { Block, PageContext } from '../../lib/plugin-api.ts';
import { intOf, when, notice, cap, lw } from '../kit.ts';
import { asKept } from './document.ts';
import { invoiceDocBlocks, lockedWords } from './documents.ts';
import { answersFor } from './answers.ts';
import { money } from './price.ts';
import { bpPercent, depositDue, depositRule, overpaidCents, toRefundCents, refundable, refundWord, taxLabelMp, toMp } from './totals.ts';
import { Q, depositFields } from './quotes.ts';
import { writtenDown, D as DRAWERS, methodLabels, methodsOf } from './cash.ts';
import { REFUND_WAYS, creditsOf } from './credits.ts';
import { listLine } from './lists.ts';
import { aboutLine, outSince, linesRows, LINE_COLUMNS, LINE_FIGURES, readAbout, shownLine, type LineParts } from './line-parts.ts';
import { waiverName, waiverSetting } from './waiver.ts';
import {
	R, I, P, type Invoice, type LineRow, rulesAt, oldTax, dueText, currencyOf, lines, shownLines, bookingLines, NEVER_OUT, acceptedQuoteOf,
	invoiceOf, link
} from './invoices.ts';
import { KINDS, STATUS, fullDay, printNote, shownRef } from './words.ts';
export { KINDS, STATUS, fullDay, printNote, shownRef } from './words.ts';


/** Suggested damage or lost gear whose model has no value: it is kept only with an amount written in, never at 0.00. */
export const noValue = (l: Pick<LineRow, 'proposed' | 'kind' | 'unit_cents'>) => !!l.proposed && (l.kind === 'loss' || l.kind === 'damage') && !l.unit_cents;
export const invoiceTexts = (inv: { borrower?: string; note?: string }, ls: Array<{ label: string } & LineParts>, extra: string[] = []) =>
	[inv.borrower ?? '', inv.note ?? '', ...ls.flatMap((l) => [l.label, l.name ?? '', l.detail ?? '', l.grp ?? '']), ...extra];

// ---------- pages ----------

export async function listPage(ctx: PageContext) {
	const status = ['draft', 'open', 'paid', 'void'].includes(ctx.url.searchParams.get('status') ?? '') ? ctx.url.searchParams.get('status')! : '';
	// One person's invoices (from their page's money notice).
	const who = intOf(ctx.url.searchParams, 'who');
	const where = [...(status ? ['i.status = ?'] : []), ...(who ? ['i.borrower_id = ?'] : [])];
	const rows = await ctx.db.all<Invoice & { borrower: string }>(
		`SELECT i.*, w.name AS borrower FROM ${I} i JOIN borrowers w ON w.id = i.borrower_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.id DESC LIMIT 200`,
		...(status ? [status] : []), ...(who ? [who] : [])
	);
	// One figure per currency: invoices keep the currency they were made in.
	const owed = await ctx.db.all<{ c: string; n: number }>(`SELECT currency AS c, sum(total_cents - paid_cents) AS n FROM ${I} WHERE status = 'open' GROUP BY currency`);
	const paid30 = await ctx.db.all<{ c: string; n: number }>(
		`SELECT currency AS c, sum(amount_cents) AS n FROM ${P} WHERE at >= ? GROUP BY currency`,
		new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString()
	);
	const cur = currencyOf(ctx.settings);
	const sums = (rs: Array<{ c: string; n: number }>) =>
		(rs.length
			? rs.sort((a, b) => (a.c === cur ? -1 : b.c === cur ? 1 : a.c.localeCompare(b.c))).map((r) => money(Number(r.n), r.c)).join(' +\u00a0')
			: money(0, cur)); // a line breaks only before a +
	const ways = await ctx.core.payWays();
	const blocks: Block[] = [];
	if (!ways.some((w) => !w.problem)) blocks.push({
		...notice('info', 'No online payment yet', 'Install Stripe or PayPal and add your keys, and invoices get a Pay button. Until then, record payments taken at the counter on each invoice.'),
		action: { label: 'Open Plugins', href: '/settings/plugins' }
	} as Block);
	if (!ctx.core.origin()) blocks.push(
		notice('warn', 'Invoice links need this app’s address', 'Until then an emailed invoice can’t link to its page. Ask whoever runs the server to set the address people use (its ORIGIN setting).')
	);
	const over = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${I} WHERE paid_cents - coalesce(credited_cents, 0) > CASE WHEN status = 'void' THEN 0 ELSE total_cents END`);
	const nOver = Number(over?.n ?? 0);
	if (nOver) blocks.push({
		...notice(
			'warn', `${nOver} ${nOver === 1 ? 'invoice holds' : 'invoices hold'} money to refund`,
			'Paid more than the total, or paid after it was voided. Open each one marked Refund due, refund the difference in the payment provider’s dashboard and record the refund there.'
		),
		action: { label: 'Show paid invoices', href: '/p/pricing?status=paid' }
	} as Block);
	// Money in two tiles; how many of each kind is in the chips below, not a third tile.
	blocks.push({ type: 'stats', items: [{ label: 'Owed on open invoices', value: sums(owed) }, { label: 'Paid in the last 30 days', value: sums(paid30) }] });
	const counted = await ctx.db.all<{ status: string; n: number }>(`SELECT status, count(*) AS n FROM ${I} ${who ? 'WHERE borrower_id = ?' : ''} GROUP BY status`, ...(who ? [who] : []));
	const nOf = (v: string) => (v ? Number(counted.find((c) => c.status === v)?.n ?? 0) : counted.reduce((t, c) => t + Number(c.n), 0));
	const whoName = who ? ((await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, who))?.name ?? null) : null;
	blocks.push({
		type: 'links', style: 'choices', label: 'Show',
		items: [['', 'All'], ['draft', 'Drafts'], ['open', 'Open'], ['paid', 'Paid'], ['void', 'Void']].map(([v, l]) =>
			({ label: l, href: `/p/pricing${v || who ? `?${[v ? `status=${v}` : '', who ? `who=${who}` : ''].filter(Boolean).join('&')}` : ''}`, current: v === status, count: nOf(v) }))
	});
	if (who) blocks.push({ type: 'links', style: 'plain', items: [{ label: `Back to ${whoName ?? 'their page'}`, href: `/borrowers/${who}` }, { label: 'Everyone’s invoices', href: '/p/pricing' }] });
	blocks.push({
		type: 'table',
		caption: whoName ? `Invoices for ${whoName}` : 'Invoices',
		columns: ['Invoice', cap(ctx.terms.borrower, 'Borrower'), 'Total', 'Paid', 'Status', 'Made'],
		empty: `No invoices yet. Open a ${lw(ctx.terms.booking, 'booking')} and press Make an invoice.`,
		rows: rows.map((r) =>
			({ cells: [
				{ text: r.number ?? `Draft ${r.id}`, href: `/p/pricing/invoice?id=${r.id}` }, r.borrower, money(r.total_cents, r.currency),
				money(r.paid_cents, r.currency),
				toRefundCents(r) ? { text: `${STATUS[r.status].text}, refund due`, tone: 'warn' as const } : STATUS[r.status],
				fullDay(r.created_at, ctx.zone)
			] }))
	});
	// Gear with no day rate can't be invoiced: say how many, and where to set them.
	const unpriced = await ctx.db.get<{ m: number; k: number }>(
		`SELECT (SELECT count(*) FROM models m WHERE NOT EXISTS (SELECT 1 FROM record_fields f WHERE f.plugin = 'pricing' AND f.field = 'day_rate' AND f.entity = 'model' AND f.entity_id = m.id AND f.made = m.created_at)) AS m,
		        (SELECT count(*) FROM kit_models k WHERE NOT EXISTS (SELECT 1 FROM record_fields f WHERE f.plugin = 'pricing' AND f.field = 'day_rate' AND f.entity = 'kit_model' AND f.entity_id = k.id AND f.made = k.created_at)) AS k`
	);
	const nm = Number(unpriced?.m ?? 0), nk = Number(unpriced?.k ?? 0);
	if (nm || nk) blocks.push({
		...notice(
			'info',
			`${nm && nk ? `${nm} ${nm === 1 ? 'model' : 'models'} and ${nk} kit ${nk === 1 ? 'model' : 'models'} have` : nm ? `${nm} ${nm === 1 ? 'model has' : 'models have'}` : `${nk} kit ${nk === 1 ? 'model has' : 'models have'}`} no day rate`,
			'An invoice can’t be issued for gear with no day rate. Set many at once from the list: tick them, then Change several at once.'
		),
		action: { label: nm ? 'Open the Models list' : 'Open the Kit models list', href: nm ? '/models' : '/kits/models' }
	} as Block);
	// Where to go next, as two short labeled lists rather than one long line of links.
	const admin = ctx.staffRole === 'admin';
	blocks.push(
		{
			type: 'links', style: 'list', label: 'Money',
			items: [
				{ label: 'Quotes', href: '/p/pricing/quotes' }, { label: 'Cash drawer and payments by method', href: '/p/pricing/cash' },
				...(admin
					? [
						{ label: 'Payment methods', href: '/p/pricing/methods' },
						{ label: 'Download invoices (CSV)', href: '/p/pricing/files/invoices.csv' },
						{ label: 'Download payments (CSV)', href: '/p/pricing/files/payments.csv' }
					]
					: [])
			]
		},
		{
			type: 'links', style: 'list', label: 'Prices and rules',
			items: [
				{ label: 'Day rates, on each model', href: '/models' }, { label: 'Kit model rates', href: '/kits/models' },
				{ label: 'Price lists', href: '/p/pricing/price-lists' },
				{ label: 'Counting days, late fees and tax', href: '/settings/plugins/pricing' },
				...(admin ? [{ label: 'Document numbers', href: '/p/pricing/numbering' }] : [])
			]
		}
	);
	return {
		title: 'Invoices',
		intro: `Invoices made from ${lw(ctx.terms.bookings, 'bookings')}, with their payments. Each model and kit model has its day rate and its value (what a loss charge starts at) on its own page, and you can set many at once from the Models list.`,
		blocks
	};
}

export async function invoicePage(ctx: PageContext) {
	const bookingId = intOf(ctx.url.searchParams, 'booking');
	let id = intOf(ctx.url.searchParams, 'id');
	if (!id && bookingId) id = (await invoiceOf(ctx.db, bookingId))?.id ?? null;
	if (!id) {
		if (!bookingId) return { title: 'Invoice', blocks: [notice('error', 'No invoice chosen', `Open one from the Invoices list or a ${lw(ctx.terms.booking, 'booking')}’s page.`)] };
		const aq = await acceptedQuoteOf(ctx.db, bookingId);
		return {
			title: `Invoice for ${lw(ctx.terms.booking, 'booking')} #${bookingId}`,
			blocks: [
				aq
					? notice(
						'info', `Quote ${aq.number ?? `#${aq.id}`} was accepted at ${money(aq.total_cents, aq.currency)}`,
						`The invoice is made from it: its lines, prices, discounts, tax and deposit, as the ${lw(ctx.terms.borrower, 'borrower')} agreed. You can change it before it is issued.`
					)
					: ({ type: 'text', text: `This ${lw(ctx.terms.booking, 'booking')} has no invoice yet. Making one prices its gear for its dates; you can change it before it is issued.` } as Block),
				{ type: 'links', style: 'plain', items: [{ label: 'The rules it uses (days, late fees, tax)', href: '/settings/plugins/pricing' }] } as Block,
				{ type: 'form', action: 'create', submit: 'Make an invoice', fields: [{ name: 'booking', label: 'Booking', type: 'hidden', value: bookingId }] } as Block,
				{ type: 'links', style: 'plain', items: [{ label: `Back to ${lw(ctx.terms.booking, 'booking')} #${bookingId}`, href: `/bookings/${bookingId}` }] } as Block
			]
		};
	}
	const inv = await ctx.db.get<Invoice & { borrower: string; email: string }>(`SELECT i.*, w.name AS borrower, w.email FROM ${I} i JOIN borrowers w ON w.id = i.borrower_id WHERE i.id = ?`, id);
	if (!inv) return { title: 'Invoice', blocks: [notice('error', 'That invoice isn’t here')] };
	const ls = await shownLines(ctx, inv);
	const pays = await ctx.db.all<{
		id: number; provider: string; amount_cents: number; at: string; provider_ref: string; staff_id: number | null
	}>(`SELECT id, provider, amount_cents, at, provider_ref, staff_id FROM ${P} WHERE invoice_id = ? ORDER BY id`, id);
	const m = (c: number) => money(c, inv.currency);
	const draft = inv.status === 'draft';
	const blocks: Block[] = [];
	const proposed = ls.filter((l) => l.proposed);
	if (draft && inv.booking_id) {
		const unpriced = (await bookingLines(ctx, inv.booking_id)).filter((l) => l.day_cents === null).map((l) => l.name);
		if (unpriced.length)
			blocks.push({
				...notice(
					'warn', `No day rate for ${unpriced.join(', ')}`,
					`It can’t be issued until it has one. Set it on the model’s page (0.00 if it’s free), then Recalculate from the ${lw(ctx.terms.booking, 'booking')}.`
				),
				action: { label: 'Set prices on Models', href: '/models' }
			} as Block);
	}
	if (draft && oldTax(ctx, inv))
		blocks.push(
			notice('info', `${taxLabelMp(toMp(rulesAt(ctx).taxPct))} applies now`, 'This draft was added up at the rate before. Issuing it, or changing anything on it, adds it up again at the new one.')
		);
	// Said for as long as the draft charges for it, not only as an answer to Recalculate.
	if (draft && inv.booking_id && ls.some((l) => l.auto && l.kind === 'rental' && l.label.includes(NEVER_OUT)))
		blocks.push(notice('info', 'Some of this gear never went out', `It is charged as booked. If you don’t charge for that, an administrator can remove its line; for part of a line, add a discount.`));
	// A draft priced by the rules while its booking has an accepted quote (made before the quote was accepted): say
	// so, with the total agreed and a button to make the invoice from the quote instead.
	if (draft && inv.booking_id && !inv.quote_id && !inv.part_plan_id && !inv.followup) {
		const aq = await acceptedQuoteOf(ctx.db, inv.booking_id);
		if (aq)
			blocks.push(
				notice(
					'warn', `Quote ${aq.number ?? `#${aq.id}`} was accepted at ${money(aq.total_cents, aq.currency)}`,
					`This draft is priced by the day rates instead, at ${m(inv.total_cents)}. Make it from the quote to ask for what was agreed: its lines, prices, discounts and deposit.`
				),
				{ type: 'form', action: 'fromquote', submit: `Use quote ${aq.number ?? `#${aq.id}`} instead`, inline: true, fields: [{ name: 'id', label: 'Invoice', type: 'hidden', value: id }] } as Block
			);
	}
	// Not the first thing on a draft: it is a setting to look at some day, not a problem with this invoice.
	const contactNote: Block | null = draft && !String(ctx.settings.contact ?? '').trim()
		? ({
			...notice(
				'info', 'No contact on invoices yet',
				`For questions, the ${cap(ctx.terms.borrower, 'borrower').toLowerCase()}’s copy says to ask your staff, by your program’s name. Add an email address or phone number in Pricing’s settings to print it instead.`
			),
			action: { label: 'Pricing settings', href: '/settings/plugins/pricing' }
		} as Block)
		: null;
	// Billed to someone else when a plugin says so (the CRM: a company), with its link to change it.
	const bill = await ctx.core.billTo('invoice', inv.id, inv.borrower_id);
	// Which price list prices a draft's rental lines (lists.ts); the lines themselves say it too.
	if (draft && inv.booking_id && !inv.quote_id && !inv.no_list) {
		const by = await listLine(ctx, inv.borrower_id);
		if (by) blocks.push({ type: 'text', muted: true, text: `${by} Recalculate to take a change to it.` });
	}
	// An open invoice with money still to pay leads with it, and with the button that takes it (the payment form
	// further down, opened: `pay=1` opens it without JavaScript too).
	const owedNow = Math.max(0, inv.total_cents - inv.paid_cents);
	const paying = ctx.url.searchParams.get('pay') === '1';
	// What the Still to pay tile already says isn't said again in the facts under it (a row of four, no tile alone):
	// the due date when the tile gives it, and the total when nothing is paid yet (the tile is the total) or the sums
	// under the charges show it.
	const tile = inv.status === 'open' && owedNow > 0;
	const tileDue = tile && !depositDue(inv) && !!inv.due_on;
	if (tile) {
		blocks.push({
			type: 'stats',
			items: [{ label: 'Still to pay', value: m(owedNow), ...(depositDue(inv) ? { hint: `Deposit due now: ${m(depositDue(inv))}` } : inv.due_on ? { hint: `Due ${dueText(inv.due_on, true)}` } : {}) }]
		});
		blocks.push({ type: 'links', items: [{ label: 'Take a payment', href: `/p/pricing/invoice?id=${inv.id}&pay=1#record`, primary: true }] });
	}
	if (proposed.length && draft) blocks.push(
		notice('warn', `${proposed.length} suggested ${proposed.length === 1 ? 'charge' : 'charges'} to look at`, 'Keep or drop each one marked Suggested before issuing.')
	);
	// What it is, in one line under its number, so the charges are what a person sees first.
	const quoteNo = inv.quote_id ? ((await ctx.db.get<{ number: string | null }>(`SELECT number FROM ${Q} WHERE id = ?`, inv.quote_id))?.number ?? `#${inv.quote_id}`) : '';
	const intro = [
		STATUS[inv.status].text, refundWord(inv), inv.borrower, inv.booking_id ? `${cap(ctx.terms.booking, 'Booking')} #${inv.booking_id}` : '',
		quoteNo ? `From quote ${quoteNo}` : ''
	].filter(Boolean).join(' • ');
	const under = [
		...(bill.party ? [{ label: 'Billed to', value: bill.party.lines.join('\n') }] : []),
		...(inv.deposit_cents ? [{ label: 'Deposit', value: `${m(inv.deposit_cents)}${depositDue(inv) ? ' (due now)' : ''}` }] : []),
		...(inv.due_on && !tileDue ? [{ label: 'Due', value: dueText(inv.due_on, true) }] : [])
	];
	// Counter staff can't take the rental or late charge off (removeLine refuses), so they aren't offered it.
	const actionsOf = (l: LineRow) =>
		draft
			? [
				...(l.proposed && !noValue(l) ? [{ label: 'Keep it', action: 'keep', values: { id, line: l.id } }] : []),
				...((l.kind === 'rental' || l.kind === 'late') && ctx.staffRole !== 'admin'
					? []
					: [{ label: l.proposed ? 'Drop it' : 'Remove', action: 'removeLine', values: { id, line: l.id }, tone: 'danger' as const }])
			]
			: [];
	const about = readAbout(inv.about), said = about ? aboutLine(about, asKept(ctx, inv.kept, !draft).zone) : '';
	if (said) blocks.push({ type: 'text', text: said, wide: true });
	if (!draft) blocks.push(...(await answersFor(ctx, 'invoice', inv.id)));
	// The table ends in its sums, as the paper does. What is still to pay stands at the top while there is some.
	const back = inv.credited_cents ?? 0;
	const sums: string[][] = [
		...(inv.tax_cents ? [['Subtotal', m(inv.subtotal_cents)], ['Tax', m(inv.tax_cents)]] : []),
		['Total', m(inv.total_cents)],
		...(back ? [['Refunded (credit notes)', `− ${m(back)}`]] : []),
		...(inv.paid_cents ? [[back ? 'Paid, less refunds' : 'Paid', m(inv.paid_cents - back)]] : [])
	];
	blocks.push({
		type: 'table',
		caption: 'Charges',
		columns: LINE_COLUMNS,
		figures: LINE_FIGURES,
		empty: 'No charges.',
		foot: ls.length ? sums : undefined,
		rows: [
			...linesRows(ls.filter((l) => !l.proposed), inv.currency, (l) => ({ actions: actionsOf(l) })),
			// What the rules suggest stands apart: it isn't in the total until it is kept.
			...(proposed.length ? [{ cells: [], heading: { text: 'Suggested: keep or drop each one' } }] : []),
			...proposed.map((l) => {
				const s = shownLine(l);
				return {
					cells: [
						{ text: s.name, note: [s.codes.join(', '), s.detail].filter(Boolean).join('\n') }, s.qty, '',
						noValue(l) ? 'No value set' : l.qty !== 1 ? m(l.unit_cents) : '', noValue(l) ? '' : m(l.amount_cents)
					],
					actions: actionsOf(l)
				};
			})
		]
	});
	if (draft)
		for (const l of ls.filter(noValue))
			blocks.push({
				type: 'form', id: `value-${l.id}`, title: `${(l.name ?? l.label.split(':')[0]).replace(/^(Repair|Not returned): /, '')} has no value set: how much?`, action: 'keep', submit: 'Keep it at this amount', tone: 'quiet',
				fields: [
					{ name: 'id', label: 'Invoice', type: 'hidden', value: id }, { name: 'line', label: 'Line', type: 'hidden', value: l.id },
					{ name: `value_${l.id}`, label: l.qty > 1 ? 'Amount for each' : 'Amount', type: 'text', required: true, hint: 'Like 180.00. Or press Drop it above, to charge nothing.' }
				]
			});
	if (overpaidCents(inv))
		blocks.push(
			notice(
				'warn', `Overpaid by ${m(overpaidCents(inv))}: refund it`,
				'More was paid online than this invoice’s total (two payment pages both paid, most likely). Refund the difference in the payment provider’s dashboard, then record it with Record a refund below.'
			)
		);
	if (inv.status === 'void' && inv.paid_cents > 0)
		blocks.push(
			notice(
				'warn', `${m(inv.paid_cents)} was paid after it was voided`,
				'A payment page was still open. Refund it from the payment provider’s dashboard, or make a new invoice and record the payment there.'
			)
		);
	if (under.length) blocks.push({ type: 'facts', items: under });
	if (bill.actions.length) blocks.push({ type: 'links', style: 'plain', items: bill.actions });
	// Said before it is issued too: after that its words can't be changed any more.
	const cannot = await printNote(ctx.core, invoiceTexts(inv, ls, [...(bill.party?.lines ?? []), String(ctx.settings.from_details ?? '')]));
	if (cannot) blocks.push(cannot);
	const since = draft ? [] : await outSince(ctx, inv, ls);
	if (since.length) blocks.push({ type: 'text', text: `Handed over since this was issued: ${since.join('; ')}. The invoice stays as it was sent.` });
	if (draft) {
		const items = inv.booking_id
			? await ctx.db.all<{ id: number; code: string; name: string; rep: number | null }>(
					`SELECT DISTINCT i.id, i.code, m.name, coalesce((SELECT CAST(v.value AS INTEGER) FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'item' AND v.entity_id = i.id AND v.made = i.created_at), r.replacement_cents) AS rep FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN ${R} r ON r.target = 'm' || i.model_id AND r.made = m.created_at WHERE a.booking_id = ? ORDER BY m.name, i.code`,
					inv.booking_id
				)
			: [];
		blocks.push({
			type: 'fold',
			title: 'Add a charge or discount',
			id: 'add-line',
			blocks: [
				{
					type: 'form',
					action: 'addLine',
					submit: 'Add it',
					fields: [
						{ name: 'id', label: 'Invoice', type: 'hidden', value: id },
						{
							name: 'kind', label: 'Kind', type: 'select', required: true, value: 'other',
							options: Object.entries(KINDS).filter(([k]) =>
								k !== 'rental' && k !== 'late' && k !== 'waiver' && (k !== 'discount' || ctx.staffRole === 'admin')).map(([value, label]) => ({ value, label }))
						},
						...(items.length
							? [{
								name: 'item', label: 'Item (for damage or lost gear)', type: 'select' as const,
								options: [{ value: '', label: 'None' }, ...items.map((x) => ({ value: x.id, label: `${x.name} ${x.code}${x.rep ? ` (replacement ${m(x.rep)})` : ''}` }))],
								hint: 'Lost gear with no amount typed is charged its replacement value.'
							}]
							: []),
						{ name: 'label', label: 'What it is for', type: 'text', max: 200, hint: 'Shown on the invoice. Left empty, the kind and the item are used.' },
						// Needed except for lost gear with its item chosen, so it isn't called optional.
						{
							name: 'amount', label: 'Amount', type: 'text', optionalText: false,
							hint: `Like 25.00.${ctx.staffRole === 'admin' ? ' A discount is taken off.' : ''}${items.length ? ' For lost gear with its item chosen, leave it empty to charge the replacement value.' : ''}`
						}
					]
				}
			]
		});
		blocks.push(...(await waiverBlocks(ctx, inv)));
		blocks.push({
			type: 'fold', title: 'Deposit', id: 'deposit',
			note: inv.deposit_cents ? `${m(inv.deposit_cents)} (${depositRule(inv.deposit_kind ?? 'none', inv.deposit_value ?? 0, m)})` : 'None',
			blocks: [
				{ type: 'text', text: `Asked for first: the ${lw(ctx.terms.borrower, 'borrower')} can pay it alone from their link, and the rest later.` },
				{
					type: 'form', action: 'deposit', submit: 'Save the deposit',
					fields: depositFields(inv.deposit_kind ?? 'none', inv.deposit_value ?? 0, { name: 'id', label: 'Invoice', type: 'hidden', value: id })
				}
			]
		});
		const mailing = !!inv.email && (await ctx.core.emailReady());
		if (inv.email && !mailing) blocks.push({ type: 'text', muted: true, text: 'Email is off, so issuing won’t send it. Copy its link after issuing and send that.' });
		const toCome = inv.booking_id ? ((await ctx.core.bookingList?.(inv.booking_id, 'pull'))?.groups.flatMap((g) => g.rows).filter((r) => !r.counted).reduce((n, r) => n + r.qty, 0) ?? 0) : 0;
		if (toCome) blocks.push({
			type: 'text',
			text: `${ls.some((l) => l.codes) ? 'Some codes are missing' : 'It has no codes yet'}: ${toCome} ${toCome === 1 ? 'piece hasn’t' : 'pieces haven’t'} been handed over. An issued invoice keeps what it says, so issue it at pickup to print them.`
		});
		blocks.push({
			type: 'form', action: 'issue', submit: mailing ? 'Issue and email it' : 'Issue it',
			fields: [{ name: 'id', label: 'Invoice', type: 'hidden', value: id }, { name: 'send', label: 'Send', type: 'hidden', value: mailing ? 'yes' : 'no' }]
		});
		if (inv.booking_id && !inv.quote_id && !inv.part_plan_id && !inv.proforma_number) blocks.push({
			type: 'form', action: 'recalc', submit: `Recalculate from the ${lw(ctx.terms.booking, 'booking')}`, tone: 'quiet', inline: true,
			fields: [{ name: 'id', label: 'Invoice', type: 'hidden', value: id }]
		});
		blocks.push({
			type: 'text', muted: true,
			text: 'Issuing gives it a number, which can’t be taken back; a mistake after that is voided and made again. A late fee or damage found later goes on a second invoice.'
		});
	} else {
		const url = link(ctx.core, inv.token) || `${ctx.url.origin}/pub/pricing/invoice/${inv.token}`;
		// Each sentence says only what is set up: Pay buttons only with a provider ready, the email button only with email on.
		const payable = (await ctx.core.payWays()).some((w) => !w.problem);
		const mailable = !!inv.email && (await ctx.core.emailReady());
		blocks.push({
			type: 'links',
			items: [
				{ label: 'Download the invoice (PDF)', href: `/p/pricing/files/invoice.pdf?id=${inv.id}` },
				{ label: `Open the ${lw(ctx.terms.borrower, 'borrower')}’s copy${payable && inv.status === 'open' ? ' (with Pay buttons)' : ''}`, href: `/pub/pricing/invoice/${inv.token}` }
			]
		});
		if (url && inv.status === 'open') blocks.push({
			type: 'copy', label: `Link to the ${cap(ctx.terms.borrower, 'borrower').toLowerCase()}’s copy`, value: `${url}`,
			hint: `${mailable ? 'Send it to them, or use the email button below.' : 'Send them this link.'} Anyone with the link can see${payable ? ' and pay' : ''} this invoice.`
		} as Block);
		if (inv.status === 'open') {
			blocks.push({
				type: 'fold',
				title: 'Record a payment taken here',
				id: 'record',
				open: paying,
				blocks: [
					{
						type: 'form',
						action: 'record',
						submit: 'Record the payment',
						fields: [
							{ name: 'id', label: 'Invoice', type: 'hidden', value: id },
							{ name: 'amount', label: 'Amount', type: 'text', max: 20, value: ((inv.total_cents - inv.paid_cents) / 100).toFixed(2), required: true },
							// How starts at Choose…, so a card payment recorded in a hurry is never counted as cash by default.
							{
								name: 'how', label: 'How', type: 'select', required: true, value: '',
								options: (await methodsOf(ctx.db)).map((x) => ({ value: x.key, label: x.label })),
								hint: (await ctx.db.get(`SELECT 1 AS x FROM ${DRAWERS} WHERE open_flag = 1`)) ? 'Cash counts in the open cash drawer.' : undefined
							},
							{ name: 'ref', label: 'Receipt or check number', type: 'text', max: 80 }
						]
					}
				]
			});
			if (mailable) {
				const sent = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM audit_log WHERE action = 'invoice_emailed' AND entity = 'invoice' AND entity_id = ?`, id);
				blocks.push({
					type: 'form', action: 'email', submit: Number(sent?.n ?? 0) ? 'Email it again' : 'Email it', tone: 'quiet', inline: true,
					fields: [{ name: 'id', label: 'Invoice', type: 'hidden', value: id }]
				});
			}
			if (!inv.paid_cents)
				blocks.push({
					type: 'fold',
					title: 'Void this invoice',
					id: 'void',
					note: 'Can’t be undone',
					blocks: [
						{
							type: 'text',
							text: `Voiding keeps the number ${inv.number} as spent. The ${lw(ctx.terms.borrower, 'borrower')}’s link then says it was voided and can’t be paid. To charge again, make a new invoice from the ${lw(ctx.terms.booking, 'booking')}.`
						},
						{
							type: 'form', action: 'void', submit: 'Void it', tone: 'danger',
							fields: [{ name: 'id', label: 'Invoice', type: 'hidden', value: id }, { name: 'sure', label: `Yes, void ${inv.number}`, type: 'checkbox', required: true }]
						}
					]
				});
		}
	}
	// Issued or paid, the booking can still be billed for what came later: a late return or damage.
	if (inv.booking_id && (inv.status === 'open' || inv.status === 'paid')) {
		const draftNow = await ctx.db.get<{ id: number }>(`SELECT id FROM ${I} WHERE booking_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1`, inv.booking_id);
		blocks.push({
			type: 'fold',
			title: `Bill more for this ${lw(ctx.terms.booking, 'booking')}`,
			id: 'more',
			note: 'Added days, a late return or damage',
			blocks: draftNow
				? [{ type: 'links', items: [{ label: `Open its draft invoice ${draftNow.id}`, href: `/p/pricing/invoice?id=${draftNow.id}` }] }]
				: [
						{
							type: 'text',
							text: `This invoice stays as it is. A second invoice holds only the days added since this one (Change the return time), the late fee the rules give now (less any already charged), the damage suggested, and anything you add. It is a draft until you issue it.`
						},
						{
							type: 'form', action: 'followup', submit: 'Make a second invoice', tone: 'quiet',
							fields: [
								{ name: 'booking', label: 'Booking', type: 'hidden', value: inv.booking_id },
								{ name: 'empty', label: 'Start it empty', type: 'checkbox', hint: 'When the rules give nothing more (back on time, no damage flagged) but there is something else to bill.' }
							]
						}
					]
		});
	}
	if (inv.booking_id) {
		const siblings = await ctx.db.all<{ id: number; number: string | null; status: string; total_cents: number }>(
			`SELECT id, number, status, total_cents FROM ${I} WHERE booking_id = ? AND id <> ? ORDER BY id`, inv.booking_id, id
		);
		if (siblings.length)
			blocks.push({
				type: 'table', caption: `This ${lw(ctx.terms.booking, 'booking')}’s other invoices`, columns: ['Invoice', 'Status', 'Total'],
				rows: siblings.map((x) => ({ cells: [{ text: x.number ?? `Draft ${x.id}`, href: `/p/pricing/invoice?id=${x.id}` }, STATUS[x.status]?.text ?? x.status, m(x.total_cents)] }))
			});
	}
	const labels = await methodLabels(ctx.db);
	if (pays.length)
		blocks.push({
			type: 'table', caption: 'Payments and refunds', columns: ['When', 'How', 'Amount', 'Reference'],
			rows: pays.map((p) =>
				({ cells: [
					when(p.at, ctx.zone),
					p.provider === 'refund' ? { text: 'Refund (credit note)', tone: 'info' as const } : (labels[p.provider] ?? p.provider),
					m(p.amount_cents), shownRef(p.provider, p.provider_ref)
				] }))
		});
	// Credit notes: each with its PDF; an administrator issues one while something paid is left to refund.
	const credits = inv.status === 'draft' ? [] : await creditsOf(ctx.db, id);
	if (credits.length)
		blocks.push({
			type: 'table', caption: 'Credit notes', columns: ['Credit note', 'When', 'Refunded by', 'Amount', 'PDF'],
			rows: credits.map((c) =>
				({ cells: [
					c.number, when(c.at, ctx.zone), labels[c.how] ?? REFUND_WAYS[c.how] ?? c.how, m(c.amount_cents),
					{ text: `Download ${c.number}`, href: `/p/pricing/files/credit.pdf?id=${c.id}` }
				] }))
		});
	if (ctx.staffRole === 'admin' && inv.status !== 'draft' && refundable(inv) > 0)
		blocks.push({
			type: 'fold',
			title: 'Refund: issue a credit note',
			id: 'credit',
			note: `Up to ${m(refundable(inv))}`,
			blocks: [
				{
					type: 'notice', tone: 'info', title: 'This records a refund; it doesn’t send one',
					text: 'Make the refund yourself first: in Stripe’s or PayPal’s dashboard for a payment made there, or in cash at the counter. Then record it here. The credit note gets its own number and PDF, and the invoice shows Refunded or Partly refunded.'
				},
				{
					type: 'form',
					action: 'credit',
					submit: 'Issue the credit note',
					fields: [
						{ name: 'id', label: 'Invoice', type: 'hidden', value: id },
						{
							name: 'amount', label: 'Amount refunded', type: 'text', required: true, value: (refundable(inv) / 100).toFixed(2),
							hint: `At most ${m(refundable(inv))}: what was paid${inv.credited_cents ? ', less earlier credit notes' : ''}.`
						},
						{
							name: 'how', label: 'Refunded by', type: 'select', required: true,
							value: pays.find((p) => p.provider === 'stripe' || p.provider === 'paypal')?.provider ?? 'cash',
							options: [{ value: 'stripe', label: REFUND_WAYS.stripe }, { value: 'paypal', label: REFUND_WAYS.paypal }, ...(await methodsOf(ctx.db)).map((x) => ({ value: x.key, label: x.label }))]
						},
						{ name: 'reason', label: 'Reason', type: 'textarea', required: true, hint: 'Printed on the credit note.' }
					]
				}
			]
		});
	// A payment typed in here by mistake can be taken off again by an administrator. One a provider
	// confirmed (Stripe, PayPal) is refunded there, never removed here.
	const known = await writtenDown(ctx.db), byHand = pays.filter((p) => known.has(p.provider));
	if (byHand.length && ctx.staffRole === 'admin' && inv.status !== 'void')
		blocks.push({
			type: 'fold',
			title: 'Remove a payment recorded by mistake',
			id: 'unpay',
			note: 'Administrators',
			blocks: [
				{
					type: 'text',
					text: `For a payment typed in here that didn’t happen, or with the wrong amount (record the right one after). The invoice goes back to open if it is no longer covered. A card payment through Stripe or PayPal is refunded in their dashboard instead.`
				},
				{
					type: 'form',
					action: 'unpay',
					submit: 'Remove the payment',
					tone: 'danger',
					fields: [
						{ name: 'id', label: 'Invoice', type: 'hidden', value: id },
						{
							name: 'payment', label: 'Payment', type: 'select', value: String(byHand[byHand.length - 1].id),
							options: byHand.map((p) => ({ value: String(p.id), label: `${m(p.amount_cents)} • ${labels[p.provider] ?? p.provider} • ${when(p.at, ctx.zone)}` }))
						},
						{ name: 'sure', label: 'Yes, remove this payment', type: 'checkbox', required: true }
					]
				}
			]
		});
	blocks.push(...(await invoiceDocBlocks(ctx, inv)));
	if (contactNote) blocks.push(contactNote);
	blocks.push({
		type: 'links', style: 'plain',
		items: [
			...(inv.booking_id ? [{ label: `Back to ${lw(ctx.terms.booking, 'booking')} #${inv.booking_id}`, href: `/bookings/${inv.booking_id}` }] : []),
			{ label: 'All invoices', href: '/p/pricing' }
		]
	});
	return { title: inv.number ? `Invoice ${inv.number}` : `Draft invoice ${inv.id}`, intro, blocks };
}

/** A draft's damage waiver: what it is on this invoice and a button to add it or take it off. Nothing when the waiver is
 *  off in the settings and this invoice has none. */
async function waiverBlocks(ctx: PageContext, inv: Invoice): Promise<Block[]> {
	const ws = waiverSetting(ctx.settings);
	const on = !!inv.waiver_bp;
	if ((!ws.bp && !on) || lockedWords(inv, lw(ctx.terms.booking, 'booking'))) return [];
	const m = (c: number) => money(c, inv.currency);
	const line = (await lines(ctx.db, inv.id)).find((l) => l.kind === 'waiver');
	const hidden = { name: 'id', label: 'Invoice', type: 'hidden' as const, value: inv.id };
	const cert = !on ? await ctx.core.use<boolean>('insurance', 'validCertificate', { borrowerId: inv.borrower_id }) : null;
	const name = on ? waiverName(inv.waiver_label) : ws.name;
	return [
		{
			type: 'fold',
			title: name,
			id: 'waiver',
			note: on ? (line ? m(line.amount_cents) : 'On, nothing yet') : 'None',
			blocks: on
				? [
						{
							type: 'text',
							text: line ? `${line.label}. Worked out again from the rental charges whenever they change, and taxed with them.` : 'On, but there are no rental charges yet, so it comes to nothing.'
						},
						{ type: 'form', action: 'waiver', submit: `Take the ${name.toLowerCase()} off`, tone: 'quiet', fields: [hidden, { name: 'on', label: 'On', type: 'hidden', value: 'no' }] }
					]
				: [
						...(cert
							? [notice('ok', 'Their certificate of insurance is valid', `This ${lw(ctx.terms.borrower, 'borrower')} has a valid certificate of insurance on file, so they don’t need the waiver.`)]
							: []),
						{ type: 'text', text: `${bpPercent(ws.bp)} of the rental charges, taxed with them.` },
						{ type: 'form', action: 'waiver', submit: `Add the ${name.toLowerCase()}`, tone: 'quiet', fields: [hidden, { name: 'on', label: 'On', type: 'hidden', value: 'yes' }] }
					]
		}
	];
}
