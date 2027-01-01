// What the addresses for a visitor to somebody's own website share (opencinecheck.com/docs/developers/shop-api): the Storefront's (the shop, a cart, an
// order) and the Customer portal's (signing in, their rentals and invoices). Pure.
import type { ApiAnswer, ApiCall } from '../lib/plugin-api.ts';
import { Bad, fault, textField } from '../lib/api-kit.ts';

type Json = Record<string, unknown>;
const MAX_CERT = 3_000_000;
/** The header a signed-in customer is known by. Portal's routes read the same one. */
export const SESSION_HEADER = { name: 'x-session', type: 'string', description: 'The customer’s session token, when they are signed in.' } as const;

/** Is this one of the pages the website key is for? The link in an email goes nowhere else. */
export function ownReturn(call: ApiCall, v: unknown, field = 'return_to'): string {
	const bad = (why: string) => new Bad(`\`${field}\` ${why}`, field);
	if (typeof v !== 'string' || v.length > 500) throw bad('must be the address of a page on your site, like https://www.example.com/confirm.');
	let u: URL;
	try {
		u = new URL(v);
	} catch {
		throw bad('must be a whole address, like https://www.example.com/confirm.');
	}
	if (u.username || u.password || !(call.site?.origins ?? []).includes(u.origin)) throw bad('has to be on a site this website key is for.');
	u.hash = '';
	return u.toString();
}
/** That page's address with one more thing in it. */
export const withParam = (address: string, name: string, value: string) => {
	const u = new URL(address);
	u.searchParams.set(name, value);
	return u.toString();
};

/** A refusal in the page's words, as the API's one shape. Every field that is wrong is in `fields`. */
export function refusal(a: Json, rename: Record<string, string> = {}): ApiAnswer {
	const message = String(a.message ?? 'That can’t be done.');
	if (a.code === 'too_many') return fault(429, 'too_many', message);
	const errors = Object.entries((a.errors as Record<string, string> | undefined) ?? {}).map(([k, v]) => [rename[k] ?? (k.startsWith('qty') ? 'items' : k), v] as const);
	if (!errors.length) return fault(409, 'refused', message);
	return {
		status: 400,
		json: { error: {
			code: 'bad_request', message: message === 'Check your details.' || message === 'Check the dates.' ? errors[0][1] : message,
			field: errors[0][0], fields: Object.fromEntries(errors)
		} }
	};
}
/** Read a certificate out of a body, into the form the checkout reads. */
export function certificate(v: unknown, f: FormData): void {
	if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Bad('`certificate` is an object: insurer, policy, coverage, expires, file_name and file_base64.', 'certificate');
	const c = v as Json, data = c.file_base64;
	for (const k of ['insurer', 'policy', 'coverage', 'expires']) f.set(k, textField(c, k, 200) ?? '');
	if (data === undefined) return;
	if (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Bad('`file_base64` is the file as base64, without a “data:” start.', 'certificate');
	if (data.length > (MAX_CERT * 4) / 3 + 4) throw new Bad('That file is over 3 MB. Send a smaller copy.', 'certificate');
	f.set('certificate', new File([Buffer.from(data, 'base64')], textField(c, 'file_name', 120) || 'certificate'));
}
