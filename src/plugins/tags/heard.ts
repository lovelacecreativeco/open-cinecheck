// What a read comes to while it is still going on: the case's name, how many of its pieces answered so far, and each
// piece by name. It only looks: nothing is kept, tried or changed, so it can be asked as often as tags come in. What can
// really go out or come in is said by the sorted list (reads.ts) once the read is over.
import { plural as s } from '../../lib/format.ts';
import type { CoreApi, PluginDb } from '../../lib/plugin-api.ts';
import { ITEM, known, tagged, wantedOn, type Item, type Kit, type Way } from './reads.ts';

export interface Heard {
	/** What the numbers are about: a case, a booking, or an audit. */
	title: string;
	have: number;
	/** How many there should be; null when nothing says. */
	of: number | null;
	/** Everything is here, and nothing is left to look at. */
	whole: boolean;
	words: string;
	rows: Array<{ name: string; code: string; have: boolean; note: string }>;
	/** Rows left out of a very long list. */
	more: number;
	/** What else was heard, in one line. */
	also: string;
}
type Ctx = { db: PluginDb; core: CoreApi };
const ROWS = 60;
const EYE = 'No RFID tag: check by eye';

export async function heardSoFar(
	ctx: Ctx,
	a: {
		way: Way; bookingId?: number | null; auditId?: number | null; kitId?: number | null; codes: string[]; fresh?: string[]; word?: string
	}
): Promise<Heard> {
	const k = await known(ctx, a.codes, a.kitId ? [a.kitId] : []);
	const now = a.fresh && a.fresh.length < a.codes.length ? await known(ctx, a.fresh) : k;
	const word = a.word || 'booking';
	const strangers = now.unknown.length ? `${s(now.unknown.length, 'tag')} not yours, or not known.` : '';
	const done = (title: string, rows: Heard['rows'], also: string[] = [], of: number | null = rows.length, inside = 0): Heard => {
		const have = rows.filter((r) => r.have).length, left = rows.filter((r) => !r.have), eye = left.filter((r) => r.note === EYE).length + inside, quiet = left.filter((r) => r.note !== EYE);
		const words = of === null ? ''
			: !of ? ''
			: !left.length && !eye ? 'All here.'
			: !quiet.length ? `Everything with an RFID tag is here. Check ${eye} by eye.`
			: `Not yet: ${quiet.length <= 3 ? quiet.map((r) => r.name).join(', ') : `${quiet.length} of them`}.${eye ? ` ${eye} to check by eye.` : ''}`;
		return {
			title, have, of, whole: !!of && have > 0 && !left.length && !eye, words, rows: rows.slice(0, ROWS),
			more: Math.max(0, rows.length - ROWS), also: [...also, strangers].filter(Boolean).join(' ')
		};
	};
	const ids = [...new Set([...k.inside, ...k.read].map((i) => Number(i.id)))];
	const has = await tagged(ctx.db, ids);
	const inside = (kit: Kit) => k.inside.filter((i) => Number(i.kit_id) === Number(kit.id));
	const got = (kit: Kit) => inside(kit).filter((i) => k.ids.has(Number(i.id))).length;
	const piece = (i: Item, can: Set<number>, where = '') => {
		const have = k.ids.has(Number(i.id));
		return { name: i.model, code: i.code, have, note: have ? where : can.has(Number(i.id)) ? '' : EYE };
	};
	/** The case that answered the most comes first; the one that was asked for before any of them. */
	const cases = [...k.cases].sort((x, y) =>
		Number(Number(y.id) === a.kitId) - Number(Number(x.id) === a.kitId) || got(y) - got(x) || got(y) / Math.max(1, inside(y).length) - got(x) / Math.max(1, inside(x).length));
	const others = (rest: Kit[], loose: number) => [
		rest.length ? `Also: ${rest.slice(0, 3).map((c) => `${c.name}, ${got(c)} of ${inside(c).length}`).join('. ')}${rest.length > 3 ? `, and ${s(rest.length - 3, 'more case')}` : ''}.` : '',
		loose ? `${s(loose, 'other piece')} of yours.` : ''
	];

	if (a.way === 'audit' && a.auditId) {
		const n = await ctx.core.use<{
			expected: number; fresh: number; before: number; extra: number; others: number[]
		}>('audits', 'wouldFind', { audit: a.auditId, items: k.read.map((i) => Number(i.id)) });
		if (n) {
			const not = new Set(n.others.map(Number)), its = (i: Item) => !not.has(Number(i.id));
			const r = done('In this audit', [...k.read.filter(its).map((i) => piece(i, has)), ...k.read.filter((i) => !its(i)).map((i) => piece(i, has, 'Not part of this audit'))]);
			const have = Number(n.before) + Number(n.fresh);
			return {
				...r, have, of: Number(n.expected), whole: Number(n.expected) > 0 && have >= Number(n.expected),
				words: have >= Number(n.expected) ? 'All found.' : `${n.fresh} new with this read${n.extra ? `, and ${n.extra} that ${n.extra === 1 ? 'isn’t' : 'aren’t'} part of it` : ''}.`
			};
		}
	}
	if (a.way === 'out' && a.bookingId) {
		const rows: Heard['rows'] = [], used = new Set<string>(), hand: string[] = [];
		let sole: Kit | null = null, eyes = 0;
		for (const [at, w] of await wantedOn(ctx, a.bookingId)) {
			if (w.n <= 0) continue;
			if (w.by === 'hand') { hand.push(`${w.n} × ${w.name}`); continue; }
			const kits = at.startsWith('k') ? cases.filter((c) => `k${c.kit_model_id}` === at && !inside(c).some((i) => i.booking_id)) : [];
			const loose = at.startsWith('m') ? k.read.filter((i) => !i.kit_id && `m${i.model_id}` === at && !i.booking_id && i.status === 'in_service') : [];
			for (let n = 0; n < w.n; n++) {
				const c = kits[n], i = loose[n];
				if (c) {
					const all = inside(c), read = got(c), dumb = all.filter((x) => !k.ids.has(Number(x.id)) && !has.has(Number(x.id))).length;
					used.add(c.code);
					sole = c;
					eyes += read + dumb === all.length ? dumb : 0;
					rows.push({
						name: c.name, code: c.code, have: read > 0 && read + dumb === all.length,
						note: read === all.length ? `All ${all.length} pieces` : `${read} of ${all.length} pieces${dumb ? `, ${dumb} to check by eye` : ''}`
					});
				} else {
					if (i) used.add(i.code);
					rows.push({ name: i?.model ?? w.name, code: i?.code ?? '', have: !!i, note: '' });
				}
			}
		}
		// What went out on this one already isn't something else that happens to be near.
		const other = (i: Item) => Number(i.booking_id) !== a.bookingId;
		const spare = now.cases.filter((c) => !used.has(c.code) && inside(c).some(other)).length + now.read.filter((i) => !i.kit_id && !used.has(i.code) && other(i)).length;
		const also = [hand.length ? `Counted by hand: ${hand.join(', ')}.` : '', spare ? `${s(spare, 'other thing')} of yours nearby.` : ''];
		// One case and nothing else: its pieces are the count.
		if (rows.length === 1 && sole) return done(sole.name, inside(sole).map((i) => piece(i, has)), also);
		const r = done(`For this ${word}`, rows, also, rows.length, eyes);
		return rows.length ? r : { ...r, words: hand.length ? '' : `Everything on this ${word} is out already.` };
	}
	if (a.way === 'in') {
		const back = k.read.filter((i) => i.booking_id);
		const due = a.bookingId
			? await ctx.db.all<Item>(`${ITEM} WHERE a.booking_id = ? ORDER BY lower(m.name), i.id`, a.bookingId)
			: [...back, ...k.inside.filter((i) => i.booking_id && !k.ids.has(Number(i.id)) && (k.tagsOf.has(Number(i.kit_id)) || back.some((x) => x.kit_id === i.kit_id)))];
		const can = a.bookingId ? await tagged(ctx.db, due.map((i) => Number(i.id))) : has;
		const mine = new Set(due.map((i) => Number(i.id))), extra = now.read.filter((i) => !mine.has(Number(i.id))).length;
		const only = cases.length === 1 && due.length > 0 && due.every((i) => Number(i.kit_id) === Number(cases[0].id));
		const r = done(
			a.bookingId ? `Back from this ${word}` : only ? cases[0].name : 'Back so far', due.map((i) => piece(i, can)),
			[extra ? `${s(extra, 'piece')} of yours that ${extra === 1 ? 'isn’t' : 'aren’t'} ${a.bookingId ? `out on this ${word}` : 'out'}.` : '']
		);
		return due.length ? r : { ...r, words: a.bookingId ? `Nothing is out on this ${word}.` : '' };
	}
	const lead = cases[0];
	if (lead) return done(lead.name, inside(lead).map((i) => piece(i, has)), others(cases.slice(1), k.read.filter((i) => !i.kit_id).length + k.stock.length));
	return done('Yours', k.read.map((i) => piece(i, has)), [], null);
}
