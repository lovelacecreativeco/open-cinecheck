// A customer's company is one thing. At a place whose people are customers, the Company box on a person's page (the
// core's group) is the CRM's company: picking or typing one makes them its contact, so its price list, billing and
// certificate apply at once, and changing it in the CRM changes the box. Anywhere else (a class, a team) the group is
// left alone. Someone who came with a company typed in before (an import, a web order) is not linked by itself: being
// at a company means its prices and, on the customer portal, its records, so staff say yes on /p/crm/link.
import type { Block, HookContext, PageContext } from '../../lib/plugin-api.ts';
import { cap, lw, notice } from '../kit.ts';
import { companyOf } from './records.ts';
import { saveCompany, saveContact } from './records.ts';

const CO = 'p_crm_companies';
const CT = 'p_crm_contacts';
type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'terms'>;

/** The core's group box is a company here: the people are called customers (src/lib/terms.ts, groupLabel). */
export const groupsAreCompanies = (ctx: Pick<HookContext, 'terms'>) => /^customer/i.test(ctx.terms?.borrower ?? '');

/** The Company box on a person's form (the `groupField` hook). */
export async function groupField(ctx: HookContext) {
	if (!groupsAreCompanies(ctx)) return null;
	const names = (await ctx.db.all<{ name: string }>(`SELECT name FROM ${CO} ORDER BY lower(name), id LIMIT 2000`)).map((c) => c.name).filter((n) => n.length <= 80);
	const portal = await ctx.db.get(`SELECT 1 AS x FROM plugin_state WHERE id = 'portal' AND enabled = 1`);
	return {
		label: 'Company', names,
		hint: `Optional. Pick one from the CRM, or type a new one to add it there. Its price list and billing go on their ${lw(ctx.terms?.bookings, 'bookings')}.${portal ? ' On the customer portal they see the company’s records too.' : ''}`
	};
}

/** A name without its accents, spaces and punctuation: "Harbor-Films" and "Harbor Films" are one company. */
const plain = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');
/** The company of this name in any case, else the only one that differs just in accents, spaces or punctuation. */
export async function companyNamed(db: HookContext['db'], name: string): Promise<{ id: number; name: string } | null> {
	const same = await db.get<{ id: number; name: string }>(`SELECT id, name FROM ${CO} WHERE lower(name) = lower(?) ORDER BY id LIMIT 1`, name);
	if (same) return same;
	const key = plain(name);
	const near = key ? (await db.all<{ id: number; name: string }>(`SELECT id, name FROM ${CO} ORDER BY id`)).filter((c) => plain(c.name) === key) : [];
	return near.length === 1 ? near[0] : null;
}

/** Make a person a contact at the company of this name (added when new), or at none with ''. */
export async function putAt(ctx: Ctx, borrowerId: number, name: string): Promise<boolean> {
	const who = await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, borrowerId);
	if (!who) return false;
	const had = await ctx.db.get<{
		id: number; name: string; role: string; phone: string; email: string; notes: string; company_id: number | null
	}>(`SELECT id, name, role, phone, email, notes, company_id FROM ${CT} WHERE borrower_id = ?`, borrowerId);
	let to: number | null = null;
	const want = name.replace(/\s+/g, ' ').trim();
	if (want) {
		to = Number((await companyNamed(ctx.db, want))?.id ?? 0) || null;
		if (!to) {
			const made = await saveCompany(ctx, null, { name: want, address: '', tax_id: '', phone: '', email: '', website: '', notes: '' });
			if (!made.ok) return false;
			to = made.id;
		}
	}
	if (had ? Number(had.company_id ?? 0) === Number(to ?? 0) : !to) return true;
	// Only the name is copied: their email and phone stay in one place, the person's own page.
	const c = had ?? { id: null, name: who.name, role: '', phone: '', email: '', notes: '' };
	return (await saveContact(ctx, c.id, { name: c.name, role: c.role, phone: c.phone, email: c.email, notes: c.notes, company_id: to, borrower_id: borrowerId }, ctx.terms)).ok;
}

/** Staff changed the Company of these people (the `afterGroup` hook). */
export async function afterGroup(ctx: HookContext, e: { borrowerIds: number[]; group: string }) {
	if (!groupsAreCompanies(ctx)) return;
	for (const id of e.borrowerIds) await putAt(ctx, id, e.group);
	// Typed in another case, the box shows the company's own name.
	await sayCompany(ctx, e.borrowerIds);
}

/** After a change in the CRM: the box on these people's pages says their company now. */
export async function sayCompany(ctx: Ctx, borrowerIds: number[]) {
	if (!groupsAreCompanies(ctx)) return;
	for (const id of borrowerIds) await ctx.core.updateBorrower(id, { group: (await companyOf(ctx.db, id)) ?? '' });
}
export const peopleAt = async (db: HookContext['db'], companyId: number) =>
	(await db.all<{ b: number }>(`SELECT borrower_id AS b FROM ${CT} WHERE company_id = ? AND borrower_id IS NOT NULL`, companyId)).map((r) => Number(r.b));

