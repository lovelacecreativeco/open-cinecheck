// Home, as each person arranges it (opencinecheck.com/docs/counter/home): the rules of a change, what each person may add, a body that fails
// or links out of the app, the Home everybody starts from, and every plugin's widgets asked on a real database.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { change, choiceOf, FIRST_HOME, greeting, MOST_WIDGETS, readLayout, type Change, type HomeLayout, type Offered } from '../../src/lib/widgets';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';
import { sql } from 'kysely';
import { PLUGINS } from '../../src/plugins/registry';
import { hookContext, setPluginSource, setEnabled } from '../../src/lib/server/plugins';
import { changeHome, changeShortcuts, homeFor, homeOf, keepHome, lookerFor, withHidden, offeredWidgets, staffHome, resetHome, setFirstHome, widgetNow, type Looker } from '../../src/lib/server/widgets';
import type { Plugin } from '../../src/lib/plugin-api';
import { createBooking } from '../../src/lib/server/custody';
import { HANDLERS } from '../../src/lib/operations/handlers';
import { staffPerson } from '../../src/lib/server/app-sign-in';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { find } from '../../src/lib/server/find';

const offers: Offered[] = [
	{ key: 'core.a', title: 'A', about: '', group: 'general', icon: 'box', sizes: ['half', 'full'], choices: [{ key: 'x', label: 'X' }, { key: 'y', label: 'Y' }] },
	{ key: 'core.b', title: 'B', about: '', group: 'general', icon: 'box', sizes: ['full'] },
	{ key: 'core.note', title: 'Note', about: '', group: 'general', icon: 'doc', sizes: ['third', 'half'], words: { label: 'Your note', max: 20 } }
];
const start: HomeLayout = { widgets: [{ id: 'a', key: 'core.a', size: 'half' }, { id: 'g', key: 'gone.x', size: 'half' }, { id: 'b', key: 'core.b', size: 'full' }], shortcuts: null };
const order = (l: HomeLayout) => l.widgets.map((w) => w.id).join('');
const did = (l: HomeLayout, c: Change) => { const r = change(l, offers, c); if (!r.ok) throw new Error(r.message); return r.layout; };

describe('one change to a Home', () => {
	it('adds a widget once, a note as often as wanted, in a size it comes in', () => {
		expect(change(start, offers, { do: 'add', key: 'core.a' })).toEqual({ ok: false, message: 'A is on your Home already.' });
		expect(change(start, offers, { do: 'add', key: 'core.zzz' }).ok).toBe(false);
		const one = did(start, { do: 'add', key: 'core.note', size: 'sixth', text: '  Call Ada back about the lens  ' });
		expect(one.widgets.at(-1)).toEqual({ id: 'w1', key: 'core.note', size: 'third', text: 'Call Ada back about ' });
		expect(did(one, { do: 'add', key: 'core.note', size: 'half' }).widgets.at(-1)).toMatchObject({ id: 'w2', size: 'half', text: '' });
		const full = { ...start, widgets: Array.from({ length: MOST_WIDGETS }, (_, i) => ({ id: `n${i}`, key: 'core.note', size: 'third' as const })) };
		expect(change(full, offers, { do: 'add', key: 'core.note' }).ok).toBe(false);
	});
	it('moves over a widget whose plugin is off, which keeps its place', () => {
		expect(order(did(start, { do: 'later', id: 'a' }))).toBe('gba');
		expect(order(did(start, { do: 'earlier', id: 'b' }))).toBe('bag');
		expect(order(did(start, { do: 'earlier', id: 'a' }))).toBe('agb');
		expect(order(did(start, { do: 'place', id: 'b', before: 'a' }))).toBe('bag');
		expect(order(did(start, { do: 'place', id: 'a', before: null }))).toBe('gba');
		expect(order(did(start, { do: 'place', id: 'a', before: 'a' }))).toBe('agb');
		expect(change(start, offers, { do: 'place', id: 'a', before: 'zz' }).ok).toBe(false);
		expect(change(start, offers, { do: 'remove', id: 'g' }).ok).toBe(false);
	});
	it('takes only sizes and choices the widget has, and words only where there are some', () => {
		expect(did(start, { do: 'size', id: 'a', size: 'full' }).widgets[0].size).toBe('full');
		expect(change(start, offers, { do: 'size', id: 'a', size: 'third' }).ok).toBe(false);
		expect(change(start, offers, { do: 'size', id: 'a', size: 'constructor' }).ok).toBe(false);
		expect(did(start, { do: 'choose', id: 'a', choice: 'y' }).widgets[0].choice).toBe('y');
		expect(change(start, offers, { do: 'choose', id: 'a', choice: 'q' }).ok).toBe(false);
		expect(change(start, offers, { do: 'words', id: 'a', text: 'hi' }).ok).toBe(false);
		expect(change(start, offers, { do: 'jump', id: 'a' } as never)).toEqual({ ok: false, message: 'That isn’t something a widget can do.' });
		expect(choiceOf(offers[0], {})).toBe('x');
		expect(choiceOf(offers[0], { choice: 'gone' })).toBe('x');
		expect(choiceOf(offers[1], { choice: 'x' })).toBe(null);
	});
	it('never changes the layout it was given', () => {
		const before = JSON.stringify(start);
		for (const c of [{ do: 'later', id: 'a' }, { do: 'size', id: 'a', size: 'full' }, { do: 'remove', id: 'b' }] as Change[]) did(start, c);
		expect(JSON.stringify(start)).toBe(before);
	});
	it('reads a layout from anywhere, and drops what isn’t one', () => {
		for (const v of [null, 3, 'x', {}, { widgets: 'no' }]) expect(readLayout(v)).toBe(null);
		const l = readLayout({
			widgets: [
				{ id: 'a', key: 'core.a', size: 'half', evil: '<script>' }, { id: 'a', key: 'core.b', size: 'half' },
				{ id: 'b', key: '../x', size: 'half' }, { id: 'c', key: 'core.c', size: 'huge' }, null
			],
			shortcuts: ['/admin', '//evil.example', 'javascript:1', '/admin', 4]
		});
		expect(l).toEqual({ widgets: [{ id: 'a', key: 'core.a', size: 'half' }], shortcuts: ['/admin'] });
		expect(readLayout(JSON.parse(JSON.stringify(FIRST_HOME)))).toEqual(FIRST_HOME);
	});
	it('greets by the clock where the program is', () => {
		const at = new Date('2026-12-27T01:30:00Z');
		expect(greeting(at, 'UTC')).toBe('Good evening');
		expect(greeting(at, 'America/Los_Angeles')).toBe('Good afternoon');
		expect(greeting(new Date('2026-12-26T05:00:00Z'), 'UTC')).toBe('Good morning');
	});
});

