// Finding a booking by a few words, the same on the bookings page and in the API: every word has to be somewhere on it.

/** Longest search anybody types; the rest is left out. */
export const FIND_MAX = 100;

/**
 * The SQL for a search over bookings (`b`) joined to their borrowers (`br`), with `?` where each value goes. Each word
 * is looked for in the person's name, email and group, and in the gear booked; a number also finds the booking with
 * that number, and a label's code the bookings that piece went out on.
 * @param q What was typed.
 * @param people False leaves the person out of it, for whoever may not read who borrows.
 * @returns Null when nothing was typed: everything matches.
 */
export function findBooking(q: string, people = true): { sql: string; params: string[] } | null {
	const words = q.slice(0, FIND_MAX).trim().split(/\s+/).filter(Boolean).slice(0, 8);
	if (!words.length) return null;
	const params: string[] = [];
	const parts = words.map((w) => {
		const like = `%${w.replace(/[!%_]/g, '!$&')}%`, has = (col: string) => { params.push(like); return `lower(${col}) LIKE lower(?) ESCAPE '!'`; };
		const number = /^#?(\d{1,9})$/.exec(w);
		const any = number && w.startsWith('#') ? [] : [
			...(people ? [has('br.name'), has('br.email'), has('br.group_name')] : []),
			`EXISTS (SELECT 1 FROM booking_lines fl LEFT JOIN models fm ON fm.id = fl.model_id LEFT JOIN kit_models fk ON fk.id = fl.kit_model_id WHERE fl.booking_id = b.id AND (${has('fm.name')} OR ${has('fk.name')}))`,
			`EXISTS (SELECT 1 FROM assignments fa JOIN items fi ON fi.id = fa.item_id LEFT JOIN kits fc ON fc.id = fa.kit_id WHERE fa.booking_id = b.id AND (upper(fi.code) = ? OR upper(fc.code) = ?))`
		];
		if (any.length) params.push(w.toUpperCase(), w.toUpperCase());
		if (number) any.push(`b.id = ${Number(number[1])}`);
		return `(${any.join(' OR ')})`;
	});
	return { sql: parts.join(' AND '), params };
}
