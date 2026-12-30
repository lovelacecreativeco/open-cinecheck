// Handoffs in the API (src/lib/page-api.ts): the same buttons as the page.
import { Bad, listOf, nullable, S } from '../../lib/api-kit.ts';
import { idBox, textBox, timeBox, type Box, type PageApi } from '../../lib/page-api.ts';

/** The labels of what goes. Each fills in a tick box of the page's form (`join` below). */
const codes: Box = {
	box: 'codes', schema: { ...listOf(S.str), maxItems: 100, description: 'Labels of items and whole kits that are out on it. Left out: all of it.' },
	write: (v, name) => {
		if (!Array.isArray(v) || v.length > 100 || v.some((c) => typeof c !== 'string' || !/^[\w.-]{1,40}$/.test(c.trim()))) throw new Bad(`\`${name}\` must be a list of at most 100 label codes.`, name);
		return v.join(',');
	}
};

export const pageApi: PageApi = {
	scope: 'handoff',
	scopes: [
		{ key: 'handoff:read', label: 'Read handoffs', hint: 'Who passes which booking to whom, and when.', permission: 'handoff.use' },
		{ key: 'handoff:write', label: 'Ask for handoffs and hand over', hint: 'What a key asks for waits for a person’s yes.', permission: 'handoff.use' },
		{ key: 'handoff:manage', label: 'Approve handoffs, or turn them down', hint: 'For what somebody else asked for.', permission: 'handoff.admin' }
	],
	records: [{
		schema: 'Handoff', word: 'handoff', table: 'p_handoff_requests', path: '/handoffs',
		fields: {
			booking_id: ['t.booking_id', S.id], from_borrower_id: ['t.from_borrower', S.id], to_borrower_id: ['t.to_borrower', S.id],
			planned_at: ['t.planned_at', S.time], note: ['t.note', S.str],
			status: ['t.status', { type: 'string', enum: ['pending', 'approved', 'denied', 'done', 'cancelled'] }],
			new_booking_id: ['t.new_booking', { ...nullable(S.id), description: 'The booking some of it went on, once handed over. Null when all of it goes: the booking itself is theirs then.' }],
			created_at: ['t.created_at', S.time], done_at: ['t.done_at', nullable(S.time)]
		},
		more: {
			fields: { codes: { ...listOf(S.str), description: 'The labels of what goes. Empty: all of it.' } },
			async read(ctx, rows) {
				for (const r of rows) {
					const { labels } = (await ctx.db.get<{ labels: string }>('SELECT labels FROM p_handoff_requests WHERE id = ?', r.id))!;
					r.codes = labels ? labels.split(',') : [];
				}
			}
		},
		list: { op: 'listHandoffs', summary: 'List handoffs' }, get: { op: 'getHandoff', summary: 'One handoff' }
	}],
	acts: [
		{
			op: 'askHandoff', path: '/handoffs', page: 'new', action: 'ask', summary: 'Ask to pass a booking on',
			description: 'All of it, or with `codes` only those pieces of what is out: they go on a booking of their own, due at the same time.',
			takes: {
				booking_id: idBox('booking', '', true), to_borrower_id: idBox('borrower', 'Who takes it.', true),
				planned_at: timeBox('planned', 'When they meet.', true), note: textBox('note', 300), codes
			},
			join: (sent) => (Array.isArray(sent.codes) && sent.codes.length ? { some: 'yes', ...Object.fromEntries(sent.codes.map((c) => [`take_${String(c).trim().toUpperCase()}`, 'yes'])) } : {}),
			answers: 'Handoff', which: 'made'
		},
		{ op: 'approveHandoff', path: '/handoffs/{id}/approve', page: '', action: 'approve', id: 'id', idOf: 'The handoff.', summary: 'Approve a handoff', description: 'Not one you asked for yourself.', answers: 'Handoff' },
		{ op: 'denyHandoff', path: '/handoffs/{id}/deny', page: '', action: 'deny', id: 'id', idOf: 'The handoff.', summary: 'Turn a handoff down', answers: 'Handoff' },
		{ op: 'cancelHandoff', path: '/handoffs/{id}/cancel', page: '', action: 'cancel', id: 'id', idOf: 'The handoff.', summary: 'Cancel a handoff', answers: 'Handoff', undoes: true },
		{
			op: 'completeHandoff', path: '/handoffs/{id}/hand-over', page: '', action: 'handOver', id: 'id', idOf: 'An approved handoff.',
			summary: 'Hand it over now', description: 'The booking, or the chosen pieces of it, is the new borrower’s from now on. Holds and signatures are asked first.', answers: 'Handoff'
		}
	]
};
