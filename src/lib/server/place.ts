// Whose program a piece of work is for. On an ordinary server there is one, and nothing here does anything. On a demo
// server (DEMO=on, opencinecheck.com/docs/hosting/demo) each visitor has a copy of their own: hooks.server.ts runs every request inside the
// visitor's place, and `db()` answers with that place's database. Work that isn't inside a place gets no database at all, so
// a mistake shows as an error and never as somebody else's data.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Store } from './db.ts';
import type { OutgoingEmail } from '../plugin-api.ts';
import { placeFrom } from '../per-place.ts';

/** One program among several on this server. */
export interface Place {
	/** Its database, opened when it is asked for. */
	open(): Promise<Store>;
	/** Takes an email in place of sending it. */
	mail(m: OutgoingEmail): void;
	/** Since when its minute jobs could have run: a copy that rested ran none meanwhile, and that is no trouble. */
	jobsSince?(): number;
}

const at = new AsyncLocalStorage<Place>();
placeFrom(() => at.getStore() ?? null);

/** The place this work is for. Null on an ordinary server. */
export const placeNow = (): Place | null => at.getStore() ?? null;
/** Does `fn`, and all that it starts, in a place. */
export const inPlace = <T>(place: Place, fn: () => T): T => at.run(place, fn);

/** Is this a demo server? Set once, in the environment, by whoever runs it. */
export const demoOn = (): boolean => !!demoWord();
/** What DEMO says: empty when it is unset or off. */
export const demoWord = (): string => {
	const w = (process.env.DEMO ?? '').trim().toLowerCase();
	return w === 'off' ? '' : w;
};
