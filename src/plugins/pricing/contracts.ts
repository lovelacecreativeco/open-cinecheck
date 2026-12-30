// Rental contracts: a numbered contract made from an accepted quote, or from a booking (priced by its accepted quote,
// else by the rules). It holds a snapshot of the parties, the gear, the dates, the totals and the Terms version an
// administrator chose (through the Terms plugin's `text` service), so it never changes after it is made. The customer
// signs it on its own link (a typed name and a drawing, the same pad and checks as the signed agreements; no sign-in:
// the link holds a long random token); staff countersign it on its page. Signatures are append-only rows (triggers
// refuse a change or a delete), and the signed PDF carries a fingerprint of the contract and both signatures
// (`fingerprint`, signoff-kit.ts), as the signed records do. A wrong contract is voided and made again.
import type { PageData } from '../../lib/types/page-data.ts';
import { randomBytes } from 'node:crypto';
import type { Block, PageContext, PluginFileOut, PublicContext } from '../../lib/plugin-api.ts';
import { cleanDrawing } from '../../lib/signing.ts';
import { fingerprint } from '../signoff-kit.ts';
import { idColumn, lockedRows, type Dialect } from '../agreement-kit.ts';
import { intOf, lw, notice, paperDay, paperWhen, when } from '../kit.ts';
import { BOOKED_PICKUP, money } from './price.ts';
import { claimNumber } from './numbering.ts';
import { CONTRACT_STATUS, contractSignProblem, contractState, type ContractState } from './rental-docs.ts';
import { answered, answersFor, askBlocks, askChange, declineContract, sawPaper } from './answers.ts';
import { mainInvoice, wholeOf } from './documents.ts';
import { Q, shownQuoteLines, type Quote } from './quotes.ts';
import { fromLines } from './document.ts';
import { rateMp, taxLabelMp } from './totals.ts';
import { aboutLines, keepLine, keptLines, LINE_COLUMNS, LINE_FIGURES, linesRows, linesTable, readAbout, type About, type KeptLine } from './line-parts.ts';

export const K = 'p_pricing_contracts';
export const KS = 'p_pricing_contract_signatures';
const TOKEN = /^[0-9a-f]{48}$/;
export const NAME_MAX = 120;
/** The program's name: a public page has it; a staff page reads the wording (Settings), else "the program". */
const programOf = (ctx: { terms?: Record<string, string>; program?: string }) => ctx.program || ctx.terms?.program || 'the program';
/** The letterhead a contract is made with: the program's name and Settings → Documents' lines, else Pricing's own
 *  address lines (the invoice's letterhead rule). */
export async function letterheadOf(
	ctx: { core: PageContext['core']; settings: Record<string, unknown>; terms?: Record<string, string>; program?: string }
): Promise<{ name: string; lines: string[] }> {
	const now = (await ctx.core.letterheadNow?.()) ?? null;
	const name = (now?.name || ctx.program || ctx.terms?.program || '').trim() || 'the program';
	const lines = now?.lines?.length ? now.lines : (await ctx.core.contactLines()).length ? await ctx.core.contactLines() : fromLines(ctx.settings);
	return { name, lines: lines.filter(Boolean).slice(0, 5) };
}
/** The first party as the contract prints it: what it kept; a contract made before the name was kept (its first line
 *  the bare words "the program") prints the program's name now in their place. */
export function firstParty(snap: Snapshot, nameNow: string): string[] {
	if (snap.from[0] !== 'the program' || !nameNow || nameNow === 'the program') return snap.from;
	return [nameNow, ...snap.from.slice(1)];
}

export interface Snapshot {
	from: string[]; to: string[];
	pickup: string | null; ret: string | null; bookingId: number | null; quoteNumber: string | null;
	/** Its lines; from 0.30.0 with their name, days, price a day and group too (line-parts.ts). */
	lines: KeptLine[];
	/** What is said once above them; absent on contracts made before it was kept. */
	about?: About | null;
	subtotal: number; tax: number; total: number; deposit: number; currency: string;
	/** The tax rate the totals were made at (hundredths of a percent); absent on contracts made before it was kept. */
	taxBp?: number | null;
	/** The same rate exact to three decimals (thousandths of a percent); read first. */
	taxMp?: number | null;
	/** The program's time zone and its word for a booking when it was made; absent on contracts made before 0.30.0. */
	zone?: string; word?: string;
	/** The letterhead it was made with (the program's name and lines), printed in place of today's; absent on older ones. */
	head?: { name: string; lines: string[] } | null;
	terms: { title: string; version: number; body: string } | null;
}
export interface Contract {
	id: number; number: string; booking_id: number | null; quote_id: number | null; borrower_id: number; status: string; token: string;
	body: string; created_at: string; voided_at: string | null; declined_at?: string | null; declined_why?: string | null
}
export interface Signature { id: number; contract_id: number; role: 'customer' | 'staff'; name: string; drawing: string | null; at: string; staff_id: number | null }

