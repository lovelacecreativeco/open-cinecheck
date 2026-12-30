// Run by custody.test.ts as its own Node process: books the last unit at an agreed instant.
import { openStore } from '../../src/lib/server/db.ts';
import { createBooking } from '../../src/lib/server/custody.ts';

const [path, borrower, model, at, from, to] = process.argv.slice(2);
const s = await openStore(path);
while (Date.now() < Number(at)) {
	/* wait for the agreed instant, so both processes go at once */
}
const r = await createBooking({ borrowerId: Number(borrower), pickupAt: new Date(from), returnAt: new Date(to), lines: [{ target: { modelId: Number(model) }, qty: 1 }], staffId: null }, s);
process.stdout.write(JSON.stringify(r));
await s.close();
