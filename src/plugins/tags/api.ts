// A reader app's own way in (opencinecheck.com/docs/plugins/tags, opencinecheck.com/docs/developers/api): send every tag that was read in one go, get the list back
// sorted, and confirm it here or on the counter's screen. By the same functions as the page.
import type { ApiContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { ApiAnswer, ApiCall, ApiRoute } from '../../lib/plugin-api.ts';
import { Bad, fault, fields, intField, intParam, listOf, notFound, nullable, ok, S, shape, textField } from '../../lib/api-kit.ts';
import { codesIn, confirmRead, keepRead, nameless, R, readOf, resultOf, settle, WAYS, type Read, type Row, type Way } from './reads.ts';
import { fillAudit } from './read-page.ts';
import { MOST_TAGS, sameKey } from './readers.ts';

const PIECE = { type: 'object', properties: { code: S.str, name: S.str } };
export const apiSchemas = {
	NewTagRead: {
		type: 'object', required: ['way', 'tags'],
		properties: {
			way: { type: 'string', enum: [...WAYS], description: 'What the read is for: `out` on a booking, back `in`, an open `audit`, or only a `look`.' },
			tags: { type: 'array', items: S.str, maxItems: MOST_TAGS, description: `Every number the reader saw, in any way of writing it. Repeats count once. At most ${MOST_TAGS}.` },
			booking_id: { type: 'integer', description: 'The booking. Needed for `out`; with `in`, only gear out on it.' },
			audit_id: { type: 'integer', description: 'The open audit, for `audit`.' },
			reader: { type: 'string', maxLength: 60, description: 'What to call this reader on the counter’s screen, like “Handheld 2”.' }
		}
	},
	TagReadRow: {
		type: 'object',
		properties: {
			code: { type: 'string', description: 'What to send to confirm it.' }, name: S.str, message: S.str,
			confirmed_unless_named: { type: 'boolean', description: 'Done when you confirm without naming codes. False for what a person should look at first.' },
			look_first: { type: 'string', description: 'Why to look before confirming, or empty.' },
			pieces: nullable({ type: 'object', properties: { total: S.int, read: S.int, not_read: listOf(PIECE), no_tag: listOf(PIECE) }, description: 'For a whole case.' })
		}
	},
	TagRead: {
		type: 'object',
		properties: {
			id: S.id, way: { type: 'string', enum: [...WAYS] }, status: { type: 'string', enum: ['open', 'done'] }, booking_id: nullable(S.id), audit_id: nullable(S.id), reader: S.str,
			created_at: { type: 'string', format: 'date-time' }, tag_count: S.int,
			summary: { type: 'string', description: 'One line that says it all.' }, reader_warning: {
				type: 'string', description: 'Set when most of the list can’t be tags’ numbers, so the reader is set wrong. Otherwise empty.'
			}, notice: {
				type: 'string',
				description: 'What a person should mind before confirming: the list is hours old, its gear is out with several people, or it was put away. Otherwise empty.'
			}, everything_here: { type: 'boolean', description: 'All that was asked for was read.' },
			ready: listOf(shape('TagReadRow')), check_by_eye: listOf(shape('TagReadRow')), refused: listOf(shape('TagReadRow')),
			nearby: {
				...listOf({
					type: 'object',
					properties: { code: S.str, name: S.str, where: { type: 'string', description: 'On which booking the record has it out, though it was heard here. Otherwise empty.' } }
				}),
				description: 'Yours and read, but nothing to do with this: not on the booking, more than it needs, or never out.'
			},
			missing: { ...listOf(PIECE), description: 'It has a tag and should be here, and wasn’t read.' },
			still_wanted: listOf({ type: 'object', properties: { name: S.str, quantity: S.int, counted_by_hand: { type: 'boolean' } } }),
			found: { ...listOf({ type: 'object', properties: { code: S.str, name: S.str, where: S.str } }), description: 'For `look` and `audit`: everything of yours that was read.' },
			unknown_tags: listOf(S.str),
			done: listOf(PIECE), url: { type: 'string', description: 'Its page, for a person to check and confirm it.' },
			message: { type: 'string', description: 'What was done, in words. In the answer to check-out, check-in and record only.' }
		}
	},
	WaitingTagRead: {
		type: 'object',
		properties: {
			id: S.id, way: { type: 'string', enum: [...WAYS] }, booking_id: nullable(S.id), audit_id: nullable(S.id), reader: S.str,
			created_at: { type: 'string', format: 'date-time' }, tag_count: S.int,
			url: { type: 'string', description: 'Its page, for a person to check and confirm it.' }
		}
	},
	TagReadConfirm: { type: 'object', properties: { codes: { type: 'array', items: S.str, description: 'Which rows to do, by their `code`. Left out: every row with `confirmed_unless_named`.' } } }
};

const row = (r: Row) =>
	({
		code: r.code, name: r.name, message: r.held || r.words, confirmed_unless_named: r.tick, look_first: r.look,
		pieces: r.pieces ? { total: r.pieces.total, read: r.pieces.read, not_read: r.pieces.notRead.map(piece), no_tag: r.pieces.noTag.map(piece) } : null
	});
const piece = (p: { code: string; name: string }) => ({ code: p.code, name: p.name });
const pageOf = (ctx: Ctx, r: Read) => `${ctx.origin}/admin/p/tags/read?id=${r.id}`;
/** Names are about people: someone signed in reads them, and a key only when it may read borrowers. */
const seesPeople = (ctx: Ctx, call: Pick<ApiCall, 'may'>) => ctx.staffId !== null || call.may('borrowers:read');
async function shown(on: Ctx, was: Read, call: Pick<ApiCall, 'may'>) {
	const ctx = { ...on, nameless: !seesPeople(on, call) }, s = await settle(ctx, was), r = (await readOf(ctx.db, was.id))!;
	return {
		id: Number(r.id), way: r.way, status: r.status, booking_id: r.booking_id
			? Number(r.booking_id)
			: null, audit_id: r.audit_id ? Number(r.audit_id) : null, reader: r.reader, created_at: r.created_at, tag_count: codesIn(r).length,
		summary: s.head, reader_warning: s.odd, notice: s.mind, everything_here: s.all, ready: s.ready.map(row), check_by_eye: s.eye.map(row), refused: s.refused.map(row), nearby: s.nearby.map((n) => ({ ...piece(n), where: n.out ?? '' })), missing: s.missing.map(piece),
		still_wanted: s.wanted.map((w) =>
			({ name: w.name, quantity: w.n, counted_by_hand: w.by === 'hand' })), found: s.found.map((f) => ({ code: f.code, name: f.name, where: f.where })), unknown_tags: s.unknown,
		done: (resultOf(r)?.done ?? []).map(piece), url: pageOf(ctx, r)
	};
}
function texts(v: unknown, field: string): string[] {
	if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.length > 200)) throw new Bad(`${field} is a list of texts.`, field);
	return v as string[];
}
/** Confirm a list of one way, so that each address needs the permission its own page does. */
const confirming = (way: Way) => async (ctx: Ctx, call: ApiCall): Promise<ApiAnswer> => {
	const r = await readOf(ctx.db, call.id ?? 0);
	if (!r) return notFound('tag read');
	if (r.way !== way) return fault(409, 'refused', `This list isn’t for that: its way is “${r.way}”.`);
	if (resultOf(r)?.away) return fault(409, 'refused', 'This list was put away. Send a fresh read.');
	if (ctx.staffId === null && ctx.settings.keys_confirm !== true) return fault(
		409, 'refused',
		`A person confirms this list, at ${pageOf(ctx, r)}. An administrator can let a program with a key do it in the Tags plugin’s settings.`
	);
	// Nothing sent, or an empty object: every row that is ready.
	const v: Record<string, unknown> = way === 'audit' || /^\s*(\{\s*\})?\s*$/.test(call.body) ? {} : fields(call.body, ['codes']);
	const a = way === 'audit' ? await fillAudit(ctx, r) : await confirmRead(ctx, r, v.codes === undefined || v.codes === null ? null : texts(v.codes, 'codes'));
	const message = seesPeople(ctx, call) ? a.message : (await nameless(ctx))(a.message);
	if (!a.ok) return fault(409, 'refused', message);
	return ok({ ...(await shown(ctx, (await readOf(ctx.db, r.id))!, call)), message });
};
const READ_OK = { status: 200, schema: 'TagRead' };
export const apiRoutes: ApiRoute[] = [
	{
		op: 'createTagRead', method: 'POST', path: '/tag-reads', scope: 'custody:write', permission: 'tags.use', writes: true, refuses: [422], summary: 'Send every tag a reader saw',
		description: 'From the Tags plugin (404 while it isn’t installed). The list comes back sorted: what can go out or come in, what is missing, what has no tag, what is unknown. Who has a piece is named only for someone signed in, or a key that may read borrowers. Nothing changes until a person confirms it: on its page, or in an app they signed in to. A key may do it only when the plugin’s setting says so. Kept 30 days.',
		body: 'NewTagRead', ok: { status: 201, schema: 'TagRead' },
		async run(ctx, call) {
			const { body } = call;
			const v = fields(body, ['way', 'tags', 'booking_id', 'audit_id', 'reader']);
			const way = WAYS.find((w) => w === v.way);
			if (!way) throw new Bad(`way is one of ${WAYS.join(', ')}.`, 'way');
			const seen = new Map(texts(v.tags, 'tags').map((t) => t.trim()).filter(Boolean).map((t) => [sameKey(t), t]));
			const audit = intField(v, 'audit_id', 1, 2_000_000_000, null);
			if (way === 'audit' && !((await ctx.core.use<Array<{ id: number }>>('audits', 'openAudits')) ?? []).some((a) => a.id === audit)) throw new Bad('audit_id is an open audit.', 'audit_id');
			const r = await keepRead(ctx, {
				way, bookingId: way === 'out' || way === 'in' ? intField(v, 'booking_id', 1, 2_000_000_000, null) : null,
				auditId: way === 'audit' ? audit : null, numbers: [...seen.values()], source: 'api', reader: textField(v, 'reader', 60) ?? ''
			});
			return r.ok ? ok(await shown(ctx, (await readOf(ctx.db, r.id))!, call), 201) : fault(422, 'invalid', r.message);
		}
	},
	{
		op: 'listTagReads', method: 'GET', path: '/tag-reads', scope: 'custody:write', permission: 'tags.use', summary: 'Lists waiting to be confirmed', description: 'The newest first. Read one by its id to see it sorted.', query: [{
			name: 'limit', type: 'integer', description: 'How many to answer, 1 to 25 (10 when left out).'
		}], ok: { status: 200, schema: 'WaitingTagRead', list: true },
		async run(ctx, { query }) {
			const limit = intParam(query, 'limit', 1, 25) ?? 10;
			const rows = await ctx.db.all<Read>(`SELECT * FROM ${R} WHERE status = 'open' AND way <> 'look' ORDER BY id DESC LIMIT ?`, limit);
			return ok({
				data: rows.map((r) =>
					({
						id: Number(r.id), way: r.way, booking_id: r.booking_id ? Number(r.booking_id) : null,
						audit_id: r.audit_id ? Number(r.audit_id) : null, reader: r.reader, created_at: r.created_at, tag_count: codesIn(r).length,
						url: pageOf(ctx, r)
					})),
				next_after: null
			});
		}
	},
	{
		op: 'getTagRead', method: 'GET', path: '/tag-reads/{id}', scope: 'custody:write', permission: 'tags.use', summary: 'One list, as it stands now', ok: READ_OK,
		async run(ctx, call) {
			const r = await readOf(ctx.db, call.id ?? 0);
			return r ? ok(await shown(ctx, r, call)) : notFound('tag read');
		}
	},
	{
		op: 'checkOutTagRead', method: 'POST', path: '/tag-reads/{id}/check-out', scope: 'custody:write', permission: 'checkout', writes: true,
		summary: 'Check out what is ready on a list',
		description: 'Each row goes through the ordinary scan: signatures, holds and training still apply.', body: 'TagReadConfirm',
		ok: READ_OK, run: confirming('out')
	},
	{
		op: 'checkInTagRead', method: 'POST', path: '/tag-reads/{id}/check-in', scope: 'custody:write', permission: 'checkin', writes: true,
		summary: 'Check in what is back on a list', body: 'TagReadConfirm', ok: READ_OK, run: confirming('in')
	},
	{
		op: 'recordTagRead', method: 'POST', path: '/tag-reads/{id}/record', scope: 'custody:write', permission: 'audits.use', writes: true,
		summary: 'Record a list in its audit', ok: READ_OK, run: confirming('audit')
	}
];
