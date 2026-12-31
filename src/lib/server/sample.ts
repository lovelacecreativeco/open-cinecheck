// The sample a new rental house can start with (Setup → Rental house → "Start with sample gear, one company and one
// open invoice"). It installs Pricing and invoices, CRM and Storefront, gives the template's models day rates and a
// few labeled items, puts them on the shop, adds one customer with a rental going out today, asks the CRM for a company with that customer as
// its contact, and asks Pricing for the rental's invoice, issued. What it made is kept in the `sample` setting, so
// "Remove the sample" (Home, then /settings/sample, which lists what goes and what stays and asks for a tick) takes
// away only that, and never what is in use since: gear and prices another rental, the shop or an invoice relies on,
// or an invoice someone took a payment on. All or nothing, in one transaction.
import { sql } from 'kysely';
import { all, audit, blockingRefs, get, immediate, nowIso, run, type Store } from './db.ts';
import { dropLabels } from './label-queue.ts';
import { addItems, modelId } from './catalog.ts';
import { addSamples } from './sample-pictures.ts';
import { createBooking } from './custody.ts';
import { dayAt, plural as count } from '../format.ts';
import { formatMoney } from '../money.ts';
import { currencyOf, setEnabled, useService, enabledPlugins } from './plugins.ts';
import { deleteSetting, readSettings, setSetting } from './settings.ts';
import { templateFor } from '../templates.ts';

/** The plugins the rental template installs, with or without the sample. */
export const RENTAL_PLUGINS = ['pricing', 'crm'] as const;
/** And with the sample, the shop too. */
export const SAMPLE_PLUGINS = ['pricing', 'crm', 'storefront'] as const;

/** The sample's gear: the rental template's models, a day rate in cents and how many labeled items each. */
export const SAMPLE_GEAR: Array<{ name: string; category: string; dayCents: number; items: number; blurb: string }> = [
	{
		name: 'Cinema camera body', category: 'Cameras', dayCents: 25000, items: 2,
		blurb: 'A cinema camera body with a top handle, a monitor and two media cards. Lenses and batteries are rented on their own.'
	},
	{ name: 'Prime lens set', category: 'Lenses', dayCents: 15000, items: 1, blurb: 'Five prime lenses in one case: 25, 35, 50, 85 and 100 mm.' },
	{ name: 'LED panel kit', category: 'Lighting', dayCents: 6000, items: 3, blurb: 'A bi-color LED panel with its stand, power supply and soft box.' },
	{ name: 'C-stand', category: 'Grip', dayCents: 1000, items: 6, blurb: 'A 40 inch C-stand with an arm and a grip head.' },
	{ name: 'V-mount battery', category: 'Power', dayCents: 1500, items: 4, blurb: 'A 98 Wh V-mount battery, charged. Ask for a charger if you rent more than two.' }
];
/** The sample customer's name. It says that it is a sample, on every page and paper it reaches. */
export const SAMPLE_CUSTOMER = 'Jordan Lee (sample)';
/** The sample company's name. */
export const SAMPLE_COMPANY = 'Bright Lane Films (sample)';

/** What the sample made, kept so that exactly this can be taken away again. */
export interface SampleMade {
	items: number[];
	rates: Array<{ model: number; cents: string }>;
	borrower: number;
	booking: number;
	company: number | null;
	contact: number | null;
	invoice: number | null;
	at: string;
	/** The sample's listings on the shop (Storefront), as it wrote them: they go with the sample while unchanged. */
	listed?: Array<{ target: string; blurb: string }>;
}

/** Install the plugins a rental house starts with. Inside the caller's transaction when there is one. */
export async function installRentalPlugins(withShop: boolean, staffId: number | null, s?: Store): Promise<void> {
	const on = new Set((await enabledPlugins(s)).map((p) => p.plugin.id));
	for (const id of withShop ? SAMPLE_PLUGINS : RENTAL_PLUGINS) if (!on.has(id)) await setEnabled(id, true, staffId, s);
}

