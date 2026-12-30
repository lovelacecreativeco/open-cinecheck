// The random custody steps and the per-step checks shared by db-invariants.test.ts and db-worker.ts.
import { sql } from 'kysely';
import { all, get, immediate, openStore, run, type Store } from '../src/lib/server/db.ts';
import { addItems, applyImport, deleteRecord, kitByName, kitModelId, modelId, undoImport } from '../src/lib/server/catalog.ts';
import { cancelBooking, changeReturn, closeEmptyDue, closeRest, dropEmptyCheckouts, createBooking, markBackByHand, movePickup, notBack, outOfServiceProblem, removalProblem, scanIn, scanOut, scanOutAdding, setLine, verifyLedger, type Target } from '../src/lib/server/custody.ts';

export const H = 3600_000;

export async function world(path: string) {
	const s = await openStore(path);
	const cam = await modelId('Camcorder', 'Cameras', s);
	const tri = await modelId('Tripod', 'Grip', s);
	await addItems(cam, 2, [], null, s);
	await addItems(tri, 1, [], null, s);
	for (const name of ['Sound kit 1', 'Sound kit 2']) {
		const kit = await kitByName(name, s);
		await addItems(await modelId('Recorder', 'Sound', s), 1, [], kit, s);
		await addItems(await modelId('Boom', 'Sound', s), 1, [], kit, s);
	}
	const km = await kitModelId('Sound kit', s);
	const people: number[] = [];
	for (const n of ['Ada Park', 'Ben Ortiz', 'Cy Lee']) people.push((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${n}, ${new Date().toISOString()})`, s)).lastInsertRowid);
	return { s, targets: [{ modelId: cam }, { modelId: tri }, { kitModelId: km }] as Target[], people };
}

export function rng(seed: number) {
	let x = seed >>> 0 || 1;
	return () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 2 ** 32);
}

type Step = { name: string; scanned?: string; assignment?: number; reason?: string };

/** One random custody step, as staff would take it from the pages. */
export async function randomStep(s: Store, targets: Target[], people: number[], r: () => number): Promise<Step> {
	const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
	const bookings = (await all<{ id: number }>(sql`SELECT id FROM bookings`, s)).map((b) => b.id);
	const labels = [...(await all<{ code: string }>(sql`SELECT code FROM items`, s)), ...(await all<{ code: string }>(sql`SELECT code FROM kits`, s))].map((c) => c.code);
	const roll = r();
	if (roll < 0.25 || bookings.length === 0) {
		const start = Math.floor(r() * 72) - 36;
		const lines = [{ target: pick(targets), qty: 1 + Math.floor(r() * 2) }];
		if (r() < 0.3) lines.push({ target: pick(targets), qty: 1 }); // sometimes the same target twice
		const pickupAt = new Date(Date.now() + start * H);
		const returnAt = new Date(Date.now() + (start + 1 + Math.floor(r() * 48)) * H);
		// A booking can't be made with its return time passed. To keep overdue bookings in the world, one made
		// that way is booked to end in an hour and then has its return moved back, as time passing would.
		const past = returnAt.getTime() <= Date.now();
		// Sometimes a checkout started empty, to be built by scanning.
		const byScan = r() < 0.15;
		const b = await createBooking({ borrowerId: pick(people), pickupAt, returnAt: past ? new Date(Date.now() + H) : returnAt, lines: byScan ? [] : lines, staffId: null, byScan }, s);
		if (past && b.ok) await run(sql`UPDATE bookings SET return_at = ${returnAt.toISOString()} WHERE id = ${b.id}`, s);
		return { name: 'book' };
	}
	if (roll < 0.35) {
		if (r() < 0.3) {
			// Move a live checkout's return time, earlier or later.
			await changeReturn(pick(bookings), new Date(Date.now() + (Math.floor(r() * 96) - 12) * H), null, new Date(), s);
			return { name: 'changeReturn' };
		}
		await setLine(pick(bookings), pick(targets), Math.floor(r() * 4), null, s);
		return { name: 'setLine' };
	}
	if (roll < 0.42) {
		// Empty checkouts left behind are dropped (as Today's load does), seen from a few hours ahead.
		if (r() < 0.2) {
			await dropEmptyCheckouts(new Date(Date.now() + 3 * H), s);
			return { name: 'dropEmpty' };
		}
		// A booking waiting for the rest of its gear closes: by a press, or by the minute job once it is due back.
		if (r() < 0.4) {
			const waiting = await all<{ id: number }>(sql`SELECT id FROM bookings b WHERE b.status = 'reserved' AND EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id)`, s);
			if (waiting.length && r() < 0.5) {
				await closeRest(pick(waiting).id, null, s);
				return { name: 'closeRest' };
			}
			await closeEmptyDue(new Date(), s);
			return { name: 'closeDue' };
		}
		await cancelBooking(pick(bookings), null, s);
		return { name: 'cancel' };
	}
	if (roll < 0.65) {
		if (r() < 0.3) {
			// Scan to build, adding the unit's line first when it isn't there or is full.
			await scanOutAdding(pick(bookings), pick(labels), null, new Date(), s);
			return { name: 'scanOutAdding' };
		}
		if (r() < 0.3) {
			// On a booking where something already came back, scan another label of that model or kit type.
			const back = await all<{ booking_id: number; code: string }>(
				sql`SELECT DISTINCT a.booking_id, coalesce(k2.code, i2.code) AS code FROM assignments a JOIN bookings b ON b.id = a.booking_id AND b.status IN ('out', 'reserved')
				    JOIN booking_lines l ON l.id = a.line_id
				    LEFT JOIN items i2 ON i2.model_id = l.model_id AND i2.kit_id IS NULL LEFT JOIN kits k2 ON k2.kit_model_id = l.kit_model_id
				    WHERE a.in_at IS NOT NULL AND coalesce(k2.code, i2.code) IS NOT NULL`,
				s
			);
			if (back.length) {
				const x = pick(back);
				await scanOut(x.booking_id, x.code, null, new Date(), s);
				return { name: 'scanOutAfterBack' };
			}
		}
		await scanOut(pick(bookings), pick(labels), null, new Date(), s);
		return { name: 'scanOut' };
	}
	if (roll < 0.68) {
		// Second thoughts: a label scanned back by mistake is out again, or a pickup moves.
		if (r() < 0.6) {
			const scanned = await all<{ id: number }>(sql`SELECT id FROM assignments WHERE in_how = 'scan'`, s);
			if (scanned.length) await notBack(pick(scanned).id, null, new Date(), s);
			return { name: 'notBack' };
		}
		await movePickup(pick(bookings), new Date(Date.now() + Math.floor(r() * 60) * H), null, new Date(), s);
		return { name: 'movePickup' };
	}
	if (roll < 0.82) {
		const code = pick(labels);
		await scanIn(code, null, r() < 0.3 ? { bookingId: pick(bookings) } : {}, s);
		return { name: 'scanIn', scanned: code };
	}
	if (roll < 0.9) {
		const open = (await all<{ id: number }>(sql`SELECT id FROM assignments WHERE in_at IS NULL`, s)).map((a) => a.id);
		const a = open.length ? pick(open) : 0;
		const reason = pick(['', '  ', 'label torn off']);
		await markBackByHand(a, reason, null, s);
		return { name: 'handBack', assignment: a, reason };
	}
	if (r() < 0.35) {
		// Gear leaves for good. Import a camcorder or a sound kit's recorder, undo an import, delete an
		// item, or take an item out of its kit, each through the page's own server function.
		const what = r();
		if (what < 0.3) {
			const kit = r() < 0.5;
			await applyImport([{ line: 2, name: kit ? 'Recorder' : 'Camcorder', category: kit ? 'Sound' : 'Cameras', serial: '', quantity: 1, kit: kit ? `Sound kit ${3 + Math.floor(r() * 2)}` : '' }], null, 0, s);
			return { name: 'import' };
		}
		if (what < 0.55) {
			const im = await all<{ id: number }>(sql`SELECT id FROM imports WHERE undone_at IS NULL`, s);
			if (im.length) await undoImport(pick(im).id, null, s);
			return { name: 'undoImport' };
		}
		if (what < 0.8) {
			await deleteRecord('item', pick(await all<{ id: number }>(sql`SELECT id FROM items`, s)).id, null, s);
			return { name: 'deleteItem' };
		}
		const inKit = await all<{ id: number; kit_id: number }>(sql`SELECT id, kit_id FROM items WHERE kit_id IS NOT NULL`, s);
		if (inKit.length) {
			const it = pick(inKit);
			await immediate(async () => {
				if (!await get(sql`SELECT 1 AS x FROM assignments WHERE kit_id = ${it.kit_id} AND in_at IS NULL`, s) && !await removalProblem([it.id], s)) await run(sql`UPDATE items SET kit_id = NULL WHERE id = ${it.id}`, s);
			}, s);
		}
		return { name: 'takeOutOfKit' };
	}
	// Staff change an item's or a kit's status, as the item and kit pages do.
	const to = pick(['in_service', 'maintenance', 'retired']);
	if (r() < 0.7) {
		const it = pick(await all<{ id: number }>(sql`SELECT id FROM items`, s));
		await immediate(async () => {
			if (!await outOfServiceProblem({ itemId: it.id }, to, s)) await run(sql`UPDATE items SET status = ${to} WHERE id = ${it.id}`, s);
		}, s);
	} else {
		const k = pick(await all<{ id: number }>(sql`SELECT id FROM kits`, s));
		await immediate(async () => {
			if (!await outOfServiceProblem({ kitId: k.id }, to, s)) await run(sql`UPDATE kits SET status = ${to} WHERE id = ${k.id}`, s);
		}, s);
	}
	return { name: 'setStatus' };
}

export const openSet = async (s: Store) => new Map((await all<{ id: number; item_id: number }>(sql`SELECT id, item_id FROM assignments WHERE in_at IS NULL`, s)).map((a) => [a.id, a.item_id]));

/** What must hold after a step: the ledger, and that only the step's own scan or hand check-in closed anything. The label
 *  of a kit that went out as one piece (a van with nothing in it) is that piece's own scan too: it can only mean it. */
export async function checkAfter(s: Store, before: Map<number, number>, step: Step): Promise<string[]> {
	const problems = await verifyLedger(s);
	const after = await openSet(s);
	const closed = [...before.keys()].filter((id) => !after.has(id));
	for (const id of closed) {
		const a = (await get<{ in_how: string; in_note: string; item_code: string; kit_code: string | null; of_kit: number }>(
			sql`SELECT a.in_how, a.in_note, i.code AS item_code, k.code AS kit_code,
			    (SELECT count(*) FROM assignments o WHERE o.kit_id = a.kit_id AND o.booking_id = a.booking_id) AS of_kit
			    FROM assignments a JOIN items i ON i.id = a.item_id LEFT JOIN kits k ON k.id = a.kit_id WHERE a.id = ${id}`, s))!;
		const own = a.item_code === step.scanned || (a.kit_code === step.scanned && Number(a.of_kit) === 1);
		if (step.name === 'scanIn' && a.in_how === 'scan' && own && closed.length === 1) continue;
		if (step.name === 'handBack' && a.in_how === 'by_hand' && id === step.assignment && a.in_note.trim().length >= 3 && closed.length === 1) continue;
		problems.push(`assignment ${id} closed by ${step.name} (${a.in_how}) without its own scan or a hand check-in with a reason`);
	}
	const stuck = await all<{ id: number }>(sql`SELECT b.id FROM bookings b WHERE b.status = 'out' AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL)`, s);
	for (const b of stuck) problems.push(`booking ${b.id} has everything back but is still out`);
	// Gear that went out is never on a cancelled booking.
	for (const b of await all<{ id: number }>(sql`SELECT b.id FROM bookings b WHERE b.status = 'cancelled' AND EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id)`, s)) problems.push(`booking ${b.id} is cancelled though gear went out on it`);
	return problems;
}

