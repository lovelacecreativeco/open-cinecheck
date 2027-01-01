// What a visitor to a demo server finds: a rental house or a school in the middle of a working day, every date counted from
// today. It is made through the same doors people and apps use (`operate`, the booking and scanning functions), so what it
// shows is what the program makes. A part that can't be made is left out and said in the log; the rest still stands.
import { sql } from 'kysely';
import { all, get, nowIso, run } from '../db.ts';
import { hashPassword } from '../auth.ts';
import { addItems, categoryId, modelId } from '../catalog.ts';
import { createBooking, scanIn, scanOut } from '../custody.ts';
import { dropLabels } from '../label-queue.ts';
import { locationId } from '../locations.ts';
import { operate } from '../operate.ts';
import { addSamples } from '../sample-pictures.ts';
import { installPluginSet } from '../plugin-sets.ts';
import { setEnabled } from '../plugins.ts';
import { makeReadyRoles } from '../roles.ts';
import { setSetting } from '../settings.ts';
import { calendarDays, dayAt, setZone } from '../../format.ts';
import { DEMO_LATER, DEMO_PLUGINS, DEMO_SETTINGS, DEMO_WITHOUT, PLUGIN_SETS } from '../../plugin-sets.ts';
import { READY_ROLES } from '../../ready-roles.ts';
import { templateFor } from '../../templates.ts';

/** What a visitor can choose to try. */
export type DemoKind = 'rental' | 'school';
/** Both, in the order they are offered. */
export const DEMO_KINDS: DemoKind[] = ['rental', 'school'];
/** The password of everybody in the sample, said on the demo's page: the address and the words are made up. */
export const DEMO_PASSWORD = 'try the demo';
/** The sample's time zone. */
export const ZONE = 'America/New_York';

interface Gear { name: string; category: string; n: number; day?: number; place: string; blurb?: string }
interface Person { name: string; role: string }
/** A booking: who, what, and when it goes out and comes back, as days from today and an hour. `out`: how much of it is scanned out. */
interface Visit { who: string; gear: Array<[string, number]>; from: [number, number]; to: [number, number]; out?: 'all' | 'some'; back?: boolean; paid?: 'all' | 'half' | 'none'; note?: string }
interface Sample { name: string; template: string; set: string; people: Person[]; borrowers: string[]; gear: Gear[]; visits: Visit[]; first?: Visit[] }

const GEAR: Gear[] = [
	{ name: 'Camcorder', category: 'Cameras', n: 6, day: 4500, place: 'Cage, shelf 1', blurb: 'A compact HD camcorder with a battery, charger and a 64 GB card.' },
	{ name: 'Mirrorless camera', category: 'Cameras', n: 4, day: 8500, place: 'Cage, shelf 1', blurb: 'A full-frame mirrorless body with two batteries and a 128 GB card.' },
	{ name: 'Action camera', category: 'Cameras', n: 3, day: 2500, place: 'Cage, shelf 1' },
	{ name: 'Tripod', category: 'Grip', n: 8, day: 1250, place: 'Grip room, left wall', blurb: 'A fluid-head tripod for cameras up to 8 kg, with a quick-release plate.' },
	{ name: 'Gimbal stabilizer', category: 'Grip', n: 2, day: 4000, place: 'Cage, shelf 3', blurb: 'A three-axis gimbal for mirrorless cameras, with a quick-release plate.' },
	{ name: 'Slider', category: 'Grip', n: 2, day: 3500, place: 'Cage, shelf 3' },
	{ name: 'Light stand', category: 'Grip', n: 10, day: 800, place: 'Grip room, left wall' },
	{ name: 'Shotgun microphone', category: 'Audio', n: 4, day: 2000, place: 'Cage, shelf 2', blurb: 'A short shotgun microphone with a shock mount and windscreen.' },
	{ name: 'Wireless lavalier kit', category: 'Audio', n: 3, day: 3000, place: 'Cage, shelf 2' },
	{ name: 'Handheld recorder', category: 'Audio', n: 3, day: 1500, place: 'Cage, shelf 2' },
	{ name: 'Boom pole', category: 'Audio', n: 3, day: 1000, place: 'Grip room, left wall' },
	{ name: 'LED light panel', category: 'Lighting', n: 6, day: 3000, place: 'Cage, shelf 3', blurb: 'A bi-color LED panel with a stand mount and a battery plate.' }
];
/** What went out and came back in the weeks before, so that reports, histories and wear have something to say. */
const past = (who: string[]): Visit[] => [
	[-52, -49, 0, 'Camcorder', 2, 'Tripod', 2], [-47, -45, 1, 'Mirrorless camera', 1, 'Gimbal stabilizer', 1], [-41, -38, 2, 'LED light panel', 3, 'Light stand', 3],
	[-36, -34, 3, 'Shotgun microphone', 1, 'Boom pole', 1], [-31, -28, 0, 'Camcorder', 1, 'Wireless lavalier kit', 1], [-26, -24, 4, 'Mirrorless camera', 2, 'Tripod', 2],
	[-20, -17, 1, 'LED light panel', 2, 'Light stand', 2], [-15, -13, 5, 'Action camera', 2, 'Slider', 1], [-10, -8, 2, 'Camcorder', 2, 'Shotgun microphone', 1], [-6, -4, 0, 'Mirrorless camera', 1, 'Tripod', 1]
].map(([a, b, p, m1, n1, m2, n2]) => ({
	who: who[Number(p) % who.length], gear: [[String(m1), Number(n1)], [String(m2), Number(n2)]], from: [Number(a), 9], to: [Number(b), 17], out: 'all', back: true, paid: 'all'
}));

