// “Try it”: walks a draft from its trigger to its end and says what each step would do. Searches are really made, by
// what this person may see. Nothing else is: no change, no email, no notice, no call, no wait. Nothing is kept.
import type { HookContext, Operation } from '../../lib/plugin-api.ts';
import { hrefOk } from '../../lib/addresses.ts';
import { when } from '../kit.ts';
import { insideProblem, ownNetworkAllowed, urlProblem } from '../net.ts';
import { allAddresses, whoOf } from './engine.ts';
import { readerName } from './offers.ts';
import { find, type Flow } from './flow.ts';
import { caught, into, start, type Spot } from './machine.ts';
import { papersOf, titleOf, type Schema, type StepDef } from './steps.ts';
import { closedEvents, NOT_CALLED, NOT_YOURS, startsClosed } from './reach.ts';
import { flowRow } from './store.ts';
import { recordOf, several } from './triggers.ts';
import { check, type Data } from './values.ts';
import { doStep, Failed, turnOf, type Acts } from './walk.ts';

/** What a step would do outside this page, whole: the email with its words, the notice, the change. `to` has names where they are known. */
export interface Would {
	kind: 'email' | 'notice' | 'question' | 'chat' | 'call' | 'change' | 'start' | 'wait'; to: string[]; title: string; text: string; paper?: string
}
/** What one step did, or would do. */
export interface Tried {
	id: string; title: string; turn: string; how: 'done' | 'would' | 'failed'; says: string; input: Record<string, unknown>; output: unknown; would?: Would
}
/** `sum` says all of it in one sentence. */
export interface TriedAll { starts: boolean; why: string[]; rows: Tried[]; end: string; sum: string; data: Data }
type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'staffId'> & { /** What this person's role allows. */ can?(permission: string): boolean };
const STEPS = 200;

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const listed = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
/**
 * All of it in one sentence: “It would send 3 emails and tell everybody on the staff “3 late”.”
 * @param rows What every step did or would do.
 * @returns The sentence, in the order the steps come. When nothing would happen, it says which question ended it.
 */
export function sumOf(rows: Tried[]): string {
	const by = new Map<string, Would[]>();
	for (const { would: w } of rows) if (w) { const k = ['notice', 'question'].includes(w.kind) ? `${w.kind}:${w.to.join(', ')}` : w.kind; by.set(k, [...(by.get(k) ?? []), w]); }
	const said = [...by.values()].map((l) => {
		const n = l.length, w = l[0];
		switch (w.kind) {
			case 'email': return `send ${n === 1 ? '1 email' : `${n} emails`}`;
			case 'notice': return n === 1 ? `tell ${listed(w.to)} “${w.title}”` : `tell ${listed(w.to)} something ${times(n)}`;
			case 'question': return n === 1 ? `ask ${listed(w.to)} “${w.title}”` : `ask ${listed(w.to)} something ${times(n)}`;
			case 'chat': return `post ${times(n)}`;
			case 'call': return `call another system ${times(n)}`;
			case 'start': return `start ${n === 1 ? `“${w.title}”` : `${n} other workflows`}`;
			case 'wait': return n === 1 ? `wait until ${w.title}` : `wait ${times(n)}`;
			default: return n === 1 ? `${w.title.charAt(0).toLowerCase()}${w.title.slice(1)}` : `change ${n} things here`;
		}
	});
	if (said.length) return `It would ${listed(said)}.`;
	const no = rows.findLast((r) => (r.output as { way?: string } | null)?.way === 'No' || r.input.way === 'No');
	return no ? `Right now it would do nothing: “${no.title}” comes out as No.` : 'Right now it would do nothing.';
}

/** Carries an answer out of a transaction that is taken back. */
class Undone extends Error { readonly answer: unknown; constructor(answer: unknown) { super('undone'); this.answer = answer; } }
/** Asks the program something for real, and takes back whatever looking wrote: printing a paper may give it its number.
 *  One that waits for another system isn't asked inside a transaction; it keeps nothing here. */
