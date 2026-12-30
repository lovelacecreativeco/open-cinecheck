// What a customer does with a paper's link besides paying, accepting and signing: they open it, ask for a change, or turn a
// contract down. Staff see it on the quote, invoice or contract, and a workflow can start from it.
import type { Block, FieldBlock, HookContext, PageContext, PublicContext } from '../../lib/plugin-api.ts';
import { intOf, notice, refuse, str, when } from '../kit.ts';

const SEEN = 'p_pricing_seen', ASKS = 'p_pricing_asks';
export type Paper = 'quote' | 'invoice' | 'contract';
export const ANSWERS_SQL = `CREATE TABLE ${SEEN} (kind TEXT NOT NULL, doc_id INTEGER NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, times INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (kind, doc_id));
CREATE TABLE ${ASKS} (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, doc_id INTEGER NOT NULL, words TEXT NOT NULL, at TEXT NOT NULL, done_at TEXT, done_by INTEGER);
CREATE INDEX ${ASKS}_doc ON ${ASKS}(kind, doc_id);
ALTER TABLE p_pricing_contracts ADD COLUMN declined_at TEXT;
ALTER TABLE p_pricing_contracts ADD COLUMN declined_why TEXT`;
/** At most this many asks wait on one paper: the form is open to whoever has the link. */
const WAITING_MOST = 5;
type Ctx = Pick<HookContext, 'db' | 'core' | 'now'>;

/** The customer's copy was opened. Staff looking at it don't count; the first time is an event. */
export async function sawPaper(ctx: PublicContext, kind: Paper, id: number): Promise<void> {
	if (ctx.staff) return;
	const now = ctx.now.toISOString();
	const first = await ctx.db.run(`INSERT INTO ${SEEN} (kind, doc_id, first_at, last_at) VALUES (?, ?, ?, ?) ON CONFLICT (kind, doc_id) DO NOTHING`, kind, id, now, now);
	if (first.changes) await ctx.core.audit(`${kind}_seen`, kind, id, {});
	else await ctx.db.run(`UPDATE ${SEEN} SET last_at = ?, times = times + 1 WHERE kind = ? AND doc_id = ?`, now, kind, id);
}
const waiting = (ctx: Pick<Ctx, 'db'>, kind: Paper, id: number) =>
	ctx.db.all<{ id: number; words: string; at: string }>(`SELECT id, words, at FROM ${ASKS} WHERE kind = ? AND doc_id = ? AND done_at IS NULL ORDER BY id`, kind, id);

