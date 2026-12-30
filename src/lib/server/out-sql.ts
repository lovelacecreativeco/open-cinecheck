// How much of a booking’s line is out or back, as parts of a query. Read by the parts of custody.ts.
import { sql } from 'kysely';

/** Handovers on a line that are over: a loose item scanned back, or a kit whose every piece is back. Gear that came
 *  back early stops holding its line's stock, so a line holds `qty - back` from then on, and its room for
 *  more handovers is `qty - (out + back)`. `l` is the booking_lines alias. Counted pieces are back once counted back,
 *  missing or damaged. */
export const BACK_ON_LINE = sql`((SELECT count(*) FROM (SELECT 1 FROM assignments a WHERE a.line_id = l.id GROUP BY coalesce(a.kit_id, -a.id), a.out_at HAVING sum(CASE WHEN a.in_at IS NULL THEN 1 ELSE 0 END) = 0) AS done)
	+ (SELECT coalesce(sum(bm.qty), 0) FROM bulk_moves bm WHERE bm.line_id = l.id AND bm.kind <> 'out'))`;
/** Counted pieces out now on a line (`l`). */
export const BULK_OUT_ON_LINE = sql`(SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.line_id = l.id)`;
/** Handed over and not back on a line (`l`): loose items and kits, and counted pieces. */
export const OUT_ON_LINE = sql`((SELECT count(DISTINCT coalesce(a.kit_id, -a.id)) FROM assignments a WHERE a.line_id = l.id AND a.in_at IS NULL) + ${BULK_OUT_ON_LINE})`;
