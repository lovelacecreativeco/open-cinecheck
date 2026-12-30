// Vehicles' widgets for Home: what is on the road and leaves soon, and the papers that run out.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { AHEAD, daysOf, listOf } from '../home-kit.ts';
import { dayAt, span, toDay } from '../kit.ts';
import { paperName, papers, paperState, paperWords } from './store.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'road', title: 'Vehicles on the road', about: 'Which vehicles are out or leave soon, with whom, and who drives.', group: 'spaces', icon: 'van', choices: [AHEAD[1], AHEAD[0], AHEAD[2]], async load(ctx) {
		const until = dayAt(ctx.now, daysOf(ctx, 1), 0, 0, ctx.zone).toISOString();
		const rows = await ctx.db.all<{ booking: number; vehicle: string; who: string; from_at: string; return_at: string; driver: string }>(`SELECT * FROM (
			SELECT b.id AS booking, k.name AS vehicle, w.name AS who, coalesce(t.out_at, b.pickup_at) AS from_at, b.return_at, coalesce(s.name, t.driver) AS driver FROM p_vehicles_trips t JOIN p_vehicles_cars v ON v.id = t.vehicle_id JOIN kits k ON k.id = v.kit_id JOIN bookings b ON b.id = t.booking_id JOIN borrowers w ON w.id = b.borrower_id LEFT JOIN staff s ON s.id = t.driver_id WHERE t.back_at IS NULL AND v.removed_at IS NULL AND (t.out_at IS NOT NULL OR (b.status = 'reserved' AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id AND l.kit_model_id = k.kit_model_id AND l.qty > 0)))
			UNION ALL
			SELECT b.id, km.name, w.name, b.pickup_at, b.return_at, '' FROM booking_lines l JOIN kit_models km ON km.id = l.kit_model_id JOIN bookings b ON b.id = l.booking_id JOIN borrowers w ON w.id = b.borrower_id WHERE b.status = 'reserved' AND l.qty > 0 AND EXISTS (SELECT 1 FROM kits k JOIN p_vehicles_cars v ON v.kit_id = k.id WHERE k.kit_model_id = l.kit_model_id AND v.removed_at IS NULL AND k.status <> 'retired')
				AND NOT EXISTS (SELECT 1 FROM p_vehicles_trips t JOIN p_vehicles_cars v ON v.id = t.vehicle_id JOIN kits k ON k.id = v.kit_id WHERE t.booking_id = b.id AND k.kit_model_id = l.kit_model_id)
		) x WHERE from_at < ? ORDER BY from_at, booking LIMIT 500`, until);
		return listOf(
			ctx, 'Vehicles on the road',
			rows.map((r) =>
				({
					text: r.vehicle, note: `${r.who}${r.driver ? `, ${r.driver} drives` : ''}, ${span(r.from_at, r.return_at, ctx.zone)}`,
					href: `/bookings/${r.booking}`, ...(new Date(r.return_at) < ctx.now ? { tone: 'warn' as const } : {})
				})),
			{ empty: 'Every vehicle is here.', all: '/p/vehicles' }
		);
	} },
	{ key: 'papers', title: 'Vehicle papers that run out', about: 'Inspections, insurance and registrations to renew, the soonest first.', group: 'spaces', icon: 'alert', sizes: ['third', 'half'], async load(ctx) {
		const today = toDay(ctx.now, ctx.zone), rows = (await papers(ctx.db)).filter((p) => paperState(p, today) !== 'fine');
		return listOf(
			ctx, 'Vehicle papers that run out',
			rows.map((p) =>
				({
					text: p.vehicle, note: `${paperName(p)} ${paperWords(p, today)}`, href: `/p/vehicles/vehicle?id=${p.vehicle_id}`,
					tone: paperState(p, today) === 'over' ? 'error' as const : 'warn' as const
				})),
			{ empty: 'Nothing runs out soon.', all: '/p/vehicles/papers' }
		);
	} }
];
