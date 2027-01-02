// The pages of Vehicles: the list with what each one does in the next two weeks, one vehicle, one trip, every trip, and
// every paper with the day it runs out.
import type { Posted as Act } from '../../lib/types/plugin-context.ts';
import type { Block, Cell, FieldBlock, PageContext, PluginPage } from '../../lib/plugin-api.ts';
import { formatMoney, moneyInputText, parseMoney } from '../../lib/money.ts';
import { day, dayAt, intOf, inSiteWords, lw, notice, parseWall, refuse, span, str, toDay, when, namedBy, formWords as words } from '../kit.ts';
import { AWAY, awayIn, DIAL_MOST, far, FUEL, ID, LOG, onBooking, paperName, papers, PAPERS, paperState, paperWords, serviceDue, TRIP, tripOf, units, vehicleOf, vehicles, type Away, type Paper, type Trip, type Vehicle } from './store.ts';
import { addLog, addVehicle, allLoadouts, blockVehicle, changeVehicle, dropLog, dropPaper, dropVehicle, loadoutsOf, offerLoadout, savePaper, saveTrip, unblock, whereIs, type Details, type Done, type Loadout } from './work.ts';

const HOME = `/p/${ID}`;
const back = { label: 'Vehicles', href: HOME }, one = (id: number) => `${HOME}/vehicle?id=${id}`;
/** The days the list shows ahead. */
const AHEAD = 14;
/** The program's currency, or null at a place that has no prices: then no money shows. */
const currencyOf = async (core: PageContext['core']) => (await core.currency?.()) ?? null;
const bad = (f: FormData, r: { message: string; field?: string }) => refuse(r.message, r.field, words(f));
const tone = (p: Pick<Paper, 'runs_out' | 'warn_days'>, today: string) => ({ over: 'danger', soon: 'warn', fine: 'ok' } as const)[paperState(p, today)];
const paperDay = (d: string) => day(`${d}T12:00:00Z`, 'UTC');
const hidden = (name: string, value: string | number): FieldBlock => ({ name, label: '', type: 'hidden', value });
const booking = (ctx: PageContext) => lw(ctx.terms.booking, 'booking');

// ---------- the list ----------

interface Bar { from: number; to: number; label: string; kind: 'out' | 'booked' | 'away'; href: string | null }
/** What the list draws: every vehicle, where it is, and its next two weeks as bars from 0 to 1. */
async function listLoad(ctx: PageContext) {
	const all = await vehicles(ctx.db), start = dayAt(ctx.now, 0, 0, 0, ctx.zone), end = dayAt(ctx.now, AHEAD, 0, 0, ctx.zone), today = toDay(ctx.now, ctx.zone), long = end.getTime() - start.getTime();
	const at = (d: Date) => Math.min(1, Math.max(0, (d.getTime() - start.getTime()) / long));
	const kinds = [...new Set(all.map((v) => v.kit_model_id))], marks = kinds.map(() => '?').join(', ');
	const booked = kinds.length ? await ctx.db.all<{ id: number; kit_model_id: number; who: string; pickup_at: string; return_at: string; status: string; vehicle_id: number | null }>(
		`SELECT b.id, l.kit_model_id, w.name AS who, b.pickup_at, b.return_at, b.status, (SELECT min(t.vehicle_id) FROM ${TRIP} t JOIN p_vehicles_cars v ON v.id = t.vehicle_id JOIN kits k ON k.id = v.kit_id WHERE t.booking_id = b.id AND k.kit_model_id = l.kit_model_id) AS vehicle_id FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers w ON w.id = b.borrower_id WHERE l.kit_model_id IN (${marks}) AND l.qty > 0 AND b.status = 'reserved' AND b.pickup_at < ? AND b.return_at > ? ORDER BY b.pickup_at, b.id LIMIT 2000`, ...kinds, end.toISOString(), start.toISOString()) : [];
	const out = all.filter((v) => v.out), outOn = new Map((await Promise.all(out.map(async (v) => [v.id, await ctx.core.booking(v.out!)] as const))));
	const away = await awayIn(ctx, all.map((v) => v.id), start, end), paper = await papers(ctx.db), u = units(ctx.settings);
	const rows = [];
	for (const v of all) {
		const o = outOn.get(v.id), bars: Bar[] = [];
		if (o) {
			const late = new Date(o.return_at) < ctx.now;
			bars.push({
				from: at(new Date(o.pickup_at)), to: at(late ? ctx.now : new Date(o.return_at)),
				label: `Out with ${o.borrower}, ${span(o.pickup_at, o.return_at, ctx.zone)}`, kind: 'out', href: `/bookings/${o.id}`
			});
		}
		// Of a kind with several, a booking stands on the one its trip names, else it is told below, on none of them.
		for (const b of booked) if (Number(b.kit_model_id) === v.kit_model_id
			&& (b.vehicle_id ? Number(b.vehicle_id) === v.id : all.filter((x) => x.kit_model_id === v.kit_model_id).length === 1)) bars.push({
			from: at(new Date(b.pickup_at)), to: at(new Date(b.return_at)), label: `${b.who}, ${span(b.pickup_at, b.return_at, ctx.zone)}`,
			kind: 'booked', href: `/bookings/${b.id}`
		});
		for (const a of away) if (a.vehicleId === v.id) bars.push({
			from: at(a.start), to: at(a.end), label: `Off the road ${span(a.start, a.end, ctx.zone)}${a.why ? `: ${a.why}` : ''}`, kind: 'away',
			href: null
		});
		const warn = paper.filter((p) => p.vehicle_id === v.id && paperState(p, today) !== 'fine').map((p) => ({ text: `${paperName(p)} ${paperWords(p, today)}`, tone: tone(p, today) }));
		if (serviceDue(v)) warn.push({ text: 'Service is due', tone: 'warn' });
		rows.push({
			id: v.id, name: v.name, plate: v.plate,
			about: [v.kind !== v.name ? v.kind : '', v.seats ? `${v.seats} seats` : '', v.distance !== null ? `${far(v.distance)} ${u.short}` : ''].filter(Boolean).join(', '),
			where: await whereIs(ctx, v), warn, bars: bars.sort((a, b) => a.from - b.from), book: `/bookings/new?k_${v.kit_model_id}=1`
		});
	}
	const loose = booked.filter((b) => !b.vehicle_id && all.filter((v) => v.kit_model_id === Number(b.kit_model_id)).length > 1).map((b) =>
		({
			href: `/bookings/${b.id}`,
			text: `${all.find((v) => v.kit_model_id === Number(b.kit_model_id))!.kind} for ${b.who}, ${span(b.pickup_at, b.return_at, ctx.zone)}`,
			trip: `${HOME}/trip?booking=${b.id}`
		}));
	return {
		rows, loose,
		days: Array.from({ length: AHEAD }, (_, i) => {
			const d = dayAt(ctx.now, i, 12, 0, ctx.zone);
			return {
				word: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: ctx.zone }),
				n: Number(d.toLocaleDateString('en-US', { day: 'numeric', timeZone: ctx.zone })),
				full: d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: ctx.zone })
			};
		}),
		admin: ctx.staffRole === 'admin'
	};
}

