// How far each line of a booking is, counted from its record: what went out, what is out now, what came back and what was lost.
import type { PageData } from './$types';

type Line = PageData['lines'][number];

/**
 * The counts for this booking's lines.
 * @param data The page's own data.
 * @returns `everOut`: how many of a line ever went out; `outCount`: how many are out now; `lostOn`: pieces said not to have come back; `backWords`: that in words.
 */
export const lineCounts = (data: Pick<PageData, 'assigned' | 'moves'>) => {
	const outOn = (lineId: number) => data.assigned.filter((a) => a.line_id === lineId && !a.in_at);
	const everOut = (l: Line) => {
		if (l.counted) return l.outNow + l.back;
		const o = data.assigned.filter((a) => a.line_id === l.id);
		return l.kit ? new Set(o.map((x) => x.kit)).size : new Set(o.map((x) => x.code)).size;
	};
	/** Pieces said not to have come back, on the check-in or in a count: they are never "came back". */
	const lostOn = (l: Line) =>
		(l.counted
			? data.moves.reduce((n, m) => n + (m.line_id === l.id && m.kind === 'missing' ? Number(m.qty) : 0), 0)
			: data.assigned.filter((a) => a.line_id === l.id && a.in_at && a.in_note.startsWith('Didn’t come back')).length);
	/** "2 came back, 1 lost": a kit with a piece lost still came back, short of it. */
	const backWords = (l: Line) => {
		const lost = lostOn(l);
		const back = l.kit ? l.back : Math.max(0, l.back - lost);
		return [back ? `${back} came back` : '', lost ? (l.kit ? `${lost} ${lost === 1 ? 'piece' : 'pieces'} lost` : `${lost} lost`) : ''].filter(Boolean).join(', ');
	};
	const outCount = (l: Line) => {
		if (l.counted) return l.outNow;
		const o = outOn(l.id);
		return l.kit ? new Set(o.map((x) => x.kit)).size : o.length;
	};
	return { everOut, outCount, lostOn, backWords };
};
