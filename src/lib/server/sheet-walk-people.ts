// The walks for borrowers and bookings. A part of sheet-walk.ts.
import { sql } from 'kysely';
import { all, get, nowIso, run, type Store } from './db.ts';
import { availableFor, bookingTimesProblem, type Target } from './custody.ts';
import type { StockDemand } from '../stock.ts';
import { fromWall } from '../format.ts';
import { CLEAR, readWhen, type SheetRow } from '../sheets.ts';
import { low, key, rowExtras, type Walk } from './sheet-rows.ts';
import { want, say, added, setCol, idsOf, firstOnly } from './sheet-walk-gear.ts';

function whenAt(v: string, tz: string): Date | null {
	const w = readWhen(v);
	if (!w) return null;
	return 'at' in w ? w.at : fromWall(w.y, w.mo, w.d, w.h, w.mi, tz);
}
const sameMinute = (a: string | Date, b: string | Date) => Math.floor(new Date(a).getTime() / 60_000) === Math.floor(new Date(b).getTime() / 60_000);

/**
 * Reads the Borrowers sheet.
 * @param w The walk: who, when, and what it has found so far.
 * @param rows The sheet’s rows, as read.
 */
export async function walkBorrowers(w: Walk, rows: SheetRow[]) {
	const once = firstOnly(w);
	type Had = { id: number; name: string; email: string; phone: string; group_name: string; notes: string };
	for (const r of rows) {
		const c = r.cells;
		let had: Had | undefined;
		if (c.id) {
			if (!/^\d+$/.test(c.id)) {
				say(w, r.line, `The id “${c.id}” isn’t a number. Leave it empty to add someone.`);
				continue;
			}
			if (!once('i' + c.id, r.line, `Id ${c.id}`)) continue;
			had = await get<Had>(sql`SELECT id, name, email, phone, group_name, notes FROM borrowers WHERE id = ${Number(c.id)}`, w.s);
			// An id is this program's number: a sheet from another program can carry the same number for someone else.
			// A row whose name differs, with no matching email to prove it is the same person, is someone else, never a
			// rename (with no email on either side too). A rename keeps the email, or is made on the page.
			const email = c.email && c.email !== CLEAR ? c.email : '';
			if (had && c.name && low(c.name) !== low(had.name) && (!email || low(email) !== low(had.email))) {
				say(
					w, r.line,
					`Id ${c.id} here is ${had.name}${had.email ? ` (${had.email})` : ''}, not ${c.name}${email ? ` (${email})` : ''}. To add ${c.name}, empty the id column; to rename ${had.name}, ${had.email ? 'keep their email on the row' : 'change the name on their page'}.`
				);
				continue;
			}
		}
		if (had) {
			// Found by id.
		} else if (c.email && c.email !== CLEAR) {
			if (!once('e' + key(c.email), r.line, c.email)) continue;
			const byEmail = await all<Had>(sql`SELECT id, name, email, phone, group_name, notes FROM borrowers WHERE lower(email) = lower(${(c.email).trim()}) ORDER BY id`, w.s);
			if (byEmail.length > 1) {
				say(w, r.line, `${byEmail.length} borrowers have the email ${c.email}. Give this row the id of the one you mean (export the Borrowers sheet to see ids).`);
				continue;
			}
			had = byEmail[0];
		} else if (c.name) {
			// Two people of one name and no email are told apart by their group.
			const grp = c.group && c.group !== CLEAR ? c.group : '';
			if (!once('n' + key(c.name) + '\u0000' + key(grp), r.line, `${c.name}${grp ? ` (${grp})` : ''}`, 'If they are two people, give each an email, or a group that tells them apart.')) continue;
			const byName = await all<Had>(sql`SELECT id, name, email, phone, group_name, notes FROM borrowers WHERE lower(name) = lower(${(c.name).trim()}) AND email = '' ORDER BY id`, w.s);
			const fits = byName.length > 1 && grp ? byName.filter((b) => key(b.group_name) === key(grp)) : byName;
			if (fits.length === 1) had = fits[0];
		}
		// Only a row that sets or changes an email can clash with someone else's: two people may share one already.
		if (c.email && c.email !== CLEAR && (!had || low(c.email) !== low(had.email))) {
			const other = await get<{ name: string }>(sql`SELECT name FROM borrowers WHERE lower(email) = lower(${(c.email).trim()}) AND id <> ${had?.id ?? -1}`, w.s);
			if (other && had) {
				say(w, r.line, `${c.email} is ${other.name}’s email already.`);
				continue;
			}
		}
		if (!had) {
			if (!c.name) {
				say(w, r.line, 'A new borrower needs a name.');
				continue;
			}
			const bid = (
				await run(
					sql`INSERT INTO borrowers (name, email, phone, group_name, notes, created_at, import_id)
					    VALUES (${c.name}, ${want(c.email, '')}, ${want(c.phone, '')}, ${want(c.group, '')}, ${want(c.notes, '')}, ${nowIso()}, ${w.imp})`,
					w.s
				)
			).lastInsertRowid;
			await added(w, 'borrowers', bid);
			await rowExtras(w, r, bid);
			w.rows.push({ line: r.line, action: 'add', what: `${c.name}${c.email && c.email !== CLEAR ? ` (${c.email})` : ''}` });
			continue;
		}
		const changes: string[] = [];
		for (const [col, key, word] of [['name', 'name', 'name'], ['email', 'email', 'email'], ['phone', 'phone', 'phone'], ['group_name', 'group', 'group'], ['notes', 'notes', 'notes']] as const) {
			const from = had[col];
			const to = col === 'name' ? (c.name || from) : want(c[key], from);
			if (to !== from) {
				await setCol(w, 'borrowers', had.id, col, from, to);
				changes.push(col === 'notes' ? 'notes' : `${word} ${from || '(none)'} → ${to || '(none)'}`);
			}
		}
		changes.push(...(await rowExtras(w, r, had.id)));
		w.rows.push(changes.length ? { line: r.line, action: 'change', what: had.name, changes } : { line: r.line, action: 'same', what: had.name });
	}
}