export const contractsMigration = (d: Dialect) => `CREATE TABLE ${K} (
	${idColumn(d)},
	number TEXT NOT NULL UNIQUE,
	booking_id INTEGER REFERENCES bookings(id),
	quote_id INTEGER,
	borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
	status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'void')),
	token TEXT NOT NULL UNIQUE,
	body TEXT NOT NULL,
	created_at TEXT NOT NULL,
	created_by INTEGER,
	voided_at TEXT
);
CREATE INDEX ${K}_booking ON ${K}(booking_id);
CREATE TABLE ${KS} (
	${idColumn(d)},
	contract_id INTEGER NOT NULL REFERENCES ${K}(id),
	role TEXT NOT NULL CHECK (role IN ('customer', 'staff')),
	name TEXT NOT NULL,
	drawing TEXT,
	at TEXT NOT NULL,
	staff_id INTEGER,
	UNIQUE (contract_id, role)
);
${lockedRows(KS, 'contract signature', d)}`;

export const snapshotOf = (c: Contract): Snapshot => JSON.parse(c.body) as Snapshot;
export const signaturesOf = (db: PageContext['db'], id: number) => db.all<Signature>(`SELECT * FROM ${KS} WHERE contract_id = ? ORDER BY id`, id);
export async function stateOfContract(db: PageContext['db'], c: Contract): Promise<{ state: ContractState; sigs: Signature[] }> {
	const sigs = await signaturesOf(db, c.id);
	return { state: contractState(c, sigs.map((s) => s.role)), sigs };
}
export const contractLink = (core: PageContext['core'], token: string) => (core.origin() ? `${core.origin()}/pub/pricing/contract/${token}` : `/pub/pricing/contract/${token}`);

/** The fingerprint printed on the signed PDF: the contract as made and both signatures. */
export function contractPrint(c: Contract, snap: Snapshot, sigs: Signature[]): string {
	const cust = sigs.find((s) => s.role === 'customer'), staff = sigs.find((s) => s.role === 'staff');
	return fingerprint({
		body: c.body, version: snap.terms?.version ?? 0, name: cust?.name ?? '', drawing: cust?.drawing ?? null, signedAt: cust?.at ?? '',
		extra: `${c.number}|${staff?.name ?? ''}|${staff?.at ?? ''}`
	});
}

