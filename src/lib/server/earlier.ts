// "It came back earlier" on the check-in pages: the time and the reason travel in the page's address (?came=…&why=…), so
// every scan after them is recorded at that time, with or without JavaScript, until it is turned off. Read and checked
// again on every post: the time may be up to 48 hours back, and only someone who holds `backdate` may do it.
import { can } from '$lib/permissions';
import { EARLIER_HOURS, EARLIER_REASONS, earlierWords, readEarlier, type Earlier } from '$lib/earlier';
import { parseLocal, toLocalInput } from '$lib/format';

/**
 * The earlier time a check-in page was given, or why it can't be used. `ok` without `earlier` means nobody asked for
 * one.
 */
export type EarlierRead = { ok: true; earlier?: Earlier } | { ok: false; message: string };

/**
 * Reads the earlier time out of a page's address. It is checked again on every scan: an address can be typed by
 * anybody.
 */
export function earlierFrom(url: URL, staff: App.Locals['staff'], now = new Date()): EarlierRead {
	if (!url.searchParams.has('came')) return { ok: true };
	if (!can(staff, 'backdate')) return { ok: false, message: 'Your role can’t record a return at an earlier time. Ask an administrator, or check it in as usual.' };
	return readEarlier(parseLocal(url.searchParams.get('came')), url.searchParams.get('why') ?? '', now);
}

/**
 * What the page's fold needs: whether this person may, what is set now, and the limits of the box.
 * @param url The page's address, which holds the time that was set.
 * @param staff Who is looking.
 * @returns Null when their role can't record an earlier time.
 */
export function earlierView(url: URL, staff: App.Locals['staff'], now = new Date()) {
	if (!can(staff, 'backdate')) return null;
	const r = earlierFrom(url, staff, now);
	const on = r.ok && r.earlier
		? { at: r.earlier.at.toISOString(), why: earlierWords(r.earlier.why), query: `&came=${encodeURIComponent(url.searchParams.get('came')!)}&why=${encodeURIComponent(r.earlier.why)}` }
		: null;
	return {
		on,
		problem: r.ok ? null : r.message,
		came: url.searchParams.get('came') ?? '',
		why: url.searchParams.get('why') ?? '',
		min: toLocalInput(new Date(now.getTime() - EARLIER_HOURS * 3600_000)),
		max: toLocalInput(now),
		reasons: EARLIER_REASONS.map((x) => ({ key: x.key as string, label: x.label as string }))
	};
}
/** What a check-in page needs to offer an earlier time. */
export type EarlierView = ReturnType<typeof earlierView>;
