// Checks the custody invariants against a database: nothing out twice, no open item on a booking that
// isn't out, nothing back without a scan or a reason, no model booked past its in-service units.
// Usage: node scripts/verify-ledger.ts [file or postgres:// address]
//   (default: $DATABASE_URL, then $DATABASE_PATH, then data/cinecheck.db)
import { openStore } from '../src/lib/server/db.ts';
import { verifyLedger } from '../src/lib/server/custody.ts';

const where = process.argv[2] || process.env.DATABASE_URL || process.env.DATABASE_PATH || 'data/cinecheck.db';
const shown = where.replace(/\/\/[^@/]*@/, '//'); // never print a password
const s = await openStore(where);
const problems = await verifyLedger(s);
await s.close();
if (problems.length) {
	console.log(`${problems.length} problems in ${shown}:`);
	for (const p of problems) console.log(`- ${p}`);
	process.exit(1);
}
console.log(`Ledger OK: ${shown}`);
