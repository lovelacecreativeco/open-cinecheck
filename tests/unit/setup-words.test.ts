// The setup page words itself for the template: a rental house sets up a shop, and is offered the sample there.
// The school templates keep "program". (Rendered on the server, as a browser without JavaScript gets it.)
import { READY_ROLES } from '../../src/lib/ready-roles';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Setup from '../../src/routes/admin/setup/+page.svelte';
import Today from '../../src/routes/admin/+page.svelte';
import RemoveSample from '../../src/routes/admin/settings/sample/+page.svelte';
import { PLUGIN_SETS } from '../../src/lib/plugin-sets';
import { GOALS, TEMPLATES, goalsFor, templateFor } from '../../src/lib/templates';

const data = { timeZone: 'America/Los_Angeles', canSecond: true, roles: READY_ROLES.map((x) => ({ key: x.key, name: x.name, line: x.line, kinds: x.for, manages: !!x.manages })), templates: TEMPLATES.map((t) => ({ key: t.key, label: t.label, hint: t.hint, terms: t.terms, models: t.models, goals: goalsFor(t.key) })), goals: GOALS.map(({ id, label, hint, menu }) => ({ id, label, hint, menu })), sets: PLUGIN_SETS.map(({ id, name, line, kind }) => ({ id, name, line, kind, goals: [] as string[] })) };
const page = (form: unknown) => render(Setup, { props: { data: data as never, form: form as never } }).body;

describe('the setup page’s words', () => {
	it('says program for a school, and still offers the sample under Rental house without JavaScript', () => {
		const html = page(null);
		expect(html).toContain('Set up your program');
		expect(html).toContain('Program name');
		expect(html).toContain('Create my program');
		expect(html).toContain('Start with sample gear, one company and one open invoice');
		expect(html).not.toMatch(/id="sample"[^>]*checked|checked[^>]*id="sample"/);
	});

	it('says shop once Rental house is chosen', () => {
		const html = page({ errors: { email: 'Enter an email address, like name@school.org.' }, values: { name: 'Harbor', template: 'rental', staffName: 'Sam', email: '', sample: false } });
		expect(html).toContain('Set up your shop');
		expect(html).toContain('Shop name');
		expect(html).toContain('Create my shop');
		// The tick comes back as it was left.
		expect(html).not.toMatch(/id="sample"[^>]*checked|checked[^>]*id="sample"/);
	});

	it('ticks nothing for you, marks what a school usually wants, and keeps the ticks a failed post sent', () => {
		const fresh = page(null);
		expect(fresh).not.toMatch(/name="goals"[^>]*checked/);
		// What a school usually wants is out; the rest waits in the fold, still there without JavaScript.
		const at = (h: string, id: string) => h.indexOf(`id="goal-${id}"`);
		const fold = (h: string) => h.indexOf('id="more-goals"');
		for (const id of ['classes', 'rooms', 'repairs']) expect(at(fresh, id), id).toBeLessThan(fold(fresh));
		for (const id of ['pricing', 'website']) expect(at(fresh, id), id).toBeGreaterThan(fold(fresh));
		expect(fresh.indexOf('id="set-rental"')).toBeGreaterThan(fold(fresh));
		const back = page({ errors: { email: 'x' }, values: { name: 'Harbor', template: 'rental', staffName: '', email: '', sample: true, goals: ['pricing'] } });
		expect(back).toMatch(/value="pricing"[^>]*checked|checked[^>]*value="pricing"/);
		// A rental house sees its own, never the class roster ones first, and prices are said to be in already.
		for (const id of ['classes', 'productions', 'labs']) expect(back.indexOf(`id="goal-${id}"`), id).toBeGreaterThan(back.indexOf('id="more-goals"'));
		expect(back.indexOf('id="set-school"')).toBeGreaterThan(back.indexOf('id="more-goals"'));
		// The preview speaks the rental house's words and lists what the tick adds to the menu.
		expect(back).toContain('Customers borrow from your shop.');
		expect(back).toContain('New in the menu: Invoices, CRM.');
	});
});

/** Home with nothing on it: these tests read what stands above the widgets. */
const home = { hello: 'Good morning', edit: null, own: false, widgets: [], shortcuts: [], offered: [], pages: [], group: '', q: '', firstIsOurs: false };

