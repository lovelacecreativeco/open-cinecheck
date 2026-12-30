// Checking a person's name, email, phone and group, from a form or from the API.
import { NOTE_MAX } from '../sheets.ts';
import { emailOk, text } from './forms.ts';

/** A phone number as people write one: digits, with the usual marks and an extension. The same for a page, the API, a plugin and an import by hand. */
export const phoneOk = (v: string): boolean => v.length <= 40 && /^[+\d\s()./-]+(?:(?:x|ext\.?|extension)\s*\d{1,6})?$/i.test(v) && (v.match(/\d/g) ?? []).length >= 7;
const PHONE_WORDS = 'Enter a phone number of digits, like 555 010 0199, or leave it empty.';

/** What a person's form holds. */
export interface BorrowerValues { name: string; email: string; phone: string; group_name: string; notes: string }

/**
 * Reads a person's form.
 * @param was The phone on file: one that stays as it was is kept, however it was written once.
 * @returns What was typed, to show again, and an error for each field that is wrong.
 */
export function readBorrower(f: FormData, was = ''): { values: BorrowerValues; errors: Record<string, string> } {
	const values = { name: text(f, 'name', 120), email: text(f, 'email', 120), phone: text(f, 'phone', 60), group_name: text(f, 'group_name', 80), notes: text(f, 'notes', NOTE_MAX) };
	const errors: Record<string, string> = {};
	if (!values.name) errors.name = 'Enter their name.';
	if (values.email && !emailOk(values.email)) errors.email = 'That doesn’t look like an email address. Leave it blank if you don’t have one.';
	if (values.phone && values.phone !== was && !phoneOk(values.phone)) errors.phone = PHONE_WORDS;
	return { values, errors };
}

/** The person ready to save, or the field that is wrong and why. */
export type BorrowerCheck = { ok: true; values: { name: string; email: string; phone: string; group: string } } | { ok: false; message: string; field: 'name' | 'email' | 'phone' | 'group' };
/** A borrower a plugin brings in (core.findOrCreateBorrower), checked as the Add borrower form checks one, plus a
 *  required email (how the same person is found again) and a phone of phone characters. Pure. */
export function checkBorrowerInput(input: unknown): BorrowerCheck {
	const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
	const t = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '');
	const name = t(o.name), email = t(o.email).toLowerCase(), phone = t(o.phone), group = t(o.group);
	if (!name) return { ok: false, field: 'name', message: 'Enter your name.' };
	if (name.length > 120) return { ok: false, field: 'name', message: 'Keep the name under 120 characters.' };
	if (!email) return { ok: false, field: 'email', message: 'Enter your email address.' };
	if (email.length > 120 || !emailOk(email)) return { ok: false, field: 'email', message: 'That doesn’t look like an email address. It should look like name@example.com.' };
	if (phone && !phoneOk(phone)) return { ok: false, field: 'phone', message: PHONE_WORDS };
	if (group.length > 80) return { ok: false, field: 'group', message: 'Keep the company name under 80 characters.' };
	return { ok: true, values: { name, email, phone, group } };
}
