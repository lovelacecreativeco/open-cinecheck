// How "keep it at the counter" is said, the same on Home, on the day's list and in the API.
import { timeText } from './format.ts';

/** "Keep 2 × C-stand here: out again at 3 PM on #15": gear due back today that is needed again before the day ends. */
export const keepWords = (k: { name: string; code: string; qty: number; to: number; at: string }): string =>
	`Keep ${k.qty > 1 ? `${k.qty} × ` : ''}${k.name}${k.code ? ` (${k.code})` : ''} here: out again at ${timeText(k.at)} on #${k.to}`;