const PRETEND: Plugin = {
	id: 'pretend', name: 'Pretend', description: 'x', version: 1, category: 'Other', bestFor: ['everyone'], icon: 'box', adds: [], migrations: [],
	homeWidgets: [
		{
			key: 'links', title: '{bookings} here', about: 'x',
			load: () =>
				({
					rows: [{ text: 'in', href: '/p/pretend?id=1' }, { text: 'out', href: 'https://evil.example' }, { text: 'proto', href: '//evil.example' }],
					links: [{ label: 'All', href: '/p/pretend' }, { label: 'Bad', href: 'javascript:1' }],
					number: { value: 1, href: 'https://evil.example' }
				})
		},
		{ key: 'breaks', title: 'Breaks', about: 'x', load: () => { throw new Error('no table'); } },
		{
			key: 'own-words', title: 'Words', about: 'x', load: () => ({
				title: '{bookings} to see, one {booking} each', number: { value: 3, hint: 'late {bookings}' }, empty: 'No {borrower}', tiles: [{ label: '{bookings}', value: 1 }],
				rows: [{ text: 'Typed {booking}' }], parts: [{
					title: 'New {bookings}', tone: 'info', rows: [], links: [{ label: 'All {bookings}', href: '/p/pretend' }]
				}], links: [{ label: 'All {bookings}', href: '/p/pretend' }]
			})
		},
		{ key: 'slow', title: 'Slow', about: 'x', slow: true, load: () => ({ text: 'late' }) },
		{ key: 'secret', title: 'Secret', about: 'x', permission: 'settings', load: () => ({ text: 'x' }) },
		{ key: 'Bad Key', title: 'x', about: 'x', load: () => null }
	],
	hooks: {
		listLinks: (_, e) => [{ label: `Call ${e.count} of ${e.list}`, href: `/p/pretend?ids=${e.bookingIds.join(',')}` }, { label: 'Out', href: 'https://evil.example' }],
		find: (_, e) =>
			({
				label: 'Pretend things',
				rows: e.words === 'pretend'
					? [{ label: 'In', href: '/p/pretend' }, { label: 'Out', href: '//evil.example' }, ...Array.from({ length: 9 }, (_v, i) => ({ label: `R${i}`, href: '/p/pretend' }))]
					: []
			})
	}
};
let s: Store;
const admin: Looker = { id: 1, role: 'admin', all: true, perms: [] }, worker: Looker = { id: 2, role: 'staff', all: false, perms: ['bookings', 'pretend.use'] };
beforeAll(async () => {
	s = await openStore(await freshWhere('home-widgets'));
	useStore(s);
	setPluginSource(() => [...PLUGINS, PRETEND]);
	for (const [n, r] of [['Sam', 'admin'], ['Jo', 'staff']]) await run(
		sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${n}@example.org`}, 'x', ${n}, ${r}, ${new Date().toISOString()})`,
		s
	);
	await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s);
	const m = await modelId('C-stand', 'Grip', s);
	await addItems(m, 3, [], null, s);
	await createBooking({ borrowerId: 1, pickupAt: new Date(Date.now() + 60_000), returnAt: new Date(Date.now() + 5 * 864e5), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
	for (const p of [...PLUGINS, PRETEND]) await setEnabled(p.id, true, null, s);
}, 600_000);
afterAll(async () => { await s.close?.(); });

describe('what a person may add', () => {
	it('offers an administrator everything, and a worker only what they may open', async () => {
		const a = (await offeredWidgets(admin, s)).map((o) => o.key), w = (await offeredWidgets(worker, s)).map((o) => o.key);
		expect(a).toContain('core.activity');
		expect(a).toContain('pretend.secret');
		expect(a.some((k) => k.includes('Bad'))).toBe(false);
		expect(new Set(a).size).toBe(a.length);
		for (const k of ['core.activity', 'core.system', 'core.people', 'core.labels', 'pretend.secret', 'pricing.owed', 'insights.bookings']) expect(w).not.toContain(k);
		for (const k of ['core.pickups', 'core.note', 'pretend.links']) expect(w).toContain(k);
		expect(await widgetNow(worker, 'pricing.owed', {}, s)).toBe(null);
		expect((await changeHome(worker, { do: 'add', key: 'pricing.owed' }, s)).ok).toBe(false);
	});
	it('says a title in the program’s own words', async () => {
		expect((await offeredWidgets(admin, s)).find((o) => o.key === 'pretend.links')!.title).not.toContain('{');
	});
	it('makes links real, drops one that leaves the app, and keeps Home standing when a widget breaks', async () => {
		const err = console.error; console.error = () => {};
		const b = (await widgetNow(admin, 'pretend.links', {}, s))!.body!;
		expect(b.rows!.map((r) => r.href)).toEqual(['/admin/p/pretend?id=1', undefined, undefined]);
		expect(b.links).toEqual([{ label: 'All', href: '/admin/p/pretend' }]);
		expect(b.number!.href).toBe(undefined);
		expect(await widgetNow(admin, 'pretend.breaks', {}, s)).toMatchObject({ failed: true, body: null });
		// A plugin's own words are put into the program's, everywhere but in a row.
		expect((await widgetNow(admin, 'pretend.own-words', {}, s))!.body).toMatchObject({
			title: 'Bookings to see, one booking each', number: { hint: 'late bookings' }, empty: 'No borrower', tiles: [{ label: 'Bookings' }], rows: [{ text: 'Typed {booking}' }],
			parts: [{ title: 'New bookings', links: [{ label: 'All bookings' }] }], links: [{ label: 'All bookings' }]
		});
		await changeHome(worker, { do: 'add', key: 'pretend.breaks' }, s);
		const h = await homeFor(worker, {}, s);
		expect(h.widgets.find((w) => w.key === 'pretend.breaks')).toMatchObject({ failed: true });
		expect(h.widgets.find((w) => w.key === 'core.pickups')!.body!.title).toContain('Picking up');
		await resetHome(2, s);
		console.error = err;
	});
	it('leaves a slow one for after the page, unless everything is asked for', async () => {
		await changeHome(admin, { do: 'add', key: 'pretend.slow' }, s);
		const find = async (all: boolean) => (await homeFor(admin, { all }, s)).widgets.find((w) => w.key === 'pretend.slow')!;
		expect(await find(false)).toMatchObject({ body: null, failed: false });
		expect((await find(true)).body).toEqual({ text: 'late' });
		await resetHome(1, s);
	});
	it('asks every widget of every plugin, in every size and choice, and none fails', async () => {
		const bad: string[] = [], said = console.error, words: string[] = [];
		console.error = (m: string) => { words.push(m); };
		for (const o of await offeredWidgets(admin, s)) if (!o.key.startsWith('pretend.')) for (const size of o.sizes) for (const c of o.choices ?? [{ key: null, label: '' }]) {
			const r = await widgetNow(admin, o.key, { size, choice: c.key }, s);
			if (!r || r.failed || !r.body) bad.push(`${o.key} ${size} ${c.key}: ${words.at(-1)}`);
		}
		console.error = said;
		expect(bad).toEqual([]);
	}, 300_000);
});

describe('what the plugins’ widgets say', () => {
	const now = new Date(), iso = (days: number) => new Date(now.getTime() + days * 864e5).toISOString(), ymd = (days: number) => iso(days).slice(0, 10);
	const put = (table: string, row: Record<string, unknown>) =>
		run(sql`INSERT INTO ${sql.table(table)} (${sql.join(Object.keys(row).map((k) => sql.ref(k)))}) VALUES (${sql.join(Object.values(row))})`, s);
	const rows = async (key: string, choice?: string) => { const w = (await widgetNow(admin, key, { choice, size: 'half' }, s))!; if (w.failed) throw new Error(key); return w.body!; };
	const texts = async (key: string, choice?: string) => (await rows(key, choice)).rows!.map((r) => [r.ref, r.text, r.note, r.value, r.badge?.text].filter(Boolean).join(' | '));
	beforeAll(async () => {
		const inv = (id: number, o: object) =>
			put('p_pricing_invoices', { id, number: `INV-${id}`, borrower_id: 1, status: 'open', currency: 'USD', total_cents: 10000, paid_cents: 0, token: `t${id}`, created_at: iso(-9), ...o });
		await inv(901, { due_on: ymd(-3), paid_cents: 2500 }); await inv(902, { due_on: ymd(3) }); await inv(903, { status: 'paid', paid_cents: 10000 }); await inv(904, { status: 'draft', number: null }); await inv(905, { status: 'void' });
		for (const [ref, c, prov, d] of [
			['a', 10000, 'cash', -2], ['b', 2500, 'cash', -2], ['c', -500, 'refund', -1], ['d', 9900, 'cash', -80]
		] as const) await put('p_pricing_payments', { invoice_id: 903, provider: prov, provider_ref: ref, amount_cents: c, currency: 'USD', at: iso(d) });
		const q = (id: number, o: object) =>
			put('p_pricing_quotes', { id, number: `Q-${id}`, borrower_id: 1, status: 'sent', currency: 'USD', total_cents: 5000, token: `q${id}`, valid_until: ymd(5), created_at: iso(-1), ...o });
		await q(901, {}); await q(902, { valid_until: ymd(-5) }); await q(903, { status: 'accepted' });
		await put('p_supply_suppliers', { id: 1, name: 'Bay Supply', created_at: iso(-9), updated_at: iso(-9) });
		await put('p_supply_orders', { number: 'PO-1', supplier_id: 1, status: 'sent', sent_at: iso(-2), created_at: iso(-3) }); await put('p_supply_orders', {
			number: 'PO-2', supplier_id: 1, status: 'received', received_at: iso(-1), created_at: iso(-3)
		});
		await put('p_supply_subrentals', { supplier_id: 1, model_id: 1, qty: 2, start_at: iso(-5), end_at: iso(-1), cost_cents: 100, status: 'received', created_at: iso(-6) });
		await put('p_incidents_incidents', {
			id: 71, kind: 'damage', status: 'waiting_repair', model_id: 1, reported_at: iso(-4)
		}); await put('p_incidents_incidents', { id: 72, kind: 'loss', status: 'resolved', model_id: 1, reported_at: iso(-4) });
		await put('p_incidents_tickets', { incident_id: 71, status: 'waiting_parts', repairer: 'supplier', repairer_name: 'Lens Lab', opened_at: iso(-3) });
		await put('p_crm_companies', {
			id: 1, name: 'Fog City Films', created_at: iso(-3), updated_at: iso(-3)
		}); await put('p_crm_notes', { company_id: 1, body: 'Wants\n a net 30 account', at: iso(-1) });
		await put('p_rooms_rooms', { id: 1, name: 'Edit bay', created_at: iso(-9) });
		for (const [st, a, b, who] of [
			['approved', 0.01, 0.02, 'Ben'], ['pending', 2, 3, 'Cy'], ['denied', 0.01, 0.02, 'No']
		] as const) await put('p_rooms_requests', { room_id: 1, who, start_at: iso(a), end_at: iso(b), status: st, created_at: iso(-1) });
		await put('p_lab_checkin_labs', {
			id: 1, name: 'Color lab', created_at: iso(-9)
		}); await put('p_lab_checkin_visits', { lab_id: 1, borrower_id: 1, in_at: iso(-0.01) }); await put('p_lab_checkin_visits', {
			lab_id: 1, borrower_id: 1, in_at: iso(-3), out_at: iso(-2.9)
		});
		await put('p_time_tracking_shifts', { staff_id: 2, in_at: iso(-0.01) }); await put('p_time_tracking_shifts', { staff_id: 1, in_at: iso(-0.01), removed_at: iso(0) });
		await put('p_projects_projects', { id: 1, name: 'Pilot', type: 'film', status: 'nowhere', created_at: iso(-1) });
		await put('p_projects_deliveries', {
			booking_id: 1, kind: 'delivery', address: '12 Pier Rd\nGate 3', starts_at: iso(0.5), ends_at: iso(0.6), created_at: iso(-1)
		}); await put('p_projects_deliveries', {
			booking_id: 1, kind: 'delivery', address: 'Gone', starts_at: iso(0.5), ends_at: iso(0.6), status: 'cancelled', created_at: iso(-1)
		});
		await put('p_productions_items', { title: 'Night shoot', borrower_id: 1, created_at: iso(-1) }); await put('p_productions_items', {
			title: 'Done one', borrower_id: 1, status: 'approved', created_at: iso(-1)
		});
		for (const [st, d] of [['open', 1], ['free_now', 4], ['removed', 1]] as const) await put('p_waitlist_entries', {
			borrower_id: 1, model_id: 1, qty: 1, from_at: iso(d), to_at: iso(d + 1), status: st, created_at: iso(-1)
		});
		await put('p_audits_runs', { scope: 'all', scope_name: 'Everything', created_at: iso(-1) }); await put('p_audits_runs', {
			scope: 'all', scope_name: 'Last year', status: 'closed', created_at: iso(-300)
		});
		await put('p_notify_items', {
			staff_id: 1, kind: 'x', title: 'A booking came in', href: '/admin/bookings/1', created_at: iso(-1)
		}); await put('p_notify_items', { staff_id: 2, kind: 'x', title: 'Not yours', href: '/admin', created_at: iso(-1) });
		await put('p_shift_notes_notes', {
			body: 'Van is at the garage', created_at: iso(-1), created_by: 2
		}); await put('p_shift_notes_notes', { body: 'Old', created_at: iso(-3), until_at: iso(-2) }); await put('p_shift_notes_notes', { body: 'Ticked', created_at: iso(-3), done_at: iso(-2) });
		await put('p_certifications_certs', { id: 1, name: 'Dolly', created_at: iso(-9) });
		await put('p_certifications_grants', {
			cert_id: 1, borrower_id: 1, granted_on: ymd(-300), expires_on: ymd(10), granted_at: iso(-300)
		}); await put('p_certifications_grants', { cert_id: 1, borrower_id: 1, granted_on: ymd(-600), expires_on: ymd(2), granted_at: iso(-600) });
		await put('p_insurance_certs', { holder: 'borrower', holder_id: 1, insurer: 'Acme Mutual', policy: 'x', coverage_cents: 1, expires_on: ymd(12), added_at: iso(-9) });
		await put('p_workflows_flows', {
			id: 1, name: 'Nightly count', status: 'active', draft: '{}', created_at: iso(-9), updated_at: iso(-9)
		}); await put('p_workflows_versions', { id: 1, flow_id: 1, number: 1, flow: '{}', at: iso(-9) });
		await put('p_workflows_runs', {
			id: 5, flow_id: 1, version_id: 1, once_key: 'a', status: 'failed', starts: 'schedule', spot: '{}', data: '{}', error: 'No such list',
			created_at: iso(-1), ended_at: iso(-1)
		}); await put('p_workflows_runs', { flow_id: 1, version_id: 1, once_key: 'b', status: 'done', starts: 'schedule', spot: '{}', data: '{}', created_at: iso(-1) });
		await run(sql`UPDATE staff SET name = 'Jo Worker' WHERE id = 2`, s);
	});
	it('money: owed less what was paid, refunds off, void and paid ones left out', async () => {
		expect((await rows('pricing.owed')).number).toMatchObject({ value: '$175.00', hint: '$75.00 of it past due', tone: 'warn' });
		expect((await texts('pricing.overdue'))[0]).toMatch(/^INV-901 \| Ada Park \| due .* \| \$75\.00$/);
		expect(await texts('pricing.overdue')).toHaveLength(1);
		expect((await texts('pricing.due', '7'))[0]).toContain('INV-902');
		expect((await rows('pricing.paid', '7')).number!.value).toBe('$120.00');
		expect((await rows('pricing.paid', '90')).number!.value).toBe('$219.00');
		const weeks = (await rows('pricing.by_week')).chart!.items;
		expect(weeks).toHaveLength(12);
		expect([weeks[0].shown, weeks[11].shown]).toEqual(['$99.00', '$120.00']);
		expect((await texts('pricing.quotes')).map((x) => x.split(' | ')[0])).toEqual(['Q-901']);
		expect((await rows('pricing.drafts')).tiles!.map((x) => x.value)).toEqual(['1', '0']);
	});
	it('suppliers, the CRM and incidents', async () => {
		expect((await texts('supply.to_receive'))[0]).toMatch(/^PO-1 \| Bay Supply \| sent /);
		expect((await texts('supply.to_pay'))[0]).toMatch(/^PO-2 \| Bay Supply \| pay by /);
		expect((await texts('supply.to_return'))[0]).toMatch(/^2 × C-stand \| Bay Supply, by .* \| Late$/);
		expect((await texts('crm.notes'))[0]).toMatch(/^Fog City Films \| Wants a net 30 account \(/);
		expect((await texts('crm.companies'))[0]).toContain('Fog City Films');
		expect(await texts('incidents.open')).toEqual([expect.stringMatching(/^#71 \| C-stand \| damage, .* \| Waiting on repair$/)]);
		expect(await texts('incidents.repairs')).toEqual(['C-stand | waiting for parts, Lens Lab']);
	});
	it('people and places: only what is on now, or asked for', async () => {
		expect(await texts('rooms.asked')).toEqual([expect.stringMatching(/^Edit bay \| Cy, /)]);
		expect(await texts('rooms.booked', '7')).toEqual([expect.stringMatching(/^Edit bay \| Ben, /)]);
		expect(await texts('lab-checkin.in_now')).toEqual([expect.stringMatching(/^Ada Park \| Color lab, since /)]);
		expect(await texts('time-tracking.in_now')).toEqual([expect.stringMatching(/^Jo Worker \| since /)]);
		expect((await rows('time-tracking.my_week')).number!.value).toBe('0 h 0 min');
		expect(await texts('certifications.expiring', '30')).toEqual([expect.stringMatching(/^Ada Park \| Dolly, /)]);
		expect(await texts('certifications.expiring', '7')).toEqual([]);
		expect(await texts('insurance.expiring', '30')).toEqual([expect.stringMatching(/^Ada Park \| Acme Mutual, /)]);
	});
	it('work: projects, deliveries, forms, the waitlist, audits, notes and workflows', async () => {
		expect(await texts('projects.active')).toEqual([expect.stringMatching(/^Pilot \| 0 jobs \| /)]);
		expect(await texts('projects.delivery', '7')).toEqual([expect.stringMatching(/^#1 \| 12 Pier Rd \| .*no driver yet$/)]);
		expect(await texts('productions.waiting')).toEqual([expect.stringMatching(/^Night shoot \| Ada Park, /)]);
		expect((await texts('waitlist.waiting')).map((x) => x.endsWith('Free now'))).toEqual([true, false]);
		expect(await texts('audits.open')).toEqual([expect.stringMatching(/^Everything \| 0 scanned, /)]);
		expect(await texts('notify.unread')).toEqual([expect.stringMatching(/^A booking came in \| /)]);
		expect(await texts('shift-notes.up')).toEqual([expect.stringMatching(/^Van is at the garage \| Jo Worker, /)]);
		expect(await texts('workflows.failed')).toEqual([expect.stringMatching(/^Nightly count \| .*: No such list$/)]);
	});
});

describe('a person’s own Home', () => {
	it('starts from the usual one, keeps their own, and goes back', async () => {
		expect(await homeOf(1, s)).toEqual({ layout: FIRST_HOME, own: false });
		expect(await changeHome(admin, { do: 'size', id: 'a5', size: 'full' }, s)).toEqual({ ok: true, id: 'a5' });
		const mine = await homeOf(1, s);
		expect(mine.own).toBe(true);
		expect(mine.layout.widgets.find((w) => w.id === 'a5')!.size).toBe('full');
		expect((await homeOf(2, s)).own).toBe(false);
		await resetHome(1, s);
		expect(await homeOf(1, s)).toEqual({ layout: FIRST_HOME, own: false });
	});
	it('shows what is there: the counts, who picks up, and a way to a list that is on it', async () => {
		await changeHome(admin, { do: 'add', key: 'core.counts' }, s);
		const h = await homeFor(admin, {}, s), of = (k: string) => h.widgets.find((w) => w.key === k)!;
		expect(of('core.pickups').body!.title).toMatch(/^Picking up today \((0|1)\)$/);
		expect(of('core.counts').body!.tiles!.map((x) => x.label)).toEqual(['Picking up today', 'Due back today', 'Overdue']);
		expect(of('core.counts').body!.tiles![0].href).toBe('#core-pickups');
		expect(of('core.attention').body!.away).toBe(true);
		await changeHome(admin, { do: 'remove', id: 'a5' }, s);
		expect((await homeFor(admin, {}, s)).widgets.find((w) => w.key === 'core.counts')!.body!.tiles![0].href).toBe('/admin/bookings');
		await resetHome(1, s);
	});
	it('offers what plugins can do about a whole list, to those who may, and never a way out of the app', async () => {
		const m = await modelId('Slider', 'Grip', s), t0 = new Date(Date.now() - 3 * 864e5);
		await addItems(m, 1, [], null, s);
		const b = await run(
			sql`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) VALUES (1, 'reserved', ${t0.toISOString()}, ${new Date(Date.now() - 864e5).toISOString()}, ${t0.toISOString()})`,
			s
		);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${Number(b.lastInsertRowid)}, ${m}, 1)`, s);
		const part = async (who: Looker) => (await widgetNow(who, 'core.attention', {}, s))!.body!.parts!.find((p) => /nobody collected/.test(p.title))!;
		const got = await part(admin);
		expect(got.links).toEqual([{ label: `Call 1 of not_collected`, href: `/admin/p/pretend?ids=${Number(b.lastInsertRowid)}` }]);
		expect((await part({ ...worker, perms: ['bookings'] })).links).toEqual([]);
	});
	it('an administrator’s start is for everybody without their own, and a note never goes along', async () => {
		await keepHome(1, { widgets: [{ id: 'x', key: 'core.pickups', size: 'full' }, { id: 'y', key: 'core.note', size: 'third', text: 'The safe’s code' }], shortcuts: ['/admin/scan'] }, s);
		await setFirstHome((await homeOf(1, s)).layout, s);
		expect(await homeOf(2, s)).toEqual({ layout: { widgets: [{ id: 'x', key: 'core.pickups', size: 'full' }], shortcuts: ['/admin/scan'] }, own: false });
		expect(JSON.stringify(await all(sql`SELECT value FROM settings`, s))).not.toContain('safe');
		await setFirstHome(null, s);
		await resetHome(1, s);
		expect((await homeOf(2, s)).layout).toEqual(FIRST_HOME);
	});
	it('goes with the person, and a damaged layout is the usual Home, not an error', async () => {
		await run(sql`INSERT INTO home_layouts (staff_id, layout, changed_at) VALUES (2, '{broken', 'x')`, s);
		expect(await homeOf(2, s)).toEqual({ layout: FIRST_HOME, own: false });
		await keepHome(2, FIRST_HOME, s);
		expect((await get<{ layout: string }>(sql`SELECT layout FROM home_layouts WHERE staff_id = 2`, s))!.layout).toContain('core.pickups');
		await resetHome(2, s);
	});
	it('two changes at once don’t lose each other', async () => {
		await Promise.all([changeHome(admin, { do: 'add', key: 'core.week' }, s), changeHome(admin, { do: 'add', key: 'core.latest' }, s)]);
		const keys = (await homeOf(1, s)).layout.widgets.map((w) => w.key);
		expect(keys).toEqual(expect.arrayContaining(['core.week', 'core.latest']));
		await resetHome(1, s);
	});
});

describe('Find asks the plugins', () => {
	it('gives six rows of each, only inside the app, only for those who may open the plugin', async () => {
		const of = async (who: Parameters<typeof find>[1], q = 'pretend') => (await find(q, who, s)).groups.find((g) => g.key === 'p-pretend');
		const got = await of(admin);
		expect(got).toMatchObject({ label: 'Pretend things' });
		expect(got!.rows.map((r) => r.label)).toEqual(['In', 'R0', 'R1', 'R2', 'R3', 'R4']);
		expect(got!.rows[0].href).toBe('/admin/p/pretend');
		expect(await of({ ...worker, perms: ['bookings'] })).toBe(undefined);
		expect(await of(admin, 'nothing like it')).toBe(undefined);
	});
	it('finds a report, and a workflow whether it is made or only ready to use', async () => {
		const labels = async (who: Parameters<typeof find>[1], q: string) => (await find(q, who, s)).groups.flatMap((g) => g.rows.map((r) => `${g.label}: ${r.label}`));
		expect(await labels(admin, 'late')).toContain('Workflows: Write to everybody who is late');
		expect((await labels(admin, 'income')).some((l) => l.startsWith('Reports: '))).toBe(true);
		expect((await labels(worker, 'income')).some((l) => l.startsWith('Reports: '))).toBe(false);
	});
});

describe('shortcuts', () => {
	it('keeps the ones of a plugin that is off, each behind the one it stood behind', () => {
		const shown = new Set(['a', 'b', 'c', 'd']);
		expect(withHidden(['a', 'off1', 'off2', 'b', 'c'], ['b', 'a', 'c'], shown)).toEqual(['b', 'a', 'off1', 'off2', 'c']);
		expect(withHidden(['off1', 'a', 'off2'], ['d'], shown)).toEqual(['off1', 'off2', 'd']);
		expect(withHidden(['a', 'b'], ['b'], shown)).toEqual(['b']);
		expect(withHidden([], ['a', 'b'], shown)).toEqual(['a', 'b']);
	});
	it('are back in their place when their plugin is, though others were moved while it was off', async () => {
		await setEnabled('shift-notes', true, null, s);
		await keepHome(1, { widgets: [], shortcuts: ['/admin/scan', '/admin/p/shift-notes', '/admin/models'] }, s);
		await setEnabled('shift-notes', false, null, s);
		expect((await homeFor(admin, {}, s)).shortcuts.map((x) => x.href)).toEqual(['/admin/scan', '/admin/models']);
		expect((await changeShortcuts(admin, 'earlier', '/admin/models', '', s)).ok).toBe(true);
		await setEnabled('shift-notes', true, null, s);
		expect((await homeFor(admin, {}, s)).shortcuts.map((x) => x.href)).toEqual(['/admin/models', '/admin/scan', '/admin/p/shift-notes']);
		await setEnabled('shift-notes', false, null, s);
		await resetHome(1, s);
	});
	it('start as the usual ones, become the person’s own with the first change, and offer only what they may open', async () => {
		const first = (await homeFor(admin, {}, s)).shortcuts.map((x) => x.href);
		expect(first[0]).toBe('/admin/bookings');
		expect((await changeShortcuts(admin, 'remove', first[0], '', s)).ok).toBe(true);
		expect((await changeShortcuts(admin, 'later', first[1], '', s)).ok).toBe(true);
		expect((await homeFor(admin, {}, s)).shortcuts.map((x) => x.href)).toEqual([first[2], first[1], ...first.slice(3)]);
		await changeShortcuts(admin, 'place', first[1], first[2], s);
		expect((await homeFor(admin, {}, s)).shortcuts.map((x) => x.href)).toEqual(first.slice(1));
		await changeShortcuts(admin, 'reset', '', '', s);
		expect((await homeFor(admin, {}, s)).shortcuts.map((x) => x.href)).toEqual(first);
		expect((await changeShortcuts(worker, 'add', '/admin/settings', '', s)).ok).toBe(false);
		expect((await changeShortcuts(worker, 'add', 'https://evil.example', '', s)).ok).toBe(false);
		expect((await homeFor(worker, {}, s)).pages.some((p) => p.href.startsWith('/admin/settings'))).toBe(false);
	});
});

describe('over the API', () => {
	const as = async (id: number | null, op: 'getHome' | 'listHomeWidgets' | 'getHomeWidget' | 'arrangeHome', o: { query?: string; body?: unknown } = {}) => {
		const ctx = await hookContext(s, {}, id), person = id ? await staffPerson(id, s) : null, none = async () => { throw new Error('no'); };
		return HANDLERS[op]({
			ctx: { ...ctx, origin: '', person, runPart: none, connect: none, signOut: none } as never, id: null,
			query: new URLSearchParams(o.query ?? ''), body: o.body ? JSON.stringify(o.body) : '', key: null, apps: false, may: () => true, by: {}
		});
	};
	it('gives a person their own Home and what they may add, and a key nothing', async () => {
		const mine = (await as(2, 'getHome')).json as Awaited<ReturnType<NonNullable<Awaited<ReturnType<typeof staffHome>>>['now']>>;
		expect(mine.own).toBe(false);
		expect(mine.widgets.map((w) => w.key)).toContain('core.pickups');
		const offered = (await as(2, 'listHomeWidgets')).json as { widgets: { key: string }[] };
		expect(offered.widgets.map((w) => w.key)).toEqual((await offeredWidgets((await lookerFor(2, s))!, s)).map((o) => o.key));
		for (const op of ['getHome', 'listHomeWidgets', 'getHomeWidget', 'arrangeHome'] as const) expect((await as(null, op, { query: 'key=core.counts', body: { do: 'reset' } })).status).toBe(409);
	});
	it('arranges by the page’s own steps and rules', async () => {
		expect(await as(2, 'arrangeHome', { body: { do: 'add', key: 'core.activity' } })).toMatchObject({ status: 409, json: { error: { code: 'refused' } } });
		expect(await as(2, 'arrangeHome', { body: { do: 'first' } })).toMatchObject({ status: 409 });
		const r = (await as(2, 'arrangeHome', { body: { do: 'add', key: 'core.note', text: 'Lens 4 is sticky', size: 'half' } })).json as { own: boolean; widgets: { key: string; text: string }[] };
		expect(r.own).toBe(true);
		expect(r.widgets.at(-1)).toMatchObject({ key: 'core.note', text: 'Lens 4 is sticky' });
		await resetHome(1, s);
		expect((await homeOf(1, s)).own).toBe(false);
		await expect(as(2, 'arrangeHome', { body: { do: 'explode' } })).rejects.toThrow('must be one of');
		await expect(as(2, 'arrangeHome', { body: { do: 'words', id: 4 } })).rejects.toThrow('must be text');
		expect(((await as(2, 'arrangeHome', { body: { do: 'reset' } })).json as { own: boolean }).own).toBe(false);
		expect((await as(1, 'arrangeHome', { body: { do: 'first' } })).status).toBe(200);
		expect((await as(1, 'arrangeHome', { body: { do: 'first_reset' } })).status).toBe(200);
	});
	it('answers one widget by its key, and says which it doesn’t know', async () => {
		expect((await as(1, 'getHomeWidget', { query: 'key=core.gear' })).json).toMatchObject({ key: 'core.gear', failed: false });
		expect((await as(2, 'getHomeWidget', { query: 'key=core.activity' })).status).toBe(404);
		await expect(as(1, 'getHomeWidget')).rejects.toThrow('key');
		expect(await lookerFor(99, s)).toBe(null);
	});
});
