// Time read from scans, for work nobody wrote down. One person's scans are one line of moments, whatever bookings they
// were for, so a minute is never on two bookings, and what a timer already counts is left out. Pure: no database.

/** When somebody scanned something, and what for. */
export interface Moment { at: number; key: string }
/** Minutes a timer of theirs ran, on any booking. */
export interface Stretch { from: number; to: number }
export interface Found { ms: number; from: number; to: number }

const taken = (from: number, to: number, timers: Stretch[]) => {
	// Timers of one person never overlap: only one runs at a time.
	let ms = 0;
	for (const t of timers) ms += Math.max(0, Math.min(to, t.to) - Math.max(from, t.from));
	return ms;
};

/**
 * How long one person worked, from their scans. The time up to a scan belongs to what was scanned.
 * @param moments Their scans, in any order.
 * @param timers When their own timer ran: not counted again.
 * @param gapMs A longer wait between two scans is a break, and isn't work.
 * @param leadMs What the first scan after a break stands for: walking over, reading the list.
 * @returns For each `key`, how long, and its first and last scan.
 */
export function fromScans(moments: Moment[], timers: Stretch[], gapMs: number, leadMs: number): Map<string, Found> {
	const out = new Map<string, Found>(), lead = Math.min(leadMs, gapMs);
	let last = -Infinity;
	for (const m of [...moments].sort((a, b) => a.at - b.at)) {
		// Within a break's length of the last scan, only the time since then is left.
		const from = m.at - last > gapMs ? m.at - lead : last, had = out.get(m.key);
		const ms = Math.max(0, m.at - from - taken(from, m.at, timers));
		out.set(m.key, had ? { ms: had.ms + ms, from: had.from, to: m.at } : { ms, from: m.at, to: m.at });
		last = m.at;
	}
	return out;
}

/** "1 h 5 min"; under a minute is said as such. */
export function timeWords(seconds: number): string {
	const m = Math.round(seconds / 60);
	if (seconds > 0 && m < 1) return 'under a minute';
	return m < 60 ? `${m} min` : `${Math.floor(m / 60).toLocaleString('en-US')} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
/** What so many seconds cost, to the cent. */
export const costOf = (seconds: number, hourCents: number) => Math.round((seconds * hourCents) / 3600);
/** What an hour of somebody costs: their pay, by the hour or by the year, and what comes on top of it. */
export const hourCost = (payCents: number, yearHours: number | null, extraPct: number) =>
	Math.round((payCents / (yearHours || 1)) * (1 + extraPct / 100));
