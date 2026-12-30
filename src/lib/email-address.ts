// One rule for what counts as an email address, for every form, import and send. It is a list of what may be in one,
// not of what may not: mail programs read commas, semicolons, brackets, quotes and parentheses as the punctuation of a
// list or a comment, so "1,ada@example.org" would be delivered to ada@example.org while the record says otherwise.
const LOCAL = /^[\p{L}\p{M}\p{N}!#$%&'*+/=?^_`{|}~.-]{1,64}$/u;
const LABEL = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?$/u;

/** Can mail be sent to this? One address, not a list and without a name, because it goes into a header as it is. */
export function isEmailAddress(v: unknown): v is string {
	if (typeof v !== 'string' || v.length > 254) return false;
	const at = v.indexOf('@');
	if (at < 1 || at !== v.lastIndexOf('@') || !LOCAL.test(v.slice(0, at))) return false;
	const labels = v.slice(at + 1).split('.');
	return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && labels[labels.length - 1].length >= 2;
}
