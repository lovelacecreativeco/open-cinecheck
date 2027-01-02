// What staff can do on the shop’s own page.
import type { PluginDb, PluginPage } from '../../lib/plugin-api.ts';
import { HELD, O } from './guard.ts';
import { intOf } from '../kit.ts';
import type { MadeInvoice } from '../pricing/services.ts';
import { targetKey } from './shop.ts';
import { ID, P, PX, F, H, PL, CL, shopFor, ONLINE, KEPT_OFF } from './carts.ts';
import { str, type Held, takeHeld, tellCustomer } from './checkout.ts';
import { mailsOrder } from './pages.ts';
import { type GearTarget, readGear, keepPhoto, adminPage } from './admin.ts';

/** The record a target is (a model or kit model), for its On the shop field. */
const ENTITY = { m: { kind: 'model', table: 'models' }, k: { kind: 'kit_model', table: 'kit_models' } } as const;
/** Puts it on the shop or takes it off: the On the shop field on its record, made for that record. Null: as nobody had said. */
export async function setOnline(db: PluginDb, t: GearTarget, on: boolean | null) {
	const e = ENTITY[t.kind];
	await db.run(`DELETE FROM record_fields WHERE plugin = '${ID}' AND field = 'online' AND entity = ? AND entity_id = ?`, e.kind, t.id);
	if (on !== null) await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT '${ID}', 'online', ?, id, created_at, '${on ? 1 : 0}' FROM ${e.table} WHERE id = ?`, e.kind, t.id);
}
/** What the shop says of it: the Shop description field on its record. */
export async function setWords(db: PluginDb, t: GearTarget, words: string) {
	const e = ENTITY[t.kind];
	await db.run(`DELETE FROM record_fields WHERE plugin = '${ID}' AND field = 'shop_description' AND entity = ? AND entity_id = ?`, e.kind, t.id);
	if (words) await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT '${ID}', 'shop_description', ?, id, created_at, ? FROM ${e.table} WHERE id = ?`, e.kind, words, t.id);
}
const dropPhoto = (db: PluginDb, id: number | null) => (id ? db.run(`DELETE FROM ${F} WHERE id = ?`, id) : Promise.resolve());

const num = (v: string): number | null | undefined => (v === '' ? null : /^-?\d{1,3}(\.\d{1,8})?$/.test(v) ? Number(v) : undefined);