describe('Home with the sample', () => {
	const today = (over: Record<string, unknown>, staff: unknown = { all: true, perms: [] }) =>
		render(Today, {
			props: {
				data: {
					program: { name: 'Harbor Rentals' }, timeZone: 'UTC', terms: templateFor('rental')!.terms, staff, menu: [], waiting: [],
					counts: { items: 16, borrowers: 1, bookings: 1, out: 0, scans: 0, labels: 0 }, home,
					money: { pricing: true, rates: true, invoices: 1 }, sample: null, shop: true, welcome: false, ...over
				} as never,
				form: null
			}
		}).body;

	it('says the shop is set up, where the sample is, and links to the page that asks before removing it', () => {
		const html = today({ welcome: true, sample: { booking: 1, invoice: 1, company: 1 } });
		expect(html).toContain('Your shop is set up.');
		expect(html).toContain('href="/admin/bookings/1"');
		expect(html).toContain('href="/admin/p/pricing/invoice?id=1"');
		expect(html).toContain('href="/admin/p/crm/company?id=1"');
		// No form on Home: the button is a link to the page that lists what goes and asks for a tick.
		expect(html).not.toContain('removeSample');
		expect(html).toContain('href="/admin/settings/sample"');
		expect(html).toContain('Remove the sample');
		expect(html).toContain('going out today: hand its gear over on its page');
	});

	it('shows no Remove button to someone who can’t change settings, and nothing without a sample', () => {
		expect(today({ sample: { booking: 1, invoice: null, company: null } }, { all: false, perms: [] })).not.toContain('Remove the sample');
		expect(today({})).not.toContain('The sample');
	});
});

describe('the page that asks before the sample goes', () => {
	const plan = {
		booking: 1, bookingKept: false, currency: 'USD', customer: { name: 'Jordan Lee (sample)', going: true }, company: { name: 'Bright Lane Films (sample)', going: true },
		invoices: { going: [{ number: 'INV-2026-0001', totalCents: 56000, paidCents: 0, currency: 'USD', payments: 0 }], kept: [] },
		models: [
			{ id: 1, name: 'Cinema camera body', going: ['KRGA7H', 'NJ4PX8'], kept: [], rate: { cents: 25000, going: true }, why: [] },
			{ id: 4, name: 'C-stand', going: [], kept: ['A', 'B'], rate: { cents: 1000, going: false }, why: ['rental #2 books it'] }
		]
	};
	const view = (p: unknown, form: unknown = null) => render(RemoveSample, { props: { data: { program: { name: 'Harbor Rentals' }, terms: templateFor('rental')!.terms, shop: true, plan: p } as never, form: form as never } }).body;

	it('lists what goes and what stays with why, and asks for a tick before one button (no JavaScript needed)', () => {
		const html = view(plan);
		expect(html).toContain('Invoice <strong>INV-2026-0001</strong>, $560.00');
		expect(html).toContain('KRGA7H, NJ4PX8');
		expect(html).toContain('its day rate of $250.00');
		expect(html).toContain('rental #2 books it');
		expect(html).toMatch(/<form[^>]*method="POST"[^>]*action="\?\/remove"/);
		expect(html).toMatch(/type="checkbox" id="sure" name="sure" value="yes"/);
		expect(html).toContain('Yes, remove the sample. It can’t be undone.');
	});

	it('says an invoice with a payment stays, says what was done afterwards, and says when there is nothing', () => {
		const kept = view({ ...plan, bookingKept: true, customer: { ...plan.customer, going: false }, company: { ...plan.company, going: false }, invoices: { going: [], kept: [{ number: 'INV-2026-0001', totalCents: 56000, paidCents: 10000, currency: 'USD', payments: 1 }] } });
		expect(kept).toContain('$100.00 was paid on it (1 payment). Money was taken, so it stays');
		expect(view(plan, { done: 'The sample is removed: 16 items.' })).toContain('The sample is removed: 16 items.');
		expect(view(plan, { sure: 'Tick “Yes, remove the sample” first, then press Remove the sample.' })).toContain('aria-invalid="true"');
		expect(view(null)).toContain('There is no sample to remove');
	});
});
