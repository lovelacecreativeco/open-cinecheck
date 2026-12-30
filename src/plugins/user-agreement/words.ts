// How a user-agreement period reads to people (pure).
import type { Period } from './period.ts';

const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export function periodWords(p: Period): string {
	if (!p.from || !p.to) return 'Signed once, it lasts.';
	return `It covers ${day(p.from)} to ${day(p.to)}.`;
}
