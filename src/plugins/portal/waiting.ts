// "Waiting for gear", a page of the account: with the Waitlist plugin, a signed-in customer sees what they wait for, stops
// waiting, and (when the Waitlist's setting is on) joins by themselves. The Waitlist plugin keeps the entries and has the
// rules; here is only whose they are. Opened from the shop's cart with the gear and the dates filled in, which a cookie
// remembers through signing in.
import type { PublicContext } from '../../lib/plugin-api.ts';
import { intOf, kept, parseWall, span, str, toDay, toWall, when } from '../kit.ts';

/** Times somebody may try to join in an hour, refused ones too: each is a real look at what is free. */
export const JOINS_AN_HOUR = 10;
const ASKED = 'waiting';
type Ctx = Pick<PublicContext, 'core' | 'now' | 'zone' | 'url' | 'cookies'>;
interface Entry { id: number; key: string; gear: string; qty: number; from: string; to: string; state: 'open' | 'free_now'; turnEnds: string | null; joined: string }

const forPerson = (ctx: Pick<PublicContext, 'core'>, borrowerId: number) => ctx.core.use<{ join: boolean; emails: boolean; entries: Entry[] }>('waitlist', 'forPerson', { borrowerId });
/** The gear somebody may choose. With a shop, what is on it: its other gear isn't for customers to see. */
async function gearFor(ctx: Pick<PublicContext, 'core'>): Promise<Array<{ key: string; name: string }>> {
	const all = (await ctx.core.use<{ gear: Array<{ key: string; name: string; of?: string }> }>('waitlist', 'selfJoin'))?.gear ?? [];
	const shop = await ctx.core.use<string[]>('storefront', 'targets');
	return (shop?.length ? all.filter((g) => shop.includes(g.of ?? g.key)) : all).map(({ key, name }) => ({ key, name }));
}

/** Whether the account has the page: they may join, or they already wait for something. */
export async function hasWaiting(ctx: Pick<PublicContext, 'core'>, borrowerId: number): Promise<boolean> {
	const w = await forPerson(ctx, borrowerId);
	return !!w && (w.join || w.entries.length > 0);
}

/** What the page shows. */
export async function waitingPage(ctx: Ctx, borrowerId: number) {
	const w = (await forPerson(ctx, borrowerId)) ?? { join: false, emails: false, entries: [] };
	const q = ctx.url.searchParams, gear = w.join ? await gearFor(ctx) : [];
	const wall = (n: string) => { const d = parseWall(q.get(n) ?? '', ctx.zone); return d ? toWall(d, ctx.zone) : ''; };
	const qty = intOf(q, 'qty'), asked = q.get('gear') ?? '';
	return {
		emails: w.emails,
		entries: w.entries.map((e) => ({
			id: e.id, gear: `${e.qty} × ${e.gear}`, dates: span(e.from, e.to, ctx.zone), free: e.state === 'free_now',
			says: e.state !== 'free_now'
				? `You joined ${when(e.joined, ctx.zone)}. ${w.emails ? 'We email you when it is free.' : 'Look here to see when it is free.'}`
				: `It is free for your dates now, and not booked yet. Get in touch with us ${e.turnEnds ? `by ${when(e.turnEnds, ctx.zone)}` : 'soon'} to book it.`
		})),
		join: w.join && gear.length
			? {
				gear, today: `${toDay(ctx.now, ctx.zone)}T00:00`,
				values: { gear: gear.some((g) => g.key === asked) ? asked : '', qty: String(qty && qty >= 1 && qty <= 99 ? qty : 1), from: wall('from'), to: wall('to') }
			}
			: null
	};
}

/** Somebody signed in joins. Whether they have tried too often was checked by the caller. */
export async function joinWaiting(ctx: Ctx & { form: FormData }, borrowerId: number) {
	const values = kept(ctx.form, ['gear', 'qty', 'from', 'to']), key = str(ctx.form, 'gear', 12), qty = intOf(ctx.form, 'qty');
	const iso = (n: string) => parseWall(str(ctx.form, n, 20), ctx.zone)?.toISOString() ?? null;
	const no = (message: string, field?: string) => ({ ok: false, message, ...(field ? { errors: { [field]: message } } : {}), values });
	if (!(await gearFor(ctx)).some((g) => g.key === key)) return no('Choose what you want to wait for.', 'gear');
	if (!qty || qty > 99) return no('How many: from 1 to 99.', 'qty');
	const r = await ctx.core.use<{ ok: boolean; message: string; field?: string }>('waitlist', 'join', { borrowerId, key, qty, from: iso('from'), to: iso('to') });
	if (!r) return no('You can’t join the waitlist here right now. Please get in touch with us.');
	return r.ok ? { ok: true, message: r.message } : no(r.message, r.field);
}
/** Somebody signed in stops waiting for something of theirs. */
export async function leaveWaiting(ctx: Pick<PublicContext, 'core'> & { form: FormData }, borrowerId: number) {
	const r = await ctx.core.use<{ ok: boolean }>('waitlist', 'leave', { borrowerId, id: intOf(ctx.form, 'entry') });
	return r?.ok ? { ok: true, message: 'You are no longer waiting for that.' } : { ok: false, message: 'You aren’t waiting for that any more.' };
}

/** The page's address with gear and dates filled in: what the shop's cart links to. Null while nobody may join. */
export async function waitAddress(ctx: Pick<PublicContext, 'core'>, a: { key: string; qty: number; from: string; to: string }): Promise<string | null> {
	return (await gearFor(ctx)).some((g) => g.key === a.key) ? `/account/waiting?${new URLSearchParams({ gear: a.key, qty: String(a.qty), from: a.from, to: a.to })}` : null;
}

// What was filled in, kept while they sign in: `m12_2_202612100900_202612121700`, nothing about the person.
const digits = (wall: string) => wall.replace(/\D/g, '').slice(0, 12);
const walled = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(8, 10)}:${d.slice(10, 12)}`;
/** Before the sign-in page: remember what they came to wait for. */
export function rememberAsked(ctx: Pick<PublicContext, 'cookies' | 'url'>): void {
	const q = ctx.url.searchParams, v = `${q.get('gear') ?? ''}_${q.get('qty') ?? '1'}_${digits(q.get('from') ?? '')}_${digits(q.get('to') ?? '')}`;
	if (/^[mok]\d{1,9}_\d{1,2}_\d{12}_\d{12}$/.test(v)) ctx.cookies?.set(ASKED, v, 1);
}
/** After signing in: where they were going, once. Null when they weren't. */
export function takeAsked(ctx: Pick<PublicContext, 'cookies'>): string | null {
	const x = /^([mok]\d{1,9})_(\d{1,2})_(\d{12})_(\d{12})$/.exec(ctx.cookies?.get(ASKED) ?? '');
	if (!x) return null;
	ctx.cookies?.delete(ASKED);
	return `/account/waiting?${new URLSearchParams({ gear: x[1], qty: x[2], from: walled(x[3]), to: walled(x[4]) })}`;
}
