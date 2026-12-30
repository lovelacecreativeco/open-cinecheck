// Run by db-invariants.test.ts as its own Node process, so several processes write one SQLite file at once.
//   steps <path> <seed> <count> <at>   random custody steps, checking the ledger after each
//   last  <path> <at> <from> <to>      book the last tripod at an agreed instant
import { sql } from 'kysely';
import { get, openStore } from '../src/lib/server/db.ts';
import { createBooking, verifyLedger } from '../src/lib/server/custody.ts';
import { randomStep, rng } from './db-steps.ts';

const [mode, path, ...rest] = process.argv.slice(2);
const s = await openStore(path);
const people = [1, 2, 3];
const targets = [{ modelId: 1 }, { modelId: 2 }, { kitModelId: 1 }];
const waitFor = (at: number) => {
	while (Date.now() < at) {
		/* go at the same instant as the others */
	}
};
if (mode === 'last') {
	const [at, from, to] = rest;
	const tripod = (await get<{ id: number }>(sql`SELECT id FROM models WHERE name = 'Tripod'`, s))!.id;
	waitFor(Number(at));
	const r = await createBooking({ borrowerId: 1, pickupAt: new Date(from), returnAt: new Date(to), lines: [{ target: { modelId: tripod }, qty: 1 }], staffId: null }, s);
	process.stdout.write(JSON.stringify({ ok: r.ok }));
	await s.close();
} else {
	const [seed, count, at] = rest;
	const r = rng(Number(seed));
	waitFor(Number(at));
	for (let i = 0; i < Number(count); i++) {
		await randomStep(s, targets, people, r);
		const problems = await verifyLedger(s);
		if (problems.length) {
			console.error(`FAIL worker ${seed} step ${i + 1}: ${problems.join('; ')}`);
			process.exit(1);
		}
	}
	process.stdout.write('ok');
	await s.close();
}