/** What the sample made, or null when there is none (never made, or removed). */
export async function sampleOf(s?: Store): Promise<SampleMade | null> {
	const raw = (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'sample'`, s))?.value;
	if (!raw) return null;
	try {
		return JSON.parse(raw) as SampleMade;
	} catch {
		return null;
	}
}

/** The sample rental's times: 9 AM today to 5 PM two days on, in the program's time zone. */
export function sampleTimes(now: Date): { pickupAt: Date; returnAt: Date } {
	return { pickupAt: dayAt(now, 0, 9), returnAt: dayAt(now, 2, 17) };
}

/**
 * Makes gear, a customer, a rental and an invoice for somebody to look around in. All of it or nothing.
 * @returns What was made, so that it can be taken away again.
 * @throws An Error in words when a part of it couldn’t be made. Nothing is kept then.
 */
export async function makeRentalSample(staffId: number | null, now = new Date(), s?: Store): Promise<SampleMade> {
	return await immediate(async () => {
		await installRentalPlugins(true, staffId, s);
		const items: number[] = [];
		const rates: SampleMade['rates'] = [];
		const shop: Array<{ id: number; blurb: string }> = [];
		const lines: Array<{ target: { modelId: number }; qty: number }> = [];
		for (const g of SAMPLE_GEAR) {
			const m = await modelId(g.name, g.category, s);
			shop.push({ id: m, blurb: g.blurb });
			items.push(...(await addItems(m, g.items, [], null, s)));
			// The day rate is Pricing's field on the model (record_fields, tied to the model's created_at).
			const had = await get(sql`SELECT 1 AS x FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate' AND entity = 'model' AND entity_id = ${m}`, s);
			if (!had) {
				const made = (await get<{ created_at: string }>(sql`SELECT created_at FROM models WHERE id = ${m}`, s))!.created_at;
				await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('pricing', 'day_rate', 'model', ${m}, ${made}, ${String(g.dayCents)})`, s);
				rates.push({ model: m, cents: String(g.dayCents) });
			}
			if (g.name === 'Cinema camera body' || g.name === 'V-mount battery') lines.push({ target: { modelId: m }, qty: g.name === 'V-mount battery' ? 2 : 1 });
		}
		await dropLabels({ items }, null, s);
		const borrower = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${SAMPLE_CUSTOMER}, '', ${nowIso()})`, s)).lastInsertRowid;
		// Going out today at a time a shop would write down: picked up at 9 AM, back at 5 PM two days on (the program's
		// time zone), not at the minute of setup.
		const { pickupAt, returnAt } = sampleTimes(now);
		const booked = await createBooking({ borrowerId: borrower, pickupAt, returnAt, lines, note: 'Sample rental', staffId }, s);
		if (!booked.ok) throw new Error(`The sample rental couldn’t be booked: ${booked.problems.map((p) => p.message).join(' ')}`);
		const co = (await useService(
			'crm', 'makeSample', { borrowerId: borrower, name: SAMPLE_COMPANY, contact: SAMPLE_CUSTOMER }, staffId, s
		)) as { ok: boolean; companyId?: number; contactId?: number; message?: string } | null;
		if (!co?.ok) throw new Error(co?.message ?? 'The sample company couldn’t be made.');
		const inv = (await useService('pricing', 'makeSample', { bookingId: booked.id }, staffId, s)) as { ok: boolean; invoiceId?: number; message?: string } | null;
		if (!inv?.ok) throw new Error(inv?.message ?? 'The sample invoice couldn’t be made.');
		// The gear on the shop, so its public page and kiosk have something to rent from the first minute.
		const listed = ((await useService('storefront', 'listSample', { models: shop }, staffId, s)) as { listed?: SampleMade['listed'] } | null)?.listed ?? [];
		// Drawn pictures of the sample's gear, so lists, bookings and the shop show what each model is.
		await addSamples(staffId, shop.map((m) => m.id), s);
		const made: SampleMade = {
			items, rates, borrower, booking: booked.id, company: co.companyId ?? null, contact: co.contactId ?? null,
			invoice: inv.invoiceId ?? null, at: now.toISOString(), listed
		};
		await setSetting('sample', JSON.stringify(made), s);
		await audit('sample_made', 'program', null, { items: items.length, models: SAMPLE_GEAR.length }, staffId, s);
		return made;
	}, s);
}