/** The form a customer asks for a change with, folded under the paper; what they asked already is said back to them. */
export async function askBlocks(ctx: PublicContext, kind: Paper, id: number): Promise<Block[]> {
	const asked = await waiting(ctx, kind, id);
	return [
		...asked.slice(-1).map((a) => notice('info', 'You asked for a change', `“${a.words}” We’ll be in touch.`)),
		{
			type: 'fold', id: 'change', title: asked.length ? 'Ask for something else' : 'Ask for a change', blocks: [{
				type: 'form', action: 'askChange', submit: 'Send it', fields: [{
					name: 'words', label: 'What should be different?', type: 'textarea', required: true, max: 1000,
					hint: `This ${kind} stays as it is until you hear from us.`
				}]
			}]
		}
	];
}
/** Takes an ask down, tells the staff under the bell and, if that is on, by email. */
export async function askChange(ctx: PublicContext & { form: FormData }, kind: Paper, doc: { id: number; number: string | null; who: string }): Promise<Record<string, unknown>> {
	const words = str(ctx.form, 'words', 1000);
	if (!words) return refuse('Say what should be different.', 'words');
	const before = await waiting(ctx, kind, doc.id);
	if (before.some((a) => a.words === words)) return { ok: true, message: 'We have that already, and will be in touch.' };
	if (before.length >= WAITING_MOST) return refuse(`This was not sent: we have ${WAITING_MOST} messages from you about it already and will be in touch. To add something now, please call or email us.`, 'words', { words });
	const ask = Number((await ctx.db.run(`INSERT INTO ${ASKS} (kind, doc_id, words, at) VALUES (?, ?, ?, ?)`, kind, doc.id, words, ctx.now.toISOString())).lastInsertRowid);
	await ctx.core.audit(`${kind}_change_asked`, kind, doc.id, {});
	await tell(ctx, kind, doc, 'asks for a change', words, `ask:${ask}`);
	return { ok: true, message: 'Sent. We’ll be in touch.' };
}
async function tell(ctx: PublicContext, kind: Paper, doc: { id: number; number: string | null; who: string }, what: string, words: string, once: string) {
	const href = `/p/pricing/${kind}?id=${doc.id}`, title = `${doc.who} ${what}: ${kind} ${doc.number ?? `#${doc.id}`}`;
	await ctx.core.notify?.({ role: 'admin', title: title.slice(0, 140), href, kind: 'pricing.customer_answer' });
	const admins = await ctx.db.all<{ email: string }>(`SELECT email FROM staff WHERE role = 'admin' AND removed_at IS NULL`);
	await ctx.core.autoEmail('pricing.customer_answer', {
		to: admins.map((a) => a.email), once, kind: 'pricing_customer_answer', about: { entity: kind, id: doc.id },
		values: { customer: doc.who, what, paper: `${kind} ${doc.number ?? `#${doc.id}`}`, words, link: ctx.core.origin() ? `${ctx.core.origin()}/admin${href}` : '' }
	});
}
/** The customer turns a contract down, with why if they say. It can't be signed after that. */
export async function declineContract(ctx: PublicContext & { form: FormData }, c: { id: number; number: string; who: string }): Promise<Record<string, unknown>> {
	const why = str(ctx.form, 'why', 500);
	const r = await ctx.db.run(
		`UPDATE p_pricing_contracts SET declined_at = ?, declined_why = ? WHERE id = ? AND status = 'issued' AND declined_at IS NULL AND NOT EXISTS (SELECT 1 FROM p_pricing_contract_signatures s WHERE s.contract_id = p_pricing_contracts.id)`,
		ctx.now.toISOString(), why, c.id
	);
	if (!r.changes) return { ok: false, message: 'It can’t be turned down now. Ask the people who sent it.' };
	await ctx.core.audit('contract_declined', 'contract', c.id, {});
	await tell(ctx, 'contract', c, 'turned down', why || 'No reason given.', `declined:${c.id}`);
	return { ok: true, message: 'You turned it down. Thank you for letting us know.' };
}

/** For staff, on the paper's page: when it was first opened, and what the customer asked for. */
export async function answersFor(ctx: PageContext, kind: Paper, id: number): Promise<Block[]> {
	const seen = await ctx.db.get<{ first_at: string; last_at: string; times: number }>(`SELECT first_at, last_at, times FROM ${SEEN} WHERE kind = ? AND doc_id = ?`, kind, id);
	const n = Number(seen?.times ?? 0), hidden = (name: string, value: number): FieldBlock => ({ name, label: '', type: 'hidden', value });
	return [
		...(await waiting(ctx, kind, id)).flatMap((a): Block[] => [
			notice('warn', `Asked for a change, ${when(a.at, ctx.zone)}`, a.words),
			{ type: 'form', id: `answered-${a.id}`, action: 'answered', submit: 'Done with it', tone: 'quiet', inline: true, fields: [hidden('id', id), hidden('ask', Number(a.id))] }
		]),
		...(seen
			? [{
				type: 'text' as const, muted: true,
				text: `The customer’s link was first opened ${when(seen.first_at, ctx.zone)}${n > 1 ? `, and ${n} times in all, last ${when(seen.last_at, ctx.zone)}` : ''}.`
			}]
			: [])
	];
}
/** Staff have dealt with an ask (the page's button), or with all of a paper's (a program that names none). */
export async function answered(ctx: PageContext & { form: FormData }, kind: Paper): Promise<{ ok: boolean; message: string }> {
	const id = intOf(ctx.form, 'id') ?? 0, ask = intOf(ctx.form, 'ask');
	const r = await ctx.db.run(
		`UPDATE ${ASKS} SET done_at = ?, done_by = ? WHERE kind = ? AND doc_id = ? AND done_at IS NULL${ask ? ' AND id = ?' : ''}`,
		ctx.now.toISOString(), ctx.staffId, kind, id, ...(ask ? [ask] : [])
	);
	if (!r.changes) return { ok: false, message: 'Nothing is waiting there.' };
	await ctx.core.audit(`${kind}_change_answered`, kind, id, {});
	return { ok: true, message: 'Marked as dealt with.' };
}
/** Says that a draft changed whenever one of these buttons worked. */
export function noting<C extends { form: FormData; core: HookContext['core'] }>(
	kind: Paper, names: string[], actions: Record<string, (ctx: C) => Promise<Record<string, unknown>> | Record<string, unknown>>
) {
	return { ...actions, ...Object.fromEntries(names.map((n) => [n, async (ctx: C) => {
		const r = await actions[n](ctx), id = intOf(ctx.form, 'id');
		if (r.ok === true && id) await ctx.core.audit(`${kind}_changed`, kind, id, {});
		return r;
	}])) };
}
/** The columns of a paper's API record that say what the customer did (`t` is the paper). */
export const answerFields = (kind: Paper) => ({
	seen: `(SELECT s.first_at FROM ${SEEN} s WHERE s.kind = '${kind}' AND s.doc_id = t.id)`,
	asked: `(SELECT a.words FROM ${ASKS} a WHERE a.kind = '${kind}' AND a.doc_id = t.id AND a.done_at IS NULL ORDER BY a.id DESC LIMIT 1)`
});
