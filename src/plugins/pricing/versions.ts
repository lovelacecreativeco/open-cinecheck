// Versions of one quote (A, B, C: other gear or other prices). Each version is a quote row of its own (its lines,
// totals and deposit, priced by the same functions), tied to the first by `group_id`. They are sent together under one
// number (Q-2026-0004-A, -B), the customer sees them side by side on the quote's link and chooses one: choosing
// accepts that version only (inside one transaction, `acceptQuote` with the version's id) and marks the others not
// chosen. An expired or decided quote can't be chosen (`chooseProblem`, rental-docs.ts).
import { askBlocks } from './answers.ts';
import { randomBytes } from 'node:crypto';
import type { Block, PageContext, PublicContext } from '../../lib/plugin-api.ts';
import { intOf, lw, notice, span } from '../kit.ts';
import { asKept, keptParties } from './document.ts';
import { LINE_COLUMNS, LINE_FIGURES, linesRows } from './line-parts.ts';
import { money } from './price.ts';
import { MAX_VERSIONS, groupState, nextLetter, versionState } from './rental-docs.ts';
import { Q, QL, QUOTE_STATUS, acceptQuote, quoteLines, quoteTotal, stateOf, today, versionsOf, type Quote } from './quotes.ts';
import { fullDay } from './words.ts';