/**
 * A sample for a school, a library or anyone else who doesn't rent: two labeled items of each of the template's models
 * and one checkout going out today, to scan out and back in. Kept and removed like the rental house's. Null when the
 * template starts with no models.
 * @param template The kind of program, by its key.
 * @returns What was made.
 * @throws An Error in words when the checkout couldn’t be booked. Nothing is kept then.
 */
export async function makeGearSample(template: string, staffId: number | null, now = new Date(), s?: Store): Promise<SampleMade | null> {
	const tpl = templateFor(template);
	if (!tpl?.models.length) return null;
	return await immediate(async () => {
		const items: number[] = [], models: number[] = [];
		for (const m of tpl.models) {
			const id = await modelId(m.name, m.category, s);
			models.push(id);
			items.push(...(await addItems(id, 2, [], null, s)));
		}
		await dropLabels({ items }, null, s); // nobody prints labels for made-up gear
		const borrower = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${SAMPLE_CUSTOMER}, '', ${nowIso()})`, s)).lastInsertRowid;
		const { pickupAt, returnAt } = sampleTimes(now);
		const booked = await createBooking({ borrowerId: borrower, pickupAt, returnAt, lines: models.slice(0, 2).map((modelId) => ({ target: { modelId }, qty: 1 })), note: 'Sample', staffId }, s);
		if (!booked.ok) throw new Error(`The sample couldn’t be booked: ${booked.problems.map((p) => p.message).join(' ')}`);
		await addSamples(staffId, models, s);
		const made: SampleMade = { items, rates: [], borrower, booking: booked.id, company: null, contact: null, invoice: null, at: now.toISOString() };
		await setSetting('sample', JSON.stringify(made), s);
		await audit('sample_made', 'program', null, { items: items.length, models: models.length }, staffId, s);
		return made;
	}, s);
}

/** One of the sample's models, as the page that asks before removing shows it: its sample items by code and the day
 *  rate the sample set, each going or kept, and why it is kept. */
export interface SampleModelPlan {
	id: number;
	name: string;
	going: string[];
	kept: string[];
	rate: { cents: number; going: boolean } | null;
	why: string[];
	/** The sample's own listing on the shop goes too (it is as the sample left it, and the gear goes). */
	shop?: boolean;
}
/** A sample invoice, for the page that asks before the sample goes. */
export interface SampleInvoicePlan { number: string; totalCents: number; paidCents: number; currency: string; payments: number }
/** What taking the sample away would remove and what would stay, because it was used since. */
export interface SamplePlan {
	/** The sample rental, while it is here. */
	booking: number | null;
	/** The sample rental stays, as it is: an invoice with a payment on it bills it. */
	bookingKept: boolean;
	invoices: { going: SampleInvoicePlan[]; kept: SampleInvoicePlan[] };
	models: SampleModelPlan[];
	customer: { name: string; going: boolean } | null;
	company: { name: string; going: boolean } | null;
	currency: string;
}

const names = (ids: number[]) => (ids.length <= 3 ? ids.map((x) => `#${x}`).join(', ') : `${ids.slice(0, 3).map((x) => `#${x}`).join(', ')} and ${ids.length - 3} more`);

/**
 * What "Remove the sample" would take away now and what it would keep, and why, for the page that asks first. The
 * same rules the removal follows: a model another rental books (by model, or an item of it handed over), that is on
 * the shop, or that an invoice charges an item of keeps its sample items and its day rate; an invoice with a payment
 * recorded on it stays, and with it the sample rental, the customer and the company it is billed to. Null when there
 * is no sample.
 * @returns Null when there is no sample.
 */
export async function sampleRemovalPlan(s?: Store): Promise<SamplePlan | null> {
	const m = await sampleOf(s);
	if (!m) return null;
	const enabled = await enabledPlugins(s);
	const t = (await readSettings(s)).terms;
	const on = new Set(enabled.map((p) => p.plugin.id));
	const currency = currencyOf(enabled) || 'USD';
	const booking = (await get(sql`SELECT 1 AS x FROM bookings WHERE id = ${m.booking}`, s)) ? m.booking : null;
	const inv = booking && on.has('pricing') ? (((await useService('pricing', 'sampleInvoices', { bookingId: booking }, null, s)) as { invoices?: SampleInvoicePlan[] } | null)?.invoices ?? []) : [];
	const toPlan = (x: SampleInvoicePlan) => ({ number: x.number || 'Draft invoice', totalCents: x.totalCents, paidCents: x.paidCents, currency: x.currency, payments: x.payments });
	const kept = inv.filter((x) => x.payments > 0).map(toPlan);
	const going = inv.filter((x) => x.payments === 0).map(toPlan);
	const bookingKept = kept.length > 0;
	// The bookings that count as someone else's: every booking but the sample's, and the sample's too when it stays.
	const notSample = bookingKept || !booking ? sql`1 = 1` : sql`b.id <> ${booking}`;
	// The shop's listings (Storefront's own table, there while it is installed): a listed model keeps its gear and price.
	const listed = on.has('storefront');
	const itemRows = m.items.length
		? await all<{ id: number; code: string; model_id: number; kit_id: number | null }>(sql`SELECT id, code, model_id, kit_id FROM items WHERE id IN (${sql.join(m.items)}) ORDER BY code`, s)
		: [];
	const modelIds = [...new Set([...itemRows.map((r) => Number(r.model_id)), ...m.rates.map((r) => r.model)])].sort((a, b) => a - b);
	const models: SampleModelPlan[] = [];
	for (const id of modelIds) {
		const model = await get<{ name: string; created_at: string }>(sql`SELECT name, created_at FROM models WHERE id = ${id}`, s);
		if (!model) continue;
		const mine = itemRows.filter((r) => Number(r.model_id) === id);
		const why: string[] = [];
		const byLine = (await all<{ id: number }>(
			sql`SELECT DISTINCT b.id FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.model_id = ${id} AND ${notSample} ORDER BY b.id`,
			s
		)).map((r) => Number(r.id));
		const byItem = mine.length
			? (await all<{ id: number }>(
				sql`SELECT DISTINCT b.id FROM assignments a JOIN bookings b ON b.id = a.booking_id WHERE a.item_id IN (${sql.join(mine.map((r) => r.id))}) AND ${notSample} ORDER BY b.id`,
				s
			)).map((r) => Number(r.id))
			: [];
		const rentals = [...new Set([...byLine, ...byItem])].sort((a, b) => a - b);
		if (rentals.length) why.push(`${(rentals.length === 1 ? t.booking : t.bookings).toLowerCase()} ${names(rentals)} ${rentals.length === 1 ? 'books' : 'book'} it`);
		// The sample's own listing, as it left it (same words, no picture), is part of the sample; any other is the owner's.
		const row = listed ? await get<{ blurb: string; photo_id: number | null }>(sql`SELECT blurb, photo_id FROM p_storefront_products WHERE target = ${'m' + id}`, s) : undefined;
		const ours = !!row && row.photo_id === null && (m.listed ?? []).some((l) => l.target === `m${id}` && l.blurb === row.blurb);
		if (row && !ours) why.push('it is on the shop');
		if (on.has('pricing') && mine.length) {
			const bills = await all<{ number: string | null }>(
				sql`SELECT DISTINCT i.number FROM p_pricing_lines l JOIN p_pricing_invoices i ON i.id = l.invoice_id WHERE l.item_id IN (${sql.join(mine.map((r) => r.id))}) AND i.status <> 'void' AND (i.booking_id IS NULL OR i.booking_id <> ${bookingKept ? 0 : (booking ?? 0)})`,
				s
			);
			if (bills.length) why.push(`${bills.length === 1 ? 'an invoice charges' : 'invoices charge'} for it (${bills.map((b) => b.number ?? 'a draft').join(', ')})`);
		}
		const used = why.length > 0;
		const goingItems: string[] = [], keptItems: string[] = [];
		let inKit = 0;
		for (const r of mine) {
			if (used) keptItems.push(r.code);
			else if (r.kit_id) {
				keptItems.push(r.code);
				inKit++;
			} else goingItems.push(r.code);
		}
		if (inKit) why.push(`${inKit === 1 ? 'one item is' : `${inKit} items are`} in a kit`);
		const set = m.rates.find((r) => r.model === id);
		let rate: SampleModelPlan['rate'] = null;
		if (set) {
			const now = await get<{ value: string }>(
				sql`SELECT value FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate' AND entity = 'model' AND entity_id = ${id} AND made = ${model.created_at}`,
				s
			);
			if (now) {
				const changed = now.value !== set.cents;
				if (changed && !used) why.push('its day rate was changed since');
				rate = { cents: Number(now.value), going: !used && !changed };
			}
		}
		models.push({ id, name: model.name, going: goingItems, kept: keptItems, rate, why, shop: ours && !used });
	}
	const others = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings WHERE borrower_id = ${m.borrower} AND id <> ${booking ?? 0}`, s))?.n ?? 0);
	const hasCustomer = !!(await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${m.borrower}`, s));
	const companyName = m.company && on.has('crm') ? ((await get<{ name: string }>(sql`SELECT name FROM p_crm_companies WHERE id = ${m.company}`, s))?.name ?? null) : null;
	return {
		booking,
		bookingKept,
		invoices: { going, kept },
		models,
		customer: hasCustomer ? { name: SAMPLE_CUSTOMER, going: !bookingKept && others === 0 } : null,
		company: companyName ? { name: companyName, going: !bookingKept } : null,
		currency
	};
}