// ---------- adding and changing ----------

const LIMITS = { seats: 99, payload: 999_999, every: 999_999 } as const;
async function detailFields(ctx: PageContext, v?: Vehicle): Promise<FieldBlock[]> {
	const u = units(ctx.settings), cur = await currencyOf(ctx.core);
	return [
		{ name: 'plate', label: 'License plate', type: 'text', max: 20, value: v?.plate, group: 'The vehicle' }, {
			name: 'seats', label: 'Seats', type: 'number', min: 1, max: LIMITS.seats, value: v?.seats ?? undefined, group: 'The vehicle'
		},
		{ name: 'payload', label: `What it may carry (${u.weight})`, type: 'number', min: 0, max: LIMITS.payload, value: v?.payload ?? undefined, group: 'The vehicle' }, {
			name: 'inside', label: 'Room inside', type: 'text', max: 80, value: v?.inside,
			hint: 'Length, width and height, or anything that helps to choose it.', group: 'The vehicle'
		},
		{ name: 'distance', label: `On the dial now (${u.many})`, type: 'number', min: 0, max: DIAL_MOST, value: v?.distance ?? undefined, group: 'Service' }, {
			name: 'service_every', label: `Service every (${u.many})`, type: 'number', min: 1, max: LIMITS.every,
			value: v?.service_every ?? undefined, hint: 'Writing down a service then sets when the next one is due.', group: 'Service'
		},
		{ name: 'service_at', label: `Next service at (${u.many})`, type: 'number', min: 0, max: DIAL_MOST, value: v?.service_at ?? undefined, group: 'Service' },
		...(cur
			? [
				{
					name: 'rate', label: `What 100 ${u.many} cost you (${cur})`, type: 'text' as const,
					value: v?.rate_cents ? moneyInputText(v.rate_cents) : '',
					hint: 'Fuel, tires and wear. For a rate of 72.5 cents, write 72.50. A trip’s cost is worked out from it and shows in reports, never on a bill.',
					group: 'What it costs'
				},
				{ name: 'trip', label: `What each trip costs besides (${cur})`, type: 'text' as const, value: v?.trip_cents ? moneyInputText(v.trip_cents) : '', group: 'What it costs' }
			]
			: []),
		{ name: 'notes', label: 'Notes', type: 'textarea', max: 2000, value: v?.notes, hint: 'Where the keys are, what it won’t fit under.', group: 'Notes', hideLabel: true }
	];
}
/** Reads the boxes about a vehicle. Money boxes that weren't shown keep what is there. */
async function readDetails(ctx: Act, v?: Vehicle): Promise<Done<{ d: Details }>> {
	const f = ctx.form, no = (message: string, field: string) => ({ ok: false as const, message, field });
	const n = (k: string, min: number, max: number) => {
		const t = str(f, k, 20).replace(/,/g, '');
		if (!t) return null;
		const x = Number(t);
		return Number.isInteger(x) && x >= min && x <= max ? x : NaN;
	};
	const whole = {
		seats: n('seats', 1, LIMITS.seats), payload: n('payload', 0, LIMITS.payload), distance: n('distance', 0, DIAL_MOST),
		service_every: n('service_every', 1, LIMITS.every), service_at: n('service_at', 0, DIAL_MOST)
	};
	for (const [k, x] of Object.entries(whole)) if (Number.isNaN(x)) return no('Write a whole number.', k);
	const money = (k: string, was: number) => (f.has(k) ? (str(f, k, 30) ? parseMoney(str(f, k, 30), 10_000_000) : 0) : was),
		rate = money('rate', v?.rate_cents ?? 0),
		trip = money('trip', v?.trip_cents ?? 0);
	if (rate === null) return no('Write an amount like 72.50.', 'rate');
	if (trip === null) return no('Write an amount like 25.00.', 'trip');
	return { ok: true, d: { plate: str(f, 'plate', 20), inside: str(f, 'inside', 80), notes: str(f, 'notes', 2000), ...whole, rate_cents: rate, trip_cents: trip } };
}
const addPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const kits = await ctx.db.all<{ id: number; name: string }>(
			`SELECT k.id, k.name FROM kits k WHERE k.status <> 'retired' AND NOT EXISTS (SELECT 1 FROM p_vehicles_cars v WHERE v.kit_id = k.id AND v.removed_at IS NULL) ORDER BY lower(k.name) LIMIT 2000`
		),
			details = await detailFields(ctx),
			had = intOf(ctx.url.searchParams, 'kit');
		return { title: 'Add a vehicle', up: back, intro: 'A vehicle is a kit with wheels. It gets one label, what lives in it goes out and comes back with it, and it is never in two places at once.', blocks: [
			...(had ? [] : [{ type: 'form', action: 'add', submit: 'Add the vehicle', layout: 'groups', fields: [
				{ name: 'name', label: 'Name', type: 'text', max: 80, required: true, hint: 'What everybody calls it: “Sprinter”, “Grip truck 2”.', group: 'The vehicle' },
				{
					name: 'kind', label: 'Kind, when any one of several will do', type: 'text', max: 80,
					hint: 'With “Cargo van” on three vans, a booking asks for a cargo van and you decide which. Left empty, this one is booked by its own name.',
					group: 'The vehicle'
				}, ...details
			] } as Block]),
			...(kits.length
				? [{
					type: 'fold', id: 'kit', title: 'It is a kit here already', open: !!had,
					blocks: [{
						type: 'form', action: 'add', submit: 'Make it a vehicle',
						fields: [{
							name: 'kit', label: 'Kit', type: 'select', required: true, search: true, value: had ?? undefined,
							options: kits.map((k) => ({ value: k.id, label: k.name })), hint: 'Its label, its gear and its bookings stay as they are.'
						}]
					}]
				} as Block]
				: [])
		] };
	},
	actions: {
		async add(ctx) {
			const kitId = intOf(ctx.form, 'kit'), read = await readDetails(ctx);
			if (!read.ok) return bad(ctx.form, read);
			const r = await addVehicle(ctx, { name: str(ctx.form, 'name', 80), kind: str(ctx.form, 'kind', 80), kitId }, read.d);
			return r.ok ? { redirect: `${one(r.id)}&saved=added` } : bad(ctx.form, r);
		}
	}
};

