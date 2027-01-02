// The pages of Crew on jobs: the plan, a booking's crew, one place, the crew list, one person, your own jobs, and what it
// all costs. Every form sends what the API sends, and work.ts decides.
import type { Posted as Act } from '../../lib/types/plugin-context.ts';
import type { Block, Cell, FieldBlock, PageContext, PluginPage, RowAction } from '../../lib/plugin-api.ts';
import { formatMoney, moneyInputText, parseMoney } from '../../lib/money.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { bookingRef, dayAt, formWords as words, inSiteWords, intOf, lw, namedBy, notice, parseWall, refuse, span, str, toWall, when } from '../kit.ts';
import { offered } from './ask.ts';
import { busyThen, meets, onThen } from './busy.ts';
import { charges, costOf, crewOf } from './costs.ts';
import { planLoad } from './plan.ts';
import {
	asksWhere, awayIn, countOf, doesIt, HOME, isLive, KINDS, ofStaff, PEOPLE, people, PER, personOf, PERS, PLACE, placeOf, placesOn, placesWhere, SEE_COST, STATE, stateOf,
	type Ask, type Kind, type Per, type Person, type Place
} from './store.ts';
import {
	addAway, addPerson, addPlaces, addStaff, answer, ask, askLink, askState, backOut, bookingMoved, changePerson, changePlace, dropAway, first, moveAlong, putOn, removePerson, removePlace, saveMoney, savePay, stopAsk,
	takeOff, toCome, type Done, type Money, type PersonInput, type PlaceInput
} from './work.ts';

const back = { label: 'Crew', href: HOME }, list = { label: 'Crew list', href: `${HOME}/people` };
const placePage = (id: number) => `${HOME}/place?id=${id}`, personPage = (id: number) => `${HOME}/person?id=${id}`, costPage = (booking: number) => `${HOME}/costs?id=${booking}`;
const planner = (ctx: PageContext) => ctx.staffRole === 'admin';
const seesCost = (ctx: PageContext) => ctx.can?.(SEE_COST) ?? ctx.staffRole === 'admin';
const currencyOf = async (core: PageContext['core']) => (await core.currency?.()) ?? null;
/** A page's answer: its words, or what to put right with what was typed. `made` is the new record, for the API. */
const said = (r: Done<object>, f: FormData, more: Record<string, unknown> = {}) => (r.ok ? { ok: true, message: r.message, ...more } : refuse(r.message, r.field, words(f)));
const hidden = (name: string, value: string | number): FieldBlock => ({ name, label: '', type: 'hidden', value });
const badge = (p: Place): Cell => STATE[stateOf(p)];
const perOptions = PERS.map((value) => ({ value, label: PER[value] }));
const gone = (title: string, text: string, up: { label: string; href: string }) => ({ title, up, blocks: [notice('error', title, text)] });

// ---------- money ----------

const moneyFields = (cur: string, zone: string, p?: Place): FieldBlock[] => {
	const c = p && (p.person_id ? { cost: p.pay_cents, per: p.pay_per ?? p.per } : { cost: p.plan_cents, per: p.per });
	const unknown = p && countOf(p, 'hour', zone) === null;
	return [
		{ name: 'cost', label: `What they get (${cur})`, type: 'text', value: moneyInputText(c?.cost ?? null), hint: 'Left empty: what is on the crew list for whoever does it.', group: 'What it costs you' },
		{ name: 'per', label: 'For', type: 'select', value: c?.per ?? 'day', options: perOptions, group: 'What it costs you' },
		{ name: 'hours', label: 'Hours in all', type: 'text', value: p?.hours != null ? String(p.hours / 100) : '', hint: `For pay by the hour. Left empty, they are counted from the times${unknown ? ', but these are too long for that' : ' while those are one day’s work'}.`, group: 'What it costs you' },
		{ name: 'bill', label: `What the customer pays (${cur})`, type: 'text', value: moneyInputText(p?.bill_cents ?? null), hint: 'A line of its own on the bill. Left empty, nothing goes on it.', group: 'What you bill' },
		{ name: 'bill_per', label: 'For', type: 'select', value: p?.bill_per ?? 'day', options: perOptions, group: 'What you bill' }
	];
};
type Read<T> = { ok: true; value: T } | { ok: false; message: string; field: string };
const perOf = (f: FormData, k: string): Per => PERS.find((x) => x === str(f, k, 5)) ?? 'day';
/** Reads the boxes about money; nothing when they weren't sent, so what is there stays. `may`: on the page that is only for
 *  who may see them, the page itself has asked (a key for the API holds a scope, not a role). */
function readMoney(ctx: Act, may = seesCost(ctx)): Read<Money | undefined> {
	const f = ctx.form;
	if (!may || !['cost', 'hours', 'bill', 'paid'].some((k) => f.has(k))) return { ok: true, value: undefined };
	const cents = (k: string) => (str(f, k, 30) ? parseMoney(str(f, k, 30), 100_000_000) : null), cost = cents('cost'), bill = cents('bill'), paid = cents('paid');
	for (const [k, v] of [['cost', cost], ['bill', bill], ['paid', paid]] as const) if (v === null && str(f, k, 30)) return { ok: false, message: 'Write an amount like 350.00.', field: k };
	const typed = str(f, 'hours', 10).replace(',', '.'), hours = typed ? Math.round(Number(typed) * 100) : null;
	if (hours !== null && !(hours > 0 && hours <= 1_000_000)) return { ok: false, message: 'Write hours like 9 or 9.5.', field: 'hours' };
	return { ok: true, value: { cost, per: perOf(f, 'per'), hours, bill, billPer: perOf(f, 'bill_per'), ...(f.has('paid') ? { paid } : {}) } };
}