/**
 * Take away what the sample made and nothing in use: by the rules of `sampleRemovalPlan`, worked out again inside
 * the transaction. Its unpaid invoices (Pricing), its company and contact (CRM) and the rental with what went out on
 * it, unless an invoice with a payment on it keeps them; the customer, when the sample rental was their only one;
 * the items and day rates of models nothing else uses (a rate changed since is kept). The models were the template's
 * and stay. Says what went and what was kept, and why.
 * @returns What went and what was kept, in words.
 */
export async function removeRentalSample(staffId: number | null, s?: Store): Promise<{ ok: true; message: string; plan: SamplePlan } | { ok: false; message: string }> {
	return await immediate(async () => {
		const m = await sampleOf(s);
		const plan = await sampleRemovalPlan(s);
		if (!m || !plan) return { ok: false as const, message: 'There is no sample to remove.' };
		const kept: string[] = [];
		const gone: string[] = [];
		const word = (await readSettings(s)).terms.booking.toLowerCase();
		const on = new Set((await enabledPlugins(s)).map((p) => p.plugin.id));
		const pricing = on.has('pricing') && plan.booking
			? ((await useService('pricing', 'removeSample', { bookingId: m.booking }, staffId, s)) as { ok: boolean; message?: string; invoices?: number; kept?: unknown[] } | null)
			: null;
		// A plugin that is off keeps its own rows; with Pricing off the booking stays, since its invoice points at it.
		if (pricing && !pricing.ok) return { ok: false as const, message: pricing.message ?? 'The sample invoice couldn’t be removed.' };
		const bookingKept = plan.bookingKept || (pricing?.kept?.length ?? 0) > 0;
		for (const x of plan.invoices.going) gone.push(`invoice ${x.number}`);
		for (const x of plan.invoices.kept) kept.push(`invoice ${x.number}, with ${formatMoney(x.paidCents, x.currency)} paid on it`);
		if (bookingKept) {
			kept.push(`${word} #${m.booking}, ${SAMPLE_CUSTOMER} and ${plan.company?.name ?? 'the company'}, which that invoice bills`);
		} else {
			if (on.has('crm')) {
				await useService('crm', 'removeSample', { companyId: m.company, contactId: m.contact }, staffId, s);
				if (plan.company) gone.push(plan.company.name);
			}
			// The rental: what went out on it, then the booking, unless another plugin's record still points at it.
			const b = await get<{ id: number }>(sql`SELECT id FROM bookings WHERE id = ${m.booking}`, s);
			let bookingGone = !b;
			if (b) {
				await run(sql`DELETE FROM assignments WHERE booking_id = ${m.booking}`, s);
				await run(sql`DELETE FROM bulk_moves WHERE booking_id = ${m.booking}`, s);
				if ((await blockingRefs('bookings', m.booking, s)).length) {
					await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${m.booking}`, s);
					kept.push(`${word} #${m.booking} (cancelled: another record points at it)`);
				} else {
					await run(sql`DELETE FROM held_scans WHERE booking_id = ${m.booking}`, s);
					await run(sql`DELETE FROM booking_lines WHERE booking_id = ${m.booking}`, s);
					await run(sql`DELETE FROM bookings WHERE id = ${m.booking}`, s);
					bookingGone = true;
					gone.push(`${word} #${m.booking}`);
				}
			}
			// The customer, when the sample rental was their only one and nothing else points at them.
			const others = (await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings WHERE borrower_id = ${m.borrower}`, s))?.n ?? 0;
			if (await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${m.borrower}`, s)) {
				if (Number(others) === 0 && bookingGone && !(await blockingRefs('borrowers', m.borrower, s)).length) {
					await run(sql`DELETE FROM borrowers WHERE id = ${m.borrower}`, s);
					gone.push(SAMPLE_CUSTOMER);
				} else kept.push(`${SAMPLE_CUSTOMER} (they have other records)`);
			}
		}
		// The items and day rates of models nothing else uses; an item something still points at stays.
		let itemsGone = 0, ratesGone = 0;
		for (const x of plan.models) {
			let stuck = 0;
			for (const code of x.going) {
				const it = await get<{ id: number }>(sql`SELECT id FROM items WHERE code = ${code}`, s);
				if (!it) continue;
				if ((await get(sql`SELECT 1 AS x FROM assignments WHERE item_id = ${it.id}`, s)) || (await blockingRefs('items', it.id, s)).length) {
					stuck++;
					continue;
				}
				await run(sql`DELETE FROM items WHERE id = ${it.id}`, s);
				itemsGone++;
			}
			if (x.rate?.going) {
				const set = m.rates.find((r) => r.model === x.id);
				if (set && (await run(
					sql`DELETE FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate' AND entity = 'model' AND entity_id = ${x.id} AND value = ${set.cents}`,
					s
				)).changes > 0) ratesGone++;
			}
			const stays = [x.kept.length + stuck ? count(x.kept.length + stuck, 'item', 'items') : '', x.rate && !x.rate.going ? 'its day rate' : ''].filter(Boolean);
			if (stays.length) kept.push(`${x.name}: ${stays.join(' and ')} (${[...x.why, ...(stuck ? ['other records point at it'] : [])].join('; ') || 'in use'})`);
		}
		// The sample's listings of gear that goes come off the shop (Storefront's own rows; with it off, they stay with it).
		const offShop = plan.models.filter((x) => x.shop).map((x) => (m.listed ?? []).find((l) => l.target === `m${x.id}`)).filter(Boolean);
		const unlisted = offShop.length && on.has('storefront') ? Number(((await useService('storefront', 'unlistSample', { listed: offShop }, staffId, s)) as { n?: number } | null)?.n ?? 0) : 0;
		gone.unshift(
			...[
				itemsGone ? count(itemsGone, 'item', 'items') : '', ratesGone ? count(ratesGone, 'day rate', 'day rates') : '',
				unlisted ? `${count(unlisted, 'listing', 'listings')} on the shop` : ''
			].filter(Boolean)
		);
		await deleteSetting('sample', s);
		await audit('sample_removed', 'program', null, { items: itemsGone, rates: ratesGone, kept: kept.length }, staffId, s);
		const said = gone.length ? `The sample is removed: ${gone.join(', ')}.` : 'The sample is removed.';
		return { ok: true as const, plan, message: kept.length ? `${said} Kept: ${kept.join('; ')}.` : m.rates.length ? `${said} Pricing, CRM and Storefront stay installed.` : said };
	}, s);
}

/** Item ids the sample made that are still here (for tests and Home). */
export async function sampleItemsLeft(s?: Store): Promise<number> {
	const m = await sampleOf(s);
	if (!m || !m.items.length) return 0;
	return (await all<{ id: number }>(sql`SELECT id FROM items WHERE id IN (${sql.join(m.items)})`, s)).length;
}