async function look(ctx: Ctx, o: Operation | undefined, op: string, args: Record<string, unknown>): Promise<unknown> {
	const ask = () => ctx.core.operate!(op, args, ctx.staffId ?? 0);
	if (o?.outside) return ask();
	try { return await ctx.core.transaction(async () => { throw new Undone(await ask()); }); } catch (e) { if (e instanceof Undone) return e.answer; throw e; }
}

/** An answer made up from what an operation says it gives, so the steps after it have something to go on with. */
function madeUp(s: Schema | undefined, args: Record<string, unknown>, deep = 0): unknown {
	if (!s || deep > 4) return null;
	const t = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type;
	if (t === 'object' || s.properties) return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, p]) => [k, k in args && deep === 0 ? args[k] : madeUp(p, {}, deep + 1)]));
	if (t === 'array') return [];
	if (s.enum?.length) return s.enum[0];
	return t === 'integer' || t === 'number' ? 0 : t === 'boolean' ? false : s.format === 'date-time' ? new Date().toISOString() : '';
}

/** What a real start of this workflow would bring: the last time one of its events happened, or a record that is here. */
export async function sampleFor(ctx: Ctx, f: Flow, ops: Operation[], pick?: { kind: string; id: number }): Promise<Data> {
	const t = f.trigger, now = ctx.now.toISOString(), who = ctx.staffId ?? 0;
	const read = async (kind: string, id: number) => { const op = readerName(kind), o = ops.find((x) => x.op === op && !x.writes); return o ? look(ctx, o, op, { id }).catch(() => null) : null; };
	// The newest one of a kind, when nothing says which.
	const newest = async (kind: string): Promise<number | null> => {
		const table = { booking: 'bookings', item: 'items', kit: 'kits', model: 'models', borrower: 'borrowers' }[kind];
		if (table) return Number((await ctx.db.get<{ id: number | null }>(`SELECT max(id) AS id FROM ${table}`))?.id ?? 0) || null;
		const one = readerName(kind).slice(3), lists = [`list${one}s`, `list${one}`, `list${one.replace(/y$/, 'ie')}s`];
		const o = ops.find((x) => lists.includes(x.op) && !x.writes);
		if (!kind || !o) return null;
		const got = (await look(ctx, o, o.op, { limit: 100 }).catch(() => null)) as { data?: Array<{ id?: number }> } | null;
		return got?.data?.at(-1)?.id ?? null;
	};
	const by = await ctx.db.get<{ id: number; name: string }>('SELECT id, name FROM staff WHERE id = ?', who), me = by ? { id: Number(by.id), name: by.name } : null;
	if (t.kind === 'event') {
		const all = (await ctx.core.events?.()) ?? [], want = all.filter((e) => several(t.set.events).includes(e.type)), actions = [...new Set(want.flatMap((e) => e.actions))].slice(0, 60);
		// Something they may not know of: not when it last happened, nor to what.
		if (startsClosed(f, await closedEvents(ctx.core, ctx.can))) return { trigger: { id: null, event: '', what: '', at: now, kind: '', data: {}, by: me } };
		const row = actions.length
			? await ctx.db.get<{ at: string; action: string; entity: string; entity_id: number | null; data: string }>(
				`SELECT at, action, entity, entity_id, data FROM audit_log WHERE action IN (${actions.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`,
				...actions
			)
			: undefined;
		const e = want.find((x) => row && x.actions.includes(row.action)) ?? want[0],
			kind = pick?.kind ?? row?.entity ?? e?.about ?? '',
			id = pick?.id ?? (row?.entity_id ? Number(row.entity_id) : await newest(kind));
		let data: Record<string, unknown> = {};
		try { data = JSON.parse(row?.data ?? '{}') as Record<string, unknown>; } catch { /* an old line */ }
		// The activity record itself is for those who may read it: anybody else sees which details there are, not what they say.
		if (!ctx.can?.('settings')) data = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, k === 'booking' ? v : null]));
		const rec = kind && id ? await read(kind, id) : null, also = typeof data.booking === 'number' && kind !== 'booking' ? await read('booking', data.booking) : null;
		return { trigger: { id, event: e?.type ?? '', what: e?.label ?? '', at: row?.at ?? now, kind, data, by: me, ...(rec ? { [kind]: rec } : {}), ...(also ? { booking: also } : {}) } };
	}
	const kind = pick?.kind ?? (t.kind === 'hand' ? recordOf(t.set.on) : t.kind === 'email' ? 'booking' : '');
	const id = pick?.id ?? (kind ? await newest(kind) : null), rec = kind && id ? await read(kind, id) : null;
	return {
		trigger: {
			id, at: now, by: me, form: {}, given: null,
			...(t.kind === 'email' ? { email: several(t.set.emails)[0] ?? '', to: 'someone@example.org', subject: 'The email’s subject', text: 'The email’s words' } : {}),
			...(rec ? { [kind]: rec } : {})
		}
	};
}

