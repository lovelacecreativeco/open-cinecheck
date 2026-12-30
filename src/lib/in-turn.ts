// One thing at a time, in the order asked: a page's charts, so several never read the database at once.

/** A line to stand in: each job starts when the one before it has ended, however that ended. A job whose signal is
 *  aborted before its turn is never started. */
export function line(): <T>(job: () => Promise<T>, signal?: AbortSignal) => Promise<T> {
	let last: Promise<unknown> = Promise.resolve();
	return (job, signal) => {
		const mine = last.then(() => {
			signal?.throwIfAborted();
			return job();
		});
		last = mine.catch(() => undefined);
		return mine;
	};
}

/** The one line every chart in this browser tab stands in. */
export const inTurn = line();