// ---------- one vehicle ----------

/** How many loadouts have a button of their own at the top of a vehicle's page; the list below books the rest. */
const ON_TOP = 3;
const SAID: Record<string, string> = {
	added: 'It is a vehicle now. Its label is on the list to print. Put what lives in it into its kit, and add the papers that run out.',
	1: 'Saved.', paper: 'The paper is saved.', log: 'Written down.', away: 'It is kept off the road then.',
	free: 'It can be booked then again.', loadout: 'The loadouts are saved.', gone: 'Removed.'
};
const loadWords = (p: Loadout) => {
	const n = p.parts.reduce((x, y) => x + y.qty, 0);
	return p.words
		|| `${n} ${n === 1 ? 'piece' : 'pieces'}: ${p.parts.slice(0, 3).map((x) => (x.qty > 1 ? `${x.qty} × ${x.name}` : x.name)).join(', ')}${p.parts.length > 3 ? ` and ${p.parts.length - 3} more` : ''}`;
};
const driverOf = (t: Pick<Trip, 'driver'> & { staff: string | null }) => t.staff ?? (t.driver || '—');
const tripRow = (
	t: Trip & { staff: string | null; who: string; pickup_at: string; return_at: string; vehicle: string }, ctx: PageContext,
	cur: string | null, named: boolean
): { cells: Cell[] } => ({ cells: [
	...(named ? [{ text: t.vehicle, href: one(t.vehicle_id) }] : []), {
		text: `${t.out_at ? '' : 'Planned: '}${span(t.out_at ?? t.pickup_at, t.back_at ?? t.return_at, ctx.zone)}`,
		href: `${HOME}/trip?booking=${t.booking_id}&vehicle=${t.vehicle_id}`
	}, { text: t.who, href: `/bookings/${t.booking_id}` }, driverOf(t),
	t.distance_out !== null && t.distance_back !== null
		? far(t.distance_back - t.distance_out)
		: '—', ...(cur ? [t.cost_cents !== null ? formatMoney(t.cost_cents, cur) : '—'] : []), t.back_at ? 'Back' : t.out_at ? { text: 'Out', status: 'out' } : 'Planned'
] });
const TRIPS = `SELECT t.*, s.name AS staff, w.name AS who, b.pickup_at, b.return_at, k.name AS vehicle FROM ${TRIP} t JOIN bookings b ON b.id = t.booking_id JOIN borrowers w ON w.id = b.borrower_id JOIN p_vehicles_cars v ON v.id = t.vehicle_id JOIN kits k ON k.id = v.kit_id LEFT JOIN staff s ON s.id = t.driver_id`;
type TripShown = Trip & { staff: string | null; who: string; pickup_at: string; return_at: string; vehicle: string };
const nums = (t: TripShown): TripShown => {
	for (const k of ['id', 'vehicle_id', 'booking_id', 'distance_out', 'distance_back', 'cost_cents'] as const) if (t[k] !== null) (t[k] as number) = Number(t[k]);
	return t;
};
const tripColumns = (ctx: PageContext, cur: string | null, named: boolean) => [...(named ? ['Vehicle'] : []), 'When', 'For', 'Driver', cap(units(ctx.settings).many), ...(cur ? ['Cost'] : []), 'Now'];
const cap = (w: string) => w[0].toUpperCase() + w.slice(1);

