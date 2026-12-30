// Reading what a request sends without holding more of it than allowed.

/** The most pieces one body may come in. An honest one comes in thousands at most; a body cut into single bytes keeps the
 *  server busy for seconds, however small it is. */
const PIECES_MAX = 50_000;

/** Bytes from outside, gathered up to `max`: each piece is copied into one buffer and let go, since a piece kept takes many
 *  times its size in memory. `add` says false when it is too much, and then nothing more is kept. */
export class Gather {
	private buf = new Uint8Array(0);
	private size = 0;
	private pieces = 0;
	private max: number;
	constructor(max: number) {
		this.max = max;
	}
	add(piece: Uint8Array): boolean {
		const to = this.size + piece.byteLength;
		if (to > this.max || ++this.pieces > PIECES_MAX) {
			this.buf = new Uint8Array(0);
			this.size = 0;
			this.max = -1;
			return false;
		}
		if (to > this.buf.byteLength) {
			const more = new Uint8Array(Math.min(this.max, Math.max(to, this.buf.byteLength * 2, 16_384)));
			more.set(this.buf.subarray(0, this.size));
			this.buf = more;
		}
		this.buf.set(piece, this.size);
		this.size = to;
		return true;
	}
	bytes(): Uint8Array {
		return this.buf.slice(0, this.size);
	}
}

/** The body as text, read only up to `max` bytes: a body sent with no length (or a wrong one) is stopped there, not
 *  read whole first. Null when it is longer, or comes in too many pieces. */
export async function readCapped(req: Request, max: number): Promise<string | null> {
	if (!req.body) return '';
	const reader = req.body.getReader();
	const got = new Gather(max);
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (!got.add(value)) {
			await reader.cancel();
			return null;
		}
	}
	return Buffer.from(got.bytes()).toString('utf8');
}
