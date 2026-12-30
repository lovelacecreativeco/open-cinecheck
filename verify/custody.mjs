// Custody model for verify/check.mjs: who has what.
// Every step's decision is the project's own pure function (src/lib/custody-rules.ts, src/lib/availability.ts),
// called with the facts server/custody.ts reads inside its BEGIN IMMEDIATE transaction; the model then makes the
// same writes custody.ts makes. pre is the spec, written independently (slot counting, not the sweep), so the
// checker's guard lines fail when the code accepts what the spec forbids or refuses what it allows.
//
//   node verify/check.mjs verify/custody.mjs [--only=inv:,guard:]
//
// The six properties (verify/ledger.tsv names them custody-1 … custody-6):
//   state          4 time slots (days 0-3, now advances by tick), model A with loose items a1 a2, kit model K with
//                  kit k1 holding item b1 (model B), bookings B1 [0,2) B2 [1,3), each none, reserved, out,
//                  returned or cancelled with lines {A, K}; open assignments {item, booking, kit} and lastIn (how the latest one closed).
//   transitions    book, setLine, cancel, scanOut, scanIn, handBack, setStatus, tick.
//   preconditions  custody-5: each step's spec pre agrees with the code on every allowed and refused case.
//   postconditions custody-3: an assignment closes only by scanIn of that item's own label or handBack with a
//                  reason; no other step closes one, and scanOut opens exactly the unit's items.
//   invariants     custody-1: for each model and kit model and each slot, booked qty over live bookings <= units in
//                  service, and a booking made or raised while gear was overdue and still out fits beside that gear,
//                  which holds with no end (no-booking-into-overdue). custody-2: at most one open assignment per item, and only in-service items are out.
//                  custody-4: a booking is out exactly when it has an open assignment.
//   liveness       custody-6: a booking that is out is eventually returned (strong fairness).
import { decideBookLine, decideCancel, decideHandBack, decideOutOfService, decideRemove, decideScanIn, decideScanOutBooking, decideScanOutUnit, decideSetLine, freeUnits, mergeLines, statusAfterBack, statusAfterOut } from '../src/lib/custody-rules.ts';

const SLOTS = 4;
const T = (slot) => new Date(2026, 0, 5 + slot, 12, 0, 0); // local noon on consecutive days
// L is a late booking for day 3 only: it can be made or cancelled (never changed or handed over), so the model sees
// a booking made for a window that starts after gear on B1 went overdue without growing much.
// CUSTODY_REMOVE=1 (or --remove, the same in every shell) turns on deleting items, undoing an import and emptying a kit; to stay exhaustive it
// leaves the late booking out (the overdue rule is checked by the default run).
const REMOVE = process.env.CUSTODY_REMOVE === '1' || process.argv.includes('--remove');
const WINDOWS = process.env.CUSTODY_BOOKINGS === '3' ? { B1: [0, 2], B2: [1, 3], B3: [2, 4], L: [3, 4] } : REMOVE ? { B1: [0, 2], B2: [1, 3] } : { B1: [0, 2], B2: [1, 3], L: [3, 4] };
const BOOKINGS = Object.keys(WINDOWS);
const FULL = BOOKINGS.filter((b) => b !== 'L');
const ITEMS = { a1: { m: 'A', kit: null }, a2: { m: 'A', kit: null }, b1: { m: 'B', kit: 'k1' } };
const KITS = { k1: { km: 'K' } };
const TARGETS = ['A', 'K'];
const LIVE = (st) => st === 'reserved' || st === 'out';
const num = (b) => BOOKINGS.indexOf(b) + 1;

// ---- reading the state the way custody.ts reads the database ----
const open = (s) => s.asg;
const openOn = (s, item) => open(s).find((a) => a.item === item)?.b ?? null;
// An item deleted (or taken off by undoing its import) is 'gone'; b1 taken out of its kit is 'loose' (model B is
// never booked, so a loose b1 plays no part). A kit with nothing in it is not counted.
const GONE = (st) => st === 'gone' || st === 'loose';
const pieces = (s, k) => Object.keys(ITEMS).filter((i) => ITEMS[i].kit === k && !GONE(s.st[i]));
const capacity = (s, t) =>
	t === 'A'
		? Object.entries(ITEMS).filter(([id, it]) => it.m === 'A' && it.kit === null && s.st[id] === 'in_service').length
		: Object.keys(KITS).filter((k) => KITS[k].km === t && s.st[k] === 'in_service' && pieces(s, k).length > 0).length;