/** Make a contract from an accepted quote or a booking, with the Terms document chosen (0: none). */
export async function makeContract(
	ctx: PageContext, from: { quoteId?: number | null; bookingId?: number | null }, termsId: number
): Promise<{ ok: true; id: number; number: string } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		let snap: Omit<Snapshot, 'from' | 'to' | 'terms'>;
		let borrowerId: number, bookingId: number | null, quoteId: number | null = null;
		if (from.quoteId) {
			const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, from.quoteId);
			if (!q) return { ok: false as const, message: 'That quote isn’t here.' };
			if (q.status !== 'accepted') return { ok: false as const, message: 'A contract is made from an accepted quote. This one hasn’t been accepted.' };
			const ls = await shownQuoteLines(ctx, q);
			snap = {
				pickup: q.pickup_at, ret: q.return_at, bookingId: q.booking_id, quoteNumber: q.number,
				lines: q.about ? ls.map(keepLine) : ls.map((l) => ({ label: l.label, qty: l.qty, amount: l.amount_cents })),
				...(q.about ? { about: readAbout(q.about) } : {}), subtotal: q.subtotal_cents, tax: q.tax_cents, taxBp: q.tax_bp,
				taxMp: rateMp(q.tax_mp, q.tax_bp), total: q.total_cents, deposit: q.deposit_cents, currency: q.currency
			};
			// Billed already, with a charge or a discount put on since: what they sign says the invoice's sums.
			const inv = q.booking_id ? await mainInvoice(ctx.db, q.booking_id) : undefined, w = inv && inv.quote_id === q.id ? await wholeOf(ctx, q.booking_id!) : null;
			if (w?.ok) snap = { ...snap, lines: w.lines, ...(w.about ? { about: w.about } : {}), subtotal: w.subtotal, tax: w.tax, taxBp: w.taxBp, taxMp: w.taxMp, total: w.subtotal + w.tax };
			borrowerId = q.borrower_id;
			bookingId = q.booking_id;
			quoteId = q.id;
		} else {
			const b = from.bookingId
				? await ctx.db.get<{ id: number; borrower_id: number; pickup_at: string; return_at: string }>(`SELECT id, borrower_id, ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, from.bookingId)
				: undefined;
			if (!b) return { ok: false as const, message: 'That booking isn’t here.' };
			const w = await wholeOf(ctx, b.id);
			if (!w.ok) return w;
			snap = {
				pickup: b.pickup_at, ret: b.return_at, bookingId: b.id, quoteNumber: w.source.startsWith('quote ') ? w.source.slice(6) : null,
				lines: w.lines, ...(w.about ? { about: w.about } : {}), subtotal: w.subtotal, tax: w.tax, taxBp: w.taxBp, taxMp: w.taxMp,
				total: w.subtotal + w.tax, deposit: 0, currency: w.currency
			};
			borrowerId = b.borrower_id;
			bookingId = b.id;
		}
		const live = await ctx.db.get<{ number: string }>(`SELECT number FROM ${K} WHERE status = 'issued' AND ${quoteId ? 'quote_id = ?' : 'booking_id = ? AND quote_id IS NULL'}`, quoteId ?? bookingId);
		if (live) return { ok: false as const, message: `Contract ${live.number} is live for it already. Void it first to make a new one.` };
		let terms: Snapshot['terms'] = null;
		if (termsId) {
			const who = await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, borrowerId);
			terms = await ctx.core.use<Snapshot['terms']>('terms', 'text', { id: termsId, fill: { borrower: who?.name ?? '', program: programOf(ctx), title: 'Rental contract' } });
			if (!terms) return { ok: false as const, message: 'Those terms aren’t here any more. Choose others.' };
		}
		const bill = (await ctx.core.billTo(quoteId ? 'quote' : 'booking', quoteId ?? bookingId ?? 0, borrowerId)).party;
		const who = await ctx.db.get<{ name: string; email: string; group_name: string }>(`SELECT name, email, group_name FROM borrowers WHERE id = ?`, borrowerId);
		// The first party is the program by name, with its letterhead lines (address, tax ID), kept with the contract so
		// renaming the program never changes a contract made or signed (it printed "the program").
		const head = await letterheadOf(ctx);
		const full: Snapshot = {
			...snap, from: [head.name, ...head.lines].filter(Boolean).slice(0, 6), head, zone: ctx.zone, word: ctx.terms.booking,
			to: bill?.lines ?? [who?.name ?? 'Unknown', who?.email ?? '', who?.group_name ?? ''].filter(Boolean), terms
		};
		const number = await claimNumber(ctx, 'contract', null);
		const id = (
			await ctx.db.run(
				`INSERT INTO ${K} (number, booking_id, quote_id, borrower_id, status, token, body, created_at, created_by) VALUES (?, ?, ?, ?, 'issued', ?, ?, ?, ?)`,
				number, bookingId, quoteId, borrowerId, randomBytes(24).toString('hex'), JSON.stringify(full), ctx.now.toISOString(), ctx.staffId
			)
		).lastInsertRowid;
		await ctx.core.audit('contract_made', 'contract', id, { total_cents: full.total, ...(terms ? { terms_version: terms.version } : {}) });
		return { ok: true as const, id, number };
	});
}

/** A signature, inside one transaction that reads the state again: the customer first, then staff. */
export async function signContract(
	ctx: Pick<PageContext, 'db' | 'core' | 'now'>, c: Contract, role: 'customer' | 'staff', name: string, drawing: string | null,
	staffId: number | null
): Promise<{ ok: true } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const now = await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE id = ?`, c.id);
		if (!now) return { ok: false as const, message: 'That contract isn’t here.' };
		const { state } = await stateOfContract(ctx.db, now);
		const why = contractSignProblem(state, role);
		if (why) return { ok: false as const, message: why };
		await ctx.db.run(`INSERT INTO ${KS} (contract_id, role, name, drawing, at, staff_id) VALUES (?, ?, ?, ?, ?, ?)`, c.id, role, name.slice(0, NAME_MAX), drawing, ctx.now.toISOString(), staffId);
		await ctx.core.audit(role === 'customer' ? 'contract_signed' : 'contract_countersigned', 'contract', c.id, {});
		return { ok: true as const };
	});
}

