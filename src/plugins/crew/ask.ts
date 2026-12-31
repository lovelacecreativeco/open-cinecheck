// The page behind a link: somebody without a sign-in is asked for a job and says yes or no. Opening it says nothing by
// itself, since mail programs open links to check them. Only a press answers.
import type { Block, BlocksPage, HookContext, PublicContext, PublicPage } from '../../lib/plugin-api.ts';
import { formatMoney } from '../../lib/money.ts';
import { notice, span, str } from '../kit.ts';
import { crewOf } from './costs.ts';
import { PER, type Ask } from './store.ts';
import { answer, askByToken, askState, type Ctx } from './work.ts';

const GONE = 'This link doesn’t work. Check it in the email, or get in touch with us.';
/** What somebody is offered, as they read it; '' when nothing was written. */
export const offered = (a: Pick<Ask, 'pay_cents' | 'pay_per'>, currency: string) => (a.pay_cents === null ? '' : `${formatMoney(a.pay_cents, currency)} ${PER[a.pay_per ?? 'day']}`);
const SAID = {
	on: ['ok', 'You are on it', 'Thank you. Can’t you come after all? Say so as early as you can.'], taken: ['info', 'Somebody else has this one', 'Thank you for answering.'],
	said_no: ['info', 'You said no', 'Has that changed? Get in touch with us.'], stopped: ['info', 'This isn’t open any more', 'We may have sent you a newer link. If not, get in touch with us.'],
	off: ['info', 'This job is off', 'It isn’t needed any more. Thank you for keeping the time free.'], over: ['info', 'This is over', 'There is nothing to answer any more.'],
	moved: ['warn', 'The times have changed', 'You said yes to the times below, and they are different now. We get in touch with you about it.']
} as const;

async function load(ctx: PublicContext): Promise<(BlocksPage & { staffBack: { label: string; href: string } }) | { missing: string }> {
	const r = await askByToken(ctx, ctx.rest);
	if (!r) return { missing: GONE };
	const { a, p } = r, st = askState(a, p, ctx.now), said = st === 'open' ? null : SAID[st], pay = offered(a, (await ctx.core.currency?.()) ?? 'USD');
	const live = st === 'open' || st === 'on' || st === 'moved';
	const words = { name: 'words', label: 'Anything we should know', type: 'text' as const, max: 300 };
	const blocks: Block[] = [
		...(said ? [notice(said[0], said[1], said[2])] : []),
		{ type: 'facts', items: [
			{ label: 'What', value: p.role }, { label: 'When', value: span(a.start_at, a.end_at, ctx.zone) }, ...(live && p.at_where ? [{ label: 'Where', value: p.at_where }] : []),
			...(pay ? [{ label: 'Pay', value: pay }] : []), ...(live && p.note ? [{ label: 'Good to know', value: p.note }] : [])
		] },
		...(st === 'open' ? [
			{ type: 'form', id: 'yes', action: 'yes', submit: 'Yes, I can do it', fields: [], inline: true } as Block,
			{ type: 'form', id: 'no', action: 'no', submit: 'No, I can’t', tone: 'quiet', fields: [words] } as Block
		] : []),
		...((st === 'on' || st === 'moved') && new Date(p.start_at) > ctx.now
			? [{ type: 'fold', id: 'cant', title: 'I can’t come after all', blocks: [{ type: 'form', id: 'out', action: 'out', submit: 'Tell them I can’t come', tone: 'danger', fields: [words] }] } as Block]
			: [])
	];
	return {
		title: st === 'open' ? `Can you do this job, ${a.person.split(' ')[0]}?` : p.role, staffBack: { label: 'The crew of the booking', href: crewOf(p.booking_id) },
		...(st === 'open' ? { intro: p.asked > 1 ? 'We asked more than one person. Whoever says yes first has it.' : 'One press is enough.' } : {}), blocks
	};
}
const press = (say: 'yes' | 'no' | 'out') => async (ctx: PublicContext & { form: FormData }) => {
	const r = await askByToken(ctx, ctx.rest);
	if (!r) return { ok: false, message: GONE };
	const by: Ctx = { db: ctx.db, core: ctx.core as HookContext['core'], now: ctx.now, zone: ctx.zone, settings: ctx.settings, terms: ctx.terms, staffId: null };
	return { ...(await answer(by, r.a.id, say, str(ctx.form, 'words', 300))) };
};
export const askPage: PublicPage = { load, actions: { yes: press('yes'), no: press('no'), out: press('out') } };
