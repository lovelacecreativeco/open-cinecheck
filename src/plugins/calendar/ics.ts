// iCalendar (RFC 5545) for the calendar feed. Pure: text in, text out, so it is unit-tested on its own.
// Lines end in CRLF and are folded at 75 octets (a UTF-8 character is never split); text values are escaped
// (backslash, semicolon, comma, newline); times are UTC ("20261208T170000Z").

export interface IcsEvent {
	/** Stable across feeds and fetches, so a calendar app updates the event rather than adding another. */
	uid: string;
	start: Date;
	end: Date;
	summary: string;
	description?: string;
	/** An https or http address (the booking's page), left out when unknown. */
	url?: string;
}

/** Escape a TEXT value: backslash first, then ; and , and every kind of line break as \n. */
export function icsEscape(text: string): string {
	return String(text)
		.replace(/\\/g, '\\\\')
		.replace(/;/g, '\\;')
		.replace(/,/g, '\\,')
		.replace(/\r\n|\r|\n/g, '\\n');
}

/** Read an escaped TEXT value back. */
export function icsUnescape(text: string): string {
	return text.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Fold one content line at 75 octets: each continuation line starts with a space, which counts toward its 75. */
export function foldLine(line: string): string {
	if (bytes(line) <= 75) return line;
	const out: string[] = [];
	let cur = '';
	let size = 0;
	let limit = 75;
	for (const ch of line) {
		const n = bytes(ch);
		if (size + n > limit) {
			out.push(cur);
			cur = ' ';
			size = 1;
			limit = 75;
		}
		cur += ch;
		size += n;
	}
	out.push(cur);
	return out.join('\r\n');
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A UTC date-time: 20261208T170000Z. */
export function icsTime(d: Date): string {
	return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** A whole calendar as text, ready to serve as text/calendar. */
export function buildIcs(o: { name: string; events: IcsEvent[]; now: Date }): string {
	const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CineCheck//Calendar plugin//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEscape(o.name)}`];
	const stamp = icsTime(o.now);
	for (const e of o.events) {
		lines.push('BEGIN:VEVENT', `UID:${icsEscape(e.uid)}`, `DTSTAMP:${stamp}`, `DTSTART:${icsTime(e.start)}`, `DTEND:${icsTime(e.end)}`, `SUMMARY:${icsEscape(e.summary)}`);
		if (e.description) lines.push(`DESCRIPTION:${icsEscape(e.description)}`);
		if (e.url && /^https?:\/\/[^\s]+$/.test(e.url)) lines.push(`URL:${e.url}`);
		lines.push('END:VEVENT');
	}
	lines.push('END:VCALENDAR');
	return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** Read a calendar's events back (unfolded, unescaped). For tests and for checking a feed by hand. */
export function parseIcs(text: string): Array<Record<string, string>> {
	const unfolded = text.replace(/\r\n[ \t]/g, '');
	const events: Array<Record<string, string>> = [];
	let cur: Record<string, string> | null = null;
	for (const line of unfolded.split('\r\n')) {
		if (line === 'BEGIN:VEVENT') cur = {};
		else if (line === 'END:VEVENT') {
			if (cur) events.push(cur);
			cur = null;
		} else if (cur) {
			const i = line.indexOf(':');
			if (i < 0) continue;
			const name = line.slice(0, i).split(';')[0].toUpperCase();
			cur[name] = icsUnescape(line.slice(i + 1));
		}
	}
	return events;
}

/** A DTSTART/DTEND value (20261208T170000Z) as a Date, or null. */
export function icsDate(v: string | undefined): Date | null {
	const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(v ?? '');
	return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

/** "Ada Park: HD Light", "Ada Park: 2 × HD Light", "Ada Park: 5 items" or "Ada Park: no gear yet". */
export function summaryOf(borrower: string, lines: Array<{ name: string; qty: number }>): string {
	const total = lines.reduce((n, l) => n + l.qty, 0);
	const what = !lines.length ? 'no gear yet' : lines.length === 1 ? (lines[0].qty === 1 ? lines[0].name : `${lines[0].qty} × ${lines[0].name}`) : `${total} items`;
	return `${borrower}: ${what}`;
}