/** The typed name and drawing from a signing form, or what is wrong, per field. */
export function readContractSignature(f: FormData, drawingRequired: boolean): { ok: true; name: string; drawing: string | null }
	| { ok: false; errors: Record<string, string>; values: Record<string, string> } {
	const name = String(f.get('name') ?? '').trim().replace(/\s+/g, ' ');
	const errors: Record<string, string> = {};
	if (!name) errors.name = 'Type your full name: it is your signature.';
	else if (name.length > NAME_MAX) errors.name = `At most ${NAME_MAX} characters.`;
	if (f.get('agree') !== 'yes') errors.agree = 'Tick this to say you agree to the contract.';
	const noDraw = f.get('no_draw') === 'yes';
	const raw = f.get('drawing');
	const drawing = raw ? cleanDrawing(raw) : null;
	if (raw && !drawing) errors.drawing = 'The drawing didn’t come through. Draw it again, or choose “I can’t draw a signature”.';
	else if (drawingRequired && !drawing && !noDraw) errors.drawing = 'Draw your signature, or choose “I can’t draw a signature” to sign with your typed name.';
	if (Object.keys(errors).length) return { ok: false, errors, values: { name } };
	return { ok: true, name, drawing };
}

export async function contractPdf(ctx: Pick<PageContext, 'db' | 'core' | 'zone' | 'terms'> & { program?: string }, c: Contract): Promise<PluginFileOut> {
	const snap = snapshotOf(c), zone = snap.zone ?? ctx.zone;
	const nameNow = snap.head?.name || (await ctx.core.letterheadNow?.())?.name || ctx.program || ctx.terms?.program || '';
	const from = firstParty(snap, nameNow);
	const party = from[0] || programOf(ctx);
	const { state, sigs } = await stateOfContract(ctx.db, c);
	const m = (x: number) => money(x, snap.currency);
	const cust = sigs.find((s) => s.role === 'customer'), staff = sigs.find((s) => s.role === 'staff');
	const png = (d: string | null | undefined) => (d ? new Uint8Array(Buffer.from(d.split(',')[1] ?? '', 'base64')) : null);
	const totals = [
		{ label: 'Subtotal', value: m(snap.subtotal) },
		...(snap.tax ? [{ label: taxLabelMp(rateMp(snap.taxMp, snap.taxBp)), value: m(snap.tax) }] : []),
		{ label: 'Total', value: m(snap.total), strong: true }, ...(snap.deposit ? [{ label: 'Deposit', value: m(snap.deposit) }] : [])
	];
	const sections: Array<{ heading?: string; text: string }> = [];
	const kept = keptLines(snap.lines);
	if (snap.terms) sections.push({ heading: `${snap.terms.title} (version ${snap.terms.version})`, text: snap.terms.body });
	// Not signed yet, the stamp and the empty lines say it.
	if (state === 'signed' || state === 'void') sections.push({
		heading: 'Signing',
		text: state === 'signed'
			? `Signed by both sides. Fingerprint: ${contractPrint(c, snap, sigs)}. The fingerprint changes if anything in the contract or either signature changes.`
			: 'This contract was voided.'
	});
	const out = await ctx.core.document({
		kind: 'contract',
		ref: c.id,
		title: 'Rental contract',
		number: c.number,
		stamp: state === 'signed'
			? { text: 'Signed', tone: 'ok' }
			: state === 'void'
				? { text: 'Void', tone: 'danger' }
				: state === 'declined' ? { text: 'Turned down', tone: 'danger' } : state === 'customer_signed' ? { text: 'Signed by customer', tone: 'info' } : { text: 'Not signed', tone: 'info' },
		parties: [
			{ label: 'Between', lines: from },
			{ label: 'And', lines: snap.to },
			// The dates and days as the invoice has them, a line each.
			...(kept && snap.pickup && snap.ret
				? [{
					label: snap.bookingId ? `For ${lw(snap.word ?? ctx.terms?.booking, 'booking')} #${snap.bookingId}` : 'For',
					lines: aboutLines({ ...snap.about, handed: '', from: snap.pickup, to: snap.ret }, zone, true)
				}]
				: [])
		],
		facts: [
			{ label: 'Made', value: paperDay(c.created_at, zone) },
			...(!kept && snap.pickup && snap.ret ? [{ label: 'Rental', value: `${paperDay(snap.pickup, zone)} to ${paperDay(snap.ret, zone)}` }] : []),
			...(snap.quoteNumber ? [{ label: 'Quote', value: snap.quoteNumber }] : []),
			{ label: 'Total', value: m(snap.total) }
		],
		table: kept
			? linesTable(kept, snap.currency, totals)
			: {
				columns: [{ label: 'Gear and charges', width: 5.6 }, { label: 'Qty', align: 'right', width: 0.8 }, { label: 'Amount', align: 'right', width: 1.6 }],
				rows: snap.lines.map((l) => [l.label, String(l.qty), m(l.amount)]), totals
			},
		sections,
		signatures: [
			{
				label: 'Customer', name: cust?.name ?? '', at: cust ? `Signed ${paperWhen(cust.at, zone)}` : undefined, png: png(cust?.drawing),
				note: cust?.staff_id ? 'Signed on paper' : cust && !cust.drawing ? 'Signed with the typed name' : undefined
			},
			{ label: `For ${party}`, name: staff?.name ?? '', at: staff ? `Countersigned ${paperWhen(staff.at, zone)}` : undefined, png: png(staff?.drawing) }
		],
		fill: { title: 'Rental contract', number: c.number },
		...(snap.head ? { keptHead: snap.head } : {})
	});
	if (!out.ok) return { filename: 'contract-not-made.txt', type: 'text/plain', body: out.message };
	return { filename: `${c.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`, type: 'application/pdf', body: out.pdf };
}