const SAMPLES: Record<DemoKind, Sample> = {
	rental: {
		name: 'Harbor Rentals', template: 'rental', set: 'rental', gear: GEAR,
		people: [
			{ name: 'Sam Rivera', role: 'admin' }, { name: 'Dana Brooks', role: 'Manager' }, { name: 'Luis Ortega', role: 'Counter' }, { name: 'Kim Tran', role: 'Prep Tech' },
			{ name: 'Priya Nair', role: 'Accounting' }, { name: 'Alex Moreau', role: 'Business Rep' }, { name: 'Robin Hale', role: 'View only' }
		],
		borrowers: ['Ada Park', 'Ben Ortiz', 'Maya Chen', 'Leo Grant', 'Nora Quinn', 'Theo Marsh'],
		visits: [
			{ who: 'Ada Park', gear: [['Camcorder', 2], ['Shotgun microphone', 1], ['LED light panel', 2], ['Light stand', 2]], from: [0, 9], to: [2, 17], out: 'some', paid: 'half', note: 'Second unit. Call Ada when it is packed.' },
			{ who: 'Ben Ortiz', gear: [['Mirrorless camera', 1], ['Gimbal stabilizer', 1]], from: [0, 14], to: [3, 12] },
			{ who: 'Maya Chen', gear: [['LED light panel', 2], ['Light stand', 4]], from: [-2, 9], to: [0, 18], out: 'all', paid: 'none' },
			{ who: 'Leo Grant', gear: [['Wireless lavalier kit', 1], ['Handheld recorder', 1]], from: [-5, 9], to: [-1, 17], out: 'all', paid: 'none' },
			{ who: 'Nora Quinn', gear: [['Camcorder', 2], ['Tripod', 2]], from: [1, 9], to: [4, 17] }, { who: 'Theo Marsh', gear: [['Action camera', 2], ['Slider', 1]], from: [3, 10], to: [5, 17] },
			{ who: 'Ada Park', gear: [['Mirrorless camera', 2], ['LED light panel', 3], ['Light stand', 3]], from: [6, 9], to: [10, 17], note: 'Three-day shoot, one day to travel.' }
		]
	},
	school: {
		name: 'Northside Media Program', template: 'college', set: 'school', gear: GEAR.map(({ day: _day, blurb: _blurb, ...g }) => g),
		people: [
			{ name: 'Sam Rivera', role: 'admin' }, { name: 'Dana Brooks', role: 'Manager' }, { name: 'Marta Lind', role: 'Teacher' }, { name: 'Kim Tran', role: 'Lab Tech' }, { name: 'Luis Ortega', role: 'Student Worker' },
			{ name: 'Robin Hale', role: 'View only' }
		],
		borrowers: ['Ada Park', 'Ben Ortiz', 'Maya Chen', 'Leo Grant', 'Nora Quinn', 'Theo Marsh', 'Ines Vidal', 'Omar Reyes'],
		visits: [
			{ who: 'Ada Park', gear: [['Camcorder', 1], ['Tripod', 1], ['Shotgun microphone', 1]], from: [0, 9], to: [2, 17], out: 'some', note: 'Short documentary, crew of three.' },
			{ who: 'Ben Ortiz', gear: [['Mirrorless camera', 1], ['Gimbal stabilizer', 1]], from: [0, 14], to: [3, 12] },
			{ who: 'Maya Chen', gear: [['LED light panel', 2], ['Light stand', 2]], from: [-2, 9], to: [0, 18], out: 'all' },
			{ who: 'Leo Grant', gear: [['Wireless lavalier kit', 1], ['Handheld recorder', 1]], from: [-5, 9], to: [-1, 17], out: 'all' },
			{ who: 'Nora Quinn', gear: [['Camcorder', 2], ['Tripod', 2]], from: [1, 9], to: [4, 17] }, { who: 'Theo Marsh', gear: [['Action camera', 1]], from: [3, 10], to: [5, 17] }
		]
	}
};