async function vehicleLoad(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id'), v = await vehicleOf(ctx.db, id);
	if (!v || v.removed_at) return {
		title: 'Vehicle', up: back,
		blocks: [notice('error', 'That vehicle isn’t here', v ? 'It isn’t kept as a vehicle any more. Its kit is still under Kits.' : 'It may have been removed.')]
	};
	const u = units(ctx.settings),
		cur = await currencyOf(ctx.core),
		admin = ctx.staffRole === 'admin',
		today = toDay(ctx.now, ctx.zone),
		saved = ctx.url.searchParams.get('saved') ?? '',
		word = booking(ctx);
	const [where, sheet, load, log, trips, offered, every, blocked] = [
		await whereIs(ctx, v), await papers(ctx.db, v.id),
		await ctx.db.all<{ name: string; option: string | null; n: number }>(
			`SELECT m.name, o.name AS option, count(*) AS n FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN model_options o ON o.id = i.option_id WHERE i.kit_id = ? GROUP BY m.name, o.name ORDER BY lower(m.name), o.name`,
			v.kit_id
		),
		await ctx.db.all<{ id: number; kind: string; at: string; distance: number | null; cents: number; note: string; who: string | null }>(
			`SELECT l.*, s.name AS who FROM ${LOG} l LEFT JOIN staff s ON s.id = l.by_staff WHERE l.vehicle_id = ? ORDER BY l.at DESC, l.id DESC LIMIT 100`,
			v.id
		),
		(await ctx.db.all<TripShown>(`${TRIPS} WHERE t.vehicle_id = ? ORDER BY coalesce(t.out_at, b.pickup_at) DESC, t.id DESC LIMIT 10`, v.id)).map(nums),
		await loadoutsOf(ctx, v.id), await allLoadouts(ctx.core), await ctx.db.all<Away>(
			`SELECT * FROM ${AWAY} WHERE vehicle_id = ? AND (weekly = 1 OR end_at > ?) ORDER BY start_at, id`, v.id, ctx.now.toISOString()
		)
	];
	const next = await ctx.db.all<{ id: number; who: string; pickup_at: string; return_at: string }>(
		`SELECT b.id, w.name AS who, b.pickup_at, b.return_at FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers w ON w.id = b.borrower_id WHERE l.kit_model_id = ? AND l.qty > 0 AND b.status = 'reserved' ORDER BY b.pickup_at, b.id LIMIT 20`,
		v.kit_model_id
	);
	const book = `/bookings/new?k_${v.kit_model_id}=1`, bodyOnly = load.reduce((n, l) => n + Number(l.n), 0) < 2;
	const blocks: Block[] = [
		...(SAID[saved] ? [notice('ok', SAID[saved])] : []),
		...sheet.filter((p) => paperState(p, today) !== 'fine').map((p) =>
			notice(
				paperState(p, today) === 'over' ? 'error' : 'warn', `${paperName(p)} ${paperWords(p, today)}`,
				`The last day is ${paperDay(p.runs_out)}. Write the new day under Papers once it is renewed.`
			)),
		...(serviceDue(v) ? [notice('warn', 'Service is due', `It was to have one at ${far(v.service_at!)} ${u.many}, and the dial says ${far(v.distance!)}. Write it down below when it is done.`)] : []),
		{ type: 'facts', items: [
			{ label: 'Now', value: where.text }, { label: 'License plate', value: v.plate }, {
				label: 'Booked as', value: v.kind !== v.name ? v.kind : ''
			}, { label: 'Seats', value: v.seats ? String(v.seats) : '' }, {
				label: 'May carry', value: v.payload ? `${far(v.payload)} ${u.weight}` : ''
			}, { label: 'Room inside', value: v.inside },
			{ label: 'On the dial', value: v.distance !== null ? `${far(v.distance)} ${u.many}` : '' }, { label: 'Next service', value: v.service_at !== null ? `At ${far(v.service_at)} ${u.many}` : '' }, {
				label: 'What a trip costs',
				value: cur && (v.rate_cents || v.trip_cents)
					? [v.rate_cents ? `${formatMoney(v.rate_cents, cur)} for each 100 ${u.many}` : '', v.trip_cents ? `${formatMoney(v.trip_cents, cur)} a trip` : ''].filter(Boolean).join(' and ')
					: ''
			}
		].filter((f) => f.value) },
		...(v.notes ? [{ type: 'text' as const, text: v.notes }] : []),
		{
			type: 'links', style: 'buttons',
			items: [
				{ label: `Book ${v.kind !== v.name ? `a ${v.kind}` : v.name}`, href: book, primary: true },
				...offered.slice(0, ON_TOP).map((p) => ({ label: `Book it with ${p.name}`, href: `${book}&s_${p.id}=1` })),
				{ label: 'Its kit and label', href: `/kits/${v.kit_id}` },
				...(where.href ? [{ label: `Open ${word} #${v.out}`, href: where.href }] : [])
			]
		},
		{ type: 'section', id: 'load', title: 'What lives in it', blocks: [
			{
				type: 'text', muted: true,
				text: bodyOnly
					? 'Nothing yet but the vehicle itself. Put gear into its kit, and one scan takes everything out with it. Coming back, each piece is scanned, or all of it at once, and what is missing stays on the list.'
					: 'Goes out and comes back with it, on every list and in every count. One scan takes it all out.'
			},
			...(bodyOnly
				? []
				: [{
					type: 'table' as const, caption: 'What lives in it', columns: ['Gear', 'How many'], figures: [1],
					rows: load.map((l) => ({ cells: [l.option ? `${l.name} (${l.option})` : l.name, Number(l.n)] }))
				}]),
			{ type: 'links', style: 'plain', items: [{ label: 'Change what lives in it', href: `/kits/${v.kit_id}` }] }
		] },
		{ type: 'section', id: 'loadouts', title: 'Loadouts', blocks: every === null || every === undefined
			? [{ type: 'text', muted: true, text: 'A loadout is gear that goes with it for one kind of job, like “Three-camera live”. Install Packages to make them.' }]
			: [
				{
					type: 'table', caption: 'Loadouts', columns: ['Loadout', 'What it adds'],
					empty: 'None yet. A loadout is a package of gear for one kind of job, booked with the vehicle in one press.',
					rows: offered.map((p, i) =>
						({
							cells: [i < ON_TOP ? p.name : { text: `Book it with ${p.name}`, href: `${book}&s_${p.id}=1` }, loadWords(p)],
							...(admin ? { actions: [{ label: 'Stop offering', name: `Stop offering ${p.name}`, action: 'unoffer', values: { id: v.id, package: p.id } }] } : {})
						}))
				},
				...(admin && every.some((p) => !offered.some((o) => o.id === p.id))
					? [{
						type: 'form' as const, action: 'offer', submit: 'Offer it', inline: true,
						fields: [
							hidden('id', v.id),
							{
								name: 'package', label: 'Offer a package as a loadout', type: 'select' as const, required: true, search: true,
								options: every.filter((p) => !offered.some((o) => o.id === p.id)).map((p) => ({ value: p.id, label: p.name }))
							}
						]
					}]
					: []),
				...(admin ? [{ type: 'links' as const, style: 'plain' as const, items: [{ label: 'Make a package', href: '/p/packages' }] }] : [])
			] as Block[] },
		{ type: 'section', id: 'papers', title: 'Papers', blocks: [
			{
				type: 'table', caption: 'Papers', columns: ['Paper', 'Good through', ''],
				empty: 'None yet. Write the day its inspection, insurance or registration runs out, and you are told ahead.',
				rows: sheet.map((p) =>
					({
						cells: [paperName(p), paperDay(p.runs_out), { text: paperWords(p, today), tone: tone(p, today) }],
						actions: [{
							label: 'Remove', name: `Remove ${paperName(p)}`, action: 'unpaper', values: { id: v.id, paper: p.id },
							confirm: `Remove ${paperName(p)}? Nobody is told about it any more.`, tone: 'danger' as const
						}]
					}))
			},
			...sheet.map((p): Block =>
				({ type: 'fold', id: `paper-${p.id}`, title: `Renew or change ${paperName(p).toLowerCase()}`, blocks: [{ type: 'form', action: 'paper', submit: 'Save', fields: paperFields(v.id, p) }] })),
			{ type: 'fold', id: 'paper', title: 'Add a paper', blocks: [{ type: 'form', action: 'paper', submit: 'Add the paper', fields: paperFields(v.id) }] }
		] },
		{ type: 'section', id: 'trips', title: 'Trips', blocks: [
			...(next.length
				? [{
					type: 'table' as const, caption: v.kind !== v.name ? `Coming up for any ${v.kind}` : 'Coming up',
					columns: ['When', 'For', 'Trip'],
					rows: next.map((b) =>
						({ cells: [span(b.pickup_at, b.return_at, ctx.zone), { text: b.who, href: `/bookings/${b.id}` }, { text: 'Driver and dial', href: `${HOME}/trip?booking=${b.id}&vehicle=${v.id}` }] }))
				}]
				: []),
			{
				type: 'table', caption: 'The last trips', columns: tripColumns(ctx, cur, false),
				empty: `None yet. A trip starts by itself when its label is scanned out on a ${word}.`, figures: cur ? [3, 4] : [3],
				rows: trips.map((t) => tripRow(t, ctx, cur, false))
			},
			...(trips.length === 10 ? [{ type: 'links' as const, style: 'plain' as const, items: [{ label: 'Every trip', href: `${HOME}/trips?vehicle=${v.id}` }] }] : [])
		] },
		{ type: 'section', id: 'log', title: 'Service, fuel and costs', blocks: [
			{
				type: 'table', caption: 'Service, fuel and costs', columns: ['Day', 'What', cap(u.many), ...(cur ? ['Paid'] : []), 'Note', 'By'],
				figures: cur ? [2, 3] : [2], empty: 'Nothing written down yet.',
				rows: log.map((l) =>
					({
						cells: [
							day(l.at, 'UTC'), LOGGED[l.kind], l.distance !== null ? far(Number(l.distance)) : '—',
							...(cur ? [Number(l.cents) ? formatMoney(Number(l.cents), cur) : '—'] : []), l.note || '—', l.who ?? '—'
						],
						...(admin
							? { actions: [{
								label: 'Remove', name: `Remove ${LOGGED[l.kind]}, ${day(l.at, 'UTC')}`, action: 'unlog',
								values: { id: v.id, line: Number(l.id) }, confirm: 'Remove this line for good?', tone: 'danger' as const
							}] }
							: {})
					}))
			},
			{
				type: 'fold', id: 'write', title: 'Write one down',
				blocks: [{
					type: 'form', action: 'log', submit: 'Write it down',
					fields: [
						hidden('id', v.id),
						{ name: 'kind', label: 'What', type: 'select', required: true, value: 'service', options: Object.entries(LOGGED).map(([value, label]) => ({ value, label })) },
						{ name: 'at', label: 'Day', type: 'date', required: true, value: today },
						{ name: 'distance', label: `On the dial (${u.many})`, type: 'number', min: 0, max: DIAL_MOST },
						...(cur ? [{ name: 'cost', label: `Paid (${cur})`, type: 'text' as const }] : []), { name: 'note', label: 'Note', type: 'text', max: 300 }
					]
				}]
			}
		] },
		{ type: 'section', id: 'away', title: 'Off the road', blocks: [
			{
				type: 'table', caption: 'Times it can’t be booked', columns: ['When', 'Why'], empty: 'It can be booked at any time.',
				rows: blocked.map((a) =>
					({
						cells: [Number(a.weekly) ? `${weeklyWords(a, ctx.zone)}, each week from ${day(a.start_at, ctx.zone)}` : span(a.start_at, a.end_at, ctx.zone), a.why || '—'],
						actions: [{
							label: 'Remove', name: `Remove ${span(a.start_at, a.end_at, ctx.zone)}`, action: 'free',
							values: { id: v.id, away: Number(a.id) }, confirm: `Let ${v.name} be booked then again?`
						}]
					}))
			},
			{
				type: 'fold', id: 'block', title: 'Keep it off the road',
				blocks: [{
					type: 'form', action: 'away', submit: 'Keep it off the road',
					fields: [
						hidden('id', v.id), { name: 'start', label: 'From', type: 'datetime', required: true },
						{ name: 'end', label: 'Until', type: 'datetime', required: true },
						{ name: 'weekly', label: 'Again each week', type: 'checkbox', value: false }, { name: 'why', label: 'Why', type: 'text', max: 120 }
					]
				}]
			}
		] },
		...(admin ? [
			{
				type: 'fold', id: 'details', title: 'Change details',
				blocks: [{ type: 'form', action: 'save', submit: 'Save', layout: 'groups', fields: [hidden('id', v.id), ...(await detailFields(ctx, v))] }]
			} as Block,
			{
				type: 'fold', id: 'stop', title: 'Stop keeping it as a vehicle',
				blocks: [{
					type: 'table', caption: 'Stop', columns: ['Vehicle', 'What happens'],
					rows: [{
						cells: [v.name, `Its kit, its gear and its ${lw(ctx.terms.bookings, 'bookings')} stay, and so do its trips in the reports. To sell it, retire the kit too.`],
						actions: [{ label: 'Stop keeping it as a vehicle', action: 'drop', values: { id: v.id }, confirm: `Stop keeping ${v.name} as a vehicle?`, tone: 'danger' }]
					}]
				}]
			} as Block
		] : [])
	];
	return { title: v.name, up: back, blocks };
}
const LOGGED: Record<string, string> = { service: 'Service or repair', fuel: 'Fuel or charging', other: 'Something else' };
const weeklyWords = (a: Away, zone: string) => {
	const w = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'long', timeZone: zone }),
		t = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
	return w(a.start_at) === w(a.end_at) ? `${w(a.start_at)} ${t(a.start_at)} to ${t(a.end_at)}` : `${w(a.start_at)} ${t(a.start_at)} to ${w(a.end_at)} ${t(a.end_at)}`;
};
const paperFields = (id: number, p?: Paper): FieldBlock[] => [
	hidden('id', id), ...(p ? [hidden('paper', p.id)] : []), {
		name: 'kind', label: 'What it is', type: 'select', required: true, value: p?.kind ?? 'inspection',
		options: Object.entries(PAPERS).map(([value, label]) => ({ value, label }))
	},
	{
		name: 'name', label: 'Its name or number', type: 'text', max: 80, value: p?.name,
		hint: 'Needed for something else, like a lift gate certificate.'
	}, { name: 'runs_out', label: 'Good through', type: 'date', required: true, value: p?.runs_out }, {
		name: 'warn_days', label: 'Say so this many days ahead', type: 'number', required: true, min: 0, max: 365, value: p?.warn_days ?? 30
	}
];

