import { moreOf } from '$lib/server/more';
import { modelPictures } from '$lib/server/pictures';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { error, fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { setAsideFor } from '$lib/server/custody';
import { all, get } from '$lib/server/db';
import { text } from '$lib/server/forms';
import { deleteRecord } from '$lib/server/catalog';
import { setItemsOption } from '$lib/server/stock';
import { REPLACE_WHY, replaceItem } from '$lib/server/gear-changes';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { fieldViews } from '$lib/server/record-fields';
import { locations } from '$lib/server/locations';
import { codesOf, codesText, writeCode } from '$lib/server/item-codes';
import { recordLinks, recordParts } from '$lib/server/plugins';
import { partAction } from '$lib/server/record-part';
import { saveItemSection } from '$lib/server/item-edit';
import { kitWaits } from '$lib/server/service-status';
const say = async (m: string) => sayTerms(m, (await readSettings()).terms);

const itemOr404 = async (id: number) => {
	const i = await get<{
		id: number; code: string; serial: string; status: string; notes: string; model: string; model_id: number; kit: string | null;
		kit_id: number | null; kit_code: string | null; option_id: number | null; option: string | null; option_label: string;
		location: string | null
	}>(
		sql`SELECT i.id, i.code, i.serial, i.status, i.notes, m.name AS model, m.id AS model_id, k.name AS kit, k.id AS kit_id, k.code AS kit_code, i.option_id, o.name AS option, m.option_label, l.name AS location
		    FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN locations l ON l.id = i.location_id WHERE i.id = ${id}`
	);
	if (!i) error(404, 'No such item');
	return i;
};

/**
 * One piece: its model, who has it, everywhere it has been, its fields and its codes. 404 when there is no such
 * item.
 * @throws error(404) when there is no such thing.
 */
export const load = async ({ params, locals, url }) => {
	const item = await itemOr404(Number(params.id));
	const times = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM assignments WHERE item_id = ${item.id}`))?.n ?? 0);
	const more = moreOf(url, times, 'more', 10);
	const history = await all<{ booking_id: number; borrower: string; out_at: string; in_at: string | null; in_how: string | null; in_note: string }>(
		sql`SELECT a.booking_id, br.name AS borrower, a.out_at, a.in_at, a.in_how, a.in_note FROM assignments a JOIN bookings b ON b.id = a.booking_id
		    JOIN borrowers br ON br.id = b.borrower_id WHERE a.item_id = ${item.id} ORDER BY a.out_at DESC, a.id DESC LIMIT ${more.shown}`
	);
	// Who has it now, and until when.
	const holder = await get<{ booking_id: number; borrower_id: number; out_to: string; return_at: string; dropped_at: string | null }>(
		sql`SELECT a.booking_id, br.id AS borrower_id, br.name AS out_to, b.return_at, b.dropped_at FROM assignments a JOIN bookings b ON b.id = a.booking_id
		    JOIN borrowers br ON br.id = b.borrower_id WHERE a.item_id = ${item.id} AND a.in_at IS NULL`
	);
	// In, but set aside for somebody: on its own, or with the kit it is in.
	const aside = holder ? null : (await setAsideFor(item.code)) ?? (item.kit_code ? await setAsideFor(item.kit_code) : null) ?? null;
	// Its model's options (opencinecheck.com/docs/catalog/counted-stock), to set which one it is.
	const options = await all<{ id: number; name: string }>(sql`SELECT id, name FROM model_options WHERE model_id = ${item.model_id} ORDER BY lower(name)`);
	const picture = (await modelPictures({ modelIds: [item.model_id] })).models[item.model_id] ?? null;
	const others = await codesOf({ itemId: item.id });
	const mayEdit = can(locals.staff, 'catalog');
	const replaced = (url.searchParams.get('replaced') ?? '').slice(0, 20);
	return {
		replaceWhy: REPLACE_WHY, replaced: /^[A-Z0-9-]+$/i.test(replaced) ? replaced : '',
		waits: item.kit_id && item.status === 'maintenance' ? await kitWaits(item.kit_id) : null, now: new Date().toISOString(), item,
		holder: holder ?? null, aside, times, history, more, edit: url.searchParams.get('edit') ?? '', saved: url.searchParams.has('saved'),
		parts: await recordParts(locals.staff!, { kind: 'item', id: item.id }), mayEdit, options, picture, fields: await fieldViews('item', item.id, locals.staff!), locations: await locations(),
		codes: codesText(others.map(writeCode)), others, links: mayEdit ? await recordLinks({ kind: 'item', id: item.id, code: item.code }) : []
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** A plugin's part of the page: runs the action its form names. Its own rights are asked for. */
	part: partAction('item'),
	/**
	 * Sets which of its model's options the piece is (a mount, a size).
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing; redirect(303) to
	 * /admin/items/<id>?saved.
	 */
	option: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const item = await itemOr404(Number(params.id));
		const f = await request.formData();
		const v = text(f, 'option', 20);
		const optionId = /^\d+$/.test(v) ? Number(v) : null;
		const r = await setItemsOption([item.id], optionId, locals.staff!.id);
		if (!r.ok) return fail(409, { optionError: await say(r.message) });
		redirect(303, `/admin/items/${item.id}?saved`);
	},
	/**
	 * Puts a new piece in this one's place: its model, option, location and kit. This one is retired or lost.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing; redirect(303) to the new item's page.
	 */
	replace: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const item = await itemOr404(Number(params.id));
		const f = await request.formData(), why = text(f, 'why', 20), serial = text(f, 'serial', 80);
		if (!Object.hasOwn(REPLACE_WHY, why)) return fail(400, { replaceError: 'Say why it goes.', values: { serial } });
		const r = await replaceItem({ itemId: item.id, why: why as keyof typeof REPLACE_WHY, serial }, locals.staff!.id);
		if (!r.ok) return fail(409, { [r.field === 'serial' ? 'serialError' : 'replaceError']: r.message, values: { serial, why } });
		redirect(303, `/admin/items/${r.id}?replaced=${item.code}`);
	},
	/**
	 * Deletes a piece that has never gone out.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; redirect(303) to /admin/items.
	 */
	delete: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		if (f.get('sure') !== 'yes') return fail(400, { deleteError: 'Tick the box to say you mean it.' });
		const why = await deleteRecord('item', Number(params.id), locals.staff!.id);
		if (why) return fail(409, { deleteError: await say(why) });
		redirect(303, '/admin/items');
	},
	// One section of the page at a time (`section`): only what that section shows is written.
	/**
	 * Saves one part of the page. Only what that part shows is written.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing; redirect(303) to
	 * /admin/items/<id>?saved.
	 */
	save: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const item = await itemOr404(Number(params.id));
		const f = await request.formData();
		const section = text(f, 'section', 60);
		const errors = await saveItemSection(item, section, f, locals.staff!, locals.staff!.id);
		if (Object.keys(errors).length) {
			for (const k of Object.keys(errors)) errors[k] = await say(errors[k]);
			return fail(400, { section, errors, values: Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)])) });
		}
		redirect(303, `/admin/items/${item.id}?saved`);
	}
};
