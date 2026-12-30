// What would happen if these were scanned, one after another, without anything happening: each code goes through the very
// functions a scan does (custody.ts), inside one transaction that is then rolled back. So the answer can't drift from the
// rules, and it counts what came before it in the list, as scanning them would. Plugins' refusals are asked as well;
// their after* hooks never run, because nothing commits, and nothing is sent (core.notify answers that it wasn't).
import { AsyncLocalStorage } from 'node:async_hooks';
import { immediate, inTransaction, type Store } from './db.ts';
import type { ScanResult } from './custody.ts';

/** Try the codes as going out on a booking, or as coming back. */
export type TryAs = { way: 'out'; bookingId: number } | { way: 'in'; bookingId?: number };
/** The most codes tried at once. */
export const MAX_TRIES = 500;

const trying = new AsyncLocalStorage<true>();
/** Is this code running inside a try? Whatever can't be rolled back (a message sent) asks first. */
export const isTrying = () => trying.getStore() === true;

class Done extends Error {}

/**
 * Says what each scan would answer, by doing it and rolling it all back. The preview and the real scan can't disagree,
 * because they are the same code.
 * @param as Which scan to try: out on a booking, or in (from one booking, or from any).
 * @param codes What was read, in order.
 * @returns One answer for each code, in the same order.
 * @throws When there are more than `MAX_TRIES` codes, or when it is called inside a transaction, which would be rolled
 * back with it.
 */
export async function tryScans(as: TryAs, codes: string[], staffId: number | null, now = new Date(), s?: Store): Promise<ScanResult[]> {
	if (codes.length > MAX_TRIES) throw new Error(`At most ${MAX_TRIES} codes can be tried at once.`);
	// Inside somebody else's transaction there would be nothing of its own to roll back.
	if (await inTransaction(s)) throw new Error('Scans can only be tried outside a transaction.');
	const { scanIn, scanOut } = await import('./custody.ts');
	const out: ScanResult[] = [];
	try {
		await trying.run(true, () =>
			immediate(async () => {
				for (const c of codes) out.push(as.way === 'out' ? await scanOut(as.bookingId, c, staffId, now, s) : await scanIn(c, staffId, { bookingId: as.bookingId, now }, s));
				throw new Done();
			}, s)
		);
	} catch (e) {
		if (!(e instanceof Done)) throw e;
	}
	return out;
}
