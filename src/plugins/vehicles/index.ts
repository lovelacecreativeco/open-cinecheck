// Vehicles: vans, trucks and cars the program lends or drives. Each one is a kit with wheels (one label, its load listed,
// booked like any kit), so the core's own rules keep it out of two bookings at once. This plugin adds the plate, papers
// that run out, days off the road, trips with their drivers and distance, and loadouts: packages offered with it.
import type { BusyTime, Plugin } from '../../lib/plugin-api.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { day, lw, span, toDay, when } from '../kit.ts';
import { dimensions, figures, reports } from './figures.ts';
import { homeWidgets } from './home.ts';
import { pageApi } from './page-api.ts';
import { pages } from './pages.ts';
import { far, ID, migrations, mostOfKind, ofKit, onBooking, paperName, papers, paperState, paperWords, serviceDue, TRIP, units, vehicles as allVehicles } from './store.ts';
import { cameBack, loadoutsOf, saidAtScan, warn, wentOut, whyNot } from './work.ts';

const HOME = `/p/${ID}`;
const trip = (booking: number, vehicle: number) => `${HOME}/trip?booking=${booking}&vehicle=${vehicle}` as const;
const PLANNED = `FROM ${TRIP} t JOIN bookings b ON b.id = t.booking_id WHERE t.driver_id = ? AND t.back_at IS NULL AND b.status IN ('reserved', 'out')`;

