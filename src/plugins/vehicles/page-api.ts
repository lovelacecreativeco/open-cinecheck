// Vehicles in the API (opencinecheck.com/docs/developers/api): each button of its pages as an address, and its records read back.
import { nullable, S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, oneBox, textBox, timeBox, wholeBox, yesBox, type Box, type PageApi } from '../../lib/page-api.ts';
import { moneyInputText } from '../../lib/money.ts';
import { CAR, DIAL_MOST, FUEL, PAPERS } from './store.ts';

const only = (sql: string, description: string) => ({ sql, param: { type: 'integer' as const, description } });
const byVehicle = { vehicle_id: only('t.vehicle_id = ?', 'Only of this vehicle.') };
const DATE = { type: 'string', format: 'date' };
const about: Record<string, Box> = {
	plate: textBox('plate', 20), seats: wholeBox('seats', 1, 99), payload: wholeBox(
		'payload', 0, 999_999, 'In pounds or kilograms, as chosen in the plugin’s settings.'
	), inside: textBox('inside', 80, 'The room inside, in words.'), distance: wholeBox('distance', 0, DIAL_MOST, 'What the dial says, in miles or kilometers.'),
	service_every: wholeBox('service_every', 1, 999_999), service_at: wholeBox(
		'service_at', 0, DIAL_MOST, 'The distance its next service is due at.'
	), rate_cents: centsBox('rate', 'What 100 miles or kilometers cost, in cents.'), trip_cents: centsBox('trip', 'What each trip costs besides.'), notes: textBox('notes', 2000)
};
const kit = (col: string) => `(SELECT k.${col} FROM kits k WHERE k.id = t.kit_id)`;
const fuel = Object.keys(FUEL);
const tripBox: Record<string, Box> = {
	driver_id: idBox(
		'driver_id', 'Who of the staff drives.'
	), driver: textBox('driver', 80, 'Somebody else’s name.'), distance_out: wholeBox('distance_out', 0, DIAL_MOST), distance_back: wholeBox('distance_back', 0, DIAL_MOST), fuel_out: oneBox('fuel_out', fuel), fuel_back: oneBox('fuel_back', fuel), note: textBox('note', 1000)
};
export const pageApi: PageApi = {
	scope: 'vehicles',
	scopes: [
		{ key: 'vehicles:read', label: 'Read vehicles', hint: 'Vehicles, their papers and blocked times, trips with their drivers, and what was spent, from Vehicles.', permission: 'vehicles.use' },
		{ key: 'vehicles:write', label: 'Write trips, papers and services', hint: 'Who drives, what the dial says, papers, service and fuel, and days off the road.', permission: 'vehicles.use' },
		{ key: 'vehicles:manage', label: 'Add and change vehicles', hint: 'Add one, change its details, offer loadouts, stop keeping one.', permission: 'vehicles.admin' }
	],
	records: [
		{
			schema: 'Vehicle', word: 'vehicle', table: CAR, path: '/vehicles', where: 't.removed_at IS NULL',
			fields: {
				kit_id: ['t.kit_id', S.id], name: [kit('name'), S.str], code: [kit('code'), S.str], status: [kit('status'), S.str],
				kit_model_id: [kit('kit_model_id'), { ...S.id, description: 'What a booking asks for.' }], plate: ['t.plate', S.str],
				seats: ['t.seats', nullable(S.int)], payload: ['t.payload', nullable(S.int)], inside: ['t.inside', S.str],
				distance: ['t.distance', nullable(S.int)], service_every: ['t.service_every', nullable(S.int)],
				service_at: ['t.service_at', nullable(S.int)], rate_cents: ['t.rate_cents', S.int], trip_cents: ['t.trip_cents', S.int],
				notes: ['t.notes', S.str],
				out_on: ['(SELECT min(a.booking_id) FROM assignments a WHERE a.kit_id = t.kit_id AND a.in_at IS NULL)', { ...nullable(S.id), description: 'The booking it is out on now.' }]
			},
			list: { op: 'listVehicles', summary: 'List vehicles' }, get: { op: 'getVehicle', summary: 'One vehicle' }
		},
		{
			schema: 'VehicleTrip', word: 'trip', table: 'p_vehicles_trips', path: '/vehicle-trips',
			fields: {
				vehicle_id: ['t.vehicle_id', S.id], booking_id: ['t.booking_id', S.id], driver_id: ['t.driver_id', nullable(S.id)],
				driver: ['t.driver', S.str], out_at: ['t.out_at', nullable(S.time)], back_at: ['t.back_at', nullable(S.time)],
				distance_out: ['t.distance_out', nullable(S.int)], distance_back: ['t.distance_back', nullable(S.int)],
				fuel_out: ['t.fuel_out', S.str], fuel_back: ['t.fuel_back', S.str], note: ['t.note', S.str],
				cost_cents: ['t.cost_cents', nullable(S.int)]
			},
			list: {
				op: 'listVehicleTrips', summary: 'List trips',
				only: { ...byVehicle, booking_id: only('t.booking_id = ?', 'Only for this booking.') }
			}, get: { op: 'getVehicleTrip', summary: 'One trip' }
		},
		{
			schema: 'VehiclePaper', word: 'paper', table: 'p_vehicles_papers', path: '/vehicle-papers',
			fields: {
				vehicle_id: ['t.vehicle_id', S.id], kind: ['t.kind', { type: 'string', enum: Object.keys(PAPERS) }], name: ['t.name', S.str],
				good_through: ['t.runs_out', DATE], warn_days: ['t.warn_days', S.int]
			},
			list: {
				op: 'listVehiclePapers', summary: 'List papers and the day each runs out',
				only: { ...byVehicle, before: { sql: 't.runs_out < ?', param: { type: 'string', format: 'date', description: 'Only those that run out before this day.' } } }
			}
		},
		{
			schema: 'VehicleCost', word: 'line', table: 'p_vehicles_log', path: '/vehicle-costs',
			fields: {
				vehicle_id: ['t.vehicle_id', S.id], kind: ['t.kind', { type: 'string', enum: ['service', 'fuel', 'other'] }],
				day: ['substr(t.at, 1, 10)', DATE], distance: ['t.distance', nullable(S.int)], cost_cents: ['t.cents', S.int],
				note: ['t.note', S.str], staff_id: ['t.by_staff', nullable(S.id)]
			},
			list: { op: 'listVehicleCosts', summary: 'List services, fuel and other costs', only: byVehicle }
		},
		{
			schema: 'VehicleBlock', word: 'blocked time', table: 'p_vehicles_away', path: '/vehicle-blocks',
			fields: { vehicle_id: ['t.vehicle_id', S.id], start: ['t.start_at', S.time], end: ['t.end_at', S.time], weekly: ['t.weekly', S.yes], why: ['t.why', S.str] },
			list: { op: 'listVehicleBlocks', summary: 'List times vehicles are kept off the road', only: byVehicle }
		}
	],
	acts: [
		{
			op: 'addVehicle', path: '/vehicles', page: 'add', action: 'add', summary: 'Add a vehicle',
			description: 'With `kit_id` a kit that is here already becomes one; without it `name` is needed, and a kit with the vehicle in it is made.',
			takes: { name: textBox('name', 80), kind: textBox('kind', 80, 'What is booked when any one of several will do.'), kit_id: idBox('kit'), ...about },
			answers: 'Vehicle', which: 'made'
		},
		{
			op: 'updateVehicle', method: 'PATCH', path: '/vehicles/{id}', page: 'vehicle', action: 'save', id: 'id', idOf: 'The vehicle.', summary: 'Change a vehicle', description: 'What you leave out stays as it is. Its name and status are its kit’s: `PATCH /kits/{id}`.', takes: about, answers: 'Vehicle', undoes: true,
			fill: async (ctx, id) => {
				const v = await ctx.db.get<Record<string, unknown>>(
					`SELECT plate, seats, payload, inside, distance, service_every, service_at, rate_cents, trip_cents, notes FROM ${CAR} WHERE id = ?`,
					id ?? 0
				);
				return v ? { ...v, rate: moneyInputText(Number(v.rate_cents)), trip: moneyInputText(Number(v.trip_cents)) } : {};
			}
		},
		{
			op: 'removeVehicle', method: 'DELETE', path: '/vehicles/{id}', page: 'vehicle', action: 'drop', id: 'id', idOf: 'The vehicle.',
			summary: 'Stop keeping a kit as a vehicle', description: 'The kit, its gear and its bookings stay.', undoes: true
		},
		{
			op: 'offerLoadout', path: '/vehicles/{id}/loadouts', page: 'vehicle', action: 'offer', id: 'id', idOf: 'The vehicle.',
			summary: 'Offer a package as a loadout', takes: { package_id: idBox('package', '', true) }, answers: 'Vehicle'
		},
		{
			op: 'stopLoadout', path: '/vehicles/{id}/loadouts/stop', page: 'vehicle', action: 'unoffer', id: 'id', idOf: 'The vehicle.',
			summary: 'Stop offering a loadout', takes: { package_id: idBox('package', '', true) }, answers: 'Vehicle', undoes: true
		},
		{
			op: 'addVehiclePaper', path: '/vehicles/{id}/papers', page: 'vehicle', action: 'paper', id: 'id', idOf: 'The vehicle.',
			summary: 'Write a paper with the day it runs out',
			takes: {
				kind: oneBox('kind', Object.keys(PAPERS), '', true), name: textBox('name', 80),
				good_through: dayBox('runs_out', 'The last day it is good for.', true),
				warn_days: wholeBox('warn_days', 0, 365, 'Days ahead to say so; 30 when left out.')
			},
			fill: () => ({ warn_days: '30' }), answers: 'Vehicle'
		},
		{
			op: 'addVehicleCost', path: '/vehicles/{id}/costs', page: 'vehicle', action: 'log', id: 'id', idOf: 'The vehicle.',
			summary: 'Write down a service, fuel or another cost',
			takes: {
				kind: oneBox('kind', ['service', 'fuel', 'other'], '', true), day: dayBox('at', '', true),
				distance: wholeBox('distance', 0, DIAL_MOST, 'What the dial said.'), cost_cents: centsBox('cost'), note: textBox('note', 300)
			},
			answers: 'Vehicle'
		},
		{
			op: 'blockVehicle', path: '/vehicles/{id}/blocks', page: 'vehicle', action: 'away', id: 'id', idOf: 'The vehicle.',
			summary: 'Keep a vehicle off the road for a time', description: 'Refused when a booking needs it then.',
			takes: { start: timeBox('start', '', true), end: timeBox('end', '', true), weekly: yesBox('weekly', 'Again each week.'), why: textBox('why', 120) },
			answers: 'Vehicle'
		},
		{ op: 'removeVehiclePaper', method: 'DELETE', path: '/vehicle-papers/{id}', page: 'vehicle', action: 'unpaper', id: 'paper', idOf: 'The paper.', summary: 'Remove a paper', undoes: true },
		{
			op: 'removeVehicleCost', method: 'DELETE', path: '/vehicle-costs/{id}', page: 'vehicle', action: 'unlog', id: 'line',
			idOf: 'The line.', summary: 'Remove a line from a vehicle’s log', undoes: true
		},
		{
			op: 'unblockVehicle', method: 'DELETE', path: '/vehicle-blocks/{id}', page: 'vehicle', action: 'free', id: 'away',
			idOf: 'The blocked time.', summary: 'Let a vehicle be booked then again', undoes: true
		},
		{
			op: 'saveVehicleTrip', path: '/vehicle-trips', page: 'trip', action: 'save', summary: 'Write who drives and what the dial says', description: 'For a vehicle on a booking, before, during or after the trip. What you leave out stays as it is.', takes: {
				vehicle_id: idBox('vehicle', '', true), booking_id: idBox('booking', '', true), ...tripBox
			}, answers: 'VehicleTrip', undoes: true,
			fill: async (ctx, _id, sent) =>
				(await ctx.db.get<Record<string, unknown>>(
					'SELECT driver_id, driver, distance_out, distance_back, fuel_out, fuel_back, note FROM p_vehicles_trips WHERE vehicle_id = ? AND booking_id = ?',
					Number(sent.vehicle_id) || 0, Number(sent.booking_id) || 0
				))
					?? {}, which: 'made'
		}
	]
};