// ---------- places ----------

async function placeFields(ctx: PageContext, o: { from: string; to: string }, p?: Place): Promise<FieldBlock[]> {
	const cur = seesCost(ctx) ? await currencyOf(ctx.core) : null, does = new Set((await people(ctx.db)).flatMap((x) => x.does.split(',').map((r) => r.trim())).filter(Boolean));
	const at = (iso: string) => (isNoEnd(iso) ? undefined : toWall(new Date(iso), ctx.zone));
	return [
		{ name: 'role', label: 'What they do', type: 'text', required: true, max: 60, value: p?.role, suggest: [...does].sort(), hint: 'Like “Grip” or “Driver”. One place is one person.', group: 'The job' },
		...(p ? [] : [{ name: 'count', label: 'How many', type: 'number' as const, min: 1, max: 20, value: 1, required: true, group: 'The job' }]),
		{ name: 'start', label: 'From', type: 'datetime', required: true, value: at(p?.start_at ?? o.from), group: 'The job' }, { name: 'end', label: 'Until', type: 'datetime', required: true, value: at(p?.end_at ?? o.to), group: 'The job' },
		{ name: 'where', label: 'Where', type: 'text', max: 200, value: p?.at_where, group: 'The job' }, { name: 'note', label: 'Note for them', type: 'textarea', max: 1000, value: p?.note, hint: 'They read it: who to ask for, what to bring, where to park.', group: 'The job' },
		...(cur && !p ? moneyFields(cur, ctx.zone) : [])
	];
}
function readPlace(ctx: Act): Read<PlaceInput> {
	const f = ctx.form, money = readMoney(ctx);
	if (!money.ok) return money;
	return { ok: true, value: { role: str(f, 'role', 60), start: parseWall(str(f, 'start', 20), ctx.zone), end: parseWall(str(f, 'end', 20), ctx.zone), where: str(f, 'where', 200), note: str(f, 'note', 1000), money: money.value } };
}
/** What a place costs, in a table's cell. */
const costCell = (p: Place, cur: string, zone: string): Cell => {
	const c = costOf(p, zone);
	return c.cents === null ? { text: c.why === 'hours' ? 'Hours needed' : 'Not written', tone: 'warn' } : { text: formatMoney(c.cents, cur), ...(c.how ? { note: c.how } : {}) };
};

async function bookingLoad(ctx: PageContext) {
	const b = await ctx.core.booking(intOf(ctx.url.searchParams, 'id') ?? 0), word = lw(ctx.terms.booking, 'booking');
	if (!b) return gone(`That ${word} isn’t here`, 'It may have been deleted.', back);
	const on = await placesOn(ctx.db, [b.id]), live = b.status === 'reserved' || b.status === 'out', may = planner(ctx) && live, cur = seesCost(ctx) ? await currencyOf(ctx.core) : null;
	const moved = on.filter(bookingMoved), old = moved[0], open = on.filter((p) => !p.person_id && new Date(p.end_at) > ctx.now);
	const blocks: Block[] = [
		...(b.status === 'cancelled' ? [notice('info', `This ${word} is cancelled`, 'Its crew is free for other work, and was told where that email is on.')] : []),
		...(old && live ? [
			notice('warn', `The ${word} moved`, `Its crew was planned for ${isNoEnd(old.for_to) ? `${when(old.for_from, ctx.zone)} on` : span(old.for_from, old.for_to, ctx.zone)}. It is ${isNoEnd(b.return_at) ? `${when(b.pickup_at, ctx.zone)} on` : span(b.pickup_at, b.return_at, ctx.zone)} now.`),
			...(may ? [
				{ type: 'form', id: 'along', action: 'along', submit: 'Move the crew along', inline: true, fields: [hidden('booking', b.id)] } as Block,
				{ type: 'form', id: 'keep', action: 'keep', submit: 'Keep their times', tone: 'quiet', inline: true, fields: [hidden('booking', b.id)] } as Block
			] : [])
		] : []),
		{
			type: 'table', caption: 'Crew', columns: ['What', 'When', 'Who', 'State', ...(cur ? ['Costs'] : [])], ...(cur ? { figures: [4] } : {}),
			empty: live ? `Nobody is planned yet. Add a place for each person this ${word} needs.` : 'Nobody was planned.',
			rows: on.map((p) => ({ cells: [
				{ text: p.role, ...(planner(ctx) ? { href: placePage(p.id) } : {}), ...(p.at_where ? { note: p.at_where } : {}) }, span(p.start_at, p.end_at, ctx.zone), p.person ?? '—',
				p.asked && !p.person_id ? { ...STATE.asked, text: `Asked ${p.asked}` } : badge(p), ...(cur ? [costCell(p, cur, ctx.zone)] : [])
			] }))
		},
		{ type: 'links', style: 'buttons', items: [
			...(may && open.length ? [{ label: open.length === 1 ? `Find somebody: ${open[0].role}` : 'Find somebody on the plan', href: open.length === 1 ? placePage(open[0].id) : `${HOME}?from=${toWall(new Date(Math.max(Date.parse(open[0].start_at), ctx.now.getTime())), ctx.zone).slice(0, 10)}`, primary: true }] : []),
			{ label: `Open the ${word}`, href: `/bookings/${b.id}` }, ...(cur && on.length ? [{ label: 'What the crew costs', href: costPage(b.id) }] : [])
		] },
		...(may ? [{ type: 'fold', id: 'add', title: 'Add a place', open: !on.length, blocks: [{ type: 'form', action: 'add', submit: 'Add', layout: 'groups', fields: [hidden('booking', b.id), ...(await placeFields(ctx, { from: b.pickup_at, to: b.return_at }))] }] } as Block] : [])
	];
	return { title: `Crew for ${bookingRef(ctx.terms, b.id)}`, up: back, intro: `${b.borrower}, ${isNoEnd(b.return_at) ? `${when(b.pickup_at, ctx.zone)}, no end date` : span(b.pickup_at, b.return_at, ctx.zone)}`, blocks };
}
const bookingPage: PluginPage = {
	load: bookingLoad, adminActions: ['add', 'along', 'keep'],
	actions: {
		async add(ctx) {
			const r = readPlace(ctx);
			if (!r.ok) return refuse(r.message, r.field, words(ctx.form));
			const count = str(ctx.form, 'count', 4) ? Number(str(ctx.form, 'count', 4)) : 1, done = await addPlaces(ctx, intOf(ctx.form, 'booking'), count, r.value);
			return said(done, ctx.form, done.ok ? { made: done.ids.at(-1) } : {});
		},
		async along(ctx) { return said(await moveAlong(ctx, intOf(ctx.form, 'booking'), true), ctx.form); },
		async keep(ctx) { return said(await moveAlong(ctx, intOf(ctx.form, 'booking'), false), ctx.form); }
	}
};

