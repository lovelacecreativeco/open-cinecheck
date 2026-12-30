// Automatic emails: their words. Pure. An email is written with placeholders ({{borrower}}, {{items}}), filled in when
// it is sent; an administrator may write their own words, with the same placeholders.
import { lower, type Terms } from './terms.ts';

const HOLE = /\{\{\s*([a-z][a-z_]*)\s*\}\}/g;
/** In every automatic email, whatever else it has. */
export const ALWAYS = [{ key: 'business', label: 'the program’s name' }] as const;

/** The placeholders in a text that aren't in the list. */
export const strangers = (text: string, known: readonly string[]): string[] => [...new Set([...text.matchAll(HOLE)].map((m) => m[1]).filter((k) => !known.includes(k)))];

/**
 * A text with its placeholders filled in.
 * @param text The words.
 * @param values What each placeholder says. One without a value says nothing.
 * @returns The text. A paragraph left with nothing in it closes up.
 */
export const fillIn = (text: string, values: Record<string, string>): string =>
	text
		.split(/\n{2,}/)
		.map((p) => ({ had: /\S/.test(p), p: p.replace(HOLE, (_, k: string) => (Object.hasOwn(values, k) ? values[k] : '')) }))
		.filter((x) => /\S/.test(x.p) || !x.had)
		.map((x) => x.p.replace(/[ \t]+$/gm, ''))
		.join('\n\n')
		.trim();

/** Whether an automatic email was dealt with (now or before): what a sender marks its own row "done" with. */
export const dealtWith = (a: { did: string }): boolean => ['queued', 'before', 'taken'].includes(a.did);

/**
 * Whether an answer from an email service is worth another try. Pure.
 * @param status The HTTP status it answered with.
 * @returns `later` for a key it refused (somebody will put that right), too many at once, or a fault of its own;
 * `unsure` when it gave up waiting and may have taken the email; neither when it said no to this email.
 */
export const serviceAgain = (status: number): { later?: true; unsure?: true } =>
	(status === 504 ? { unsure: true } : status === 401 || status === 403 || status === 429 || status >= 500 ? { later: true } : {});

/** Our words in the program's own: "Checkout #12" at a school, "the equipment" where gear is called that. Never a
 *  placeholder's name; an administrator's own words are left as they wrote them. */
export function inTerms(text: string, terms?: Partial<Record<keyof Terms, string>> | Record<string, string>): string {
	if (!terms) return text;
	const t = terms as Partial<Record<keyof Terms, string>>;
	const word = (from: string, to: string | undefined) => (s: string) => (to ? s.replace(new RegExp(`(?<!\\{\\{\\s*)\\b${from}\\b(?!\\s*\\}\\})`, 'g'), to) : s);
	return [word('Booking', t.booking), word('booking', t.booking && lower(t.booking)), word('gear', t.gear && lower(t.gear)), word('Gear', t.gear)].reduce((s, f) => f(s), text);
}

/**
 * What is wrong with an administrator's own words. Pure.
 * @param known The placeholders this email has.
 * @returns An error for each box that is wrong.
 */
export function wordsProblem(subject: string, body: string, known: readonly string[]): { subject?: string; body?: string } {
	const out: { subject?: string; body?: string } = {};
	if (subject.length < 3 || subject.length > 150) out.subject = 'Write a subject, 3 to 150 characters.';
	if (body.length < 3 || body.length > 4000) out.body = 'Write the email, 3 to 4,000 characters.';
	const list = known.map((k) => `{{${k}}}`).join(', ');
	for (const [k, text] of [['subject', subject], ['body', body]] as const) {
		const odd = strangers(text, known)[0];
		if (odd) out[k] ??= `{{${odd}}} isn’t a placeholder here. Use ${list}.`;
	}
	return out;
}
