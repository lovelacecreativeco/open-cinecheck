import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { bookingMadeEmail } from '$lib/server/email';
import { sql } from 'kysely';
import { all, each, get } from '$lib/server/db';
import { modelPictures } from '$lib/server/pictures';
import { bookingPrice, gearSets } from '$lib/server/plugins';
import { asked, bookingGear, qtyIn, setsFree } from '$lib/server/booking-gear';
import { availableFor, bookingTimesProblem, createBooking, openSets, refusalKey, refusalsFor, emptyCheckoutOf, NOTE_MAX, overdueHolders, Refusal, type LineInput, type Target } from '$lib/server/custody';
import { dayAt, parseLocal, toLocalInput } from '$lib/format';
import { NO_END } from '$lib/no-end';
import { int } from '$lib/server/forms';
import { whatElse } from '$lib/server/what-else';
import { can } from '$lib/permissions';

function defaults() {
	const now = new Date();
	now.setSeconds(0, 0);
	const ret = dayAt(now, 1, 15); // tomorrow at 3 PM in the program's zone
	return { pickup: toLocalInput(now), ret: toLocalInput(ret) };
}

/** Who holds it overdue, said beside "None free" so staff know why and whom to chase. */
async function withLate<T extends { free: number }>(x: T, t: Target): Promise<T & { late: string | null }> {
	if (x.free > 0) return { ...x, late: null };
	const late = await overdueHolders(t);
	return { ...x, late: late.length ? `Overdue with ${late.map((l) => `${l.borrower} (#${l.booking_id})`).join(', ')}` : null };
}

/** The gear for these dates, with how many of each are free, and packages first. */
async function catalog(pickup: Date, ret: Date) {
	const entries = await bookingGear();
	const rows = await each(entries, async (m) => withLate({ key: m.key, name: m.name, group: m.group, free: await availableFor(m.t, pickup, ret) }, m.t));
	// The main picture of each, so the list can be read by eye as well as by name.
	const ids = (k: 'modelId' | 'kitModelId') => [...new Set(entries.flatMap((x) => { const t = x.t as Record<string, unknown>; return t[k] ? [Number(t[k])] : []; }))];
	const pics = await modelPictures({ modelIds: ids('modelId'), kitModelIds: ids('kitModelId') });
	const picOf = (t: Target) => ('modelId' in t && t.modelId ? pics.models[t.modelId] : 'kitModelId' in t && t.kitModelId ? pics.kitModels[t.kitModelId] : undefined)?.src ?? null;
	// Gear offered under one name (Packages) comes first, each with what is in it.
	const sets = await gearSets();
	const free = await setsFree(sets, pickup, ret);
	const first = sets.map((x, i) =>
		({ key: `s_${x.id}`, name: x.name, group: 'Packages', free: free[i], late: null as string | null, pic: null as string | null, inside: x.parts.map((p) => `${p.qty} × ${p.name}`) }));
	return { gear: [...first, ...rows.map((r, i) => ({ ...r, pic: picOf(entries[i].t), inside: null as string[] | null }))], entries, sets };
}

/**
 * The people, and the gear with how many are free for the chosen times, from `?pickup`, `?return`, `?borrower`,
 * `?who` and the numbers in the address. Prices when a plugin has them. With `?ask=m_12`, what would work instead of gear
 * that isn't free then.
 * @throws error(403) without `bookings`.
 */
export const load = async ({ url , locals }) => {
	requirePerm(locals, 'bookings');
	const d = defaults();
	const pickupText = url.searchParams.get('pickup') ?? d.pickup;
	const retText = url.searchParams.get('return') ?? d.ret;
	const pickup = parseLocal(pickupText);
	const noEnd = url.searchParams.get('no_end') === 'yes';
	const ret = noEnd ? new Date(NO_END) : parseLocal(retText);
	const datesOk = !!pickup && !!ret && ret > pickup;
	const everyone = await all<{ id: number; name: string; group_name: string }>(sql`SELECT id, name, group_name FROM borrowers WHERE forgotten_at IS NULL ORDER BY lower(name)`);
	// Borrower search (works without JavaScript: the Find button sends the whole form as a GET, so dates and numbers
	// stay). Words match the start of any word in the name or group; the person already chosen always stays listed.
	const who = (url.searchParams.get('who') ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
	const chosen = url.searchParams.get('borrower') ?? '';
	const words = who.toLowerCase().split(' ').filter(Boolean);
	const matches = (b: { name: string; group_name: string }) => {
		const hay = `${b.name} ${b.group_name}`.toLowerCase().split(/[^\p{L}\p{N}]+/u);
		return words.every((w) => hay.some((h) => h.startsWith(w)));
	};
	const borrowers = words.length ? everyone.filter((b) => matches(b) || String(b.id) === chosen) : everyone;
	const found = words.length ? everyone.filter(matches) : [];
	const qty = qtyIn(url.searchParams);
	const list = datesOk ? await catalog(pickup!, ret!) : null;
	const borrower = found.length === 1 ? String(found[0].id) : chosen;
	// "When is it free?" beside gear that isn't: `?ask=m_12`, for the number typed there or one.
	const wants = list?.entries.find((x) => x.key === url.searchParams.get('ask'));
	const numbers = Object.fromEntries(Object.entries(qty).filter(([, n]) => Number(n) > 0).map(([k, n]) => [k, Number(n)]));
	const instead = wants
		? await whatElse({
			borrowerId: Number(borrower) || 0, from: pickup!, to: ret!, lines: [{ target: wants.t, qty: numbers[wants.key] ?? 1 }],
			asked: { ...numbers, [wants.key]: numbers[wants.key] ?? 1 }, may: (p) => can(locals.staff, p), short: [{ target: wants.t }]
		})
		: null;
	return {
		instead,
		borrowers,
		total: everyone.length,
		who,
		// One match: choose them. Otherwise keep what was chosen.
		borrower,
		foundCount: words.length ? found.length : null,
		pickup: pickupText,
		ret: retText,
		noEnd,
		datesOk,
		dateProblem: datesOk ? null : 'The return time must be after the pickup time.',
		gear: list?.gear ?? [],
		// Day rates and the total of what is chosen, when a plugin prices bookings (Pricing).
		price: list ? await bookingPrice({ borrowerId: Number(borrower) || null, pickupAt: pickup!, returnAt: ret!, gear: asked(list.entries, qty, list.sets) }) : null,
		qty
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Makes a booking. Refusals by rules are listed one by one, and someone with `allow_once` can allow them.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`; redirect(303) to /admin/bookings/<id>?created=1.
	 */
	default: async ({ request, locals }) => {
		requirePerm(locals, 'bookings');
		const f = await request.formData();
		const values: Record<string, string> = {};
		for (const [k, v] of f) values[k] = String(v);
		const errors: Record<string, string> = {};
		const borrowerId = int(f, 'borrower');
		if (!borrowerId) errors.borrower = 'Choose who is borrowing.';
		else if (!await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${borrowerId}`)) errors.borrower = 'That borrower isn’t in the list. Choose someone from it.';
		const pickup = parseLocal(values.pickup);
		const ret = values.no_end === 'yes' ? new Date(NO_END) : parseLocal(values.return);
		if (!pickup) errors.pickup = 'Enter the pickup date and time.';
		if (!ret) errors.return = 'Enter the return date and time.';
		else if (pickup && ret <= pickup) errors.return = 'The return time must be after the pickup time.';
		else if (pickup) {
			const p = bookingTimesProblem(pickup, ret);
			if (p) errors.return = p;
		}
		const note = (values.note ?? '').trim();
		if (note.length > NOTE_MAX) errors.note = `Keep the note under ${NOTE_MAX} characters.`;
		const lines: LineInput[] = [];
		const sets: Array<{ id: number; qty: number }> = [];
		const optionModel = new Map((await all<{ id: number; model_id: number }>(sql`SELECT id, model_id FROM model_options`)).map((o) => [o.id, o.model_id]));
		for (const [k, v] of f) {
			const m = /^([mkos])_(\d+)$/.exec(k);
			if (!m || String(v).trim() === '') continue;
			const n = Number(v);
			if (!Number.isInteger(n) || n < 0 || n > 500) {
				errors[k] = 'Enter a whole number.';
				continue;
			}
			if (m[1] === 'o' && !optionModel.has(Number(m[2]))) {
				errors[k] = 'That option isn’t in the catalog any more.';
				continue;
			}
			if (m[1] === 's') {
				if (n > 0) sets.push({ id: Number(m[2]), qty: n });
				continue;
			}
			if (n > 0) lines.push({
				target: m[1] === 'm' ? { modelId: Number(m[2]) } : m[1] === 'o' ? { modelId: optionModel.get(Number(m[2]))!, optionId: Number(m[2]) } : { kitModelId: Number(m[2]) },
				qty: n
			});
		}
		// Start scanning instead: no list needed; each label scanned on the next page adds itself.
		const byScan = f.get('start') === 'scan';
		if (!byScan && !lines.length && !sets.length && !Object.keys(errors).some((k) => /^[mkos]_/.test(k))) errors.gear = 'Choose at least one thing to book, or press Start scanning instead.';
		if (Object.keys(errors).length) return fail(400, { values, errors });
		// Start scanning again for the same person goes back to the empty one they started.
		const again = byScan ? await emptyCheckoutOf(borrowerId!) : null;
		if (again) redirect(303, `/admin/bookings/${again}?created=1&build=1`);
		// Allow this once (Settings → Rules): only by someone who holds the permission, and only with a reason.
		const mayAllow = can(locals.staff, 'allow_once');
		const allow = mayAllow && f.get('allow') === 'yes';
		const reason = String(f.get('allow_reason') ?? '').trim();
		// What the person was shown: only those refusals are allowed (compared, never shown back).
		const seen = f.getAll('seen').map(String).slice(0, 40);
		const refusalsNow = async () =>
			(await refusalsFor({
				borrowerId: borrowerId!, pickupAt: pickup!, returnAt: ret!, lines: [...lines, ...(await openSets(sets)).flatMap((x) => x.lines)],
				staffId: locals.staff!.id, byScan
			})).map((x) => ({ source: x.source, message: x.message, key: refusalKey(x) }));
		let r;
		try {
			if (allow && !reason) throw new Refusal('Say why it is allowed this once.');
			r = await createBooking({ borrowerId: borrowerId!, pickupAt: pickup!, returnAt: ret!, lines, sets, note, staffId: locals.staff!.id, byScan, allowOnce: allow ? { reason, seen } : undefined });
		} catch (e) {
			// A refusal about a time (opening hours) is shown under that time, not over the gear list. Refusals by
			// rules are listed by rule, so staff can see each, and those who may can allow them once.
			if (e instanceof Refusal) {
				const missingReason = allow && !reason;
				const refused = missingReason ? await refusalsNow() : (e.refused ?? []).map((x) => ({ source: x.source, message: x.message, key: refusalKey(x) }));
				const may = mayAllow && refused.length > 0;
				// Refusals by rules are said once, in the box; the summary points at it.
				const errs: Record<string, string> = missingReason
					? { allow_reason: e.message }
					: refused.length && allow && reason
						? { refused: e.message }
						: e.field
						? { [e.field]: e.message }
						: refused.length
						? { refused: `${refused.length === 1 ? 'A rule refuses' : `${refused.length} rules refuse`} it. ${may ? 'Change the times or the gear, or allow it once.' : 'Change the times or the gear.'}` }
						: { [e.field ?? 'gear']: e.message };
				return fail(400, { values, errors: errs, refused, mayAllow: may });
			}
			throw e;
		}
		if (!r.ok) {
			const boxes = await openSets(sets).catch(() => []);
			for (const p of r.problems) {
				const key = 'modelId' in p.target ? (p.target.optionId ? `o_${p.target.optionId}` : `m_${p.target.modelId}`) : `k_${p.target.kitModelId}`;
				if (Number(values[key]) > 0) errors[key] = p.message;
				// Short of gear in a package: said at the package, with the gear named.
				for (const x of boxes)
					for (const g of x.parts)
						if ('modelId' in p.target
							? g.modelId === p.target.modelId && (g.optionId ?? null) === (p.target.optionId ?? null)
							: g.kitModelId === p.target.kitModelId) errors[`s_${x.id}`] ??= `${g.name} in it: ${p.message}`;
				if (!Object.keys(errors).length) errors.gear = p.message;
			}
			// After a refusal, a stock problem keeps the refusal box, the tick and the reason on screen.
			const refused = allow ? await refusalsNow() : [];
			// Never a dead end: when it is free, what is like it, and what plugins offer.
			const numbers = Object.fromEntries(Object.entries(values).filter(([k, n]) => /^[mkos]_\d+$/.test(k) && Number(n) > 0).map(([k, n]) => [k, Number(n)]));
			const instead = await whatElse({
				borrowerId: borrowerId!, from: pickup!, to: ret!, lines: [...lines, ...boxes.flatMap((x) => x.lines)], asked: numbers,
				may: (p) => can(locals.staff, p), short: r.problems
			}).catch((err) => { console.error('[booking] what else would work:', (err as Error).message); return null; });
			return fail(409, { values, errors, refused, mayAllow: mayAllow && refused.length > 0, instead });
		}
		// Told by email when Settings → Email says so; sending never holds up the counter.
		if (!byScan) void bookingMadeEmail(r.id).catch((e) => console.error('[email] booking notice:', (e as Error).message));
		redirect(303, `/admin/bookings/${r.id}?created=1${byScan ? '&build=1' : ''}`);
	}
};