const ANSWERS: Record<Ask['answer'], { text: string; tone?: 'ok' | 'info' | 'warn' }> = {
	'': { text: 'No answer yet', tone: 'info' }, yes: { text: 'Said yes', tone: 'ok' }, no: { text: 'Said no', tone: 'warn' }, late: { text: 'Said yes, too late' }, stopped: { text: 'Not asked any more' }, out: { text: 'Can’t come after all', tone: 'warn' }
};
/** Who could do a place: whoever does this and is free first, then who is free, then the rest with what keeps them. */
async function whoCould(ctx: PageContext, p: Place) {
	const all = await people(ctx.db), from = new Date(p.start_at), to = new Date(p.end_at), ids = all.map((x) => x.id);
	const jobs = (await onThen(ctx, ids, from, to)).filter((x) => x.booking_id !== p.booking_id), busy = (await busyThen(ctx, all, from, to)).filter((x) => x.bookingId !== p.booking_id && meets(x, { start: from, end: to }));
	return all.map((x) => {
		const job = x.kind === 'company' ? undefined : jobs.find((j) => j.person_id === x.id), rest = x.kind === 'company' ? [] : busy.filter((y) => y.personId === x.id), off = rest.find((y) => y.off), does = doesIt(x, p.role);
		const cell: Cell = job ? { text: `On #${job.booking_id}`, tone: 'warn', note: `${job.role}, ${span(job.start_at, job.end_at, ctx.zone)}` } : off ? { text: off.what, tone: 'warn' } : rest.length ? { text: 'Free, but look', tone: 'info', note: rest.slice(0, 2).map((y) => `${y.what}, ${span(y.start, y.end, ctx.zone)}`).join('; ') } : { text: 'Free', tone: 'ok' };
		return { x, job, off, does, cell, rank: (job ? 4 : off ? 2 : 0) + (does ? 0 : 1) };
	}).sort((a, b) => a.rank - b.rank);
}
async function placeLoad(ctx: PageContext) {
	const p = await placeOf(ctx.db, intOf(ctx.url.searchParams, 'id'));
	if (!p) return gone('That place isn’t here', 'Somebody may have taken it off.', back);
	const word = lw(ctx.terms.booking, 'booking'), cur = seesCost(ctx) ? await currencyOf(ctx.core) : null, asks = (await asksWhere(ctx.db, 'a.place_id = ?', p.id)).reverse(), st = stateOf(p);
	const ahead = isLive(p) && new Date(p.end_at) > ctx.now, findOne = ahead && !p.person_id, could = findOne ? await whoCould(ctx, p) : [], waiting = asks.filter((a) => a.answer === '');
	const kinds = new Map((await people(ctx.db)).map((x) => [x.id, x])), blocks: Block[] = [];
	const free = could.filter((c) => c.does && !c.job && !c.off && !waiting.some((a) => a.person_id === c.x.id));
	blocks.push({ type: 'facts', items: [
		{ label: 'State', value: STATE[st].text, ...(st === 'open' || st === 'changed' ? { flagged: true } : {}) }, ...(p.person ? [{ label: 'Who', value: p.person }] : []), { label: 'When', value: span(p.start_at, p.end_at, ctx.zone) },
		...(p.at_where ? [{ label: 'Where', value: p.at_where }] : []), ...(p.note ? [{ label: 'Note for them', value: p.note }] : []),
		...(cur ? [{ label: 'Costs', value: ((c) => (c.cents === null ? (c.why === 'hours' ? 'Write the hours' : 'Not written yet') : `${formatMoney(c.cents, cur)}${c.how ? ` (${c.how})` : ''}`))(costOf(p, ctx.zone)) }] : [])
	] });
	if (st === 'changed' && ahead) blocks.push(notice('warn', `${p.person} said yes to other times`, p.agreed_start && p.agreed_end ? `They said yes to ${span(p.agreed_start, p.agreed_end, ctx.zone)}. Ask them again, or put them on again once they know.` : `The ${word} was cancelled and came back. Ask them again, or put them on again once they know.`));
	if (p.person_id) blocks.push({ type: 'table', caption: 'Who is on it', columns: ['Who', 'State'], rows: [{
		cells: [{ text: p.person!, href: personPage(p.person_id) }, badge(p)], actions: [
			...(st === 'changed' && ahead ? [{ label: 'Ask again', name: `Ask again: ${p.person}`, action: 'ask', values: { place: p.id, person: p.person_id } }, { label: 'They know: put on again', name: `They know: put on again, ${p.person}`, action: 'on', values: { place: p.id, person: p.person_id, anyway: 'yes' } }] : []),
			{ label: 'Take off', name: `Take off ${p.person}`, action: 'off', values: { place: p.id }, confirm: `Take ${p.person} off ${p.role}? The place is open again.`, tone: 'danger' as const }
		]
	}] });
	if (asks.length) blocks.push({ type: 'section', id: 'asked', title: 'Asked', blocks: [
		{
			type: 'table', caption: 'Asked', columns: ['Who', 'Asked', 'Answer', ...(cur ? ['Offered'] : [])], first: 10,
			rows: asks.map((a) => ({
				cells: [a.person, when(a.asked_at, ctx.zone), { ...ANSWERS[a.answer], ...(a.words ? { note: a.words } : {}) }, ...(cur ? [offered(a, cur) || '—'] : [])],
				...(a.answer === '' ? { actions: [{ label: 'Stop asking', name: `Stop asking ${a.person}`, action: 'stop', values: { ask: a.id } }] } : {})
			}))
		},
		...waiting.filter((a) => !kinds.get(a.person_id)?.staff_id).map((a): Block => ({ type: 'copy', label: `The link for ${a.person}`, value: askLink(ctx, a) || `/pub/crew/ask/${a.token}`, hint: 'Send it in any way you like. It opens this one question, and nothing else.' }))
	] });
	if (findOne) blocks.push({ type: 'section', id: 'who', title: 'Find somebody', note: 'Ask as many as you like: the first yes has it. Somebody who said yes already is put on at once.', blocks: [
		...(free.length > 1 ? [{ type: 'form', id: 'all', action: 'all', submit: `Ask all ${free.length} who are free and do this`, inline: true, fields: [hidden('place', p.id)] } as Block] : []),
		{
			type: 'table', caption: 'Find somebody', columns: ['Who', 'Does', 'Then', ...(cur ? ['Usual pay'] : [])], first: 15, empty: 'Nobody is on the crew list yet.',
			rows: could.map(({ x, job, off, cell }) => {
				const is = waiting.some((a) => a.person_id === x.id), v = { place: p.id, person: x.id };
				const actions: RowAction[] = job ? [] : [
					...(is ? [] : [{ label: 'Ask', name: `Ask ${x.name}`, action: 'ask', values: v }]),
					off ? { label: 'Put on anyway', name: `Put on anyway: ${x.name}`, action: 'on', values: { ...v, anyway: 'yes' }, confirm: `${x.name} is away then: ${off.what.toLowerCase()}. Put them on all the same?` } : { label: 'Put on', name: `Put on ${x.name}`, action: 'on', values: v }
				];
				return { cells: [{ text: x.name, href: personPage(x.id), ...(is ? { note: 'Asked' } : {}) }, x.does || '—', cell, ...(cur ? [x.rate_cents === null ? '—' : `${formatMoney(x.rate_cents, cur)} ${PER[x.per]}`] : [])], actions };
			})
		},
		...(could.length ? [] : [{ type: 'links', style: 'buttons', items: [{ label: 'Add somebody', href: `${HOME}/add` }] } as Block])
	] });
	blocks.push(
		{ type: 'fold', id: 'change', title: 'Change this place', blocks: [{ type: 'form', action: 'save', submit: 'Save', layout: 'groups', fields: [hidden('place', p.id), ...(await placeFields(ctx, { from: p.pickup_at, to: p.return_at }, p))] }] },
		{ type: 'links', style: 'plain', items: [{ label: `All crew of ${word} #${p.booking_id}`, href: crewOf(p.booking_id) }, ...(cur ? [{ label: 'What it costs', href: costPage(p.booking_id) }] : [])] },
		{ type: 'form', id: 'drop', action: 'drop', submit: 'Take this place off', tone: 'danger', inline: true, fields: [hidden('place', p.id)] }
	);
	return { title: `${p.role} for ${p.borrower}`, up: { label: `Crew of #${p.booking_id}`, href: crewOf(p.booking_id) }, blocks };
}
const placePages: PluginPage = {
	admin: true, load: placeLoad, record: { kind: 'crew_place', name: 'A place for crew', named: namedBy(PLACE, `role || ' on #' || booking_id`) },
	actions: {
		async save(ctx) { const r = readPlace(ctx); return r.ok ? said(await changePlace(ctx, intOf(ctx.form, 'place'), r.value), ctx.form) : refuse(r.message, r.field, words(ctx.form)); },
		async ask(ctx) { const r = await ask(ctx, intOf(ctx.form, 'place'), ctx.form.getAll('person').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0)); return said(r, ctx.form, r.ok ? { made: r.ids.at(-1) } : {}); },
		/** Everybody who does this and is free: the list the page shows, worked out again. */
		async all(ctx) {
			const p = await placeOf(ctx.db, intOf(ctx.form, 'place'));
			const ids = p ? (await whoCould(ctx, p)).filter((c) => c.does && !c.job && !c.off).map((c) => c.x.id).slice(0, 25) : [];
			return said(await ask(ctx, p?.id ?? null, ids), ctx.form);
		},
		async stop(ctx) { return said(await stopAsk(ctx, intOf(ctx.form, 'ask')), ctx.form); },
		async on(ctx) { return said(await putOn(ctx, intOf(ctx.form, 'place'), intOf(ctx.form, 'person'), str(ctx.form, 'anyway', 3) === 'yes'), ctx.form); },
		async off(ctx) { return said(await takeOff(ctx, intOf(ctx.form, 'place')), ctx.form); },
		async drop(ctx) { const r = await removePlace(ctx, intOf(ctx.form, 'place')); return r.ok ? { redirect: crewOf(r.booking), message: r.message } : said(r, ctx.form); }
	}
};

