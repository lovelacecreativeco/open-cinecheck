// A return that happened before it was recorded: the app was down, gear was left in the drop box, the line was too long
// to scan. It is recorded at the time it really came back, so nobody is late, charged or given a strike for the
// counter's bad day. Pure: the rule, the reasons and the words. The time it was typed in is kept too.
import { whenText } from './format.ts';

/** How far back a return may be dated. */
export const EARLIER_HOURS = 48;
/** Reasons are picked, not typed: quick at the counter, and countable later. */
export const EARLIER_REASONS = [
	{ key: 'app_down', label: 'The app was down' },
	{ key: 'drop_off', label: 'Dropped off, not scanned then' },
	{ key: 'busy', label: 'The counter was busy' },
	{ key: 'missed', label: 'Missed when it came back' }
] as const;
/** The key of a reason, as the page's address and the audit log hold it. */
export type EarlierKey = (typeof EARLIER_REASONS)[number]['key'];
/** A return at an earlier time: when it really came back, and why it wasn't scanned then. */
export interface Earlier { at: Date; why: EarlierKey }

/** The reason in words. */
export const earlierWords = (why: EarlierKey) => EARLIER_REASONS.find((r) => r.key === why)!.label;

/** The time and reason as typed, or what is wrong with them. The time out is checked per piece (`earlierThanOut`). */
export function readEarlier(at: Date | null, why: string, now: Date): { ok: true; earlier: Earlier } | { ok: false; message: string } {
	if (!at) return { ok: false, message: 'Enter the date and time it came back.' };
	const r = EARLIER_REASONS.find((x) => x.key === why);
	if (!r) return { ok: false, message: 'Choose why it wasn’t recorded then.' };
	const ms = now.getTime() - at.getTime();
	if (ms < 0) return { ok: false, message: 'That time hasn’t come yet. Check it in as usual instead.' };
	if (ms > EARLIER_HOURS * 3600_000) return { ok: false, message: `A return can be dated back ${EARLIER_HOURS} hours at most.` };
	return { ok: true, earlier: { at, why: r.key } };
}

/** Refused when the piece went out after the time given: it can't have come back before it left. */
export const earlierThanOut = (e: Earlier, outAt: Date): string | null =>
	e.at.getTime() < outAt.getTime() ? `It went out ${whenText(outAt)}, after the time you gave. Enter a later time.` : null;

/** Why a whole kit was checked in without scanning what is in it. */
export const KIT_REASONS = [
	{ key: 'looked', label: 'I opened it and everything is there' },
	{ key: 'labels', label: 'Labels are missing or won’t scan' },
	{ key: 'scanner', label: 'The scanner isn’t working' },
	{ key: 'sealed', label: 'It came back sealed, never opened' }
] as const;
/** The way somebody knows a kit is whole, or null for a key that isn't one. */
export const kitReason = (key: string) => KIT_REASONS.find((r) => r.key === key) ?? null;