/** People with a company typed in who are at none in the CRM, or at another one (their box was changed while the CRM
 *  was off). */
export async function unlinked(ctx: Pick<HookContext, 'db' | 'terms'>, borrowerId?: number) {
	if (!groupsAreCompanies(ctx)) return [];
	return ctx.db.all<{ id: number; name: string; company: string; known: number }>(
		`SELECT b.id, b.name, b.group_name AS company, (SELECT count(*) FROM ${CO} co WHERE lower(co.name) = lower(b.group_name)) AS known
		 FROM borrowers b LEFT JOIN ${CT} c ON c.borrower_id = b.id LEFT JOIN ${CO} at ON at.id = c.company_id
		 WHERE b.forgotten_at IS NULL AND b.group_name <> '' AND (at.id IS NULL OR lower(at.name) <> lower(b.group_name)) ${borrowerId ? 'AND b.id = ?' : ''}
		 ORDER BY lower(b.group_name), lower(b.name), b.id LIMIT 300`,
		...(borrowerId ? [borrowerId] : [])
	);
}

/** On the page of somebody whose company the CRM didn't have until today, and nobody else is at: a slip in the name
 *  ("Harbr Films") shows at once, before it gets its own prices and bills. */
export async function newCompanyNotice(ctx: Pick<HookContext, 'db' | 'now' | 'terms'>, borrowerId: number) {
	if (!groupsAreCompanies(ctx)) return null;
	const co = await ctx.db.get<{ id: number; name: string }>(
		`SELECT co.id, co.name FROM ${CT} c JOIN ${CO} co ON co.id = c.company_id WHERE c.borrower_id = ? AND co.created_at >= ? AND NOT EXISTS (SELECT 1 FROM ${CT} o WHERE o.company_id = co.id AND o.id <> c.id)`,
		borrowerId, new Date(ctx.now.getTime() - 86_400_000).toISOString()
	);
	return co
		? {
			tone: 'info' as const, title: `New company in the CRM: ${co.name}`,
			text: 'It was added today and nobody else is at it. If the name has a slip, pick the right company under Company on this page.',
			action: { label: 'Open the company', href: `/p/crm/company?id=${co.id}` }
		}
		: null;
}

/** People to one page of ticks: the ones left come up after these are linked. */
const AT_ONCE = 50;

export async function linkPage(ctx: PageContext) {
	const one = Number(ctx.url.searchParams.get('borrower') ?? 0);
	const waiting = await unlinked(ctx);
	// The person someone came from is on the page wherever they stand in the list.
	const at = waiting.findIndex((p) => Number(p.id) === one);
	const people = at < AT_ONCE ? waiting.slice(0, AT_ONCE) : [waiting[at], ...waiting.slice(0, AT_ONCE - 1)];
	const left = waiting.length - people.length;
	for (const p of people) if (!Number(p.known) && (await companyNamed(ctx.db, p.company))) p.known = 1;
	const word = lw(ctx.terms.borrowers, 'borrowers');
	const blocks: Block[] = [
		...(ctx.url.searchParams.get('saved') ? [notice('ok', 'Linked', 'Their company’s price list and billing apply from now on.')] : []),
		...(left > 0 ? [{ type: 'text' as const, text: `The first ${people.length} of ${waiting.length === 300 ? '300 or more' : waiting.length}. The next ones come up once these are linked.` }] : []),
		people.length
			? {
				type: 'form', action: 'link', submit: 'Link the ticked people',
				fields: people.map((p) => ({ name: `b_${p.id}`, label: `${p.name}: ${p.company}${Number(p.known) ? '' : ' (new company)'}`, type: 'checkbox' as const, value: !one || one === Number(p.id) }))
			}
			: { type: 'text', text: `Nobody is waiting: everyone with a company typed in is linked to it.` },
		{ type: 'links', style: 'plain', items: [{ label: 'Back to the CRM', href: '/p/crm' }] }
	];
	return {
		title: `Link ${word} to their companies`,
		intro: `${cap(ctx.terms.borrowers, 'Borrowers')} who came with a company typed in, from an import or a web order. Linked, they get its price list and are billed to it, and on the customer portal they see its records. A new company is added to the CRM. Leave out anyone you don’t know.`,
		blocks
	};
}
export async function linkAction(ctx: PageContext & { form: FormData }) {
	const chosen = (await unlinked(ctx)).filter((p) => ['yes', 'on'].includes(String(ctx.form.get(`b_${p.id}`))));
	if (!chosen.length) return { ok: false, message: 'Tick at least one person.' };
	for (const p of chosen) await putAt(ctx, Number(p.id), p.company);
	await sayCompany(ctx, chosen.map((p) => Number(p.id)));
	return { redirect: '/p/crm/link?saved=1' };
}