// ---------- the plan ----------

const planPage: PluginPage = {
	load: planLoad, adminActions: ['on'],
	actions: {
		async on(ctx) {
			const place = intOf(ctx.form, 'place'), person = intOf(ctx.form, 'person'), r = await putOn(ctx, place, person, str(ctx.form, 'anyway', 3) === 'yes');
			return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message, ...(r.away ? { away: true, place, person } : {}) };
		}
	}
};

// ---------- people ----------

const personFields = (p?: Person): FieldBlock[] => {
	const own = p?.kind === 'staff';
	return [
		...(own ? [] : [
			{ name: 'kind', label: 'They are', type: 'select' as const, value: p?.kind ?? 'freelancer', options: (['freelancer', 'company'] as const).map((value) => ({ value, label: KINDS[value] })), group: 'Who' },
			{ name: 'name', label: 'Name', type: 'text' as const, required: true, max: 120, value: p?.name, group: 'Who' }, { name: 'email', label: 'Email', type: 'email' as const, max: 200, value: p?.email, hint: 'Where a question for a job goes.', group: 'Who' }
		]),
		{ name: 'phone', label: 'Phone', type: 'text', max: 40, value: p?.phone, group: 'Who' }, { name: 'does', label: 'What they do', type: 'text', max: 200, value: p?.does, hint: 'With commas between: “Grip, Driver”. Whoever does a job comes first when you look for somebody.', group: 'Who' }
	];
};
const notesField = (p?: Person): FieldBlock => ({ name: 'notes', label: 'Notes', type: 'textarea', max: 1000, value: p?.notes, hint: 'Only planners read them.', group: 'Work' });
const payFields = (cur: string, p?: Person): FieldBlock[] => [
	{ name: 'pay', label: `What they usually get (${cur})`, type: 'text', value: moneyInputText(p?.rate_cents ?? null), group: 'Work' }, { name: 'pay_per', label: 'For', type: 'select', value: p?.per ?? 'day', options: perOptions, group: 'Work' }
];
function readPay(ctx: Act, may = seesCost(ctx)): Read<{ cents: number | null; per: Per } | undefined> {
	const t = str(ctx.form, 'pay', 30), cents = t ? parseMoney(t, 100_000_000) : null;
	if (!may || !ctx.form.has('pay')) return { ok: true, value: undefined };
	return t && cents === null ? { ok: false, message: 'Write an amount like 350.00.', field: 'pay' } : { ok: true, value: { cents, per: perOf(ctx.form, 'pay_per') } };
}
function readPerson(ctx: Act, kind: Kind): Read<PersonInput> {
	const f = ctx.form, pay = readPay(ctx), email = str(f, 'email', 200);
	if (!pay.ok) return pay;
	if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: 'That doesn’t look like an email address.', field: 'email' };
	const typed = str(f, 'kind', 20);
	return { ok: true, value: { name: str(f, 'name', 120), email, phone: str(f, 'phone', 40), does: str(f, 'does', 200), notes: str(f, 'notes', 1000), kind: typed === 'company' || typed === 'freelancer' ? typed : kind, pay: pay.value } };
}
const addPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const on = new Set((await people(ctx.db)).map((p) => p.staff_id)), staff = (await ctx.core.staff()).filter((s) => !on.has(s.id)), cur = seesCost(ctx) ? await currencyOf(ctx.core) : null;
		return { title: 'Add somebody to the crew', up: list, blocks: [
			...(staff.length ? [{ type: 'section', id: 'staff', title: 'Somebody on staff', blocks: [{ type: 'form', id: 'staff', action: 'staff', submit: 'Add them', fields: [
				{ name: 'staff', label: 'Who', type: 'select', required: true, options: staff.map((s) => ({ value: s.id, label: s.name })) }, { name: 'does', label: 'What they do', type: 'text', max: 200, hint: 'With commas between: “Grip, Driver”.' }
			] }] } as Block] : []),
			{ type: 'section', id: 'other', title: 'A freelancer or a company', note: 'They need no sign-in: a job comes to them as a link.', blocks: [{ type: 'form', id: 'other', action: 'add', submit: 'Add them', layout: 'groups', fields: [...personFields(), ...(cur ? payFields(cur) : []), notesField()] }] }
		] };
	},
	actions: {
		async add(ctx) { const i = readPerson(ctx, 'freelancer'); if (!i.ok) return refuse(i.message, i.field, words(ctx.form)); const r = await addPerson(ctx, i.value); return r.ok ? { redirect: personPage(r.id), made: r.id } : said(r, ctx.form); },
		async staff(ctx) { const r = await addStaff(ctx, intOf(ctx.form, 'staff'), str(ctx.form, 'does', 200)); return r.ok ? { redirect: personPage(r.id), made: r.id } : said(r, ctx.form); }
	}
};
const listPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const all = await people(ctx.db), cur = seesCost(ctx) ? await currencyOf(ctx.core) : null, next = new Map<number, Place>();
		for (const p of await placesWhere(ctx.db, `p.person_id IS NOT NULL AND b.status IN ('reserved', 'out') AND p.end_at > ?`, ctx.now.toISOString())) if (!next.has(p.person_id!)) next.set(p.person_id!, p);
		return { title: 'Crew list', up: back, intro: 'Everybody you can put on a job: your staff, freelancers and staffing companies.', blocks: [
			{ type: 'links', head: true, items: [{ label: 'Add somebody', href: `${HOME}/add`, primary: true }] },
			{ type: 'table', caption: 'Crew', people: [0], columns: ['Name', 'Does', 'They are', 'Next job', ...(cur ? ['Usual pay'] : [])], tags: [2], first: 25, ...(cur ? { figures: [4] } : {}), empty: 'Nobody yet. Add your own staff first, then the freelancers you call.', rows: all.map((p) => {
				const n = next.get(p.id);
				return { cells: [{ text: p.name, href: personPage(p.id) }, p.does || '—', KINDS[p.kind], n ? { text: `${n.role} on #${n.booking_id}`, href: crewOf(n.booking_id), note: span(n.start_at, n.end_at, ctx.zone) } : '—', ...(cur ? [p.rate_cents === null ? '—' : `${formatMoney(p.rate_cents, cur)} ${PER[p.per]}`] : [])] };
			}) }
		] };
	}
};
async function personLoad(ctx: PageContext) {
	const p = await personOf(ctx.db, intOf(ctx.url.searchParams, 'id'));
	if (!p) return gone('That person isn’t here', 'They may have been taken off the crew list.', list);
	const cur = seesCost(ctx) ? await currencyOf(ctx.core) : null, jobs = (await placesWhere(ctx.db, 'p.person_id = ?', p.id)).reverse(), up = list, on = !p.removed_at;
	const away = on ? await awayIn(ctx, [p.id], ctx.now, dayAt(ctx.now, 3650, 0, 0, ctx.zone)) : [];
	const dayWords = (a: string, b: string) => (a === b ? short(a) : `${short(a)} to ${short(b)}`);
	return { title: p.name, up, ...(on ? {} : { intro: 'Not on the crew list any more.' }), blocks: [
		{ type: 'facts', items: [
			{ label: 'They are', value: KINDS[p.kind] }, ...(p.does ? [{ label: 'Does', value: p.does }] : []), ...(p.email ? [{ label: 'Email', value: p.email }] : []), ...(p.phone ? [{ label: 'Phone', value: p.phone }] : []),
			...(cur && p.rate_cents !== null ? [{ label: 'Usually gets', value: `${formatMoney(p.rate_cents, cur)} ${PER[p.per]}` }] : []), ...(p.notes ? [{ label: 'Notes', value: p.notes }] : [])
		] },
		{ type: 'section', id: 'jobs', title: 'Jobs', blocks: [{
			type: 'table', caption: 'Jobs', columns: ['What', 'For', 'When', ...(cur ? ['Costs'] : []), 'State'], first: 15, ...(cur ? { figures: [3] } : {}), empty: 'None yet.',
			rows: jobs.map((j) => ({ cells: [{ text: j.role, href: placePage(j.id) }, { text: j.borrower, href: crewOf(j.booking_id) }, span(j.start_at, j.end_at, ctx.zone), ...(cur ? [costCell(j, cur, ctx.zone)] : []), j.status === 'cancelled' ? 'Cancelled' : new Date(j.end_at) <= ctx.now ? 'Done' : badge(j)] }))
		}] },
		...(on ? [
			{ type: 'section', id: 'away', title: 'Days away', ...(p.kind === 'staff' ? { note: 'Approved time off from the staffing schedule counts too.' } : {}), blocks: [
				{ type: 'table', caption: 'Days away', columns: ['When', 'Note'], empty: 'None to come.', rows: away.map((a) => ({ cells: [dayWords(a.from_on, a.to_on), a.note || '—'], actions: [{ label: 'Remove', name: `Remove ${dayWords(a.from_on, a.to_on)}`, action: 'back', values: { away: a.id } }] })) },
				{ type: 'form', id: 'away', action: 'away', submit: 'Add', inline: true, fields: [hidden('person', p.id), { name: 'from', label: 'First day', type: 'date', required: true }, { name: 'to', label: 'Last day', type: 'date' }, { name: 'note', label: 'Note', type: 'text', max: 120 }] }
			] },
			{ type: 'fold', id: 'change', title: 'Change their details', blocks: [{ type: 'form', action: 'save', submit: 'Save', layout: 'groups', fields: [hidden('person', p.id), ...personFields(p), ...(cur ? payFields(cur, p) : []), notesField(p)] }] },
			{ type: 'fold', id: 'remove', title: 'Take them off the crew list', blocks: [
				{ type: 'text', text: 'Bookings they worked on keep their name. Their email, phone, pay and notes go for good.' }, { type: 'form', action: 'remove', submit: `Take ${first(p.name)} off the list`, tone: 'danger', fields: [hidden('person', p.id)] }
			] }
		] : [])
	] as Block[] };
}
const short = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const personPages: PluginPage = {
	admin: true, load: personLoad, record: { kind: 'crew_member', name: 'Somebody on the crew', named: namedBy(PEOPLE) },
	actions: {
		async save(ctx) { const id = intOf(ctx.form, 'person'), was = await personOf(ctx.db, id), i = readPerson(ctx, was?.kind ?? 'freelancer'); return i.ok ? said(await changePerson(ctx, id, i.value), ctx.form) : refuse(i.message, i.field, words(ctx.form)); },
		async away(ctx) { return said(await addAway(ctx, intOf(ctx.form, 'person'), str(ctx.form, 'from', 10), str(ctx.form, 'to', 10), str(ctx.form, 'note', 120)), ctx.form); },
		async back(ctx) { return said(await dropAway(ctx, intOf(ctx.form, 'away')), ctx.form); },
		async remove(ctx) { const r = await removePerson(ctx, intOf(ctx.form, 'person')); return r.ok ? { redirect: list.href, message: r.message } : said(r, ctx.form); }
	}
};