/**
 * Tries a draft.
 * @param data What it starts with (`sampleFor`, with the answers of its form).
 * @returns What every step did or would do, in order.
 */
export async function tryOut(ctx: Ctx, w: { id: number; name: string }, f: Flow, defs: Map<string, StepDef>, ops: Operation[], currency: string, data: Data): Promise<TriedAll> {
	if (startsClosed(f, await closedEvents(ctx.core, ctx.can))) return { starts: false, why: [], rows: [], end: '', sum: NOT_YOURS, data: {} };
	const format = { zone: ctx.zone, currency }, rows: Tried[] = [], only = check(f.trigger.only, data, format);
	if (!only.ok) return { starts: false, why: only.why, rows, end: 'It wouldn’t start: “Only when” isn’t so.', sum: 'It wouldn’t start: “Only when” isn’t so.', data };
	/** What the step being walked would do, once it said so. */
	let says: string, does: Would | undefined;
	/** Who a “Who” box reaches, by name: what a real run would refuse for reaching nobody is refused here. */
	const reach = async (who: string): Promise<string[]> => {
		const to = whoOf(who, ctx.staffId ?? 0);
		if ('role' in to) return [to.role === 'admin' ? 'every administrator' : 'everybody on the staff'];
		const names = (await ctx.core.staff()).filter((x) => to.staffIds.includes(x.id)).map((x) => x.name);
		if (!names.length) throw new Failed('“Who” names nobody on the staff.');
		return names;
	};
	const would = (words: string, w: Would) => { says = words; does = w; };
	/** An address with the name that belongs to it, for somebody who may see people. */
	const sees = !!ops.find((o) => o.op === 'getBorrower')?.allowed((p) => !!ctx.can?.(p));
	const named = async (to: string[]): Promise<string[]> => {
		if (!sees) return to;
		const l = to.slice(0, 50),
			got = await ctx.db.all<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE lower(email) IN (${l.map(() => '?').join(', ')})`, ...l.map((x) => x.toLowerCase()));
		return to.map((x) => { const p = got.find((g) => g.email.toLowerCase() === x.toLowerCase()); return p ? `${p.name} <${x}>` : x; });
	};
	const acts: Acts = {
		async operate(def, args) {
			const o = ops.find((x) => x.op === def.op);
			if (!o?.writes) return look(ctx, o, def.op!, args);
			const to = [args.to, args.email].find((x) => (Array.isArray(x) ? x.length : typeof x === 'string' && x));
			would(
				`Would do it: ${def.label.toLowerCase()}${to ? `, to ${Array.isArray(to) ? to.join(', ') : String(to)}` : ''}.`,
				{ kind: 'change', to: to ? (Array.isArray(to) ? to.map(String) : [String(to)]) : [], title: def.label, text: '' }
			);
			return madeUp(o.output as Schema, args);
		},
		async notify(who, title, href) {
			if (href && !hrefOk(href)) throw new Failed('A notification’s link must be a path inside the app, like /bookings/12.');
			const n = await reach(who);
			would(`Would say “${title}” under the bell, to ${n.join(', ')}.`, { kind: 'notice', to: n, title, text: '' });
			return n.length;
		},
		async email(to, subject, text, paper, sheet) {
			if (!to.length) throw new Failed('“To” came out empty.');
			allAddresses(to);
			const one = paper && papersOf(ops).find((p) => p.value === paper.what), many = sheet && `a spreadsheet of ${sheet.rows.length === 1 ? '1 row' : `${sheet.rows.length} rows`}`;
			const with_ = [
				paper
					? one?.whole
						? one.label.replace(/^All /, 'all ')
						: `${(papersOf(ops).find((p) => p.value === paper.what)?.label ?? 'one that isn’t here now').replace(/^(The|A) /, (w) => w.toLowerCase())} #${paper.id}`
					: '',
				many ?? ''
			].filter(Boolean).join(' and ');
			would(`Would email ${to.join(', ')}: “${subject}”${with_ ? `, with ${with_}` : ''}.`, { kind: 'email', to: await named(to), title: subject, text, ...(with_ ? { paper: with_ } : {}) });
			return true;
		},
		async chat(text) { would(`Would post “${text.slice(0, 200)}”.`, { kind: 'chat', to: [], title: '', text }); return []; },
		async request(c) {
			const bad = urlProblem(c.url) ?? (await insideProblem(new URL(c.url).hostname, !ownNetworkAllowed()));
			if (bad) throw new Failed(bad);
			would(`Would call ${c.url}. What it answers isn’t known, so the steps after it see nothing.`, { kind: 'call', to: [], title: c.url, text: '' });
			return { status: 200, body: null };
		},
		async run(id) {
			const other = await flowRow(ctx.db, id);
			if (other?.status !== 'active') throw new Failed(other ? `“${other.name}” isn’t on.` : 'That workflow isn’t here any more.');
			if (other.starts !== 'called') throw new Failed(`“${other.name}” ${NOT_CALLED}`);
			would(`Would start “${other.name}”.`, { kind: 'start', to: [], title: other.name, text: '' });
			return 0;
		},
		async signal(name) { would(`Would raise “${name}”.`, { kind: 'start', to: [], title: name, text: '' }); return { started: 0, refused: [] }; },
		async ask(who, title, more) {
			const n = await reach(who);
			would(`Would ask ${n.join(', ')} “${title}” and wait. Here it goes on as if the answer were yes.`, { kind: 'question', to: n, title, text: more });
		}
	};
	let spot: Spot = start(f), n = 0, end = 'It got to its end.';
	while (spot.at !== null) {
		if (++n > STEPS) { end = `Trying stops after ${STEPS} steps. A real run would go on.`; break; }
		const id = spot.at, step = find(f, id)!.step, title = titleOf(step, defs), turn = turnOf(f, spot, id);
		says = ''; does = undefined;
		try {
			const out = await doStep({ flow: f, spot, data }, defs, acts, { now: ctx.now, format, workflow: w, run: { id: 0 } });
			if (out.wait && !out.asked) { const until = when(out.wait, ctx.zone); would(`Would wait until ${until}.`, { kind: 'wait', to: [], title: until, text: '' }); }
			if (out.row) rows.push({ id, title, turn, how: says ? 'would' : 'done', says, input: out.row.input, output: out.row.output, ...(does ? { would: does as Would } : {}) });
			({ spot, data } = out);
			if (out.asked) { data = { ...data, [id]: { answer: 'yes', by: '', note: '' } }; spot = into(f, spot, id, 'yes'); }
			if (out.end) {
				end = out.end.status === 'failed' ? `It ends here and counts as failed${out.end.why ? `: ${out.end.why}` : '.'}` : `It ends here${out.end.why ? `: ${out.end.why}` : '.'}`;
				break;
			}
		} catch (e) {
			const known = e instanceof Failed || (e as Error).name === 'OperationRefused', said = known ? (e as Error).message : 'Something went wrong in the program itself.';
			if (!known) console.error(`[workflows] try ${w.id}, step ${id}: ${(e as Error).message}`);
			rows.push({ id, title, turn, how: 'failed', says: said, input: {}, output: null });
			const c = caught(f, spot, id);
			if (!c) { end = `It would fail at “${title}”.`; break; }
			data = { ...data, error: { message: said, step: id }, [c.by]: { failed: true, message: said } };
			spot = c.spot;
		}
	}
	return { starts: true, why: only.why, rows, end, sum: sumOf(rows), data };
}
