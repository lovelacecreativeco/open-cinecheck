import { moreOf } from '$lib/server/more';
import { normalizeScan } from '$lib/item-code';
import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, get } from '$lib/server/db';
import { can } from '$lib/permissions';
import { changeKit, makeKit } from '$lib/server/gear-records';
import { ALL_MAX } from '$lib/server/gear-narrow';
import { kitPlaces, locationProblem, locations } from '$lib/server/locations';
import { text } from '$lib/server/forms';
import { kitModelName } from '$lib/csv';
import { kitLooks } from '$lib/server/pictures';
import { checkKits } from '$lib/server/kit-contents';

const STATUSES = [
	{ value: 'in_service', label: 'In service' }, { value: 'maintenance', label: 'Maintenance' },
	{ value: 'retired', label: 'Retired' }, { value: 'lost', label: 'Lost' }
];

/** The kits, how many pieces each holds, and whether it is out. */
export const load = async ({ url, locals }) => {
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM kits`))!.n));
	const kits = await all<{ id: number; code: string; name: string; status: string; kit_model: string; kit_model_id: number; items: number; out_to: string | null; booking_id: number | null }>(
		sql`SELECT k.id, k.code, k.name, k.status, km.name AS kit_model, km.id AS kit_model_id,
		      (SELECT count(*) FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost')) AS items,
		      (SELECT br.name FROM assignments a JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE a.kit_id = k.id AND a.in_at IS NULL LIMIT 1) AS out_to,
		      (SELECT a.booking_id FROM assignments a WHERE a.kit_id = k.id AND a.in_at IS NULL LIMIT 1) AS booking_id
		    FROM kits k JOIN kit_models km ON km.id = k.kit_model_id ORDER BY lower(km.name), lower(k.name), k.id LIMIT ${more.shown}`
	);
	const places = await kitPlaces(kits.map((k) => k.id));
	const bulk = [
		{ name: 'status', label: 'Status', type: 'select' as const, options: STATUSES },
		{ name: 'location', label: 'Location', type: 'text' as const, list: (await locations()).map((l) => l.name), clearable: true, hint: 'Put on every item in each kit.' }
	];
	return { bulk, places, mayEdit: can(locals.staff, 'catalog'), kits, more, checks: await checkKits(kits.map((k) => k.id)), looks: await kitLooks(kits.map((k) => k.id)) };
};

/** The forms of this page. docs/api has each one’s fields and answers. */
export const actions = {
	/**
	 * Changes several kits at once: their status, or where they are kept. One that is out, or that a booking needs, keeps
	 * its status and is named.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`.
	 */
	bulk: async ({ request, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		const want = [...new Set(f.getAll('ids').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, ALL_MAX);
		if (!want.length) return fail(400, { bulk: { ok: false, message: 'Tick at least one kit in the list first.' } });
		const status = STATUSES.find((x) => x.value === f.get('status')), clear = f.get('location__clear') === 'yes';
		const place = clear ? '' : text(f, 'location', 200);
		if (!status && !clear && !place) return fail(400, { bulk: { ok: false, message: 'Fill in what should change, or tick Empty it.' } });
		const why = place ? locationProblem(place) : null;
		if (why) return fail(400, { bulk: { ok: false, message: why, errors: { location: why } as Record<string, string> } });
		const kept: string[] = [];
		let changed = 0;
		for (const k of await all<{ id: number; name: string; status: string }>(sql`SELECT id, name, status FROM kits WHERE id IN (${sql.join(want)}) ORDER BY id`)) {
			// Each by itself, in order: one that can't change doesn't hold up the others.
			const r = await changeKit(k.id, {
				...(status && status.value !== k.status ? { status: status.value as 'in_service' } : {}), ...(place || clear ? { location: place } : {})
			}, locals.staff!.id);
			if (r.ok) changed++;
			else kept.push(`${k.name}: ${r.message}`);
		}
		const left = kept.length ? ` Left as they were: ${kept.slice(0, 5).join(' • ')}${kept.length > 5 ? ` • and ${kept.length - 5} more` : ''}` : '';
		const said = `${changed ? `Changed ${changed} ${changed === 1 ? 'kit' : 'kits'}.` : 'Nothing changed.'}${left}`;
		return changed ? { bulk: { ok: true, message: said } } : fail(409, { bulk: { ok: false, message: said } });
	},
	/**
	 * Makes an empty kit.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; redirect(303) to /admin/kits/<id>?created=1.
	 */
	create: async ({ request, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		const name = text(f, 'name', 80);
		const kind = text(f, 'kind', 80) || (name ? kitModelName(name) : '');
		const code = normalizeScan(text(f, 'code', 200));
		const r = await makeKit({ name, kind, code }, locals.staff!.id);
		if (!r.ok) return fail(400, { errors: { [r.field]: r.message } as Record<string, string>, values: { name, kind, code } });
		redirect(303, `/admin/kits/${r.id}?created=1`);
	}
};