/** Add a version to a draft quote: a copy of this one's lines (or none), with the next letter. */
export async function addVersion(ctx: PageContext, quoteId: number, copy: boolean): Promise<{ ok: true; id: number; letter: string } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, quoteId);
		if (!q || q.status !== 'draft') return { ok: false as const, message: 'Versions are added to a draft quote only.' };
		const vs = await versionsOf(ctx.db, q);
		const letter = nextLetter(vs.map((v) => v.version ?? (v.id === q.id && !q.group_id ? 'A' : null)));
		if (!letter || vs.length >= MAX_VERSIONS) return { ok: false as const, message: `A quote has at most ${MAX_VERSIONS} versions.` };
		const lead = q.group_id ?? q.id;
		if (!q.group_id) await ctx.db.run(`UPDATE ${Q} SET group_id = ?, version = 'A' WHERE id = ?`, q.id, q.id);
		const id = (
			await ctx.db.run(
				`INSERT INTO ${Q} (booking_id, borrower_id, status, currency, tax_bp, tax_mp, deposit_kind, deposit_value, token, note, valid_until, pickup_at, return_at, created_at, created_by, group_id, version, about) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				q.booking_id, q.borrower_id, q.currency, q.tax_bp, q.tax_mp ?? q.tax_bp * 10, q.deposit_kind, q.deposit_value, randomBytes(24).toString('hex'), q.note, q.valid_until, q.pickup_at, q.return_at, ctx.now.toISOString(), ctx.staffId, lead, letter, copy ? (q.about ?? null) : null
			)
		).lastInsertRowid;
		await ctx.core.use('crm', 'billByDefault', { quoteId: Number(id), fromQuote: q.id });
		if (copy)
			for (const l of await quoteLines(ctx.db, q.id))
				await ctx.db.run(
					`INSERT INTO ${QL} (quote_id, kind, label, qty, days, rate_cents, unit_cents, amount_cents, model_id, kit_model_id, sort, target, name, detail, off_bp, was_cents, by_day) SELECT ?, kind, label, qty, days, rate_cents, unit_cents, amount_cents, model_id, kit_model_id, sort, target, name, detail, off_bp, was_cents, by_day FROM ${QL} WHERE id = ?`,
					id, l.id
				);
		await quoteTotal(ctx.db, id);
		await ctx.core.audit('quote_version_added', 'quote', id, { quote: lead, versions: vs.length + 1 });
		return { ok: true as const, id, letter };
	});
}

/** Take a version off a draft quote (never the last one). */
export async function removeVersion(ctx: PageContext, quoteId: number): Promise<{ ok: true; to: number } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, quoteId);
		if (!q || q.status !== 'draft' || !q.group_id) return { ok: false as const, message: 'Only a version of a draft quote can be taken off.' };
		const vs = await versionsOf(ctx.db, q);
		if (vs.length < 2) return { ok: false as const, message: 'A quote keeps at least one version.' };
		const rest = vs.filter((v) => v.id !== q.id);
		await ctx.db.run(`DELETE FROM ${QL} WHERE quote_id = ?`, q.id);
		await ctx.db.run(`DELETE FROM ${Q} WHERE id = ? AND status = 'draft'`, q.id);
		// The first version left leads the group (its id is the group's).
		if (q.id === q.group_id) await ctx.db.run(`UPDATE ${Q} SET group_id = ? WHERE group_id = ?`, rest[0].id, q.id);
		await ctx.core.audit('quote_version_removed', 'quote', rest[0].id, { versions: rest.length });
		return { ok: true as const, to: rest[0].id };
	});
}

/** The staff quote page's part about versions: a chip per version, and on a draft, Add another version / Remove. */
export function versionBlocks(ctx: PageContext, q: Quote, vs: Quote[]): Block[] {
	const blocks: Block[] = [];
	if (vs.length > 1)
		blocks.push({
			type: 'links',
			style: 'choices',
			label: 'Versions',
			items: vs.map((v) =>
				({
					label: `Version ${v.version}: ${money(v.total_cents, v.currency)}${v.status !== 'draft' ? ` (${(QUOTE_STATUS[stateOf(v, ctx)]?.text ?? '').toLowerCase()})` : ''}`,
					href: `/p/pricing/quote?id=${v.id}`, current: v.id === q.id
				}))
		});
	if (q.status === 'draft') {
		const fields = [{ name: 'id', label: 'Quote', type: 'hidden' as const, value: q.id }];
		blocks.push({
			type: 'fold',
			title: 'Versions',
			id: 'versions',
			note: vs.length > 1 ? `${vs.length} versions, sent together` : 'One version',
			blocks: [
				{
					type: 'text',
					text: `Offer the ${lw(ctx.terms.borrower, 'customer')} a choice: other ${lw(ctx.terms.gear, 'gear')} or other prices. Each version has its own lines and total; they are sent together, and the ${lw(ctx.terms.borrower, 'customer')} chooses one on the quote’s page. At most ${MAX_VERSIONS}.`
				},
				...(vs.length < MAX_VERSIONS
					? [{
						type: 'form' as const, action: 'addVersion', submit: 'Add another version',
						fields: [...fields, { name: 'copy', label: 'Start it with this version’s lines', type: 'checkbox' as const, value: true }]
					}]
					: []),
				...(vs.length > 1
					? [{
						type: 'form' as const, action: 'removeVersion', submit: `Remove version ${q.version}`, tone: 'danger' as const,
						fields: [...fields, { name: 'sure', label: `Yes, remove version ${q.version} and its lines`, type: 'checkbox' as const, required: true }]
					}]
					: [])
			]
		} as Block);
	}
	return blocks;
}

export const versionActions = {
	async addVersion(ctx: PageContext & { form: FormData }) {
		const r = await addVersion(ctx, intOf(ctx.form, 'id') ?? 0, ctx.form.get('copy') === 'yes');
		return r.ok ? { redirect: `/p/pricing/quote?id=${r.id}&added=${r.letter}` } : r;
	},
	async removeVersion(ctx: PageContext & { form: FormData }) {
		if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box to say you mean it.', errors: { sure: 'Tick this to remove it.' } };
		const r = await removeVersion(ctx, intOf(ctx.form, 'id') ?? 0);
		return r.ok ? { redirect: `/p/pricing/quote?id=${r.to}` } : r;
	}
};

/** The customer's page for a quote with versions: every version side by side, and a Choose button for each. */
export async function publicVersions(ctx: PublicContext, q: Quote & { borrower: string }, vs: Quote[]): Promise<{ title: string; blocks: Block[]; staffBack: { label: string; href: string } }> {
	const m = (c: number) => money(c, q.currency);
	const t = today(ctx);
	const state = groupState(vs, t);
	const validWords = fullDay(`${q.valid_until}T12:00:00Z`, 'UTC');
	const contact = String(ctx.settings.contact ?? '').trim();
	const base = (q.number ?? '').replace(/-[A-E]$/, '');
	const chosen = vs.find((v) => versionState(v, t) === 'accepted');
	const blocks: Block[] = [];
	if (chosen) blocks.push(
		notice(
			'ok', `You chose version ${chosen.version}`,
			`${chosen.decided_at ? `On ${fullDay(chosen.decided_at, ctx.zone)}. ` : ''}The other ${vs.length - 1 === 1 ? 'version was' : 'versions were'} not chosen. Thank you.`
		)
	);
	if (state === 'declined') blocks.push(notice('info', 'Declined', 'You declined this quote. Ask for a new one if you change your mind.'));
	if (state === 'expired') blocks.push(
		notice('warn', 'This quote has expired', `It was good until ${validWords}, so a version can’t be chosen now. ${contact ? `Ask ${contact} for a new one.` : 'Ask for a new one.'}`)
	);
	if (state === 'sent') blocks.push({ type: 'text', text: `${vs.length} versions to choose from, good until ${validWords}. Compare them below, then choose one: choosing accepts that version only.` });
	// Side by side: one row per line of any version, one column per version (an empty cell where a version hasn't it).
	const ls = await Promise.all(vs.map((v) => quoteLines(ctx.db, v.id)));
	const labels: string[] = [];
	const nameOf = (l: { name?: string | null; label: string }) => l.name || l.label;
	for (const set of ls) for (const l of set) if (!labels.includes(nameOf(l))) labels.push(nameOf(l));
	const anyTax = vs.some((v) => v.tax_cents), anyDep = vs.some((v) => v.deposit_cents);
	const sums = (v: Quote) => [...(anyTax ? [m(v.subtotal_cents), m(v.tax_cents)] : []), m(v.total_cents), ...(anyDep ? [v.deposit_cents ? m(v.deposit_cents) : 'None'] : [])];
	const footLabels = [...(anyTax ? ['Subtotal', 'Tax'] : []), 'Total', ...(anyDep ? ['Deposit on acceptance'] : [])];
	blocks.push({
		type: 'table',
		caption: 'The versions side by side',
		columns: ['What', ...vs.map((v) => `Version ${v.version}`)],
		rows: labels.slice(0, 200).map((label) =>
			({ cells: [
				label,
				...ls.map((set) => {
					const hit = set.filter((l) => nameOf(l) === label);
					if (!hit.length) return 'Not included';
					const sum = m(hit.reduce((n, l) => n + l.amount_cents, 0));
					return hit[0].name && hit[0].kind === 'rental' ? { text: sum, note: hit.map((l) => `${l.qty} for ${l.days} ${l.days === 1 ? 'day' : 'days'}`).join(', ') } : sum;
				})
			] })),
		foot: footLabels.map((fl, i) => [fl, ...vs.map((v) => sums(v)[i])])
	} as Block);
	if (state === 'sent')
		for (const v of vs)
			blocks.push({
				type: 'form', action: 'choose', id: `choose-${v.version}`, submit: `Choose version ${v.version} (${m(v.total_cents)})`,
				fields: [{ name: 'version', label: 'Version', type: 'hidden', value: v.id }]
			});
	if (state === 'sent') blocks.push({ type: 'form', action: 'decline', submit: 'Decline every version', tone: 'quiet', id: 'decline', fields: [] }, ...(await askBlocks(ctx, 'quote', q.id)));
	// Each version's own lines and PDF, folded, for a closer look.
	for (let i = 0; i < vs.length; i++) {
		const v = vs[i];
		const st = versionState(v, t);
		blocks.push({
			type: 'fold',
			title: `Version ${v.version}: ${m(v.total_cents)}`,
			id: `version-${v.version}`,
			note: st === 'sent' ? undefined : (QUOTE_STATUS[st]?.text ?? st),
			blocks: [
				{
					type: 'table', caption: `Version ${v.version}`,
					...(v.about
						? { columns: LINE_COLUMNS, figures: LINE_FIGURES, rows: linesRows(ls[i], v.currency) }
						: { columns: ['What', 'Amount'], figures: [1], rows: ls[i].map((l) => ({ cells: [l.label, m(l.amount_cents)] })) }),
					foot: [['Total', m(v.total_cents)]]
				} as Block,
				{ type: 'links', style: 'plain', items: [{ label: `Download version ${v.version} (PDF)`, href: `/pub/pricing/files/quote/${v.token}` }] }
			]
		} as Block);
	}
	const sent = keptParties(q.kept);
	blocks.push({
		type: 'facts',
		items: [
			{ label: 'From', value: sent.from ?? [ctx.program, String(ctx.settings.from_details ?? '').trim()].filter(Boolean).join('\n') },
			{ label: 'To', value: sent.to ?? (await ctx.core.billTo('quote', q.id, q.borrower_id)).party?.lines.join('\n') ?? q.borrower },
			...(q.pickup_at && q.return_at ? [{ label: 'Dates', value: span(q.pickup_at, q.return_at, asKept(ctx, q.kept).zone) }] : []),
			{ label: 'Good until', value: validWords }
		]
	});
	if (q.note) blocks.push({ type: 'text', text: q.note });
	blocks.push({ type: 'text', text: `Questions? ${contact ? `Ask ${contact}.` : `Ask the ${ctx.program} staff who sent it.`}` });
	return { title: `Quote ${base}`, blocks, staffBack: { label: 'the quote', href: `/p/pricing/quote?id=${q.id}` } };
}

export const chooseAction = async (ctx: PublicContext & { form: FormData }) => {
	const r = await acceptQuote(ctx, ctx.rest, intOf(ctx.form, 'version'));
	return { ok: r.ok, message: r.message };
};