const outOnLine = (s, b, t) => (t === 'A' ? open(s).filter((a) => a.b === b && a.kit === null && ITEMS[a.item].m === 'A').length : new Set(open(s).filter((a) => a.b === b && a.kit !== null).map((a) => a.kit)).size);
// A handover that is over (a loose item back, or a kit with every piece back) stops holding its line's stock.
// The model keeps each line in held units: bk[b][t] is qty - back, what the line still holds (server/custody.ts
// computes it as l.qty - BACK_ON_LINE). Its room for more handovers is held - out, and setLine's number is held too
// (the server's qty is held + back; the server refuses qty < out + back, which is held < out here).
const held = (s, b, t) => s.bk[b][t];
const handed = (s, b, t) => outOnLine(s, b, t);
const demands = (s, t) =>
	BOOKINGS.filter((b) => LIVE(s.bk[b].st) && held(s, b, t) > 0).map((b) => ({ qty: held(s, b, t), start: T(WINDOWS[b][0]), end: T(WINDOWS[b][1]), out: s.bk[b].st === 'out', bookingId: num(b) }));
const realFree = (s, t, from, to, exclude) => freeUnits(capacity(s, t), demands(s, t), { start: T(from), end: T(to) }, { now: T(s.now), excludeBookingId: exclude });

// ---- the spec, by counting slots ----
const holds = (s, b, slot) => {
	const [p, r] = WINDOWS[b];
	const end = s.bk[b].st === 'out' && r < s.now ? Infinity : r; // gear out and overdue holds stock until it is back, with no end
	return p <= slot && slot < end;
};
const specPeak = (s, t, from, to, except) => {
	let peak = 0;
	for (let slot = from; slot < to; slot++) {
		let n = 0;
		for (const b of BOOKINGS) if (b !== except && LIVE(s.bk[b].st) && holds(s, b, slot)) n += held(s, b, t);
		peak = Math.max(peak, n);
	}
	return peak;
};
const firstLive = (s, t) => Math.min(s.now, ...BOOKINGS.filter((b) => LIVE(s.bk[b].st) && s.bk[b][t] > 0).map((b) => WINDOWS[b][0]));

const refuse = (d) => {
	if (!d.ok) throw new Error(d.message ?? d.why);
};
const clone = (s) => JSON.parse(JSON.stringify(s));
const sortAsg = (asg) => asg.sort((x, y) => (x.item + x.b).localeCompare(y.item + y.b));

/** The assignment a has just closed: count its handover as over when it is a loose A item, or the last piece of its kit. */
function closeOne(next, a) {
	if (a.kit === null) {
		if (ITEMS[a.item].m === 'A') next.bk[a.b].A--;
	} else if (!open(next).some((x) => x.b === a.b && x.kit === a.kit)) next.bk[a.b][KITS[a.kit].km]--;
	close(next, a.b);
}
function close(next, b) {
	const still = open(next).filter((a) => a.b === b).length;
	// Still to go out before its return time (nothing is open, so it is all the lines hold): it is reserved again, and "went"
	// says that gear has gone out on it, so it is closed and never cancelled.
	const toGo = next.now < WINDOWS[b][1] ? next.bk[b].A + next.bk[b].K : 0;
	next.bk[b].st = statusAfterBack(next.bk[b].st, still, toGo);
	next.bk[b].went = next.bk[b].st === 'reserved';
	if (next.bk[b].st === 'returned') next.bk[b].A = next.bk[b].K = 0; // every handover is over, so the lines hold nothing
	// Once back, it no longer holds anything: forget it in the others' late lists (keeps the state space small).
	if (next.bk[b].st !== 'out') for (const o of BOOKINGS) next.bk[o].late = next.bk[o].late.filter((x) => x !== b);
}
/** closeRest and closeEmptyDue in server/custody.ts: a booking waiting for the rest of its gear is over. */
function closeWaiting(next, b) {
	Object.assign(next.bk[b], { st: 'returned', A: 0, K: 0, went: false });
	for (const o of BOOKINGS) next.bk[o].late = next.bk[o].late.filter((x) => x !== b);
}
const overdueNow = (s, b) => BOOKINGS.filter((o) => o !== b && s.bk[o].st === 'out' && WINDOWS[o][1] < s.now);

