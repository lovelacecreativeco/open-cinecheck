// The waitlist for other programs: who waits, put somebody on, book it for them, take them off. By the same rules as the
// staff page.
import type { ApiCall, ApiRoute, ApiScope, HookContext } from '../../lib/plugin-api.ts';
import { Bad, MAX_ID, fault, fields, intField, intParam, isoTime, notFound, nullable, ok, oneOf, paged, PAGE, S } from '../../lib/api-kit.ts';
import { addEntry, bookEntry, type Entry, ID, NAMED, removeEntry, type Status, turnEnds } from './entries.ts';

const USE = `${ID}.use`;
const STATUSES: Status[] = ['open', 'free_now', 'booking', 'booked', 'expired', 'removed'];

export const waitScopes: ApiScope[] = [
	{ key: 'waitlist:read', label: 'Read the waitlist', hint: 'From the Waitlist plugin.', permission: USE },
	{ key: 'waitlist:write', label: 'Change the waitlist', hint: 'Put people on, book it for them, take them off.', permission: USE }
];
export const waitSchemas = {
	WaitlistEntry: {
		type: 'object',
		properties: {
			id: S.id, borrower_id: S.id, model_id: nullable(S.id), option_id: nullable(S.id), kit_model_id: nullable(S.id), gear: {
				...S.str, description: 'The gear in words.'
			}, qty: S.int, from: S.time, to: S.time,
			status: { type: 'string', enum: STATUSES }, joined_themselves: { ...S.yes, description: 'They joined from their own account.' }, created_at: S.time, freed_at: nullable(S.time),
			turn_ends: { ...nullable(S.time), description: 'When the next person is told, while it is this one’s turn. Null when a turn doesn’t end.' }, booking_id: nullable(S.id)
		}
	},
	WaitlistNew: {
		type: 'object', required: ['borrower_id', 'from', 'to'],
		properties: {
			borrower_id: S.id, model_id: { ...S.id, description: 'A model (or give kit_model_id).' },
			option_id: { ...S.id, description: 'One option of the model; left out for any.' },
			kit_model_id: { ...S.id, description: 'A kit model (or give model_id).' },
			qty: { type: 'integer', minimum: 1, maximum: 99, default: 1 }, from: S.time, to: S.time
		}
	}
};

type Row = Entry & { gear: string | null };
const num = (v: number | null) => (v === null ? null : Number(v));
const shown = (ctx: HookContext, e: Row) => ({
	id: Number(e.id), borrower_id: Number(e.borrower_id), model_id: num(e.model_id), option_id: num(e.option_id), kit_model_id: num(e.kit_model_id), gear: e.gear ?? '', qty: Number(e.qty), from: e.from_at, to: e.to_at,
	status: e.status, joined_themselves: Number(e.self) === 1, created_at: e.created_at, freed_at: e.freed_at, turn_ends: turnEnds(ctx, e)?.toISOString() ?? null, booking_id: num(e.booking_id)
});
const one = (ctx: HookContext, id: number) => ctx.db.get<Row>(`${NAMED} WHERE e.id = ?`, id);
/** What the box of the staff page is called here. */
const FIELD: Record<string, string> = { borrower: 'borrower_id', gear: 'model_id' };

const change = { method: 'POST', scope: 'waitlist:write', permission: USE, writes: true, idOf: 'The entry: the `id` from the list.', ok: { status: 200, schema: 'WaitlistEntry' } } as const;
const act = (work: (ctx: HookContext, id: number) => Promise<string | null>) => async (ctx: HookContext, call: ApiCall) => {
	if (!(await one(ctx, call.id ?? 0))) return notFound('waitlist entry');
	const no = await work(ctx, call.id!);
	return no ? fault(409, 'refused', no) : ok(shown(ctx, (await one(ctx, call.id!))!));
};

export const waitRoutes: ApiRoute[] = [
	{
		op: 'listWaitlist', method: 'GET', path: '/waitlist', scope: 'waitlist:read', permission: USE, summary: 'Who waits for gear', description: 'From the Waitlist plugin (404 while it isn’t installed). In the order they joined.',
		query: [
			PAGE[0], PAGE[1],
			{ name: 'status', type: 'string', values: STATUSES, description: 'Only these. Left out: every entry, closed ones too.' },
			{ name: 'borrower_id', type: 'integer', description: 'Only this person’s.' }
		],
		ok: { status: 200, schema: 'WaitlistEntry', list: true },
		run: async (ctx, { query }) => {
			const limit = intParam(query, 'limit', 1, 200) ?? 50, after = intParam(query, 'after', 0) ?? 0, status = oneOf(query, 'status', STATUSES), who = intParam(query, 'borrower_id');
			const rows = await ctx.db.all<Row>(
				`${NAMED} WHERE e.id > ?${status ? ' AND e.status = ?' : ''}${who ? ' AND e.borrower_id = ?' : ''} ORDER BY e.id LIMIT ?`, after,
				...(status ? [status] : []), ...(who ? [who] : []), limit + 1
			);
			return ok(paged(rows.map((r) => shown(ctx, r)), limit));
		}
	},
	{
		op: 'joinWaitlist', method: 'POST', path: '/waitlist', scope: 'waitlist:write', permission: USE, writes: true, summary: 'Put somebody on the waitlist', description: 'Once enough is free for the times, the entry says so and they are emailed (by the plugin’s own email, when it is on). Nothing is booked by itself.', body: 'WaitlistNew', ok: { status: 201, schema: 'WaitlistEntry' },
		run: async (ctx, { body }) => {
			const v = fields(body, ['borrower_id', 'model_id', 'option_id', 'kit_model_id', 'qty', 'from', 'to']);
			const id = (n: string) => intField(v, n, 1, MAX_ID, null), who = id('borrower_id');
			const model = id('model_id'), kit = id('kit_model_id'), option = id('option_id');
			if ((model === null) === (kit === null)) throw new Bad('Give `model_id` or `kit_model_id`, not both.', 'model_id');
			if (option !== null && model === null) throw new Bad('`option_id` goes with `model_id`.', 'option_id');
			if (who === null) throw new Bad('`borrower_id` is needed: who waits.', 'borrower_id');
			const r = await addEntry(ctx, {
				borrowerId: who, qty: intField(v, 'qty', 1, 99, 1), from: isoTime(v.from, 'from'), to: isoTime(v.to, 'to'),
				...(kit !== null ? { kitModelId: kit } : { modelId: model!, optionId: option })
			});
			return r.ok
				? ok(shown(ctx, (await one(ctx, r.id))!), 201)
				: fault(409, 'refused', r.message, r.field ? (r.field === 'gear' && kit !== null ? 'kit_model_id' : FIELD[r.field] ?? r.field) : undefined);
		}
	},
	{
		...change, op: 'bookWaitlistEntry', path: '/waitlist/{id}/book', summary: 'Book what somebody waits for',
		description: 'By the same rules as any booking (409 and why, when one says no). The answer has the booking’s id.',
		run: act(async (ctx, id) => { const r = await bookEntry(ctx, id); return r.ok ? null : r.message; })
	},
	{
		...change, undoes: true, op: 'leaveWaitlist', path: '/waitlist/{id}/remove', summary: 'Take somebody off the waitlist',
		run: act(async (ctx, id) => ((await removeEntry(ctx, id)) ? null : 'That entry isn’t waiting any more.'))
	}
];