const vehiclePage: PluginPage = {
	record: { kind: 'vehicle', name: 'A vehicle', named: namedBy('p_vehicles_cars', "(SELECT k.name FROM kits k WHERE k.id = kit_id)") },
	load: vehicleLoad,
	adminActions: ['save', 'drop', 'offer', 'unoffer', 'unlog'],
	actions: {
		async save(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, v = await vehicleOf(ctx.db, id), read = await readDetails(ctx, v);
			if (!read.ok) return bad(ctx.form, read);
			const r = await changeVehicle(ctx, id, read.d);
			return r.ok ? { redirect: `${one(id)}&saved=1` } : bad(ctx.form, r);
		},
		async drop(ctx) { const r = await dropVehicle(ctx, intOf(ctx.form, 'id') ?? 0); return r.ok ? { redirect: `${HOME}?saved=dropped` } : r; },
		async paper(ctx) {
			const f = ctx.form, id = intOf(f, 'id') ?? 0, warn = intOf(f, 'warn_days') ?? (str(f, 'warn_days', 5) === '0' ? 0 : NaN);
			if (!(warn >= 0 && warn <= 365)) return bad(f, { message: 'From 0 to 365 days.', field: 'warn_days' });
			const r = await savePaper(ctx, id, intOf(f, 'paper'), { kind: str(f, 'kind', 20), name: str(f, 'name', 80), runs_out: str(f, 'runs_out', 10), warn_days: warn });
			return r.ok ? { redirect: `${one(id)}&saved=paper#papers`, id: r.id } : bad(f, r);
		},
		async unpaper(ctx) { const r = await dropPaper(ctx, intOf(ctx.form, 'paper') ?? 0); return r.ok ? { redirect: `${one(r.vehicleId)}&saved=gone#papers` } : r; },
		async log(ctx) {
			const f = ctx.form, id = intOf(f, 'id') ?? 0, d = str(f, 'distance', 12).replace(/,/g, ''), cents = str(f, 'cost', 30) ? parseMoney(str(f, 'cost', 30), 100_000_000) : 0;
			if (d && !(Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= DIAL_MOST)) return bad(f, { message: 'Write a whole number.', field: 'distance' });
			if (cents === null) return bad(f, { message: 'Write an amount like 84.20.', field: 'cost' });
			const r = await addLog(ctx, id, { kind: str(f, 'kind', 20), at: str(f, 'at', 10), distance: d ? Number(d) : null, cents, note: str(f, 'note', 300) });
			return r.ok ? { redirect: `${one(id)}&saved=log#log` } : bad(f, r);
		},
		async unlog(ctx) { const r = await dropLog(ctx, intOf(ctx.form, 'line') ?? 0); return r.ok ? { redirect: `${one(r.vehicleId)}&saved=gone#log` } : r; },
		async away(ctx) {
			const f = ctx.form,
				id = intOf(f, 'id') ?? 0,
				r = await blockVehicle(ctx, id, { start: parseWall(str(f, 'start'), ctx.zone), end: parseWall(str(f, 'end'), ctx.zone), weekly: !!f.get('weekly'), why: str(f, 'why', 120) });
			return r.ok ? { redirect: `${one(id)}&saved=away#away` } : bad(f, r);
		},
		async free(ctx) { const r = await unblock(ctx, intOf(ctx.form, 'away') ?? 0); return r.ok ? { redirect: `${one(r.vehicleId)}&saved=free#away` } : r; },
		async offer(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, r = await offerLoadout(ctx, id, intOf(ctx.form, 'package') ?? 0, true);
			return r.ok ? { redirect: `${one(id)}&saved=loadout#loadouts` } : bad(ctx.form, r);
		},
		async unoffer(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0, r = await offerLoadout(ctx, id, intOf(ctx.form, 'package') ?? 0, false);
			return r.ok ? { redirect: `${one(id)}&saved=loadout#loadouts` } : r;
		}
	}
};