/** Staff: /p/pricing/contract?id=N, or ?quote=N / ?booking=N to make one. */
export async function contractPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id');
	const booking = lw(ctx.terms.booking, 'booking');
	if (!id) {
		const quoteId = intOf(ctx.url.searchParams, 'quote'), bookingId = intOf(ctx.url.searchParams, 'booking');
		const docs = (await ctx.core.use<Array<{ id: number; version: number; title: string }>>('terms', 'documents')) ?? [];
		const q = quoteId ? await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, quoteId) : undefined;
		const what = q ? `quote ${q.number}` : bookingId ? `${booking} #${bookingId}` : null;
		const billed = q ? (q.booking_id ? await mainInvoice(ctx.db, q.booking_id) : undefined) : bookingId ? await mainInvoice(ctx.db, bookingId) : undefined;
		if (!what) return { title: 'New contract', blocks: [notice('warn', 'Nothing chosen', `Make a contract from an accepted quote’s page, or from a ${booking}.`)] };
		return {
			title: `New contract for ${what}`,
			up: q ? { label: `Quote ${q.number}`, href: `/p/pricing/quote?id=${q.id}` } : { label: `${cap(booking)} #${bookingId}`, href: `/bookings/${bookingId}` },
			blocks: [
				{
					type: 'text',
					text: `The contract holds what ${what} is now: the parties, the gear, the dates and the totals${billed ? ` (as ${billed.number ? `invoice ${billed.number}` : 'its draft invoice'} has them)` : q ? '' : ` (the accepted quote’s, else the ${booking} priced by the rules)`}, and the terms you choose. It doesn’t change after this. The customer signs it on its link; you countersign it here.`
				},
				{
					type: 'form',
					action: 'make',
					submit: 'Make the contract',
					fields: [
						...(q ? [{ name: 'quote', label: 'Quote', type: 'hidden' as const, value: q.id }] : [{ name: 'booking', label: 'Booking', type: 'hidden' as const, value: bookingId! }]),
						{
							name: 'terms', label: 'Terms printed on it', type: 'select', value: docs[0] ? String(docs[0].id) : '0',
							options: [...docs.map((d) => ({ value: String(d.id), label: `${d.title} (version ${d.version})` })), { value: '0', label: 'No terms' }],
							hint: docs.length ? 'From the Terms plugin, at its newest version.' : 'Install the Terms plugin to print your terms on it.'
						}
					]
				}
			] as Block[]
		};
	}
	const c = await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE id = ?`, id);
	if (!c) return { title: 'Contract', blocks: [notice('warn', 'That contract isn’t here', 'It may have been made on another install.')] };
	const snap = snapshotOf(c), zone = snap.zone ?? ctx.zone;
	const nameNow = snap.head?.name || (await ctx.core.letterheadNow?.())?.name || ctx.program || ctx.terms?.program || '';
	const from = firstParty(snap, nameNow);
	const { state, sigs } = await stateOfContract(ctx.db, c);
	const m = (x: number) => money(x, snap.currency);
	const st = CONTRACT_STATUS[state];
	const blocks: Block[] = [
		{
			type: 'notice', tone: st.tone === 'danger' ? 'error' : st.tone, title: st.text,
			text: state === 'signed' ? `Fingerprint ${contractPrint(c, snap, sigs)}.` : state === 'declined' ? c.declined_why || undefined : undefined
		} as Block,
		...(await answersFor(ctx, 'contract', c.id)),
		{
			type: 'facts',
			items: [
				{ label: 'Between', value: from.join('\n') },
				{ label: 'Customer', value: snap.to.join('\n') },
				...(snap.pickup && snap.ret ? [{ label: 'Dates', value: aboutLines({ ...snap.about, handed: '', from: snap.pickup, to: snap.ret }, zone, true).join('\n') }] : []),
				...(snap.bookingId ? [{ label: cap(booking), value: `#${snap.bookingId}` }] : []),
				...(snap.quoteNumber ? [{ label: 'Quote', value: snap.quoteNumber }] : []),
				{ label: 'Terms', value: snap.terms ? `${snap.terms.title} (version ${snap.terms.version})` : 'None' },
				{ label: 'Total', value: m(snap.total) }
			]
		},
		gearTable(snap),
		{
			type: 'table', caption: 'Signatures', columns: ['Who', 'Name', 'When'],
			rows: sigs.map((s) => ({ cells: [s.role === 'customer' ? (s.staff_id ? 'Customer, on paper' : 'Customer') : 'Staff', s.name, when(s.at, zone)] })), empty: 'Not signed yet.'
		},
		{ type: 'links', items: [{ label: 'Download the contract (PDF)', href: `/p/pricing/files/contract.pdf?id=${c.id}` }] }
	];
	// A charge or a discount put on the invoice after it was made: the two papers must not disagree unseen. What came later
	// because of what was signed (late, repairs, gear that never came back) is no disagreement.
	const inv = state !== 'void' && snap.bookingId ? await mainInvoice(ctx.db, snap.bookingId) : undefined;
	const after = inv ? await ctx.db.get(`SELECT 1 AS x FROM p_pricing_lines WHERE invoice_id = ? AND proposed = 0 AND kind IN ('late', 'damage', 'loss') LIMIT 1`, inv.id) : null;
	if (inv && !after && inv.currency === snap.currency && inv.total_cents !== snap.total)
		blocks.splice(
			1, 0,
			notice(
				'warn', 'It says another total than the invoice',
				`This contract says ${m(snap.total)}; ${inv.number ? `invoice ${inv.number}` : 'the draft invoice'} is ${m(inv.total_cents)} now. ${ctx.staffRole === 'admin' ? 'To have both say the same, void this contract and make a new one.' : 'To have both say the same, an administrator voids this contract, and a new one is made.'}`
			)
		);
	if (state === 'issued') blocks.push({
		type: 'copy', label: 'The customer’s link to sign it', value: contractLink(ctx.core, c.token),
		hint: 'Anyone with this link can read and sign the contract: send it to the customer only.'
	});
	if (state === 'issued') blocks.push({
		type: 'fold', id: 'paper', title: 'They signed on paper', note: 'Write it down here', blocks: [{
			type: 'form', action: 'onPaper', submit: 'Write the signature down', fields: [
				{ name: 'id', label: 'Contract', type: 'hidden', value: c.id }, { name: 'name', label: 'Who signed', type: 'text', required: true, max: NAME_MAX },
				{ name: 'sure', label: 'I have the signed paper', type: 'checkbox', required: true }
			]
		}]
	});
	if (state === 'customer_signed')
		blocks.push({
			type: 'form',
			action: 'countersign',
			title: 'Countersign',
			submit: 'Countersign the contract',
			fields: [
				{ name: 'id', label: 'Contract', type: 'hidden', value: c.id },
				{ name: 'name', label: 'Your full name', type: 'text', required: true, hint: `Typed, it is your signature for ${from[0] || programOf(ctx)}.` },
				{ name: 'agree', label: `I countersign this contract for ${from[0] || programOf(ctx)}`, type: 'checkbox', required: true }
			]
		});
	if (state !== 'void' && ctx.staffRole === 'admin')
		blocks.push({
			type: 'fold', title: 'Void this contract', id: 'void', note: 'Administrators',
			blocks: [
				{ type: 'text', text: 'For a contract made wrong: it stays on record as void, and you can make a new one.' },
				{
					type: 'form', action: 'void', submit: 'Void it', tone: 'danger',
					fields: [{ name: 'id', label: 'Contract', type: 'hidden', value: c.id }, { name: 'sure', label: 'Yes, void this contract', type: 'checkbox', required: true }]
				}
			]
		});
	return {
		title: `Contract ${c.number}`, blocks,
		...(snap.bookingId ? { up: { label: `${cap(booking)} #${snap.bookingId}`, href: `/bookings/${snap.bookingId}` } } : { up: { label: 'Quotes', href: '/p/pricing/quotes' } })
	};
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const contractActions = {
	async make(ctx: PageContext & { form: FormData }) {
		const r = await makeContract(ctx, { quoteId: intOf(ctx.form, 'quote'), bookingId: intOf(ctx.form, 'booking') }, intOf(ctx.form, 'terms') ?? 0);
		return r.ok ? { redirect: `/p/pricing/contract?id=${r.id}` } : r;
	},
	async countersign(ctx: PageContext & { form: FormData }) {
		const c = await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
		if (!c) return { ok: false, message: 'That contract isn’t here.' };
		const s = readContractSignature(ctx.form, false);
		if (!s.ok) return { ok: false, message: 'Type your name and tick the box.', errors: { ...s.errors, ...(s.errors.agree ? { agree: 'Tick this to countersign.' } : {}) }, values: s.values };
		const r = await signContract(ctx, c, 'staff', s.name, s.drawing, ctx.staffId);
		return r.ok ? { ok: true, message: 'Countersigned. The contract is signed by both sides: download the signed PDF.' } : r;
	},
	async onPaper(ctx: PageContext & { form: FormData }) {
		const c = await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0), name = String(ctx.form.get('name') ?? '').trim().replace(/\s+/g, ' ');
		if (!c) return { ok: false, message: 'That contract isn’t here.' };
		if (!name || name.length > NAME_MAX) return { ok: false, message: 'Write the name of who signed.', errors: { name: 'Write the name of who signed.' } };
		if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box once you have the signed paper.', errors: { sure: 'Tick this once you have it.' }, values: { name } };
		const r = await signContract(ctx, c, 'customer', name, null, ctx.staffId);
		return r.ok ? { ok: true, message: 'Written down. Countersign it next.' } : r;
	},
	answered: (ctx: PageContext & { form: FormData }) => answered(ctx, 'contract'),
	async void(ctx: PageContext & { form: FormData }) {
		if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can void a contract.' };
		if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box to say you mean it.', errors: { sure: 'Tick this to void it.' } };
		const id = intOf(ctx.form, 'id') ?? 0;
		const r = await ctx.db.run(`UPDATE ${K} SET status = 'void', voided_at = ? WHERE id = ? AND status = 'issued'`, ctx.now.toISOString(), id);
		if (!r.changes) return { ok: false, message: 'It is void already.' };
		await ctx.core.audit('contract_voided', 'contract', id, {});
		return { ok: true, message: 'Voided. Make a new contract if one is still needed.' };
	}
};