// ---------- your own jobs ----------

const minePage: PluginPage = {
	async load(ctx) {
		const me = await ofStaff(ctx.db, ctx.staffId), title = 'Your jobs';
		if (!me) return { title, up: back, blocks: [notice('info', 'You aren’t on the crew list', planner(ctx) ? 'Put yourself on it to be put on jobs.' : 'Whoever plans the crew can put you on it.'), ...(planner(ctx) ? [{ type: 'links', style: 'buttons', items: [{ label: 'Add somebody', href: `${HOME}/add` }] } as Block] : [])] };
		const cur = (await currencyOf(ctx.core)) ?? 'USD', asks = await asksWhere(ctx.db, `a.person_id = ? AND a.answer = ''`, me.id), on = await toCome(ctx, me.id), blocks: Block[] = [];
		for (const a of asks) {
			const p = await placeOf(ctx.db, a.place_id);
			if (!p || askState(a, p, ctx.now) !== 'open') continue;
			const pay = offered(a, cur);
			blocks.push({ type: 'section', id: `ask-${a.id}`, title: `Can you do ${p.role}?`, blocks: [
				{ type: 'facts', items: [{ label: 'When', value: span(a.start_at, a.end_at, ctx.zone) }, { label: 'For', value: p.borrower }, ...(p.at_where ? [{ label: 'Where', value: p.at_where }] : []), ...(pay ? [{ label: 'Pay', value: pay }] : []), ...(p.note ? [{ label: 'Good to know', value: p.note }] : [])] },
				{ type: 'form', id: `yes-${a.id}`, action: 'yes', submit: 'Yes, I can do it', inline: true, fields: [hidden('ask', a.id)] },
				{ type: 'form', id: `no-${a.id}`, action: 'no', submit: 'No, I can’t', tone: 'quiet', inline: true, fields: [hidden('ask', a.id), { name: 'words', label: 'Anything they should know', type: 'text', max: 300 }] }
			] });
		}
		blocks.push({
			type: 'table', caption: 'What you are on', columns: ['What', 'When', 'Where', 'Good to know'], first: 25, empty: blocks.length ? 'Nothing yet.' : 'Nothing yet. A job you are asked for shows here, and you say yes or no.',
			rows: on.map((p) => ({
				cells: [{ text: p.role, href: crewOf(p.booking_id), note: `${p.borrower}, #${p.booking_id}${stateOf(p) === 'changed' ? '. The times changed' : ''}` }, span(p.start_at, p.end_at, ctx.zone), p.at_where || '—', p.note || '—'],
				...(new Date(p.start_at) > ctx.now ? { actions: [{ label: 'I can’t come', name: `I can’t come: ${p.role}, ${span(p.start_at, p.end_at, ctx.zone)}`, action: 'out', values: { place: p.id }, confirm: 'Tell them you can’t come after all? They look for somebody else.', tone: 'danger' as const }] } : {})
			}))
		});
		return { title, up: back, blocks };
	},
	actions: { yes: (ctx) => own(ctx, 'yes'), no: (ctx) => own(ctx, 'no'), async out(ctx) { return said(await backOut(ctx, intOf(ctx.form, 'place'), str(ctx.form, 'words', 300)), ctx.form); } }
};
/** Somebody on staff answers what they were asked themselves; nobody answers for another. */
async function own(ctx: Act, say: 'yes' | 'no') {
	const me = await ofStaff(ctx.db, ctx.staffId), id = intOf(ctx.form, 'ask'), a = id ? (await asksWhere(ctx.db, 'a.id = ?', id))[0] : undefined;
	if (!me || !a || a.person_id !== me.id) return { ok: false, message: 'That question isn’t yours to answer.' };
	return said(await answer(ctx, a.id, say, str(ctx.form, 'words', 300)), ctx.form);
}