/** The person a cell means, by id, email or name. When several fit it says so and never picks one. */
async function borrowerFor(v: string, s?: Store): Promise<{ id: number } | string> {
	const t = v.trim();
	const num = /^#(\d+)(?:\s+(.+))?$/.exec(t);
	if (num) {
		const b = await get<{ id: number; name: string }>(sql`SELECT id, name FROM borrowers WHERE id = ${Number(num[1])}`, s);
		if (!b) return `No borrower here has the id ${num[1]}.`;
		// "#7 Cy Dunn": the number is believed only when the name beside it is theirs here.
		if (num[2] && b.name.trim().toLowerCase() !== num[2].trim().toLowerCase()) return `Borrower #${num[1]} here is ${b.name}, not ${num[2].trim()}. Give the row their email or their name instead.`;
		return { id: b.id };
	}
	if (t.includes('@')) {
		const bs = await all<{ id: number }>(sql`SELECT id FROM borrowers WHERE lower(email) = lower(${(t).trim()})`, s);
		if (bs.length === 1) return bs[0];
		return bs.length ? `${bs.length} borrowers have the email ${t}; use # and the id of the one you mean.` : `No borrower here has the email ${t}. Import them on the Borrowers sheet first.`;
	}
	const bs = await all<{ id: number }>(sql`SELECT id FROM borrowers WHERE lower(name) = lower(${(t).trim()})`, s);
	if (bs.length === 1) return bs[0];
	return bs.length ? `${bs.length} borrowers are called ${t}; use their email instead.` : `No borrower here is called ${t}. Import them on the Borrowers sheet first.`;
}

/**
 * Reads the Bookings sheet. Rows with the same booking value are one booking.
 * @param w The walk: who, when, and what it has found so far.
 * @param rows The sheet’s rows, as read.
 */
