// New label codes that nothing else has.
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { get, type Store } from './db.ts';
import { makeItemCode } from '../item-code.ts';

/** A new code that no item, kit, counted model or option has, as its own or as another code, and that isn't on a blank label. */
export async function newCode(s?: Store): Promise<string> {
	for (;;) {
		const code = makeItemCode(randomBytes(5));
		const taken = await get(sql`SELECT 1 AS x FROM items WHERE upper(code) = ${code} UNION ALL SELECT 1 FROM kits WHERE upper(code) = ${code}
			    UNION ALL SELECT 1 FROM models WHERE upper(code) = ${code} UNION ALL SELECT 1 FROM model_options WHERE upper(code) = ${code}
			    UNION ALL SELECT 1 FROM item_codes WHERE code = ${code} UNION ALL SELECT 1 FROM kit_codes WHERE code = ${code}
			    UNION ALL SELECT 1 FROM model_codes WHERE code = ${code} UNION ALL SELECT 1 FROM label_blanks WHERE code = ${code} LIMIT 1`, s);
		if (!taken) return code;
	}
}