// ---------- what it costs ----------

const costsPage: PluginPage = {
	permission: SEE_COST,
	async load(ctx) {
		const b = await ctx.core.booking(intOf(ctx.url.searchParams, 'id') ?? 0), word = lw(ctx.terms.booking, 'booking');
		if (!b) return gone(`That ${word} isn’t here`, 'It may have been deleted.', back);
		const on = await placesOn(ctx.db, [b.id]), cur = (await currencyOf(ctx.core)) ?? 'USD', up = { label: `Crew of #${b.id}`, href: crewOf(b.id) }, title = `What the crew of ${bookingRef(ctx.terms, b.id)} costs`;
		if (!on.length) return { title, up, blocks: [notice('info', 'Nobody is planned yet', 'Add a place on its crew page first.')] };
		const sums = on.map((p) => costOf(p, ctx.zone)), billed = (await charges(ctx, b.id)).reduce((n, l) => n + l.unitCents * l.qty, 0), total = sums.reduce((n, c) => n + (c.cents ?? 0), 0), missing = sums.filter((c) => c.cents === null).length;
		const inv = billed && (await ctx.core.installed()).includes('pricing') ? await ctx.core.use<{ status: string } | null>('pricing', 'invoiceSummary', { bookingId: b.id }) : null;
		const unbilled = on.filter((p) => p.bill_cents && p.bill_per === 'hour' && countOf(p, 'hour', ctx.zone) === null);
		return { title, up, blocks: [
			...(missing ? [notice('warn', missing === 1 ? 'One cost isn’t known' : `${missing} costs aren’t known`, 'They are left out of the sum below, so the crew costs more than it says.')] : []),
			...(unbilled.length ? [notice('warn', 'Some hours aren’t written yet', `${unbilled.map((p) => p.role).join(', ')}: write the hours, and it goes on the bill.`)] : []),
			...(inv ? [notice('info', `There is an invoice for this ${word} already`, 'It holds the crew as it was when the invoice was made. Change the line there if something changed since.')] : []),
			{ type: 'table', caption: 'Costs', columns: ['What', 'Who', 'What it costs you', 'What you bill'], figures: [2, 3], rows: on.map((p) => {
				const n = p.bill_cents ? countOf(p, p.bill_per ?? 'day', ctx.zone) : null;
				return { cells: [{ text: p.role, note: span(p.start_at, p.end_at, ctx.zone) }, p.person ?? '—', costCell(p, cur, ctx.zone), !p.bill_cents ? '—' : n === null ? { text: 'Hours needed', tone: 'warn' } : formatMoney(Math.round((p.bill_cents * n) / 100), cur)] };
			}), foot: [['Together', '', formatMoney(total, cur), formatMoney(billed, cur)]] },
			...on.map((p): Block => ({ type: 'fold', id: `p-${p.id}`, title: `Change: ${p.role}${p.person ? `, ${p.person}` : ''}`, blocks: [{ type: 'form', id: `f-${p.id}`, action: 'save', submit: 'Save', layout: 'groups', fields: [
				hidden('place', p.id), ...moneyFields(cur, ctx.zone, p), { name: 'paid', label: `What it came to in the end (${cur})`, type: 'text', value: moneyInputText(p.paid_cents), hint: 'From their bill, or when the hours ran over. It counts in place of the rate.', group: 'When it is over' }
			] }] }))
		] as Block[] };
	},
	actions: {
		async save(ctx) { const r = readMoney(ctx, true); return r.ok ? (r.value ? said(await saveMoney(ctx, intOf(ctx.form, 'place'), r.value), ctx.form) : refuse('Nothing was sent.')) : refuse(r.message, r.field, words(ctx.form)); },
		async pay(ctx) { const r = readPay(ctx, true); return r.ok ? said(await savePay(ctx, intOf(ctx.form, 'person'), r.value?.cents ?? null, r.value?.per ?? 'day'), ctx.form) : refuse(r.message, r.field, words(ctx.form)); }
	}
};

export const pages = inSiteWords({ '': planPage, booking: bookingPage, place: placePages, people: listPage, person: personPages, add: addPage, mine: minePage, costs: costsPage });