// ---- postconditions shared by every step ----
const key = (a) => `${a.item}@${a.b}@${a.kit}`;
const openKeys = (s) => open(s).map(key).sort();
/** No step but scanIn and handBack closes an assignment or changes one already closed. */
function noSilentReturn(before, after) {
	const was = new Set(openKeys(before));
	if (after.lastIn !== before.lastIn) return 'a step other than a scan in or a hand check-in recorded a return';
	for (const k of was) if (!openKeys(after).includes(k)) return 'an item came back without a scan or a hand check-in: ' + k;
	return true;
}
const and = (...checks) => {
	for (const c of checks) if (c !== true) return c;
	return true;
};

const model = {
	name: `custody: models A (2 loose items) and kit K (1 kit, 1 item), ${FULL.length} bookings${REMOVE ? ", deleting items, undoing an import and emptying the kit" : " and a late one"}, 4 day slots`,
	assumptions: [
		'one transaction at a time: custody.ts runs each step under BEGIN IMMEDIATE (concurrency is checked separately in verify/db-invariants.test.ts)',
		'time is whole days at noon; bookings have fixed windows B1 [0,2) and B2 [1,3), so B1 can be overdue while B2 is live; L [3,4) is only made or cancelled, so a booking can start after gear went overdue',
		'no plugins: their availability limits can only lower what is free, their checkout hooks can only refuse',
		'quantities tried 0 to 3; reasons tried empty, blank and real',
		'every step that stays possible is eventually taken (strong fairness) for liveness'
	],
	init: () => ({
		now: 0,
		st: { a1: 'in_service', a2: 'in_service', b1: 'in_service', k1: 'in_service' },
		bk: Object.fromEntries(BOOKINGS.map((b) => [b, { st: 'none', A: 0, K: 0, late: [], went: false }])), // late: bookings out past their return when it was booked or last raised
		asg: [], // open assignments only; closing one removes it and records how in lastIn
		lastIn: null // how the latest assignment was closed: 'scan' or 'hand' (the model keeps only the latest, to stay small)
	}),
	terminal: (s) => s.now === SLOTS - 1,
	actions: [
		{
			name: 'book',
			params: () => [...FULL.flatMap((b) => [[b, 1, 0], [b, 2, 0], [b, 3, 0], [b, 0, 1], [b, 0, 2], [b, 1, 1], [b, 0, 0]]), ...(BOOKINGS.includes('L') ? [['L', 1, 0], ['L', 0, 1]] : [])],
			pre: (s, [b, qa, qk]) => {
				if (s.bk[b].st !== 'none' || qa + qk === 0) return false;
				const [p, r] = WINDOWS[b];
				return (qa === 0 || specPeak(s, 'A', p, r) + qa <= capacity(s, 'A')) && (qk === 0 || specPeak(s, 'K', p, r) + qk <= capacity(s, 'K'));
			},
			apply: (s, [b, qa, qk]) => {
				if (s.bk[b].st !== 'none') throw new Error('that booking exists');
				const lines = mergeLines([{ key: 'A', qty: qa }, { key: 'K', qty: qk }]);
				if (lines.length === 0) throw new Error('Choose at least one thing to book.');
				const [p, r] = WINDOWS[b];
				for (const l of lines) refuse(decideBookLine(realFree(s, l.key, p, r), l.qty));
				const next = clone(s);
				next.bk[b] = { st: 'reserved', A: 0, K: 0, late: overdueNow(s, b), went: false };
				for (const l of lines) next.bk[b][l.key] = l.qty;
				return next;
			},
			post: (before, after, [b]) => and(noSilentReturn(before, after), after.bk[b].st === 'reserved' || 'a new booking is reserved', BOOKINGS.every((o) => o === b || JSON.stringify(before.bk[o]) === JSON.stringify(after.bk[o])) || 'booking one changed another')
		},
		{
			name: 'setLine',
			params: () => FULL.flatMap((b) => TARGETS.flatMap((t) => [0, 1, 2, 3].map((q) => [b, t, q]))),
			pre: (s, [b, t, q]) => {
				const bk = s.bk[b];
				if (!LIVE(bk.st) || q === bk[t]) return LIVE(bk.st) && q === bk[t];
				if (q < handed(s, b, t)) return false; // never below what has gone out on it
				const [p, r] = WINDOWS[b];
				if (q > bk[t] && r <= s.now) return false; // past its return time nothing can be added
				return q < bk[t] || specPeak(s, t, p, r, b) + q <= capacity(s, t);
			},
			apply: (s, [b, t, q]) => {
				if (s.bk[b].st === 'none') throw new Error('That booking doesn’t exist.');
				const [p, r] = WINDOWS[b];
				// setLine in server/custody.ts decides on what the line still holds (qty - back): that is q here.
				refuse(decideSetLine({ status: s.bk[b].st, lineQty: s.bk[b][t], outNow: outOnLine(s, b, t), qty: q, free: () => realFree(s, t, p, r, num(b)), returnAt: T(r), now: T(s.now) }));
				const next = clone(s);
				if (q > s.bk[b][t]) next.bk[b].late = overdueNow(s, b); // raising a line is booking more at this moment
				next.bk[b][t] = q;
				if (next.bk[b].went && next.bk[b].A + next.bk[b].K === 0) closeWaiting(next, b); // the rest was taken off it
				return next;
			},
			post: (before, after, [b, t]) => and(noSilentReturn(before, after), after.bk[b][t] >= handed(after, b, t) || 'a line went below what has gone out on it')
		},
		{
			name: 'cancel',
			params: () => BOOKINGS,
			pre: (s, b) => s.bk[b].st === 'reserved' && !s.bk[b].went,
			apply: (s, b) => {
				if (s.bk[b].st === 'none') throw new Error('That booking doesn’t exist.');
				refuse(decideCancel(s.bk[b].st, s.bk[b].went));
				const next = clone(s);
				next.bk[b].st = 'cancelled';
				return next;
			},
			post: (before, after, b) => and(noSilentReturn(before, after), openKeys(after).every((k) => !k.includes('@' + b + '@')) || 'a cancelled booking has gear out')
		},
		{
			name: 'closeRest',
			params: () => FULL,
			pre: (s, b) => s.bk[b].st === 'reserved' && s.bk[b].went,
			apply: (s, b) => {
				if (s.bk[b].st !== 'reserved' || !s.bk[b].went) throw new Error('This booking isn’t waiting for the rest of its gear.');
				const next = clone(s);
				closeWaiting(next, b);
				return next;
			},
			post: (before, after, b) => and(noSilentReturn(before, after), after.bk[b].st === 'returned' || 'a closed booking is returned', openKeys(after).every((k) => !k.includes('@' + b + '@')) || 'a closed booking has gear out')
		},
		{
			name: 'scanOut',
			params: () => FULL.flatMap((b) => ['a1', 'a2', 'b1', 'k1'].map((u) => [b, u])),
			pre: (s, [b, u]) => {
				const bk = s.bk[b];
				const [p, r] = WINDOWS[b];
				if (!LIVE(bk.st) || !(p <= s.now && s.now < r)) return false;
				if (u in ITEMS) {
					if (GONE(s.st[u])) return false;
					if (ITEMS[u].kit || s.st[u] !== 'in_service' || openOn(s, u)) return false;
					return handed(s, b, 'A') < bk.A;
				}
				const ps = pieces(s, u);
				if (s.st[u] !== 'in_service' || ps.length === 0 || ps.some((i) => s.st[i] !== 'in_service' || openOn(s, i))) return false;
				return handed(s, b, KITS[u].km) < bk[KITS[u].km];
			},
			apply: (s, [b, u]) => {
				const bk = s.bk[b];
				if (bk.st === 'none') throw new Error('That booking doesn’t exist.');
				const [p, r] = WINDOWS[b];
				refuse(decideScanOutBooking({ status: bk.st, pickupAt: T(p), returnAt: T(r), now: T(s.now) }));
				const next = clone(s);
				if (u in ITEMS) {
					if (GONE(s.st[u])) throw new Error(`No item or kit has the code ${u}.`);
					const t = ITEMS[u].m === 'A' ? 'A' : 'B';
					const line = t === 'A' && bk.A > 0 ? { qty: bk.A } : null;
					const where = ITEMS[u].kit || s.st[u] !== 'in_service' ? null : openOn(s, u);
					refuse(decideScanOutUnit({ bookingId: num(b), kind: 'item', inKit: !!ITEMS[u].kit, inService: s.st[u] === 'in_service', openOn: where ? num(where) : null, line, outOnLine: line ? handed(s, b, 'A') : 0 }));
					next.asg.push({ item: u, b, kit: null });
				} else {
					const t = KITS[u].km;
					const ps = pieces(s, u);
					const line = bk[t] > 0 ? { qty: bk[t] } : null;
					refuse(
						decideScanOutUnit({
							bookingId: num(b),
							kind: 'kit',
							inService: s.st[u] === 'in_service',
							openOn: null,
							pieces: ps.map((i) => ({ inService: s.st[i] === 'in_service', openOn: openOn(s, i) ? num(openOn(s, i)) : null })),
							line,
							outOnLine: line ? handed(s, b, t) : 0
						})
					);
					for (const i of ps) next.asg.push({ item: i, b, kit: u });
				}
				next.bk[b].st = statusAfterOut(bk.st);
				next.bk[b].went = false; // out says it
				sortAsg(next.asg);
				return next;
			},
			post: (before, after, [b, u]) => {
				const added = openKeys(after).filter((k) => !openKeys(before).includes(k));
				const want = u in ITEMS ? [`${u}@${b}@null`] : pieces(before, u).map((i) => `${i}@${b}@${u}`).sort();
				return and(noSilentReturn(before, after), JSON.stringify(added.sort()) === JSON.stringify(want) || 'scanOut opened ' + added.join(' ') + ', not ' + want.join(' '), after.bk[b].st === 'out' || 'a booking with gear handed over is out');
			}
		},
		{
			name: 'scanIn',
			params: () => ['a1', 'a2', 'b1', 'k1'].flatMap((u) => [[u, null], ...FULL.map((b) => [u, b])]),
			pre: (s, [u, only]) => u in ITEMS && openOn(s, u) !== null && (only === null || openOn(s, u) === only),
			apply: (s, [u, only]) => {
				const where = u in ITEMS ? openOn(s, u) : null;
				refuse(decideScanIn({ kind: u in ITEMS ? 'item' : 'kit', openOn: where ? num(where) : null, onlyBooking: only ? num(only) : undefined }));
				const next = clone(s);
				const a = next.asg.find((x) => x.item === u);
				next.asg = next.asg.filter((x) => x !== a);
				next.lastIn = 'scan';
				closeOne(next, a);
				sortAsg(next.asg);
				return next;
			},
			post: (before, after, [u]) => {
				const b = openOn(before, u);
				const gone = openKeys(before).filter((k) => !openKeys(after).includes(k));
				return and(
					gone.length === 1 && gone[0].startsWith(u + '@') || 'scanning ' + u + ' closed ' + gone.join(' '),
					after.lastIn === 'scan' || 'the return is not recorded as a scan',
					(after.bk[b].st !== 'out') === (open(after).filter((a) => a.b === b).length === 0) || 'its status does not match "nothing left out"',
					(after.bk[b].st === 'reserved') === (after.bk[b].st !== 'out' && after.now < WINDOWS[b][1] && after.bk[b].A + after.bk[b].K > 0) || 'waiting for the rest does not match "booked pieces still to go out before it is due back"'
				);
			}
		},
		{
			name: 'handBack',
			params: () => ['a1', 'a2', 'b1'].flatMap((u) => ['', '  ', 'label torn off'].map((r) => [u, r])),
			pre: (s, [u, reason]) => openOn(s, u) !== null && reason.trim().length >= 3,
			apply: (s, [u, reason]) => {
				refuse(decideHandBack({ reason, open: openOn(s, u) !== null }));
				const next = clone(s);
				const a = next.asg.find((x) => x.item === u);
				next.asg = next.asg.filter((x) => x !== a);
				next.lastIn = 'hand';
				closeOne(next, a);
				sortAsg(next.asg);
				return next;
			},
			post: (before, after, [u]) => {
				const gone = openKeys(before).filter((k) => !openKeys(after).includes(k));
				return and(gone.length === 1 && gone[0].startsWith(u + '@') || 'a hand check-in of ' + u + ' closed ' + gone.join(' '), after.lastIn === 'hand' || 'not recorded as by hand');
			}
		},
		{
			name: 'setStatus',
			params: () => ['a1', 'a2', 'b1', 'k1'].flatMap((u) => [[u, 'in_service'], [u, 'maintenance']]),
			pre: (s, [u, to]) => {
				if (GONE(s.st[u])) return false;
				if (to === 'in_service' || s.st[u] === to) return true;
				const isItem = u in ITEMS;
				const out = isItem ? openOn(s, u) !== null : open(s).some((a) => a.kit === u);
				if (out) return false;
				const countsNow = s.st[u] === 'in_service' && (!isItem || ITEMS[u].kit === null);
				if (!countsNow) return true;
				const t = isItem ? ITEMS[u].m : KITS[u].km;
				return specPeak(s, t, firstLive(s, t), SLOTS + 1) <= capacity(s, t) - 1;
			},
			apply: (s, [u, to]) => {
				if (GONE(s.st[u])) throw new Error('That item doesn’t exist.');
				const isItem = u in ITEMS;
				const next = clone(s);
				if (to !== 'in_service' && s.st[u] !== to) {
					const out = isItem ? openOn(s, u) !== null : open(s).some((a) => a.kit === u);
					const countsNow = s.st[u] === 'in_service' && (!isItem || ITEMS[u].kit === null);
					const t = isItem ? ITEMS[u].m : KITS[u].km;
					const free = countsNow ? realFree(s, t, firstLive(s, t), SLOTS + 1) : Number.MAX_SAFE_INTEGER;
					refuse(decideOutOfService({ out, retiring: false, free, countsNow }));
				}
				next.st[u] = to;
				return next;
			},
			post: (before, after) => noSilentReturn(before, after)
		},
		{
			// Delete an item, undo an import (its items a2 and b1 go together), or take b1, the only thing
			// in kit k1, out of the kit. The code refuses anything out, and anything bookings ahead need.
			name: 'remove',
			optional: !REMOVE, // only the CUSTODY_REMOVE=1 run takes it
			params: () => (REMOVE ? [['delete', ['a2']], ['delete', ['b1']], ['undo', ['a2', 'b1']], ['takeOut', ['b1']]] : []),
			pre: (s, [, units]) => {
				if (units.some((u) => GONE(s.st[u]) || openOn(s, u))) return false;
				const after = clone(s);
				for (const u of units) after.st[u] = 'gone';
				return TARGETS.every((t) => capacity(after, t) >= capacity(s, t) || specPeak(s, t, firstLive(s, t), SLOTS + 1) <= capacity(after, t));
			},
			apply: (s, [how, units]) => {
				if (units.some((u) => GONE(s.st[u]))) throw new Error('That item doesn’t exist.');
				// removalProblem in server/custody.ts: refuse anything out, then count what each target loses.
				for (const u of units) refuse(decideRemove({ out: openOn(s, u) !== null, free: 1, lost: 0 }));
				const lost = { A: 0, K: 0 };
				const kits = new Set();
				for (const u of units) {
					if (ITEMS[u].kit) kits.add(ITEMS[u].kit);
					else if (s.st[u] === 'in_service' && ITEMS[u].m === 'A') lost.A++;
				}
				for (const k of kits) if (s.st[k] === 'in_service' && pieces(s, k).filter((i) => !units.includes(i)).length === 0) lost[KITS[k].km]++;
				for (const t of TARGETS) refuse(decideRemove({ out: false, free: realFree(s, t, firstLive(s, t), SLOTS + 1), lost: lost[t] }));
				const next = clone(s);
				for (const u of units) next.st[u] = how === 'takeOut' ? 'loose' : 'gone';
				return next;
			},
			post: (before, after) => noSilentReturn(before, after)
		},
		{
			name: 'tick',
			pre: (s) => s.now < SLOTS - 1,
			apply: (s) => {
				if (s.now >= SLOTS - 1) throw new Error('time is up');
				const next = { ...clone(s), now: s.now + 1 };
				for (const b of FULL) if (next.bk[b].went && WINDOWS[b][1] <= next.now) closeWaiting(next, b); // the minute job
				return next;
			},
			post: (before, after) => noSilentReturn(before, after)
		}
	],
	invariants: [
		{
			name: 'no-overbooking',
			holds: (s) => {
				for (const t of TARGETS)
					for (let slot = 0; slot < SLOTS; slot++) {
						const booked = BOOKINGS.filter((b) => LIVE(s.bk[b].st) && WINDOWS[b][0] <= slot && slot < WINDOWS[b][1]).reduce((n, b) => n + held(s, b, t), 0);
						if (booked > capacity(s, t)) return `${t} is booked ${booked} on day ${slot} with ${capacity(s, t)} in service`;
					}
				return true;
			}
		},
		{
			name: 'one-open-assignment',
			holds: (s) => {
				const items = open(s).map((a) => a.item);
				if (new Set(items).size !== items.length) return 'an item is out twice: ' + items.join(' ');
				for (const a of open(s)) {
					if (s.st[a.item] !== 'in_service') return a.item + ' is out and not in service';
					if (ITEMS[a.item].kit !== a.kit) return a.item + ' went out without its kit, or with the wrong one';
				}
				for (const b of BOOKINGS) for (const t of TARGETS) if (handed(s, b, t) > s.bk[b][t]) return `${b} has handed over more ${t} than it booked`;
				return true;
			}
		},
		{
			// Gear out past its return time holds its stock with no end; a booking made (or raised) after that
			// moment, still waiting to go out, must fit beside it. Lateness after a booking was made can't be prevented.
			name: 'no-booking-into-overdue',
			holds: (s) => {
				for (const b of BOOKINGS) {
					if (s.bk[b].st !== 'reserved') continue;
					const late = s.bk[b].late.filter((o) => s.bk[o].st === 'out');
					if (!late.length) continue;
					for (const t of TARGETS) {
						if (!s.bk[b][t]) continue;
						for (let slot = WINDOWS[b][0]; slot < WINDOWS[b][1]; slot++) {
							let n = 0;
							for (const o of BOOKINGS) {
								if (!LIVE(s.bk[o].st)) continue;
								if (late.includes(o) ? WINDOWS[o][0] <= slot : WINDOWS[o][0] <= slot && slot < WINDOWS[o][1]) n += held(s, o, t);
							}
							if (n > capacity(s, t)) return `${b} was booked onto ${t} held by overdue ${late.join(', ')}: ${n} on day ${slot} with ${capacity(s, t)} in service`;
						}
					}
				}
				return true;
			}
		},
		{ name: 'back-only-by-scan-or-hand', holds: (s) => s.lastIn === null || s.lastIn === 'scan' || s.lastIn === 'hand' || 'an assignment closed some other way' },
		{
			name: 'status-matches-custody',
			holds: (s) => {
				for (const b of BOOKINGS) {
					const n = open(s).filter((a) => a.b === b).length;
					if (n > 0 && s.bk[b].st !== 'out') return `${b} has gear out but is ${s.bk[b].st}`;
					if (n === 0 && s.bk[b].st === 'out') return `${b} is out with nothing out`;
				}
				return true;
			}
		}
	],
	liveness: FULL.map((b) => ({ name: `out-booking-returns-${b}`, from: (s) => s.bk[b].st === 'out', to: (s) => s.bk[b].st === 'returned' }))
};

export default model;
