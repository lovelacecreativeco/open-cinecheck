// Which agreement period a moment falls in (pure, unit-tested). `renews` is "MM-DD", the day a new period starts each
// year in the program's time zone; blank means one period forever (sign once).
export interface Period { key: string; from: string | null; to: string | null }

function localYmd(now: Date, zone: string): { y: number; m: number; d: number } {
	const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
	const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
	return { y: n('year'), m: n('month'), d: n('day') };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The period `now` is in. Feb 29 as a renewal day counts as Mar 1 in years without one. */
export function periodOf(now: Date, zone: string, renews: string): Period {
	const m = /^(\d{2})-(\d{2})$/.exec(renews.trim());
	if (!m) return { key: 'always', from: null, to: null };
	const rm = Number(m[1]), rd = Number(m[2]);
	const t = localYmd(now, zone);
	const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
	const start = (y: number) => (rm === 2 && rd === 29 && !leap(y) ? `${y}-03-01` : `${y}-${pad(rm)}-${pad(rd)}`);
	const today = `${t.y}-${pad(t.m)}-${pad(t.d)}`;
	const y = today >= start(t.y) ? t.y : t.y - 1;
	const next = start(y + 1);
	const end = new Date(`${next}T12:00:00Z`);
	end.setUTCDate(end.getUTCDate() - 1);
	return { key: start(y), from: start(y), to: end.toISOString().slice(0, 10) };
}