const email = (name: string) => `${name.split(' ')[0].toLowerCase()}@example.org`;

/**
 * Fills an empty program with the sample. Runs inside the place it is for (place.ts).
 * @param kind A rental house or a school.
 * @param now The day it is for.
 * @returns What couldn't be made, in words: nothing, when all is well.
 * @throws When a booking or a part can't be made: each is caught, said in the log and left out.
 */
export async function fillDemo(kind: DemoKind, now = new Date()): Promise<string[]> {
	const x = SAMPLES[kind], tpl = templateFor(x.template)!, trouble: string[] = [];
	const part = async <T>(what: string, fn: () => Promise<T>): Promise<T | null> => {
		try {
			return await fn();
		} catch (e) {
			trouble.push(`${what}: ${(e as Error).message}`);
			console.error(`[demo] ${kind}, ${what}:`, (e as Error).message);
			return null;
		}
	};
	setZone(ZONE);
	for (const [k, v] of [
		['name', x.name], ['template', x.template], ['time_zone', ZONE], ['terms', JSON.stringify(tpl.terms)], ['setup_done', '1'],
		// So that everything that sends an email does. Nothing leaves: a visitor reads them on /demo/emails.
		['email_via', 'smtp'], ['smtp_host', 'mail.example.org'], ['email_from', `hello@${kind === 'rental' ? 'harbor-rentals' : 'northside'}.example`]
	]) await setSetting(k, v);
	for (const c of tpl.categories) await categoryId(c);
	const hash = await hashPassword(DEMO_PASSWORD);
	const person = async (name: string, role: 'admin' | 'staff', roleId: number | null) =>
		(await run(sql`INSERT INTO staff (name, email, password_hash, role, role_id, created_at) VALUES (${name}, ${email(name)}, ${hash}, ${role}, ${roleId}, ${nowIso()})`)).lastInsertRowid;
	const owner = await person(x.people[0].name, 'admin', null);
	const act = <T = { id: number }>(op: string, args: Record<string, unknown>) => operate(op, args, owner) as Promise<T>;
	const set = PLUGIN_SETS.find((p) => p.id === x.set)!;
	for (const some of [{ ...set, plugins: set.plugins.filter((id) => !DEMO_LATER.includes(id)) }, { ...set, plugins: DEMO_PLUGINS[kind], settings: DEMO_SETTINGS }]) {
		const { failed } = await installPluginSet(some, owner);
		trouble.push(...failed.map((id) => `${id} couldn’t be installed`));
	}
	await part('roles', async () => {
		await makeReadyRoles(READY_ROLES.filter((r) => x.people.some((p) => p.role === r.name)).map((r) => r.key), owner);
		const roles = new Map((await all<{ id: number; name: string }>(sql`SELECT id, name FROM roles`)).map((r) => [r.name, r.id]));
		for (const p of x.people.slice(1)) await person(p.name, 'staff', roles.get(p.role) ?? null);
	});

	const model = new Map<string, number>(), items: number[] = [];
	for (const g of x.gear) {
		const id = await modelId(g.name, g.category);
		model.set(g.name, id);
		const pieces = await addItems(id, g.n, [], null), spot = await locationId(g.place, null);
		items.push(...pieces);
		await run(sql`UPDATE items SET location_id = ${spot} WHERE model_id = ${id}`);
		if (g.blurb) await part(`${g.name}'s description`, () => act('updateModel', { id, description: g.blurb }));
		if (g.day) await part(`${g.name}'s day rate`, () => act('setModelDetail', { id, field: 'f_pricing__day_rate', value: (g.day! / 100).toFixed(2) }));
	}
	// Before the bookings: a booking keeps what its gear cost on the day it was made.
	if (kind === 'rental') await part('what a day of the gear costs', () => act('fillGearCosts', { percent: 25 }));
	await dropLabels({ items }, null); // nobody prints labels for made-up gear
	await addSamples(owner, [...model.values()]);
	const who = new Map<string, number>();
	for (const name of x.borrowers) who.set(name, (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${email(name)}, ${nowIso()})`)).lastInsertRowid);

	const booked = new Map<Visit, number>();
	const at = ([d, h]: [number, number]) => dayAt(now, d, h);
	let far = 0;
	for (const v of [...past(x.borrowers), ...x.visits]) await part(`${v.who}'s booking`, async () => {
		const from = at(v.from), to = at(v.to), over = to <= now;
		// Nobody can book a return that has passed, so one that has is booked for a day far off, and then given its real dates.
		const [pickupAt, returnAt] = over ? [dayAt(now, 200 + 9 * ++far, 9), dayAt(now, 203 + 9 * far, 17)] : [from, to];
		const b = await createBooking({
			borrowerId: who.get(v.who)!, pickupAt, returnAt, lines: v.gear.map(([m, qty]) => ({ target: { modelId: model.get(m)! }, qty })), note: v.note ?? '', staffId: owner
		});
		if (!b.ok) throw new Error(b.problems.map((p) => p.message).join(' '));
		if (over) await run(sql`UPDATE bookings SET pickup_at = ${from.toISOString()}, return_at = ${to.toISOString()} WHERE id = ${b.id}`);
		booked.set(v, b.id);
		if (!v.out) return;
		const wanted = v.out === 'some' ? v.gear.slice(0, 2) : v.gear, codes: string[] = [], when = from < now ? from : now;
		for (const [m, qty] of wanted) {
			const free = await all<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${model.get(m)!} AND status = 'in_service'
				AND id NOT IN (SELECT item_id FROM assignments WHERE item_id IS NOT NULL AND in_at IS NULL) ORDER BY id LIMIT ${qty}`);
			for (const { code } of free) {
				const r = await scanOut(b.id, code, owner, when);
				if (!r.ok) throw new Error(r.message);
				codes.push(code);
			}
		}
		if (v.back) for (const code of codes) await scanIn(code, owner, { now: to });
	});
	if (kind === 'rental') await rentalExtras(x, booked, model, who, act, part, owner, now);
	else await schoolExtras(model, who, act, part, now);
	// Agreements people sign go on last: nobody in the sample is there to sign one.
	for (const id of set.plugins.filter((p) => DEMO_LATER.includes(p) && !DEMO_WITHOUT.includes(p))) await part(id, () => setEnabled(id, true, owner));
	// Emails from while it was made went to nobody, and would stand there as sent today.
	await run(sql`DELETE FROM email_log`);
	return trouble;
}

type Act = <T = { id: number }>(op: string, args: Record<string, unknown>) => Promise<T>;
type Part = <T>(what: string, fn: () => Promise<T>) => Promise<T | null>;
const isoDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: ZONE });
/** The day it is where the sample is: a new one there gets a new sample. */
export const sampleDay = isoDay;

async function rentalExtras(x: Sample, booked: Map<Visit, number>, model: Map<string, number>, who: Map<string, number>, act: Act, part: Part, owner: number, now: Date) {
	const co = await part('a company', () => act('addCompany', { name: 'Harbor Light Films', address: '12 Harbor St\nPort Ellis CA 90000', email: 'billing@harborlight.example' }));
	if (co) await part('its contact', () => act('addContact', { name: 'Ada Park', role: 'Producer', company_id: co.id, borrower_id: who.get('Ada Park') }));
	for (const [name, value, days] of [['Spring commercial, two cameras', 480000, 12], ['Documentary, six weeks', 1250000, 30], ['Music video lights', 96000, 5]] as const)
		await part('a deal', () => act('addDeal', { name, value_cents: value, close_on: isoDay(dayAt(now, days, 12)), ...(co ? { company_id: co.id } : {}) }));
	for (const [v, id] of booked) if (v.paid) await part(`${v.who}'s invoice`, async () => {
		const inv = await act<{ id: number; total_cents?: number }>('createInvoice', { booking_id: id });
		const done = await act<{ id: number; total_cents: number }>('issueInvoice', { id: inv.id });
		if (v.paid !== 'none') await act('recordPayment', { id: inv.id, amount_cents: v.paid === 'half' ? Math.round(done.total_cents / 2) : done.total_cents, how: 'card', reference: `Sample ${id}` });
	});
	await part('a quote', async () => {
		const q = await act('createQuote', { borrower_id: who.get('Nora Quinn'), pickup_at: dayAt(now, 14, 9).toISOString(), return_at: dayAt(now, 17, 17).toISOString(), valid_until: isoDay(dayAt(now, 10, 12)) });
		await act('addQuoteLine', { id: q.id, model_id: model.get('Mirrorless camera'), qty: 2, days: 3 });
		await act('sendQuote', { id: q.id });
	});
	for (const g of x.gear.filter((y) => y.blurb)) await part(`${g.name} on the shop`, () => act('putOnShop', { key: `m${model.get(g.name)}`, description: g.blurb }));
	const live = [...booked].filter(([v]) => v.from[0] > -7);
	await part('what the team is paid', async () => {
		const pay: Record<string, number> = { 'Sam Rivera': 4200, 'Luis Ortega': 2100, 'Kim Tran': 2400 };
		const team = await all<{ id: number; name: string }>(sql`SELECT id, name FROM staff`);
		for (const p of team) if (pay[p.name]) await act('setStaffCost', { staff_id: p.id, per: 'hour', pay_cents: pay[p.name] });
		const prep = team.find((p) => p.name === 'Kim Tran')?.id ?? owner;
		for (const [v, id] of [...booked].filter(([v]) => v.from[0] <= 0)) await act('addBookingTime', { booking_id: id, staff_id: prep, minutes: 25 + 10 * v.gear.length, work: 'prep', day: isoDay(dayAt(now, Math.min(0, v.from[0]), 9)) });
	});
	await part('a supplier', async () => {
		const s = await act('addSupplier', { name: 'Westside Grip Supply', email: 'orders@westside.example' });
		const po = await act('createPurchaseOrder', { supplier_id: s.id, note: 'For the spring season' });
		await act('addPurchaseOrderLine', { id: po.id, model_id: model.get('Light stand'), qty: 6, unit_cents: 7900 });
	});
	await part('a project', async () => {
		const p = await act('createProject', { name: 'Harbor Light: spring commercial', type: 'Commercial', ...(co ? { company_id: co.id } : {}) });
		const first = live.find(([v]) => v.who === 'Ada Park' && v.from[0] === 6);
		if (first) await act('attachBooking', { id: p.id, booking_id: first[1] });
	});
	await part('crew', async () => {
		const team = await all<{ id: number; name: string }>(sql`SELECT id, name FROM staff`), crew = new Map<string, number>();
		for (const p of team.slice(0, 3)) crew.set(p.name, (await act('addCrewStaff', { staff_id: p.id, does: p.id === owner ? 'Gaffer' : 'Prep, Driver' })).id);
		for (const [name, does, cents, kind] of [['Marco Bell', 'Gaffer, Grip', 55000, 'freelancer'], ['Elena Voss', 'Camera assistant, Grip', 48000, 'freelancer'], ['Jonah Wells', 'Grip, Driver', 42000, 'freelancer'], ['Bayside Crew', 'Grip', 45000, 'company']] as const) {
			const p = await act('addCrewMember', { name, does, kind, email: email(name) });
			await act('setCrewPay', { id: p.id, cents, per: 'day' });
			crew.set(name, p.id);
		}
		await act('addCrewAway', { id: crew.get('Marco Bell'), from: isoDay(dayAt(now, 5, 12)), to: isoDay(dayAt(now, 6, 12)) });
		// The first jobs still to come, each with a few places: some taken, one asked for, one nobody is on yet.
		const jobs = live.filter(([v]) => v.from[0] > 0).sort(([a], [b]) => a.from[0] - b.from[0]).slice(0, 3);
		for (const [n, [v, booking_id]] of jobs.entries()) {
			const place = (role: string, bill: number, start: Date, end: Date) => act('addCrewPlaces', { booking_id, role, start: start.toISOString(), end: end.toISOString(), where: 'Pier 4', note: 'Call time is at the gate.' })
				.then(async (p) => { await act('setCrewCost', { id: p.id, bill_cents: bill, bill_per: 'day' }); return p.id; });
			const first = v.from[0], last = Math.max(first, v.to[0]);
			const gaffer = await place('Gaffer', 75000, dayAt(now, first, 8), dayAt(now, last, 18)), grip = await place('Grip', 60000, dayAt(now, first, 8), dayAt(now, last, 18));
			if (n < 2) await act('putCrewOn', { id: gaffer, person_id: crew.get(n ? x.people[0].name : 'Marco Bell') });
			if (n === 0) await act('putCrewOn', { id: grip, person_id: crew.get('Jonah Wells') });
			if (n === 1) for (const name of ['Elena Voss', 'Bayside Crew']) await part(`asking ${name}`, () => act('askCrew', { id: grip, person_id: crew.get(name) }));
			if (n === 0) await act('putCrewOn', { id: await place('Camera assistant', 62000, dayAt(now, first, 9), dayAt(now, first, 18)), person_id: crew.get('Elena Voss') });
		}
	});
	await together(model, act, part, now);
}

