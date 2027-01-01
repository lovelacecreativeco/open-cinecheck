import { waysOut } from '$lib/server/shortages';
import { requirePerm } from '$lib/server/roles';
import { cut, moreOf } from '$lib/server/more';
import { error, fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { emailsAbout } from '$lib/server/email';
import { all, each, get, run } from '$lib/server/db';
import { decideScanOutBooking } from '$lib/custody-rules';
import { ID_CARD, availableFor, backOnLine, bulkOutOnLine, cancelBooking, changeReturn, closeRest, freeToHandOver, pickupNow, countBack, countOut, countReady, dropHeld, droppedOff, getReady, isAsideFor, moveHere, readyOn, takeAside, movePickup, handOverHeld, heldWaits, kitBack, markAllBackByHand, scanIn, scanOut, scanOutAdding, reopenBooking, setLine, setNote, refusalKey, type AllowOnce, type RuleRefusal, type ScanResult } from '$lib/server/custody';
import { lineWords, NO_OPTION, problemHref } from '$lib/stock';
import { bookingLinks, bookingNotices, recordParts, scanNotes, stoppedScan } from '$lib/server/plugins';
import { partAction } from '$lib/server/record-part';
import { runCommand, whoseCard } from '$lib/server/scan-commands';
import { modelPictures } from '$lib/server/pictures';
import { int, text } from '$lib/server/forms';
import { parseLocal, toLocalInput } from '$lib/format';
import { isNoEnd, NO_END } from '$lib/no-end';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { can } from '$lib/permissions';
import { earlierFrom, earlierView } from '$lib/server/earlier';
import { KIT_REASONS } from '$lib/earlier';

const sayWith = async () => {
	const t = (await readSettings()).terms;
	return (m: string) => sayTerms(m, t);
};

/** A scan refused only because the booking has no room for the label (not on it, or its line full): offer to add one
 *  and check it out in one press (scanOutAdding, with every check a scan has), when one is free for its dates and the
 *  person may change bookings. Otherwise say why it can't be added. */
async function addOffer(r: ScanResult, bookingId: number, code: string, staff: App.Locals['staff'], ready = false): Promise<{ add?: { label: string; code: string; from?: number }; also?: string }> {
	const then = ready ? 'set it aside' : 'check it out';
	// Set aside for another booking: off that one's list and here instead, in one press.
	if (!r.ok && r.elsewhere?.aside && code) return { add: { label: `Take it from #${r.elsewhere.bookingId} and ${then} here`, code, from: r.elsewhere.bookingId } };
	// In somebody's hand and still out on another booking: both steps in one press.
	if (!r.ok && r.elsewhere && code && !ready && can(staff, 'checkin')) return { add: { label: `Check it in from #${r.elsewhere.bookingId} and check it out here`, code, from: r.elsewhere.bookingId } };
	if (r.ok || !r.addable || !code || !can(staff, 'bookings')) return {};
	const b = await get<{ status: string; pickup_at: string; return_at: string }>(sql`SELECT status, pickup_at, return_at FROM bookings WHERE id = ${bookingId}`);
	if (!b || (b.status !== 'reserved' && b.status !== 'out')) return {};
	const free = await availableFor(r.addable.target, new Date(b.pickup_at), new Date(b.return_at));
	if (free <= 0) return { also: `No more ${r.addable.name} is free for these dates, so it can’t be added.` };
	return { add: { label: `${r.addable.more ? 'Add one more' : 'Add'} ${r.addable.name} and ${then}`, code } };
}

const bookingOr404 = async (id: number) => {
	const b = await get<{
		id: number; status: string; pickup_at: string; return_at: string; note: string; scan_adds: number; dropped_at: string | null;
		borrower: string; borrower_id: number; group_name: string
	}>(
		sql`SELECT b.id, b.status, b.pickup_at, b.return_at, b.note, b.scan_adds, b.dropped_at, br.name AS borrower, br.id AS borrower_id, br.group_name
		    FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ${id}`
	);
	if (!b || !Number.isInteger(id)) error(404, (await sayWith())('No such booking'));
	return b;
};

/**
 * The booking, its lines, what is out and back, and what may be done to it now. Plugins add notices and links. 404
 * when there is no such booking.
 * @throws error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	const say = await sayWith();
	const booking = await bookingOr404(Number(params.id));
	// Asked for together: none needs another’s answer, and on Postgres each is a trip of its own.
	const [options, raw, moves, assigned, allowedRows] = await Promise.all([
		all<{ id: number; model_id: number; name: string }>(sql`SELECT id, model_id, name FROM model_options ORDER BY lower(name)`),
		all<{
			id: number; qty: number; name: string; kit: number; key: string; kit_model_id: number | null; model_id: number | null;
			option_id: number | null; option: string | null; label: string | null; tracking: string | null
		}>(
			sql`SELECT l.id, l.qty, coalesce(m.name, km.name) AS name, l.kit_model_id IS NOT NULL AS kit, l.kit_model_id, l.model_id, l.option_id, o.name AS option, m.option_label AS label, m.tracking,
			           CASE WHEN l.option_id IS NOT NULL THEN 'o_' || l.option_id WHEN l.model_id IS NOT NULL THEN 'm_' || l.model_id ELSE 'k_' || l.kit_model_id END AS key
			    FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
			    WHERE l.booking_id = ${booking.id} ORDER BY name, o.name`
		),
		all<{ id: number; line_id: number; kind: string; qty: number; at: string; option: string | null; note: string }>(
			sql`SELECT bm.id, bm.line_id, bm.kind, bm.qty, bm.at, o.name AS option, bm.note FROM bulk_moves bm LEFT JOIN model_options o ON o.id = bm.option_id WHERE bm.booking_id = ${booking.id} ORDER BY bm.at DESC, bm.id DESC`
		),
		all<{
			id: number; item_id: number; line_id: number; code: string; model: string; kit: string | null; out_at: string; in_at: string | null;
			in_how: string | null; in_note: string; in_recorded_at: string | null; kit_id: number | null; option: string | null
		}>(
			sql`SELECT a.id, a.item_id, a.line_id, i.code, m.name AS model, k.name AS kit, a.out_at, a.in_at, a.in_how, a.in_note, a.in_recorded_at, a.kit_id, o.name AS option
			    FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = a.kit_id LEFT JOIN model_options o ON o.id = i.option_id
			    WHERE a.booking_id = ${booking.id} ORDER BY a.in_at IS NOT NULL, coalesce(a.in_at, a.out_at) DESC, a.id DESC`
		),
		all<{ data: string; staff: string | null }>(
			sql`SELECT a.data, st.name AS staff FROM audit_log a LEFT JOIN staff st ON st.id = a.staff_id WHERE a.action = 'booking_allowed_once' AND a.entity = 'booking' AND a.entity_id = ${booking.id} ORDER BY a.id`
		)
	]);
	const pics = await modelPictures({ modelIds: raw.flatMap((l) => (l.model_id ? [l.model_id] : [])), kitModelIds: raw.flatMap((l) => (l.kit_model_id ? [l.kit_model_id] : [])) });
	// What went out and came back no longer holds stock. Counted lines say what is out by option (opencinecheck.com/docs/catalog/counted-stock).
	const lines = await each(raw, async (l) => {
		const mine = l.model_id ? options.filter((o) => o.model_id === l.model_id) : [];
		const counted = l.tracking === 'bulk';
		const outBy = counted ? await bulkOutOnLine(l.id) : {};
		const nameOf = (b: number) => (b === NO_OPTION ? `No ${(l.label?.trim() || 'option').toLowerCase()}` : (mine.find((o) => o.id === b)?.name ?? ''));
		return {
			id: l.id,
			qty: l.qty,
			kit: l.kit,
			key: l.key,
			picture: (l.model_id ? pics.models[l.model_id] : l.kit_model_id ? pics.kitModels[l.kit_model_id] : null) ?? null,
			name: l.model_id ? lineWords(l.name, l.label ?? '', l.option, mine.length > 0) : l.name,
			back: await backOnLine(l.id),
			counted,
			outNow: Object.values(outBy).reduce((n, x) => n + x, 0),
			outBy: Object.entries(outBy).map(([b, n]) => ({ option: Number(b) === NO_OPTION ? null : Number(b), name: nameOf(Number(b)), n })),
			// An any line of a counted model with options: which option goes out is chosen when counting.
			choices: counted && l.option_id === null && mine.length ? mine.map((o) => ({ id: o.id, name: o.name })) : [],
			group: l.label?.trim() || 'Option'
		};
	});
	const live = booking.status === 'reserved' || booking.status === 'out';
	const pickup = new Date(booking.pickup_at), ret = new Date(booking.return_at);
	const addable = live
		? [
				...(await each(
					await all<{ id: number; name: string }>(sql`SELECT id, name FROM kit_models ORDER BY lower(name)`),
					async (k) =>
						({
							key: `k_${k.id}`, name: `${k.name} (kit)`,
							free: (await availableFor({ kitModelId: k.id }, pickup, ret, { excludeBookingId: booking.id })) - (raw.find((l) => l.key === `k_${k.id}`)?.qty ?? 0)
						})
				)),
				...(await each(await all<{ id: number; name: string; label: string }>(sql`SELECT id, name, option_label AS label FROM models ORDER BY lower(name)`), async (m) => {
					const mine = options.filter((o) => o.model_id === m.id);
					const own = raw.find((l) => l.model_id === m.id && l.option_id === null);
					return [
						{
							key: `m_${m.id}`, name: lineWords(m.name, m.label, null, mine.length > 0),
							free: (await availableFor({ modelId: m.id, optionId: null }, pickup, ret, { excludeBookingId: booking.id, excludeLineId: own?.id })) - (own?.qty ?? 0)
						},
						...(await each(mine, async (o) => {
							const line = raw.find((l) => l.option_id === o.id);
							return {
								key: `o_${o.id}`, name: lineWords(m.name, m.label, o.name, true),
								free: (await availableFor({ modelId: m.id, optionId: o.id }, pickup, ret, { excludeBookingId: booking.id, excludeLineId: line?.id })) - (line?.qty ?? 0)
							};
						}))
					];
				})).flat()
			].filter((x) => x.free > 0)
		: [];
	// A reservation for a later day: nothing can go out yet, so the page says when instead of offering a scan.
	const laterDay = booking.status === 'reserved' && !decideScanOutBooking({ status: 'reserved', pickupAt: pickup, returnAt: ret, now: new Date() }).ok && ret > new Date();
	// Past its return time nothing more can go out: the page says to change that time instead of offering a scan.
	const past = live && ret <= new Date();
	// Gear went out and came back while more of it is still to go out: closed when no more will, never cancelled.
	const waiting = booking.status === 'reserved' && (assigned.length > 0 || moves.length > 0);
	// Built by scanning: each label scanned is added to the booking and goes out. Kept on the booking once a label has
	// been scanned that way, so a signature page (or any page) linking back to it doesn't drop the mode.
	const build = live && !laterDay && (url.searchParams.has('build') || lines.length === 0 || Number(booking.scan_adds) === 1);
	// What switched-on plugins say about this booking (a signature to make), and labels waiting on one of them.
	const notices = (await bookingNotices({
		bookingId: booking.id, borrowerId: booking.borrower_id, status: booking.status, ...(locals.staff ? { viewer: locals.staff.id } : {})
	}, undefined, (p) => can(locals.staff, p))).map((n) =>
		({ ...n, title: say(n.title), text: n.text ? say(n.text) : undefined, ...(n.fact ? { fact: { ...n.fact, label: say(n.fact.label), ...(n.fact.note ? { note: say(n.fact.note) } : {}) } } : {}) }));
	// A link that goes where a notice's own button goes (the invoice, say) is shown once, in the notice.
	const noticeHrefs = new Set(notices.map((n) => n.action?.href).filter(Boolean));
	const pluginLinks = (await bookingLinks({
		bookingId: booking.id, borrowerId: booking.borrower_id, status: booking.status
	})).filter((l) => !noticeHrefs.has(l.href)).map((l) => ({ ...l, label: say(l.label) }));
	const signedBy = url.searchParams.get('signed');
	// No label to scan (not printed yet, or torn): each line lists pieces free now, handed over with one press.
	const handable = live && !past ? await freeToHandOver(booking.id) : {};
	// Getting it ready: labels are set aside for the pickup, and nothing goes out yet. The only way before its day.
	const getsReady = live && !past && (laterDay || url.searchParams.has('ready'));
	const aside = (await readyOn([booking.id])).get(booking.id) ?? null;
	// Allowed once though rules refused it (Settings → Rules): who, why, and what refused.
	const changeWords: Record<string, string> = { return: ' (a later return)', lines: ' (more gear)' };
	const allowed = allowedRows.flatMap((row) => {
		try {
			const d = JSON.parse(row.data) as { reason?: string; rules?: string; change?: string };
			return [{ by: row.staff ?? 'someone', reason: String(d.reason ?? ''), rules: String(d.rules ?? ''), change: changeWords[String(d.change ?? '')] ?? '' }];
		} catch {
			return [];
		}
	});
	// Kits with anything still out: one can be checked in whole, with a reason from the list.
	const kitsOut = [
		...new Map(assigned.filter((a) => a.kit_id && !a.in_at).map((a) => [a.kit_id!, { id: a.kit_id!, name: a.kit ?? '' }])).values()
	].map((k) => ({ ...k, n: assigned.filter((a) => a.kit_id === k.id && !a.in_at).length }));
	// A booking can hold hundreds of pieces: both lists start short (still out first).
	const handedMore = moreOf(url, assigned.length, 'more-handed', 10), linesMore = moreOf(url, lines.length, 'more-lines', 10);
	// The lists' PDF can't write every script: said before anybody prints one.
	const cantPrint = (await import('$lib/server/document-pdf')).unprintable([booking.borrower, ...lines.map((l) => l.name), ...assigned.flatMap((a) => [a.model, a.kit ?? ''])]);
	// What was emailed about it, for whoever may see who borrows.
	const emails = cut(url, can(locals.staff, 'borrowers') ? await emailsAbout({ bookingId: booking.id }, 50) : [], 'more-emails', 5);
	const canReopen = booking.status === 'cancelled' && ret > new Date() && lines.length > 0 && can(locals.staff, 'bookings');
	return {
		cantPrint, canReopen, emails, parts: await recordParts(locals.staff!, { kind: 'booking', id: booking.id }), seesActivity: can(locals.staff, 'settings'), handedMore, linesMore,
		earlier: earlierView(url, locals.staff), kitsOut,
		kitReasons: KIT_REASONS.map((r) => ({ key: r.key as string, label: r.label as string })), allowed, booking, lines, handable, getsReady,
		aside, moves, assigned, addable, laterDay, past, waiting, build, returnInput: isNoEnd(ret) ? '' : toLocalInput(ret),
		pickupInput: toLocalInput(pickup), created: url.searchParams.has('created'), pressed: url.searchParams.get('pressed'),
		overdue: booking.status === 'out' && !booking.dropped_at && ret < new Date(), notices, pluginLinks,
		held: live ? await heldWaits(booking.id, locals.staff?.id ?? null) : [],
		short: booking.status === 'reserved' && !past ? await waysOut(booking.id, (p) => can(locals.staff, p)) : null,
		signed: signedBy && /^[a-z-]{1,40}$/.test(signedBy) ? signedBy : null
	};
};

/** What a scan-out answers on the page: refused (with the next step, when there is one) or out, to whom, until when. */
async function scanAnswer(r: ScanResult, bookingId: number, code: string, hand: number | null, staff: App.Locals['staff'], now: Date, ready = false) {
	const say = await sayWith();
	// A plugin's wait (a signature) isn't a no: the label waits on the booking and the answer says what to do.
	if (!r.ok && r.message === ID_CARD) {
		const who = await whoseCard(code, staff!), b = await bookingOr404(bookingId);
		if (who) return {
			ok: false, calm: true, held: false, hand,
			...(who.id === b.borrower_id
				? { verdict: `The right card: ${who.name}`, message: say('This booking is theirs. Now scan the gear.'), action: undefined }
				: { verdict: `That is ${who.name}’s card`, message: say(`This booking is ${b.borrower}’s.`), action: { label: `Open ${who.name}`, href: `/admin/borrowers/${who.id}` } })
		};
	}
	if (!r.ok) {
		const offer = r.held ? {} : await addOffer(r, bookingId, code, staff, ready);
		return {
			ok: false, held: !!r.held, action: r.action, add: offer.add,
			message: say(offer.also ? `${r.message} ${offer.also}` : offer.add ? r.message.replace(/ Add (it|its kit type) to the booking first if it should go out\./, '') : r.message),
			verdict: r.held ? 'Waiting to go out' : ready ? 'Not set aside' : 'Not checked out', hand
		};
	}
	if (ready) return { ok: true, message: say(r.rest ?? r.message), verdict: `${r.what} ${r.tone === 'info' ? 'was' : 'is'} set aside`, hand };
	// The answer leads with what just went out, then whose it is now and when it comes back.
	const b = await bookingOr404(bookingId);
	return {
		ok: true, message: say(r.rest ?? r.message), verdict: r.what ? `${r.what} is out` : `Out to ${b.borrower}`, who: `to ${b.borrower}`,
		due: b.return_at, at: now.toISOString(), hand, notes: r.gear ? (await scanNotes({ way: 'out', bookingId, ...r.gear })).map(say) : []
	};
}

/** "Allow this once" from a change's form: only for staff who may, with the refusals they were shown. */
function allowFrom(f: FormData, mayAllow: boolean): AllowOnce | undefined {
	if (!mayAllow || f.get('allow') !== 'yes') return undefined;
	return { reason: String(f.get('allow_reason') ?? ''), seen: f.getAll('seen').map(String).slice(0, 40) };
}
const refusedFor = (r: { refused?: RuleRefusal[] }, mayAllow: boolean, f?: FormData) =>
	r.refused?.length
		? {
			refused: r.refused.map((x) => ({ source: x.source, message: x.message, key: refusalKey(x) })), mayAllow,
			allow: f?.get('allow') === 'yes', reason: String(f?.get('allow_reason') ?? '').slice(0, 300)
		}
		: {};
/** A refusal's message, or what to fix in the allow box (a reason with no tick, a tick with no reason). */
function allowWords(f: FormData, mayAllow: boolean, message: string): string {
	void message; // said once, in the box under it
	if (!mayAllow) return 'Not changed: a rule refuses it, listed below.';
	const tick = f.get('allow') === 'yes';
	const why = String(f.get('allow_reason') ?? '').trim();
	if (why && !tick) return 'Tick Allow this once, then press again.';
	if (tick && !why) return 'Say why it is allowed this once.';
	return 'Not changed: a rule refuses it, listed below.';
}

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** A plugin's part of the page: runs the action its form names. Its own rights are asked for. */
	part: partAction('booking'),
	// A label scanned or typed, or a piece handed over from its line's list (`hand` is the line: the same scan, with
	// every check and plugin hook, answered beside that line).
	/**
	 * Checks out one label, or one piece picked from a line's list. Every rule and plugin is asked, as on any scan. A
	 * label a plugin makes wait (for a signature) is kept on the booking. No such booking is a refused scan, not a 404.
	 * @throws error(403) without `checkout`.
	 */
	scan: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkout');
		const f = await request.formData();
		const code = text(f, 'code', 200);
		const now = new Date();
		const id = Number(params.id);
		const told = await runCommand(code, locals.staff!, now);
		if (told) return { scan: { ...told, held: false, action: undefined, hand: int(f, 'hand') } };
		const stop = await stoppedScan('out', id, code);
		if (stop) return { scan: { ...stop, held: false, action: undefined, hand: int(f, 'hand') } };
		const adding = url.searchParams.has('build') || Number((await get<{ scan_adds: number }>(sql`SELECT scan_adds FROM bookings WHERE id = ${id}`))?.scan_adds) === 1;
		const r = await (adding ? scanOutAdding : scanOut)(id, code, locals.staff!.id, now);
		// A label scanned in this mode marks the booking as built by scanning, for every later visit (see load).
		if (adding && (r.ok || r.held)) await run(sql`UPDATE bookings SET scan_adds = 1 WHERE id = ${id} AND scan_adds = 0`);
		return { scan: await scanAnswer(r, id, code, int(f, 'hand'), locals.staff, now) };
	},
	// The offer under a refusal: add the label's model (or one more of it) to the booking and check it out, at once.
	/**
	 * Adds the scanned label's model to the booking, or one more of it, and checks it out at once. The offer under a
	 * refused scan. No such booking is a refused scan here too.
	 * @throws error(403) without `checkout` or `bookings`.
	 */
	scanAdd: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkout');
		const from = Number(url.searchParams.get('from')) || 0;
		if (!from) requirePerm(locals, 'bookings');
		const f = await request.formData();
		const code = text(f, 'add', 200) || text(f, 'code', 200);
		const now = new Date();
		const stop = await stoppedScan('out', Number(params.id), code);
		if (stop) return { scan: { ...stop, held: false, action: undefined, hand: null } };
		if (from) {
			// Only set aside there, nothing is checked in: the permission to check out is enough.
			if (!(await isAsideFor(code, from))) requirePerm(locals, 'checkin');
			return { scan: await scanAnswer(await moveHere(Number(params.id), code, from, locals.staff!.id, can(locals.staff, 'bookings'), now), Number(params.id), code, null, locals.staff, now) };
		}
		const r = await scanOutAdding(Number(params.id), code, locals.staff!.id, now);
		return { scan: await scanAnswer(r, Number(params.id), code, null, locals.staff, now) };
	},
	/**
	 * Gets one label ready before the pickup: it is set aside for this booking and doesn't go out. Every check of a
	 * checkout is made for the pickup time; plugins are asked at the pickup. `?add=1` in the address adds its model to
	 * the booking first (needs `bookings`), and `?from=` takes it off the list of the booking it was set aside for.
	 * @throws error(403) without `checkout`, or without `bookings` when it adds.
	 */
	ready: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkout');
		const f = await request.formData(), id = Number(params.id), now = new Date(), staff = locals.staff!.id;
		const code = text(f, 'add', 200) || text(f, 'code', 200);
		const from = Number(url.searchParams.get('from')) || 0, adding = !from && url.searchParams.has('add');
		if (adding) requirePerm(locals, 'bookings');
		const stop = await stoppedScan('out', id, code);
		if (stop) return { ready: { ...stop, held: false, action: undefined, hand: int(f, 'hand') } };
		const r = from
			? await takeAside(id, code, from, staff, true, can(locals.staff, 'bookings'), now)
			: adding ? await scanOutAdding(id, code, staff, now, undefined, true) : await getReady(id, code, staff, now);
		return { ready: await scanAnswer(r, id, code, int(f, 'hand'), locals.staff, now, true) };
	},
	/**
	 * Sets a number of counted pieces aside on a line, for the pickup. Said again, the new number stands.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `checkout`.
	 */
	countReady: async ({ request, params, locals }) => {
		requirePerm(locals, 'checkout');
		const say = await sayWith();
		const f = await request.formData();
		const line = int(f, 'line') ?? 0, opt = String(f.get('option') ?? '');
		const r = await countReady(Number(params.id), line, int(f, 'qty') ?? 0, opt === '' || opt === 'none' ? null : Number(opt), locals.staff!.id);
		return r.ok ? { count: { ok: true, line, held: false, message: say(r.message) } } : fail(409, { count: { ok: false, line, held: false, message: say(r.message) } });
	},
	/**
	 * Checks in one label that is out on this booking. With `?came=…&why=…` in the address, at that earlier time
	 * (needs `backdate`). Counted stock's label counts nothing when more than one is out: the answer's `count` says what
	 * to ask, for `countBack`.
	 * @throws error(403) without `checkin`.
	 */
	checkin: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkin');
		const say = await sayWith();
		const e = earlierFrom(url, locals.staff);
		if (!e.ok) return { scanIn: { ok: false, message: e.message, verdict: 'Not checked in' } };
		const f = await request.formData();
		const stop = await stoppedScan('in', Number(params.id), text(f, 'code', 200));
		if (stop) return { scanIn: stop };
		const r = await scanIn(text(f, 'code', 200), locals.staff!.id, { bookingId: Number(params.id), earlier: e.earlier, askCount: true });
		if (!r.ok) return { scanIn: { ok: false, message: say(r.message), verdict: r.count ? 'How many came back?' : 'Not checked in', held: !!r.count, action: r.action, count: r.count } };
		return {
			scanIn: {
				ok: true, message: say(r.rest ?? r.message), verdict: r.what ? `${r.what} is back` : 'Checked in',
				who: r.borrower ? `from ${r.borrower}` : undefined, again: r.again,
				problem: r.itemId ? problemHref(r.itemId, r.bookingId) : undefined,
				notes: r.itemId ? (await scanNotes({ way: 'in', bookingId: Number(params.id), itemIds: [r.itemId], kitId: null })).map(say) : []
			}
		};
	},
	/**
	 * Adds gear to the booking, or changes how many of a line. Refused when it isn't free or a rule says no.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	line: async ({ request, params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const f = await request.formData();
		const key = text(f, 'what', 20);
		const m = /^([mko])_(\d+)$/.exec(key);
		const qty = int(f, 'qty');
		if (!m || qty === null) return fail(400, { line: { ok: false, message: 'Choose what to add and how many.', at: undefined as string | undefined } });
		const opt = m[1] === 'o' ? await get<{ model_id: number }>(sql`SELECT model_id FROM model_options WHERE id = ${Number(m[2])}`) : undefined;
		if (m[1] === 'o' && !opt) return fail(400, { line: { ok: false, message: 'That option isn’t in the catalog any more.', at: undefined as string | undefined } });
		const target = m[1] === 'm' ? { modelId: Number(m[2]), optionId: null } : m[1] === 'o' ? { modelId: opt!.model_id, optionId: Number(m[2]) } : { kitModelId: Number(m[2]) };
		const had = await get<{ qty: number }>(
			m[1] === 'm'
				? sql`SELECT qty FROM booking_lines WHERE booking_id = ${Number(params.id)} AND model_id = ${Number(m[2])} AND option_id IS NULL`
				: m[1] === 'o'
					? sql`SELECT qty FROM booking_lines WHERE booking_id = ${Number(params.id)} AND option_id = ${Number(m[2])}`
					: sql`SELECT qty FROM booking_lines WHERE booking_id = ${Number(params.id)} AND kit_model_id = ${Number(m[2])}`
		);
		const mode = text(f, 'mode', 10);
		const mayAllow = can(locals.staff, 'allow_once');
		const r = await setLine(Number(params.id), target, mode === 'set' ? qty : (had?.qty ?? 0) + qty, locals.staff!.id, undefined, allowFrom(f, mayAllow));
		const at = mode === 'set' ? key : undefined; // the answer to "Change the number" shows on its own line
		return r.ok
			? { line: { ok: true, message: 'Updated.', at } }
			: fail(409, { line: { ok: false, message: r.refused?.length ? allowWords(f, mayAllow, say(r.message)) : say(r.message), at, ...refusedFor(r, mayAllow, f), what: key, qty } });
	},
	/**
	 * Changes how many of each line, in one press: a `qty_` box for each line, and only the ones that changed are written.
	 * It stops at the first that is refused, and says which were changed before it.
	 * @returns fail(409) with what to put right, when one was refused.
	 * @throws error(403) without `bookings`.
	 */
	numbers: async ({ request, params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const f = await request.formData();
		const rows = await all<{ qty: number; model_id: number | null; option_id: number | null; kit_model_id: number | null }>(
			sql`SELECT qty, model_id, option_id, kit_model_id FROM booking_lines WHERE booking_id = ${Number(params.id)} ORDER BY id`
		);
		const mayAllow = can(locals.staff, 'allow_once');
		let done = 0, at: string | undefined;
		for (const l of rows) {
			const key = l.kit_model_id ? `k_${l.kit_model_id}` : l.option_id ? `o_${l.option_id}` : `m_${l.model_id}`;
			const qty = int(f, `qty_${key}`);
			if (qty === null || qty === Number(l.qty)) continue;
			at = key;
			const target = l.kit_model_id ? { kitModelId: l.kit_model_id } : { modelId: l.model_id!, optionId: l.option_id };
			const r = await setLine(Number(params.id), target, qty, locals.staff!.id, undefined, allowFrom(f, mayAllow));
			if (!r.ok) {
				const words = r.refused?.length ? allowWords(f, mayAllow, say(r.message)) : say(r.message);
				return fail(409, { line: { ok: false, message: `${done ? `${done === 1 ? 'One line was' : `${done} lines were`} changed, then this was refused. ` : ''}${words}`, at: key, ...refusedFor(r, mayAllow, f), what: key, qty } });
			}
			done++;
		}
		return { line: { ok: true, message: done ? 'Updated.' : 'Nothing was different, so nothing changed.', at: at ?? 'none' } };
	},
	/**
	 * Changes the booking's note, which staff read at the top of its page. Empty takes it off.
	 * @returns fail(400) when it is too long, with what was typed.
	 * @throws error(403) without `bookings`.
	 */
	note: async ({ request, params, locals }) => {
		requirePerm(locals, 'bookings');
		const note = String((await request.formData()).get('note') ?? '');
		const r = await setNote(Number(params.id), note, locals.staff!.id);
		return r.ok ? { note: { ok: true, message: r.message } } : fail(400, { note: { ok: false, message: (await sayWith())(r.message), typed: note } });
	},
	// Counted stock (opencinecheck.com/docs/catalog/counted-stock): pieces counted out on a line, part of it or all; and counted back in.
	/**
	 * Counts pieces of counted gear out on a line.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `checkout`.
	 */
	countOut: async ({ request, params, locals }) => {
		requirePerm(locals, 'checkout');
		const say = await sayWith();
		const f = await request.formData();
		const line = int(f, 'line') ?? 0;
		const opt = String(f.get('option') ?? '');
		const r = await countOut(Number(params.id), line, int(f, 'qty') ?? 0, opt === '' || opt === 'none' ? null : Number(opt), locals.staff!.id);
		if (r.ok) return { count: { ok: true, line, held: false, message: say(r.message) } };
		// A plugin's wait (a signature) keeps the count waiting on the booking, as a scanned label does.
		return r.held ? { count: { ok: false, line, held: true, message: say(r.message) } } : fail(409, { count: { ok: false, line, held: false, message: say(r.message) } });
	},
	/**
	 * Counts pieces of counted gear back in, with any that are missing or damaged.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `checkin`.
	 */
	countBack: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkin');
		const say = await sayWith();
		const f = await request.formData();
		const line = int(f, 'line') ?? 0;
		const e = earlierFrom(url, locals.staff);
		if (!e.ok) return fail(400, { count: { ok: false, line, held: false, message: e.message } });
		const opt = String(f.get('option') ?? '');
		const n = (k: string) => {
			const v = String(f.get(k) ?? '').trim();
			return v === '' ? 0 : Number(v);
		};
		const r = await countBack(
			Number(params.id), line, opt === '' || opt === 'none' ? null : Number(opt),
			{ back: n('back'), missing: n('missing'), damaged: n('damaged'), note: text(f, 'note', 300), earlier: e.earlier }, locals.staff!.id
		);
		return r.ok ? { count: { ok: true, line, held: false, message: say(r.message) } } : fail(409, { count: { ok: false, line, held: false, message: say(r.message) } });
	},
	// Hand over everything that was waiting (a signature, say), each label checked again as if scanned now.
	/**
	 * Hands over every label that was waiting or set aside, each checked again as if it were scanned now. With `?now=1`
	 * in the address the pickup is moved to now first (needs `bookings`).
	 * @returns fail(409) with why, when the pickup can't be moved.
	 * @throws error(403) without `checkout`, or without `bookings` when it moves the pickup.
	 */
	handover: async ({ params, locals, url }) => {
		requirePerm(locals, 'checkout');
		const say = await sayWith();
		if (url.searchParams.has('now')) {
			requirePerm(locals, 'bookings');
			const p = await pickupNow(Number(params.id), locals.staff!.id);
			if (!p.ok) return fail(409, { handover: { ok: false, tone: 'error', message: say(p.message) } });
		}
		const r = await handOverHeld(Number(params.id), locals.staff!.id);
		const parts = [
			r.out ? `${r.out} ${r.out === 1 ? 'item' : 'items'} checked out.` : '', r.waiting ? `${r.waiting} still waiting.` : '',
			...r.refused.map((x) => `${x.label}: ${say(x.message)}`)
		].filter(Boolean);
		return {
			handover: { ok: r.out > 0 && !r.refused.length, tone: r.refused.length ? 'warn' : r.out ? 'ok' : 'warn', message: r.message ? say(r.message) : parts.join(' ') || 'Nothing was waiting.' }
		};
	},
	/**
	 * Takes one label off the waiting list. The gear stays on the booking.
	 * @throws error(403) without `checkout`.
	 */
	dropHeld: async ({ request, params , locals }) => {
		requirePerm(locals, 'checkout');
		const say = await sayWith();
		const ok = await dropHeld(Number(params.id), int(await request.formData(), 'held') ?? 0);
		return { handover: { ok, tone: ok ? 'ok' : 'warn', message: ok ? say('Taken off the list. It stays on the booking: change the number if it shouldn’t.') : 'That was already off the list.' } };
	},
	// Keep it longer, or bring it back sooner.
	/**
	 * Changes the return time, to keep the gear longer or bring it back sooner.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	due: async ({ request, params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const f = await request.formData();
		const noEnd = f.get('no_end') === 'yes', when = noEnd ? new Date(NO_END) : parseLocal(text(f, 'return', 20));
		if (!when) return fail(400, { due: { ok: false, message: 'Enter the new return date and time.' } });
		const mayAllow = can(locals.staff, 'allow_once');
		const r = await changeReturn(Number(params.id), when, locals.staff!.id, undefined, undefined, allowFrom(f, mayAllow));
		return r.ok
			? { due: r }
			: fail(409, { due: { ok: false, message: r.refused?.length ? allowWords(f, mayAllow, say(r.message)) : say(r.message), ...refusedFor(r, mayAllow, f), asked: text(f, 'return', 20), noEnd } });
	},
	// Pick it up earlier or later, while nothing has gone out.
	/**
	 * Moves the pickup, while nothing on the booking has gone out.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	pickupAt: async ({ request, params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const asked = text(await request.formData(), 'pickup', 20);
		const when = parseLocal(asked);
		// What else the page says changes with the days (the price, say) is part of the answer.
		const id = Number(params.id);
		const titles = async () => {
			const b = await get<{ borrower_id: number; status: string }>(sql`SELECT borrower_id, status FROM bookings WHERE id = ${id}`);
			return b ? (await bookingNotices({ bookingId: id, borrowerId: b.borrower_id, status: b.status })).map((n) => n.title) : [];
		};
		const before = await titles();
		const r = when ? await movePickup(Number(params.id), when, locals.staff!.id) : { ok: false as const, message: 'Enter the new pickup date and time.' };
		const now = r.ok ? (await titles()).filter((t) => !before.includes(t)) : [];
		return r.ok ? { moved: { ok: true, message: [r.message, ...now.map((t) => `${say(t)}.`)].join(' '), asked } } : fail(409, { moved: { ok: false, message: say(r.message), asked } });
	},
	// A reservation for a later day, picked up now: the pickup moves to now if the gear is free from now.
	/**
	 * Moves a later pickup to now, if the gear is free from now.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	pickupNow: async ({ params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const r = await pickupNow(Number(params.id), locals.staff!.id);
		return r.ok ? { pickup: { ...r, message: say(r.message) } } : fail(409, { pickup: { ...r, message: say(r.message) } });
	},
	/**
	 * Cancels a booking nothing has gone out on.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	cancel: async ({ request, params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		if ((await request.formData()).get('sure') !== 'yes') return fail(400, { cancel: { ok: false, message: 'Tick “Yes, cancel” first, then press Cancel.' } });
		const r = await cancelBooking(Number(params.id), locals.staff!.id);
		return r.ok ? { cancel: { ...r, message: say(r.message) } } : fail(409, { cancel: { ...r, message: say(r.message) } });
	},
	/**
	 * Puts a cancelled booking back. Every rule is asked again, and the gear must still be free.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	reopen: async ({ params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const r = await reopenBooking(Number(params.id), locals.staff!.id);
		return r.ok ? { reopened: { ...r, message: say(r.message) } } : fail(409, { reopened: { ...r, message: say(r.message) } });
	},
	/**
	 * Its gear was left here and isn't scanned yet: it isn't late from now on, and each piece is recorded as back now
	 * when it is scanned. With `on` set to `no`, something wasn't there after all.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `checkin`.
	 */
	dropped: async ({ request, params, locals }) => {
		requirePerm(locals, 'checkin');
		const say = await sayWith();
		const r = await droppedOff(Number(params.id), text(await request.formData(), 'on', 5) !== 'no', locals.staff!.id);
		return r.ok ? { dropped: { ok: true, message: say(r.message) } } : fail(409, { dropped: { ok: false, message: say(r.message) } });
	},
	/**
	 * Closes a booking when what went out is back and no more of it will go out.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `bookings`.
	 */
	closeRest: async ({ params, locals }) => {
		requirePerm(locals, 'bookings');
		const say = await sayWith();
		const r = await closeRest(Number(params.id), locals.staff!.id);
		return r.ok ? { cancel: { ...r, message: say(r.message) } } : fail(409, { cancel: { ...r, message: say(r.message) } });
	},
	// A whole kit back without scanning what is in it, with a reason from the list.
	/**
	 * Checks in a whole kit without scanning each piece.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `checkin`.
	 */
	kitBack: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkin');
		const say = await sayWith();
		const f = await request.formData();
		const e = earlierFrom(url, locals.staff);
		const r = e.ok ? await kitBack(Number(params.id), int(f, 'kit') ?? 0, text(f, 'reason', 20), locals.staff!.id, { earlier: e.earlier }) : { ok: false as const, message: e.message };
		return r.ok ? { kitBack: { ok: true, message: say(r.message) } } : fail(400, { kitBack: { ok: false, message: say(r.message) } });
	},
	/**
	 * Marks pieces back whose labels can't be scanned: one `assignment`, or several for one reason.
	 * @returns fail(400) with what to put right, when it was refused. Then none of them is marked.
	 * @throws error(403) without `checkin`.
	 */
	byhand: async ({ request, params, locals, url }) => {
		requirePerm(locals, 'checkin');
		const say = await sayWith();
		const f = await request.formData();
		const ids = f.getAll('assignment').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
		const reason = text(f, 'reason', 300);
		const e = earlierFrom(url, locals.staff);
		const r = e.ok ? await markAllBackByHand(ids, reason, locals.staff!.id, Number(params.id), e.earlier) : { ok: false as const, message: e.message };
		if (r.ok) {
			// Which pieces they are is for the plugins, not the page.
			const { gear, ...said } = r as typeof r & { gear?: unknown };
			void gear;
			return { byhand: { ...said, message: say(r.message) } };
		}
		return fail(400, { byhand: { ...r, message: say(r.message) }, assignment: ids[0] ?? null, assignments: ids, reason });
	}
};