export const vehicles: Plugin = withPageApi({
	id: ID,
	name: 'Vehicles',
	description: 'Vans, trucks and cars, each with the gear that lives in it: booked in one press, scanned out with one label, and never in two places at once.',
	version: 1,
	category: 'Spaces',
	bestFor: ['rental', 'education', 'higher-ed'],
	icon: 'van',
	adds: [
		'A Vehicles page: where each one is, and its next two weeks', 'Loadouts: packages of gear offered with a vehicle',
		'A trip for each booking: who drives, the dial and the tank, going out and coming back',
		'A warning before an inspection, insurance or registration runs out, and when service is due',
		'Days a vehicle is kept off the road, once or each week'
	],
	worksWith: [{ id: 'packages', line: 'packages become loadouts, offered with a vehicle and booked with it in one press.' }],
	migrations,
	provides: {
		/** Trips somebody on staff drives between two instants. */
		busy: async (ctx, args): Promise<BusyTime[]> => {
			const a = (args ?? {}) as { from?: unknown; to?: unknown };
			const rows = await ctx.db.all<{ driver_id: number; booking_id: number; vehicle_id: number; name: string; start_at: string; end_at: string }>(
				`SELECT t.driver_id, t.booking_id, t.vehicle_id, k.name, coalesce(t.out_at, b.pickup_at) AS start_at, b.return_at AS end_at FROM ${TRIP} t JOIN bookings b ON b.id = t.booking_id JOIN p_vehicles_cars v ON v.id = t.vehicle_id JOIN kits k ON k.id = v.kit_id
				 WHERE t.driver_id IS NOT NULL AND t.back_at IS NULL AND b.status IN ('reserved', 'out') AND coalesce(t.out_at, b.pickup_at) < ? AND b.return_at > ? ORDER BY start_at, t.id LIMIT 2000`, String(a.to ?? ''), String(a.from ?? '')
			);
			return rows.map((r) => ({ staffId: Number(r.driver_id), start: r.start_at, end: r.end_at, what: `Drives ${r.name}`, bookingId: Number(r.booking_id), href: trip(Number(r.booking_id), Number(r.vehicle_id)) }));
		}
	},
	settings: [
		{ key: 'units', label: 'Distance and weight', type: 'text', default: 'us', options: [{ value: 'us', label: 'Miles and pounds' }, { value: 'metric', label: 'Kilometers and kilograms' }] },
		{ key: 'stop', label: 'Don’t let a vehicle go out with a paper that has run out', type: 'boolean', default: false, hint: 'Otherwise the check-out only says so.' },
		{
			key: 'tell', label: 'Who gets the email about papers and service', type: 'text', maxLength: 300, default: '',
			hint: 'One or more addresses, with commas between them. The email itself is switched on under Settings, Email, Automatic emails. Administrators see it under the bell either way.'
		}
	],
	autoEmails: [{
		key: 'due', on: false, label: 'Vehicle papers and service', when: 'A vehicle’s inspection, insurance or registration is about to run out, or its service is due', to: 'The addresses in the settings of Vehicles', without: 'Administrators still see it under the bell and on Home.',
		subject: '{{vehicle}}: {{what}} {{when}}', body: '{{vehicle}}: {{what}} {{when}}.\n\nOnce it is done, write the new day on the vehicle’s page, and this starts over.\n\n{{business}}',
		placeholders: [{ key: 'vehicle', label: 'its name' }, { key: 'what', label: 'what runs out, like Insurance' }, { key: 'when', label: 'when, like “runs out in 12 days”' }]
	}],
	events: [
		{ type: 'loadout_changed', label: 'What a vehicle is loaded with changes (Vehicles plugin)', actions: ['vehicle_loadout'], about: 'vehicle' },
		{ type: 'paper_removed', label: 'A paper is taken off a vehicle (Vehicles plugin)', actions: ['vehicle_paper_removed'], about: 'vehicle' },
		{ type: 'log_removed', label: 'A trip, cost or day off the road is taken off a vehicle (Vehicles plugin)', actions: ['vehicle_log_removed'], about: 'vehicle' },
		{ type: 'removed', label: 'A vehicle is deleted (Vehicles plugin)', actions: ['vehicle_removed'] },
		{ type: 'out', label: 'A vehicle goes out (Vehicles plugin)', actions: ['vehicle_out'], about: 'vehicle_trip' },
		{ type: 'back', label: 'A vehicle comes back (Vehicles plugin)', actions: ['vehicle_back'], about: 'vehicle_trip' },
		{ type: 'trip', label: 'A trip is planned or changed (Vehicles plugin)', actions: ['vehicle_trip'], about: 'vehicle_trip' },
		{ type: 'due', label: 'A vehicle’s paper runs out soon, or its service is due (Vehicles plugin)', actions: ['due_vehicles_due'], about: 'vehicle' },
		{ type: 'added', label: 'A vehicle is added (Vehicles plugin)', actions: ['vehicle_added'], about: 'vehicle' },
		{ type: 'logged', label: 'A service, fuel or cost is written down (Vehicles plugin)', actions: ['vehicle_logged'], about: 'vehicle' },
		{ type: 'blocked', label: 'A vehicle is kept off the road (Vehicles plugin)', actions: ['vehicle_blocked'], about: 'vehicle' },
		{ type: 'unblocked', label: 'A vehicle may go on the road again (Vehicles plugin)', actions: ['vehicle_unblocked'], about: 'vehicle' },
		{ type: 'changed', label: 'A vehicle’s details or papers change (Vehicles plugin)', actions: ['vehicle_changed', 'vehicle_paper'], about: 'vehicle' }
	],
	menu: [{
		label: 'Vehicles', href: HOME, group: 'spaces', icon: 'van',
		sub: [{ label: 'Trips', href: `${HOME}/trips` }, { label: 'What runs out', href: `${HOME}/papers` }, { label: 'Add a vehicle', href: `${HOME}/add`, admin: true }]
	}],
	pages,
	homeWidgets,
	figures, dimensions, reports,
	beforeUninstall: async ({ db }) => { const n = (await allVehicles(db)).length; return n ? `The plates, papers, trips and costs of ${n} ${n === 1 ? 'vehicle' : 'vehicles'}. Their kits stay.` : ''; },
	hooks: {
		availabilityRules: async (ctx, e) => (e.kitModelId ? await mostOfKind(ctx, e.kitModelId, new Date(e.pickupAt), new Date(e.returnAt), e.bookingId) : null),
		async beforeCheckout(ctx, e) {
			const v = await ofKit(ctx.db, e.kitId), b = v && (await ctx.core.booking(e.bookingId)), why = b && (await whyNot(ctx, v!, new Date(b.return_at)));
			return why ? { ok: false, reason: why, action: { label: `Open ${v!.name}`, href: `${HOME}/vehicle?id=${v!.id}` } } : { ok: true };
		},
		afterCheckout: (ctx, e) => wentOut(ctx, e.kitId, e.bookingId),
		afterCheckin: (ctx, e) => cameBack(ctx, e.assignmentId, e.bookingId),
		async afterCancel(ctx, e) { await ctx.db.run(`DELETE FROM ${TRIP} WHERE booking_id = ? AND out_at IS NULL`, e.bookingId); },
		async scanNotes(ctx, e) { const v = e.way === 'out' ? await ofKit(ctx.db, e.kitId) : undefined; return v ? await saidAtScan(ctx, v) : []; },
		async bookingNotices(ctx, e) {
			if (e.status !== 'reserved' && e.status !== 'out') return [];
			const on = await onBooking(ctx.db, e.bookingId), b = on.length ? await ctx.core.booking(e.bookingId) : undefined;
			if (!b) return [];
			const today = toDay(ctx.now, ctx.zone), last = toDay(new Date(b.return_at), ctx.zone), out = [];
			for (const v of on.filter((x) => x.sure)) {
				const p = (await papers(ctx.db, v.id)).filter((x) => x.runs_out < last);
				if (p.length) out.push({
					tone: p.some((x) => paperState(x, today) === 'over') ? 'error' as const : 'warn' as const,
					title: `${v.name}: ${p.map((x) => `${paperName(x).toLowerCase()} ${paperWords(x, today)}`).join(', ')}`,
					text: `It is due back ${when(b.return_at, ctx.zone)}.`, action: { label: `Open ${v.name}`, href: `${HOME}/vehicle?id=${v.id}` }
				});
			}
			return out;
		},
		async bookingLinks(ctx, e) {
			const on = await onBooking(ctx.db, e.bookingId), seen = new Set<number>(), links = [];
			// Of a kind with several and none chosen, one link is enough: the page has the others.
			for (const v of on) {
				if (!v.sure && seen.has(v.kit_model_id)) continue;
				seen.add(v.kit_model_id);
				const offers = e.status === 'reserved' && (await loadoutsOf(ctx, v.id)).length > 0;
				links.push({ label: v.sure ? `Trip of ${v.name}: driver, dial${offers ? ', loadouts' : ''}` : `Which ${v.kind}, and who drives`, href: trip(e.bookingId, v.id) });
			}
			return links;
		},
		// On the kit it is: what somebody asks of it at the door. The rest is a press away.
		async recordParts(ctx, e) {
			const v = e.kind === 'kit' ? await ofKit(ctx.db, e.id) : undefined;
			if (!v) return null;
			const today = toDay(ctx.now, ctx.zone), next = (await papers(ctx.db, v.id))[0], u = units(ctx.settings), due = serviceDue(v);
			return {
				title: 'Vehicle', link: { label: 'Trips, papers and loadouts', href: `${HOME}/vehicle?id=${v.id}` },
				blocks: [{
					type: 'facts', items: [
						{ label: 'Plate', value: v.plate || 'Not written down' },
						{
							label: 'Next paper to run out', value: next ? `${paperName(next)}: ${paperWords(next, today)} (${day(`${next.runs_out}T12:00:00Z`, 'UTC')})` : 'None written down',
							flagged: !!next && paperState(next, today) !== 'fine'
						},
						...(v.distance === null ? [] : [{ label: 'On the dial', value: `${far(v.distance)} ${u.short}` }]),
						...(v.service_at === null ? [] : [{ label: 'Next service', value: `${due ? 'Due since' : 'At'} ${far(v.service_at)} ${u.short}`, flagged: due }])
					]
				}]
			};
		},
		async bookingCosts(ctx, e) {
			if (!e.bookingIds.length) return [];
			const trips = await ctx.db.all<{ id: number; vehicle_id: number; booking_id: number; cost_cents: number | null; back_at: string | null; name: string }>(
				`SELECT t.id, t.vehicle_id, t.booking_id, t.cost_cents, t.back_at, k.name FROM ${TRIP} t JOIN p_vehicles_cars v ON v.id = t.vehicle_id JOIN kits k ON k.id = v.kit_id JOIN bookings b ON b.id = t.booking_id
				 WHERE (t.cost_cents > 0 OR (t.back_at IS NULL AND b.status IN ('reserved', 'out') AND (v.rate_cents > 0 OR v.trip_cents > 0))) AND t.booking_id IN (${e.bookingIds.map(() => '?').join(', ')}) ORDER BY t.id`,
				...e.bookingIds
			);
			// What a trip costs is known by the dial, when it is back.
			return trips.map((t) => {
				const it = { bookingId: Number(t.booking_id), href: trip(Number(t.booking_id), Number(t.vehicle_id)) };
				return t.cost_cents
					? { ...it, label: `Driving ${t.name}`, cents: Number(t.cost_cents), stage: t.back_at ? 'final' as const : 'agreed' as const }
					 : { ...it, label: `Driving ${t.name} is counted once it is back`, cents: 0, missing: true };
			});
		},
		async waiting(ctx) {
			if (ctx.staffRole !== 'admin') return null;
			const today = toDay(ctx.now, ctx.zone), over = new Set((await papers(ctx.db)).filter((p) => paperState(p, today) === 'over').map((p) => p.vehicle_id));
			for (const v of await allVehicles(ctx.db)) if (serviceDue(v)) over.add(v.id);
			return over.size ? { count: over.size, label: over.size === 1 ? 'vehicle needs a paper or a service' : 'vehicles need a paper or a service', href: HOME } : null;
		},
		async staffHolds(ctx, e) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n ${PLANNED}`, e.staffId))!.n);
			return n ? [{ key: 'trips', count: n, label: n === 1 ? '1 trip to drive' : `${n} trips to drive`, then: 'give', href: `${HOME}/trips?show=planned` }] : [];
		},
		async staffLeaves(ctx, e) {
			if (!e.keys.includes('trips')) return;
			const mine = await ctx.db.all<{ id: number; vehicle_id: number; booking_id: number; pickup_at: string; return_at: string }>(
				`SELECT t.id, t.vehicle_id, t.booking_id, b.pickup_at, b.return_at ${PLANNED} ORDER BY b.pickup_at, t.id`, e.staffId
			);
			for (const t of mine) {
				await ctx.db.run(`UPDATE ${TRIP} SET driver_id = ? WHERE id = ?`, e.to?.id ?? null, t.id);
				await ctx.core.audit('vehicle_trip', 'vehicle_trip', Number(t.id), { vehicle: Number(t.vehicle_id), booking: Number(t.booking_id), from: e.staffId });
			}
			if (!mine.length) return;
			return e.to
				? [`${e.to.name} drives ${mine.length === 1 ? '1 trip' : `${mine.length} trips`} now. Look at their days: two may be at the same time.`]
				: [`Nobody drives yet: ${mine.slice(0, 5).map((t) => `${lw(ctx.terms?.booking, 'booking')} #${t.booking_id}, ${span(t.pickup_at, t.return_at, ctx.zone)}`).join('; ')}${mine.length > 5 ? `; and ${mine.length - 5} more` : ''}.`];
		},
		async forgetPerson(ctx, e) { await ctx.db.run(`UPDATE ${TRIP} SET driver = '', note = '' WHERE booking_id IN (SELECT id FROM bookings WHERE borrower_id = ?)`, e.borrowerId); },
		tick: async (ctx) => { await warn(ctx); }
	}
}, pageApi);