export const staffPage: PluginPage = {
	adminActions: ['list', 'unlist', 'picture', 'person', 'unperson', 'place', 'unplace'],
	load: adminPage,
	actions: {
		async list(ctx) {
			const t = readGear(ctx.form.get('target'));
			if (!t) return { ok: false, message: 'Choose the gear.', errors: { target: 'Choose the gear to put on the shop.' } };
			const exists = await ctx.db.get(t.kind === 'm' ? `SELECT 1 AS x FROM models WHERE id = ?` : `SELECT 1 AS x FROM kit_models WHERE id = ?`, t.id);
			if (!exists) return { ok: false, message: 'That gear isn’t there any more.' };
			const blurb = ctx.form.has('blurb') ? String(ctx.form.get('blurb') ?? '').trim().slice(0, 4000) : null;
			const on = await ctx.db.get(`SELECT 1 AS x FROM (${ONLINE}) o WHERE o.target = ?`, targetKey(t));
			if (blurb !== null) await setWords(ctx.db, t, blurb);
			await setOnline(ctx.db, t, true);
			await ctx.core.audit(on ? 'storefront_listing_changed' : 'storefront_listed', ENTITY[t.kind].kind, t.id, {});
			return { ok: true, message: on ? 'Saved.' : 'It’s on the shop.' };
		},
		/** The picture only the shop shows, from the gear's own page: a new one, other words for it, or none. */
		async picture(ctx) {
			const t = readGear(ctx.form.get('target')), alt = str(ctx.form, 'alt', 250);
			if (!t || !(await ctx.db.get(`SELECT 1 AS x FROM ${ENTITY[t.kind].table} WHERE id = ?`, t.id))) return { ok: false, message: 'That gear isn’t there any more.' };
			const had = await ctx.db.get<{ photo_id: number }>(`SELECT photo_id FROM ${PX} WHERE target = ?`, targetKey(t));
			const ph = await keepPhoto(ctx.db, ctx.form.get('photo'), alt, ctx.now), off = ctx.form.get('nophoto') === 'on';
			if (!ph.ok) return { ok: false, message: 'Check the picture.', errors: { [ph.field]: ph.error }, values: { alt } };
			if (!ph.id && !had) return { ok: false, message: 'Choose a picture.', errors: { photo: 'Choose a picture.' }, values: { alt } };
			if (!ph.id && !off) {
				if (!alt) return { ok: false, message: 'Check the picture.', errors: { alt: 'Describe the picture for people who can’t see it.' } };
				await ctx.db.run(`UPDATE ${F} SET alt = ? WHERE id = ?`, alt, had!.photo_id);
			} else {
				await ctx.db.run(`DELETE FROM ${PX} WHERE target = ?`, targetKey(t));
				if (ph.id) await ctx.db.run(`INSERT INTO ${PX} (target, photo_id) VALUES (?, ?)`, targetKey(t), ph.id);
				await dropPhoto(ctx.db, had?.photo_id ?? null);
			}
			await ctx.core.audit('storefront_listing_changed', ENTITY[t.kind].kind, t.id, { photo: ph.id || !off ? 1 : 0 });
			return { ok: true, message: ph.id || !off ? 'Saved.' : 'Taken off.' };
		},
		async unlist(ctx) {
			const t = readGear(ctx.form.get('target'));
			if (!t) return { ok: false, message: 'Which gear?' };
			const had = await ctx.db.get<{ photo_id: number | null }>(`SELECT photo_id FROM ${P} WHERE target = ?`, targetKey(t));
			if (!had && (await ctx.db.get(`SELECT 1 AS x FROM (${KEPT_OFF}) o WHERE o.target = ?`, targetKey(t)))) return { ok: false, message: 'It was already off the shop.' };
			await setOnline(ctx.db, t, false);
			await setWords(ctx.db, t, '');
			await ctx.db.run(`DELETE FROM ${PX} WHERE target = ?`, targetKey(t));
			await ctx.db.run(`DELETE FROM ${CL} WHERE target = ?`, targetKey(t));
			if (had) await dropPhoto(ctx.db, had.photo_id);
			await ctx.core.audit('storefront_unlisted', t.kind === 'm' ? 'model' : 'kit_model', t.id, {});
			return { ok: true, message: 'Taken off the shop.' };
		},
		async person(ctx) {
			const name = str(ctx.form, 'name', 120), role = str(ctx.form, 'role', 120), bio = String(ctx.form.get('bio') ?? '').trim().slice(0, 2000), alt = str(ctx.form, 'alt', 250);
			const kind = ctx.form.get('kind') === 'founder' ? 'founder' : 'staff';
			if (!name) return { ok: false, message: 'Check the details.', errors: { name: 'Enter their name.' }, values: { role, bio, alt } };
			const ph = await keepPhoto(ctx.db, ctx.form.get('photo'), alt, ctx.now);
			if (!ph.ok) return { ok: false, message: 'Check the photo.', errors: { [ph.field]: ph.error }, values: { name, role, bio, alt } };
			const r = await ctx.db.run(`INSERT INTO ${H} (kind, name, role, bio, photo_id, sort) VALUES (?, ?, ?, ?, ?, (SELECT coalesce(max(sort), 0) + 1 FROM ${H}))`, kind, name, role, bio, ph.id);
			await ctx.core.audit('storefront_person_added', 'plugin', Number(r.lastInsertRowid), {});
			return { ok: true, message: `Added ${name}.` };
		},
		async unperson(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const had = await ctx.db.get<{ photo_id: number | null }>(`SELECT photo_id FROM ${H} WHERE id = ?`, id);
			if (!had) return { ok: false, message: 'They were already removed.' };
			await ctx.db.run(`DELETE FROM ${H} WHERE id = ?`, id);
			await dropPhoto(ctx.db, had.photo_id);
			await ctx.core.audit('storefront_person_removed', 'plugin', id, {});
			return { ok: true, message: 'Removed.' };
		},
		async place(ctx) {
			const v = Object.fromEntries(['name', 'street', 'city', 'region', 'postal', 'country', 'phone', 'lat', 'lng'].map((k) => [k, str(ctx.form, k, 120)]));
			const hours = String(ctx.form.get('hours') ?? '').trim().slice(0, 1000);
			const errors: Record<string, string> = {};
			if (!v.street) errors.street = 'Enter the street address.';
			if (!v.city) errors.city = 'Enter the city.';
			if (v.country && !/^[A-Za-z]{2}$/.test(v.country)) errors.country = 'Use the two-letter code, like US.';
			const lat = num(v.lat), lng = num(v.lng);
			if (lat === undefined || (lat !== null && Math.abs(lat) > 90)) errors.lat = 'A latitude is a number from -90 to 90, like 33.7701.';
			if (lng === undefined || (lng !== null && Math.abs(lng) > 180)) errors.lng = 'A longitude is a number from -180 to 180, like -118.1937.';
			if ((lat === null) !== (lng === null) && !errors.lat && !errors.lng) errors[lat === null ? 'lat' : 'lng'] = 'Give both latitude and longitude, or neither.';
			if (Object.keys(errors).length) return { ok: false, message: 'Check the location.', errors, values: { ...v, hours } };
			const r = await ctx.db.run(
				`INSERT INTO ${PL} (name, street, city, region, postal, country, phone, hours, lat, lng, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT coalesce(max(sort), 0) + 1 FROM ${PL}))`,
				v.name, v.street, v.city, v.region, v.postal, v.country.toUpperCase(), v.phone, hours, lat ?? null, lng ?? null
			);
			await ctx.core.audit('storefront_place_added', 'plugin', Number(r.lastInsertRowid), {});
			return { ok: true, message: 'Location added.' };
		},
		async unplace(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const r = await ctx.db.run(`DELETE FROM ${PL} WHERE id = ?`, id);
			if (r.changes) await ctx.core.audit('storefront_place_removed', 'plugin', id, {});
			return { ok: r.changes > 0, message: r.changes ? 'Removed.' : 'It was already removed.' };
		},
		async accept(ctx) {
			const shop = await shopFor(ctx, ctx.program ?? 'Your shop');
			const r = await takeHeld(ctx, shop, await ctx.db.get<Held>(`SELECT * FROM ${HELD} WHERE id = ? AND way = 'ask'`, intOf(ctx.form, 'id') ?? 0), true);
			if (!r.ok) return r.answer as { ok: false; message: string };
			return { ok: true, message: `Booked: number ${r.bookingId}.${(await mailsOrder(ctx, shop, 'confirmed')) ? ' The customer has the link to pay.' : ' No email went out, so tell them.'}` };
		},
		async refuse(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const r = await ctx.db.run(`DELETE FROM ${HELD} WHERE id = ? AND way = 'ask' AND used_at IS NULL`, id);
			if (r.changes) await ctx.core.audit('storefront_asked_refused', 'plugin', id, {});
			return { ok: r.changes > 0, message: r.changes ? 'Turned down. Nothing was booked.' : 'That request was already decided.' };
		},
		async keep(ctx) {
			const o = await ctx.db.get<{ booking_id: number }>(`SELECT booking_id FROM ${O} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
			const r = await ctx.db.run(`UPDATE ${O} SET pay_by = NULL, net = NULL WHERE id = ? AND pay_by IS NOT NULL`, intOf(ctx.form, 'id') ?? 0);
			if (r.changes) await ctx.core.audit('storefront_kept', 'booking', Number(o!.booking_id), {});
			return { ok: r.changes > 0, message: r.changes ? `Booking ${o!.booking_id} stays, paid or not.` : 'It isn’t waiting for its deposit any more.' };
		},
		async sorted(ctx) {
			const r = await ctx.db.run(`UPDATE ${O} SET status = 'late_done' WHERE id = ? AND status = 'paid_late'`, intOf(ctx.form, 'id') ?? 0);
			return { ok: r.changes > 0, message: r.changes ? 'Done. It’s off your list.' : 'It was already off your list.' };
		},
		async approve(ctx) {
			const shop = await shopFor(ctx, ctx.program ?? 'Your shop');
			const id = intOf(ctx.form, 'id') ?? 0;
			const o = await ctx.db.get<{ booking_id: number; status: string }>(`SELECT booking_id, status FROM ${O} WHERE id = ?`, id);
			if (!o || o.status !== 'requested') return { ok: false, message: 'That order was already decided.' };
			const inv = await ctx.core.use<MadeInvoice | { ok: false; message: string }>('pricing', 'invoiceForBooking', {
				bookingId: o.booking_id, depositBp: Math.round(shop.depositPct * 100), issue: true
			});
			await ctx.db.run(`UPDATE ${O} SET status = 'confirmed', decided_at = ?, invoice_id = coalesce(invoice_id, ?) WHERE id = ?`, ctx.now.toISOString(), inv && inv.ok ? inv.id : null, id);
			await ctx.core.audit('storefront_order_confirmed', 'booking', o.booking_id, {});
			await tellCustomer(ctx, shop, o.booking_id, 'confirmed', null);
			const note = inv && inv.ok && inv.note ? ` The invoice is still a draft: ${inv.note}` : inv === null ? ' Pricing isn’t installed, so there is no invoice to pay.' : '';
			return { ok: true, message: `Confirmed. The customer has the link to pay.${note}` };
		},
		async decline(ctx) {
			const shop = await shopFor(ctx, ctx.program ?? 'Your shop');
			const id = intOf(ctx.form, 'id') ?? 0;
			const o = await ctx.db.get<{ booking_id: number; status: string }>(`SELECT booking_id, status FROM ${O} WHERE id = ?`, id);
			if (!o || o.status !== 'requested') return { ok: false, message: 'That order was already decided.' };
			const c = await ctx.core.cancelBooking(o.booking_id, { told: true });
			if (!c.ok) return { ok: false, message: c.message };
			await ctx.core.use('pricing', 'voidDraft', { bookingId: o.booking_id });
			await ctx.db.run(`UPDATE ${O} SET status = 'declined', decided_at = ? WHERE id = ?`, ctx.now.toISOString(), id);
			await ctx.core.audit('storefront_order_declined', 'booking', o.booking_id, {});
			await tellCustomer(ctx, shop, o.booking_id, 'declined', null);
			return { ok: true, message: 'Declined. The booking is cancelled and the customer is told.' };
		}
	}
};