export async function walkBookings(w: Walk, rows: SheetRow[]) {
	const groups = new Map<string, SheetRow[]>();
	for (const r of rows) {
		const ref = (r.cells.booking ?? '').trim();
		if (!ref) {
			say(w, r.line, 'No booking value. Rows of one booking share it (the export writes its number; for a new one any word, like new-1).');
			continue;
		}
		groups.set(ref, [...(groups.get(ref) ?? []), r]);
	}
	for (const [ref, rs] of groups) {
		const first = rs[0].line;
		const fields: Record<string, { v: string; line: number }> = {};
		let bad = false;
		for (const r of rs) {
			const clash: string[] = [];
			let other = 0;
			for (const f of ['borrower', 'pickup', 'return', 'status', 'note'] as const) {
				const v = r.cells[f] ?? '';
				if (!v) continue;
				const had = fields[f];
				if (had && had.v !== v && f !== 'note') {
					clash.push(`${f} “${v}” (row ${had.line} says “${had.v}”)`);
					other = had.line;
				} else if (!had) fields[f] = { v, line: r.line };
			}
			if (clash.length) {
				say(w, r.line, `This row of booking ${ref} differs from row ${other}: ${clash.join(', ')}. Rows of one booking share its borrower, times and status.`);
				bad = true;
			}
		}
		if (bad) continue;
		const lines = new Map<string, { target: Target; name: string; qty: number }>();
		for (const r of rs) {
			const m = r.cells.model ?? '';
			const km = r.cells.kit_model ?? '';
			if (m && km) {
				say(w, r.line, 'Fill model or kit model on a row, not both.');
				bad = true;
				continue;
			}
			if (!m && !km) continue;
			const found = m
				? await get<{ id: number; name: string }>(sql`SELECT id, name FROM models WHERE id = ${(await idsOf(w, 'models')).get(m.trim().toLowerCase()) ?? 0}`, w.s)
				: await get<{ id: number; name: string }>(sql`SELECT id, name FROM kit_models WHERE id = ${(await idsOf(w, 'kit_models')).get(km.trim().toLowerCase()) ?? 0}`, w.s);
			if (!found) {
				say(w, r.line, m ? `No model here is called ${m}. Import it on the Models sheet first.` : `No kit model here is called ${km}. Import it on the Kit models sheet first.`);
				bad = true;
				continue;
			}
			// The option (opencinecheck.com/docs/catalog/counted-stock): by name, or empty or "any" for whichever is free.
			const ov = (r.cells.option ?? '').trim();
			let opt: { id: number; name: string } | undefined;
			if (ov && low(ov) !== 'any') {
				opt = m ? await get<{ id: number; name: string }>(sql`SELECT id, name FROM model_options WHERE model_id = ${found.id} AND lower(name) = lower(${ov})`, w.s) : undefined;
				if (!opt) {
					say(w, r.line, m ? `${found.name} has no option called ${ov}. Write one of its options, or any.` : 'An option is for a model, not a kit model.');
					bad = true;
					continue;
				}
			}
			const key = (m ? 'm' : 'k') + found.id + (opt ? 'o' + opt.id : '');
			const qty = Number(r.cells.qty || 1);
			const was = lines.get(key);
			lines.set(key, { target: m ? { modelId: found.id, optionId: opt?.id ?? null } : { kitModelId: found.id }, name: opt ? `${found.name} (${opt.name})` : found.name, qty: (was?.qty ?? 0) + qty });
		}
		if (bad) continue;
		const need = ['borrower', 'pickup', 'return'].filter((f) => !fields[f]);
		if (need.length) {
			say(w, first, `Booking ${ref} has no ${need.join(' or ')}.`);
			continue;
		}
		const who = await borrowerFor(fields.borrower.v, w.s);
		if (typeof who === 'string') {
			say(w, fields.borrower.line, who);
			continue;
		}
		const pickup = whenAt(fields.pickup.v, w.tz)!;
		const ret = whenAt(fields.return.v, w.tz)!;
		const status = fields.status?.v || 'reserved';
		const note = fields.note?.v ?? '';
		// A number the export wrote matches the booking here; any other value is a new one.
		const had = /^\d+$/.test(ref)
			? await get<{ id: number; borrower_id: number; pickup_at: string; return_at: string; status: string; note: string }>(
				sql`SELECT id, borrower_id, pickup_at, return_at, status, note FROM bookings WHERE id = ${Number(ref)}`, w.s
			)
			: undefined;
		if (had) {
			const hasLines = await all<{ model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number }>(
				sql`SELECT model_id, kit_model_id, option_id, qty FROM booking_lines WHERE booking_id = ${had.id}`, w.s
			);
			const sig = (ls: Array<{ k: string; qty: number }>) => ls.map((l) => `${l.k}:${l.qty}`).sort().join(',');
			const diff: string[] = [];
			if (had.borrower_id !== who.id) diff.push('borrower');
			if (!sameMinute(had.pickup_at, pickup)) diff.push('pickup');
			if (!sameMinute(had.return_at, ret)) diff.push('return');
			if (had.status !== status) diff.push('status');
			if (fields.note && had.note !== note) diff.push('note');
			if (sig(
				hasLines.map((l) => ({ k: (l.model_id !== null ? 'm' + l.model_id : 'k' + l.kit_model_id) + (l.option_id !== null ? 'o' + l.option_id : ''), qty: l.qty }))
			) !== sig([...lines.entries()].map(([k, l]) => ({ k, qty: l.qty })))) diff.push('lines');
			if (diff.length) say(
				w, first,
				`Booking ${ref} is here already and this sheet differs (${diff.join(', ')}). A sheet doesn’t change bookings: change it on its page, or give these rows a new booking value to add a new one.`
			);
			else w.rows.push({ line: first, action: 'same', what: `booking ${ref}` });
			continue;
		}
		// The same file brought in twice would add its history twice: a new booking with the same
		// borrower, times and gear as one here already is left out and named.
		{
			const near = (d: Date) => [new Date(d.getTime() - 30_000).toISOString(), new Date(d.getTime() + 30_000).toISOString()];
			const [p0, p1] = near(pickup);
			const [r0, r1] = near(ret);
			const want = [...lines.entries()].map(([k, l]) => `${k}:${l.qty}`).sort().join(',');
			const twins = await all<{ id: number; model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number }>(
				sql`SELECT b.id, l.model_id, l.kit_model_id, l.option_id, l.qty FROM bookings b JOIN booking_lines l ON l.booking_id = b.id
				    WHERE b.borrower_id = ${who.id} AND b.pickup_at >= ${p0} AND b.pickup_at <= ${p1} AND b.return_at >= ${r0} AND b.return_at <= ${r1} ORDER BY b.id`,
				w.s
			);
			const sigs = new Map<number, string[]>();
			for (const t of twins) sigs.set(t.id, [...(sigs.get(t.id) ?? []), `${t.model_id !== null ? 'm' + t.model_id : 'k' + t.kit_model_id}${t.option_id !== null ? 'o' + t.option_id : ''}:${t.qty}`]);
			const twin = [...sigs].find(([, ks]) => ks.sort().join(',') === want)?.[0];
			if (twin) {
				say(
					w, first,
					`Booking ${ref} looks like booking ${twin} here already: the same gear, borrower and times. It was left out, so history isn’t counted twice. If it really is another booking, change its times on its row.`
				);
				continue;
			}
		}
		if (status === 'out') {
			say(w, fields.status!.line, `Booking ${ref} can’t come in as out: gear goes out by scanning. Import it as reserved, then scan it out.`);
			continue;
		}
		if (!(ret > pickup)) {
			say(w, fields.return.line, `Booking ${ref}: the return must be after the pickup.`);
			continue;
		}
		if (!lines.size) {
			say(w, first, `Booking ${ref} asks for nothing. Give at least one of its rows a model or kit model.`);
			continue;
		}
		if (status === 'reserved') {
			const when = bookingTimesProblem(pickup, ret, w.now);
			if (when) {
				say(w, fields.return.line, `Booking ${ref}: ${when} (Bookings that are over come in as returned.)`);
				continue;
			}
			let short = '';
			// Lines of one model (an option and any) are checked together, each with the ones before it counted.
			const earlier = new Map<number, StockDemand[]>();
			for (const l of lines.values()) {
				const mid = 'modelId' in l.target ? l.target.modelId : null;
				const extra = mid !== null ? (earlier.get(mid) ?? []) : [];
				const free = await availableFor(l.target, pickup, ret, { now: w.now, extra }, w.s);
				if (mid !== null) earlier.set(mid, [...extra, { qty: l.qty, option: 'modelId' in l.target ? (l.target.optionId ?? null) : null, start: pickup, end: ret }]);
				if (free < l.qty) {
					short = `only ${free} ${l.name} ${free === 1 ? 'is' : 'are'} free then, and it asks for ${l.qty}`;
					break;
				}
			}
			if (short) {
				say(w, first, `Booking ${ref}: ${short}. Import it as returned if it is history, or change its dates.`);
				continue;
			}
		}
		if (status === 'returned' && pickup > w.now) {
			say(w, fields.pickup.line, `Booking ${ref} is returned but its pickup is still ahead.`);
			continue;
		}
		const id = (
			await run(
				sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, note, created_by, created_at, import_id)
				    VALUES (${who.id}, ${pickup.toISOString()}, ${ret.toISOString()}, ${status}, ${note}, ${w.staffId}, ${nowIso()}, ${w.imp})`,
				w.s
			)
		).lastInsertRowid;
		for (const l of lines.values())
			await run(
				sql`INSERT INTO booking_lines (booking_id, model_id, kit_model_id, option_id, qty) VALUES (${id}, ${'modelId' in l.target ? l.target.modelId : null}, ${'kitModelId' in l.target ? l.target.kitModelId : null}, ${'modelId' in l.target ? (l.target.optionId ?? null) : null}, ${l.qty})`,
				w.s
			);
		await added(w, 'bookings', id);
		w.rows.push({ line: first, action: 'add', what: `booking ${ref}: ${[...lines.values()].map((l) => `${l.qty} × ${l.name}`).join(', ')} (${status})` });
	}
}