/** The customer's page: what they sign, and the form (ContractSign.svelte draws it). */
/** The gear and charges of a contract, on the staff's page and the customer's. */
function gearTable(snap: Snapshot): Block {
	const m = (x: number) => money(x, snap.currency), kept = keptLines(snap.lines);
	const sums = [['Subtotal', m(snap.subtotal)], ...(snap.tax ? [['Tax', m(snap.tax)]] : []), ['Total', m(snap.total)], ...(snap.deposit ? [['Deposit', m(snap.deposit)]] : [])];
	return kept
		? { type: 'table', caption: 'Gear and charges', columns: LINE_COLUMNS, figures: LINE_FIGURES, rows: linesRows(kept, snap.currency), foot: sums }
		: { type: 'table', caption: 'Gear and charges', columns: ['What', 'Qty', 'Amount'], figures: [1, 2], rows: snap.lines.map((l) => ({ cells: [l.label, l.qty, m(l.amount)] })), foot: sums };
}

export async function publicContract(ctx: PublicContext) {
	const c = TOKEN.test(ctx.rest) ? await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE token = ?`, ctx.rest) : undefined;
	if (!c) return { missing: 'This contract link doesn’t work. Check the link in the email, or ask the people who sent it.' };
	const snap = snapshotOf(c), zone = snap.zone ?? ctx.zone;
	const nameNow = snap.head?.name || (await ctx.core.letterheadNow?.())?.name || ctx.program || ctx.terms?.program || '';
	const from = firstParty(snap, nameNow);
	const party = from[0] || programOf(ctx);
	const { state, sigs } = await stateOfContract(ctx.db, c);
	await sawPaper(ctx, 'contract', c.id);
	const m = (x: number) => money(x, snap.currency);
	const contact = String(ctx.settings.contact ?? '').trim();
	return {
		title: `Contract ${c.number}`,
		number: c.number,
		state,
		// Said to the customer, who is reading it.
		status: state === 'issued'
			? { ...CONTRACT_STATUS[state], text: 'Waiting for you to sign' }
			: state === 'declined' ? { ...CONTRACT_STATUS[state], text: 'You turned it down' } : CONTRACT_STATUS[state],
		instead: (state !== 'issued' ? [] : [
			...(await askBlocks(ctx, 'contract', c.id)),
			{
				type: 'fold', id: 'decline', title: 'Turn it down',
				blocks: [{ type: 'form', action: 'decline', submit: 'Turn the contract down', tone: 'quiet', fields: [{ name: 'why', label: 'Why', type: 'text', max: 500 }] }]
			}
		]) as Block[],
		from,
		to: snap.to,
		dates: snap.pickup && snap.ret ? aboutLines({ ...snap.about, handed: '', from: snap.pickup, to: snap.ret }, zone, true) : [],
		quote: snap.quoteNumber,
		gear: gearTable(snap),
		totals: [
			{ label: 'Subtotal', value: m(snap.subtotal) }, ...(snap.tax ? [{ label: 'Tax', value: m(snap.tax) }] : []),
			{ label: 'Total', value: m(snap.total) }, ...(snap.deposit ? [{ label: 'Deposit', value: m(snap.deposit) }] : [])
		],
		terms: snap.terms ? { title: `${snap.terms.title} (version ${snap.terms.version})`, paragraphs: snap.terms.body.split(/\n{2,}/).map((p) => p.replace(/^##\s+/, '').trim()).filter(Boolean) } : null,
		signed: sigs.map((s) => ({ who: s.role === 'customer' ? 'You' : `For ${party}`, name: s.name, at: when(s.at, zone) })),
		canSign: state === 'issued',
		fingerprint: state === 'signed' ? contractPrint(c, snap, sigs) : null,
		pdf: `/pub/pricing/files/contract/${c.token}`,
		contact: contact ? `Questions? Ask ${contact}.` : `Questions? Ask the ${ctx.program} staff who sent it.`
	};
}
/** What the contract's page draws. */
export type ContractPage = PageData<typeof publicContract>;

const theirs = async (ctx: PublicContext) => (TOKEN.test(ctx.rest)
	? await ctx.db.get<{ id: number; number: string; who: string }>(
		`SELECT c.id, c.number, w.name AS who FROM ${K} c JOIN borrowers w ON w.id = c.borrower_id WHERE c.token = ? AND c.status = 'issued'`,
		ctx.rest
	) : undefined);
export const publicContractActions = {
	async askChange(ctx: PublicContext & { form: FormData }) {
		const c = await theirs(ctx);
		return c ? askChange(ctx, 'contract', c) : { ok: false, message: 'This contract can’t be changed now.' };
	},
	async decline(ctx: PublicContext & { form: FormData }) {
		const c = await theirs(ctx);
		return c ? declineContract(ctx, c) : { ok: false, message: 'This contract link doesn’t work.' };
	},
	async sign(ctx: PublicContext & { form: FormData }) {
		const c = TOKEN.test(ctx.rest) ? await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE token = ?`, ctx.rest) : undefined;
		if (!c) return { ok: false, message: 'This contract link doesn’t work.' };
		const s = readContractSignature(ctx.form, true);
		if (!s.ok) return { ok: false, message: 'Check the fields marked below.', errors: s.errors, values: s.values };
		const r = await signContract({ db: ctx.db, core: ctx.core, now: ctx.now }, c, 'customer', s.name, s.drawing, null);
		return r.ok ? { ok: true, message: 'Signed. Thank you: we will countersign it and you can download the signed contract from this page.' } : { ok: false, message: r.message };
	}
};

export async function contractPublicFile(ctx: PublicContext) {
	const c = TOKEN.test(ctx.rest) ? await ctx.db.get<Contract>(`SELECT * FROM ${K} WHERE token = ?`, ctx.rest) : undefined;
	if (!c) return { missing: 'This contract link doesn’t work.' };
	return contractPdf(ctx, c);
}

