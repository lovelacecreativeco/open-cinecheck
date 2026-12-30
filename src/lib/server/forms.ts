// Small helpers for reading form posts.
/**
 * A form's field as trimmed text. Cut at `max` and never refused: the page's own check says when something is wrong.
 */
export const text = (f: FormData, k: string, max = 200) => String(f.get(k) ?? '').trim().slice(0, max);
/** A form's field as a whole number, or null when it isn't one. */
export const int = (f: FormData, k: string): number | null => {
	const v = String(f.get(k) ?? '').trim();
	return /^\d{1,9}$/.test(v) ? Number(v) : null;
};
export { isEmailAddress as emailOk } from '../email-address.ts';
