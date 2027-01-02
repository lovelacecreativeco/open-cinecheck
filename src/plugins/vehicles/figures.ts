// Vehicles in the reports (opencinecheck.com/docs/plugins/dashboards): how much they are driven, by whom and for whom, and what that costs.
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';

interface Row { at: string; vehicle_id: number; booking_id: number; driver_id: number | null; far: number | null; cost_cents: number | null; out_at: string }
const back = (ctx: FigureContext) =>
	ctx.db.all<Row>(
		'SELECT back_at AS at, vehicle_id, booking_id, driver_id, distance_back - distance_out AS far, cost_cents, out_at FROM p_vehicles_trips WHERE back_at >= ? AND back_at < ?',
		...span(ctx)
	);
const WAYS = ['vehicle', 'driver', 'booking', 'weekday'];
const of = (r: Row) => ({ vehicle: r.vehicle_id, driver: r.driver_id, booking: r.booking_id });
/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [
	{
		key: 'vehicle', label: 'Vehicle',
		names: namesFrom('SELECT v.id, k.name AS label FROM p_vehicles_cars v JOIN kits k ON k.id = v.kit_id WHERE v.id IN (?)', (id) => `/p/vehicles/vehicle?id=${id}`)
	},
	{ key: 'driver', label: 'Driver', permission: 'staff', names: namesFrom('SELECT id, name AS label FROM staff WHERE id IN (?)') }
];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'trips', section: 'places', label: 'Trips', about: 'Trips of vehicles that came back in these days.', good: 'up', by: WAYS,
		load: async (ctx) => (await back(ctx)).map((r) => ({ at: r.at, value: 1, in: of(r) }))
	},
	{
		key: 'distance', section: 'places', label: 'Distance driven',
		about: 'Miles or kilometers, as chosen in the settings of Vehicles, on the day each trip came back. Trips with no reading aren’t in it.',
		by: WAYS,
		load: async (ctx) => (await back(ctx)).filter((r) => r.far !== null).map((r) => ({ at: r.at, value: Number(r.far), in: of(r) }))
	},
	{
		key: 'away', section: 'places', label: 'Days on the road',
		about: 'How long trips took, from the scan out to the scan back, on the day each came back.', unit: 'days', by: WAYS,
		load: async (ctx) => (await back(ctx)).map((r) => ({ at: r.at, value: (Date.parse(r.at) - Date.parse(r.out_at)) / 864e5, in: of(r) }))
	},
	{
		key: 'trip_cost', section: 'places', label: 'What trips cost',
		about: 'Each trip’s distance at the vehicle’s rate, and its fixed cost, on the day it came back.', unit: 'money', good: 'down',
		counts: 'cost', by: WAYS,
		load: async (ctx) => (await back(ctx)).filter((r) => r.cost_cents).map((r) => ({ at: r.at, value: Number(r.cost_cents), in: of(r) }))
	},
	{ key: 'spent', section: 'places', label: 'Spent on vehicles', about: 'Service, fuel and other costs written down in these days. Not counted in profit: the rate for each trip stands for them there.', unit: 'money', good: 'down', by: ['vehicle'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; vehicle_id: number; cents: number }>(
			'SELECT at, vehicle_id, cents FROM p_vehicles_log WHERE cents > 0 AND at >= ? AND at < ?', ...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: { vehicle: r.vehicle_id } })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'vehicles', section: 'places', title: 'Vehicles', about: 'How much each vehicle is driven, by whom, and whether its rate covers what it costs.', words: 'van truck car mileage fuel driver', figures: [
		'trips', 'distance', 'away', 'trip_cost', 'spent'
	],
		parts: [
			{ title: 'Distance by vehicle', figure: 'distance', by: 'vehicle' }, { title: 'Trips by driver', figure: 'trips', by: 'driver' },
			{ title: 'Spent by vehicle', figure: 'spent', by: 'vehicle' },
			{ title: 'What trips cost, by vehicle', figure: 'trip_cost', by: 'vehicle' }
		] }
];
