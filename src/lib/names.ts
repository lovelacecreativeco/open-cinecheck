// People's names, for a list in the order of first or of last names. A name is one box, as people write it, so which
// part is the last name is worked out here and nowhere else. Pure.

/** Small words that belong to the last name after them: "Ana de la Cruz" is under D. */
const SMALL = new Set(['al', 'ap', 'ben', 'bin', 'bint', 'da', 'das', 'de', 'del', 'della', 'den', 'der', 'di', 'do', 'dos', 'du', 'el', 'ibn', 'la', 'las', 'le', 'los', 'mac', 'mc', 'san', 'st', 'st.', 'ter', 'van', 'von', 'y', 'zu']);
/** What can stand after a last name without being one. */
const AFTER = /^(jr|sr|ii|iii|iv|md|phd|esq)\.?$/i;

/**
 * A name as a list by last name has it: "Cruz, Ana". "Cruz, Ana" stays as it is, and a name of one word is that word.
 * @example lastFirst('Ana de la Cruz Jr.') // 'de la Cruz, Ana Jr.'
 */
export function lastFirst(name: string): string {
	const clean = name.trim().replace(/\s+/g, ' ');
	if (clean.includes(',') && !AFTER.test(clean.slice(clean.lastIndexOf(',') + 1).trim())) return clean;
	const words = clean.replace(/,/g, '').split(' ');
	let end = words.length;
	while (end > 1 && AFTER.test(words[end - 1])) end--;
	let from = end - 1;
	while (from > 1 && SMALL.has(words[from - 1].toLowerCase())) from--;
	const last = words.slice(from, end).join(' '), first = [...words.slice(0, from), ...words.slice(end)].join(' ');
	return first ? `${last}, ${first}` : last;
}