// ---------- trips ----------

const tripPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams, bid = intOf(p, 'booking'), b = bid ? await ctx.core.booking(bid) : undefined, word = booking(ctx);
		if (!b) return { title: 'Trip', up: back, blocks: [notice('error', `That ${word} isn’t here`)] };
		const on = await onBooking(ctx.db, b.id),
			want = intOf(p, 'vehicle'),
			v = (want ? on.find((x) => x.id === want) ?? (await tripOf(ctx.db, want, b.id) ? await vehicleOf(ctx.db, want) : undefined) : undefined) ?? on.find((x) => x.sure) ?? on[0];
		const up = { label: `${cap(word)} #${b.id}`, href: `/bookings/${b.id}` };
		if (!v) return { title: 'Trip', up, blocks: [notice('info', `No vehicle is on this ${word}`, 'Add one to it as you add any other kit.')] };
		const t = await tripOf(ctx.db, v.id, b.id),
			u = units(ctx.settings),
			cur = await currencyOf(ctx.core),
			today = toDay(ctx.now, ctx.zone),
			team = await ctx.core.staff(),
			others = on.filter((x) => x.id !== v.id),
			live = b.status === 'reserved' || b.status === 'out',
			lasts = toDay(new Date(b.return_at), ctx.zone);
		const lapse = (await papers(ctx.db, v.id)).filter((x) => live && x.runs_out < lasts),
			have = live ? ((await ctx.core.use<Array<{ id: number }>>('packages', 'onBooking', { bookingId: b.id })) ?? []).map((x) => Number(x.id)) : [],
			offered = live ? (await loadoutsOf(ctx, v.id)).filter((x) => !have.includes(x.id)) : [];
		const fuel = [{ value: '', label: 'Not written' }, ...Object.entries(FUEL).map(([value, label]) => ({ value, label }))];
		return { title: `${v.name}, ${word} #${b.id}`, up, blocks: [
			...(p.get('saved') ? [notice('ok', 'The trip is saved.')] : []),
			...lapse.map((x) =>
				notice(
					x.runs_out < today ? 'error' : 'warn', `${v.name}: ${paperName(x).toLowerCase()} ${paperWords(x, today)}`,
					x.runs_out < today ? undefined : `It is due back ${when(b.return_at, ctx.zone)}, after that.`
				)),
			{
				type: 'facts',
				items: [
					{ label: 'For', value: b.borrower },
					{ label: 'When', value: span(t?.out_at ?? b.pickup_at, t?.back_at ?? b.return_at, ctx.zone) },
					{ label: 'License plate', value: v.plate },
					{ label: 'Now', value: t?.back_at ? `Back since ${when(t.back_at, ctx.zone)}` : t?.out_at ? 'Out' : 'Not out yet' },
					{ label: u.many === 'miles' ? 'Miles driven' : 'Kilometers driven', value: t && t.distance_out !== null && t.distance_back !== null ? far(t.distance_back - t.distance_out) : '' },
					{ label: 'What it cost', value: cur && t?.cost_cents ? formatMoney(t.cost_cents, cur) : '' }
				].filter((f) => f.value)
			},
			...(others.length
				? [{
					type: 'links' as const, style: 'plain' as const,
					items: others.map((x) =>
						({ label: x.kit_model_id === v.kit_model_id && !t?.out_at ? `Take ${x.name} instead` : `The trip of ${x.name}`, href: `${HOME}/trip?booking=${b.id}&vehicle=${x.id}` }))
				}]
				: []),
			{ type: 'form', id: 'trip', action: 'save', submit: 'Save the trip', layout: 'groups', fields: [
				hidden('booking', b.id), hidden('vehicle', v.id),
				{
					name: 'driver_id', label: 'Who drives', type: 'select', group: 'Driver', optionalText: false, value: t?.driver_id ?? '',
					options: [{ value: '', label: 'Nobody yet, or somebody else' }, ...team.map((s) => ({ value: s.id, label: s.name }))]
				}, { name: 'driver', label: 'Somebody else’s name', type: 'text', max: 80, value: t?.driver, group: 'Driver', optionalText: false, hint: 'A freelancer, or whoever picks it up.' },
				{
					name: 'distance_out', label: `On the dial (${u.many})`, type: 'number', min: 0, max: DIAL_MOST,
					value: t?.distance_out ?? v.distance ?? undefined, group: 'Going out'
				}, { name: 'fuel_out', label: 'In the tank', type: 'select', value: t?.fuel_out ?? '', options: fuel, group: 'Going out' },
				{
					name: 'distance_back', label: `On the dial (${u.many})`, type: 'number', min: 0, max: DIAL_MOST,
					value: t?.distance_back ?? undefined, group: 'Coming back'
				}, { name: 'fuel_back', label: 'In the tank', type: 'select', value: t?.fuel_back ?? '', options: fuel, group: 'Coming back' },
				{ name: 'note', label: 'Note', type: 'textarea', max: 1000, value: t?.note, group: 'Note', hint: 'A scratch, a parking ticket, where it is parked.' }
			] },
			...(offered.length
				? [{
					type: 'section' as const, id: 'loadouts', title: `Loadouts for ${v.name}`,
					blocks: [{
						type: 'table' as const, caption: 'Loadouts', columns: ['Loadout', 'What it adds'],
						rows: offered.map((x) => ({ cells: [{ text: `Add ${x.name}`, href: `/p/packages/booking?id=${b.id}&package=${x.id}#add` }, loadWords(x)] }))
					}]
				}]
				: []),
			{ type: 'links', style: 'plain', items: [{ label: `Open ${v.name}`, href: one(v.id) }] }
		] as Block[] };
	},
	actions: {
		async save(ctx) {
			const f = ctx.form, b = intOf(f, 'booking') ?? 0, v = intOf(f, 'vehicle') ?? 0;
			const dial = (k: string) => { const t = str(f, k, 12).replace(/,/g, ''); if (!t) return null; const n = Number(t); return Number.isInteger(n) && n >= 0 && n <= DIAL_MOST ? n : NaN; },
				out = dial('distance_out'),
				home = dial('distance_back');
			if (Number.isNaN(out)) return bad(f, { message: 'Write a whole number.', field: 'distance_out' });
			if (Number.isNaN(home)) return bad(f, { message: 'Write a whole number.', field: 'distance_back' });
			const r = await saveTrip(ctx, v, b, {
				driver_id: intOf(f, 'driver_id'), driver: str(f, 'driver', 80), distance_out: out, distance_back: home,
				fuel_out: str(f, 'fuel_out', 10), fuel_back: str(f, 'fuel_back', 10), note: str(f, 'note', 1000)
			});
			return r.ok ? { redirect: `${HOME}/trip?booking=${b}&vehicle=${v}&saved=1&id=${r.id}` } : bad(f, r);
		}
	}
};
const tripsPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams,
			only = intOf(p, 'vehicle'),
			show = p.get('show') === 'planned' ? 'planned' : p.get('show') === 'out' ? 'out' : '',
			all = await vehicles(ctx.db),
			cur = await currencyOf(ctx.core);
		const where = [
			only ? 't.vehicle_id = ?' : '1 = 1',
			show === 'planned'
				? "t.out_at IS NULL AND b.status = 'reserved' AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id AND l.kit_model_id = k.kit_model_id AND l.qty > 0)"
				: show === 'out' ? 't.out_at IS NOT NULL AND t.back_at IS NULL' : '1 = 1'
		].join(' AND ');
		const rows = (await ctx.db.all<TripShown>(`${TRIPS} WHERE ${where} ORDER BY coalesce(t.out_at, b.pickup_at) DESC, t.id DESC LIMIT 1000`, ...(only ? [only] : []))).map(nums);
		const to = (s: string) => `${HOME}/trips?${new URLSearchParams({ ...(only ? { vehicle: String(only) } : {}), ...(s ? { show: s } : {}) })}`;
		return { title: 'Trips', up: back, blocks: [
			{ type: 'links', style: 'choices', label: 'Show', items: [['', 'All'], ['out', 'Out now'], ['planned', 'Planned']].map(([k, label]) => ({ label, href: to(k), current: show === k })) } as Block,
			...(all.length > 1
				? [{
					type: 'form', method: 'get', inline: true, action: '', submit: 'Show', tone: 'quiet',
					fields: [
						...(show ? [hidden('show', show)] : []),
						{ name: 'vehicle', label: 'Vehicle', type: 'select', value: only ?? '', options: [{ value: '', label: 'All vehicles' }, ...all.map((v) => ({ value: v.id, label: v.name }))] }
					]
				} as Block]
				: []),
			{
				type: 'table', caption: 'Trips', columns: tripColumns(ctx, cur, true), figures: cur ? [4, 5] : [4],
				empty: 'None. A trip starts by itself when a vehicle’s label is scanned out.', rows: rows.map((t) => tripRow(t, ctx, cur, true))
			} as Block
		] };
	}
};
const papersPage: PluginPage = {
	async load(ctx) {
		const today = toDay(ctx.now, ctx.zone), rows = await papers(ctx.db);
		return {
			title: 'What runs out', up: back,
			intro: 'Inspections, insurance, registrations and anything else with a last day, the soonest first.',
			blocks: [{
				type: 'table', caption: 'Papers', columns: ['Vehicle', 'Paper', 'Good through', ''],
				empty: 'Nothing yet. Add a paper on a vehicle’s page.',
				rows: rows.map((p) => ({ cells: [{ text: p.vehicle, href: `${one(p.vehicle_id)}#papers` }, paperName(p), paperDay(p.runs_out), { text: paperWords(p, today), tone: tone(p, today) }] }))
			}]
		};
	}
};

export const pages: Record<string, PluginPage> = inSiteWords({
	'': { async load(ctx) {
		return { title: 'Vehicles', ...(await listLoad(ctx)), saved: ctx.url.searchParams.get('saved') === 'dropped' ? 'It isn’t kept as a vehicle any more. Its kit is still under Kits.' : '' };
	} },
	add: addPage, vehicle: vehiclePage, trip: tripPage, trips: tripsPage, papers: papersPage
});