async function schoolExtras(model: Map<string, number>, who: Map<string, number>, act: Act, part: Part, now: Date) {
	await part('training', async () => {
		const c = await act('addCertification', { name: 'Camera basics' });
		for (const n of ['Ada Park', 'Ben Ortiz', 'Maya Chen', 'Nora Quinn']) await act('grantCertification', { borrower_id: who.get(n), certification_id: c.id, on: isoDay(dayAt(now, -30, 12)) });
	});
	await part('rooms', async () => {
		const r = await act('addRoom', { name: 'Edit suite 1' });
		await act('addRoom', { name: 'Studio A' });
		await act('bookRoom', { room_id: r.id, start_at: dayAt(now, 1, 13).toISOString(), end_at: dayAt(now, 1, 16).toISOString(), borrower_id: who.get('Ines Vidal'), purpose: 'Rough cut' });
	});
	await together(model, act, part, now);
}

/** What either kind has. */
async function together(model: Map<string, number>, act: Act, part: Part, now: Date) {
	await part('an incident', async () => {
		const item = await get<{ id: number }>(sql`SELECT id FROM items WHERE model_id = ${model.get('Slider')!} ORDER BY id DESC LIMIT 1`);
		if (item) await act('reportIncident', { kind: 'damage', summary: 'The carriage sticks halfway. Came back like this.', item_id: item.id });
	});
	await part('a workflow', async () => {
		const w = await act<{ id: number; rev: number }>('addWorkflow', { name: 'Write to everybody who is late', template: 'late' });
		await act('publishWorkflow', { id: w.id, rev: w.rev });
	});
	await part('a goal', () => act('setGoal', { figure: 'core.booked', every: 'month', target: Math.max(10, calendarDays(dayAt(now, -30, 0), now)) }));
}
