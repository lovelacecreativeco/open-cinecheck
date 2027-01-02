// Tasks: what the staff have to do, with a day, a person and the record it is about. A task does nothing by itself; it is
// said on the day, on that record's page and on Home, until somebody ticks it done.
import type { BlockLink, FieldBlock, HookContext, PageContext, Plugin, RowAction } from '../../lib/plugin-api.ts';
import { nullable, S } from '../../lib/api-kit.ts';
import { dayBox, idBox, oneBox, textBox, wholeBox, withPageApi, type Box } from '../../lib/page-api.ts';
import { day, inSiteWords, intOf, refuse, str, toDay, when, namedBy } from '../kit.ts';
import { followRecords, namesOf } from '../about-records.ts';
import { figures, reports } from './figures.ts';
import { homeWidgets } from './home.ts';
import {
	about, addTask, changeTask, finishTask, HOME, ID, KEEP, migrations, NOTES, removeTask, reopenTask, REPEATS, sayDue, T, taskOf, tasksWhere, TITLE,
	type Repeat, type Said, type Task
} from './store.ts';

const dueWords = (t: Pick<Task, 'due_on' | 'done_at'>, today: string) =>
	(!t.due_on ? 'Any time' : t.due_on === today && !t.done_at ? 'Today' : `${day(`${t.due_on}T12:00:00Z`, 'UTC')}${t.due_on < today && !t.done_at ? ', late' : ''}`);
const VIEWS = { mine: 'Mine', all: 'Everybody’s', nobody: 'Nobody’s yet', done: 'Done' } as const;
type View = keyof typeof VIEWS;
const WHERE: Record<View, string> = { mine: 't.done_at IS NULL AND t.staff_id = ?', all: 't.done_at IS NULL', nobody: 't.done_at IS NULL AND t.staff_id IS NULL', done: 't.done_at IS NOT NULL' };
const mineDue = async (ctx: Pick<HookContext, 'db' | 'now' | 'zone' | 'staffId'>) =>
	Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T} WHERE done_at IS NULL AND staff_id = ? AND due_on <= ?`, ctx.staffId ?? 0, toDay(ctx.now, ctx.zone)))!.n);

/** The boxes of a task, for a new one and one that is changed. `n` is the record it is about: it comes from that
 *  record's own page ("Add a task"), so nobody types its number, and can be taken off here. */
async function boxes(ctx: PageContext, t: Partial<Task>, n: { text: string } | null): Promise<FieldBlock[]> {
	const staff = await ctx.core.staff(),
		gone = t.staff_id && !staff.some((s) => s.id === t.staff_id) ? [{ value: t.staff_id, label: `${t.who ?? 'Somebody'} (has left)` }] : [];
	return [
		{ name: 'title', label: 'What is to be done', type: 'text', required: true, max: TITLE, value: t.title },
		{ name: 'due_on', label: 'By', type: 'date', value: t.due_on ?? undefined },
		{ name: 'staff_id', label: 'Who does it', type: 'select', value: t.staff_id ?? '', options: [{ value: '', label: 'Nobody yet' }, ...staff.map((s) => ({ value: s.id, label: s.name })), ...gone] },
		{
			name: 'repeats', label: 'How often', type: 'select', value: t.repeats ?? '',
			options: Object.entries(REPEATS).map(([value, label]) => ({ value, label })),
			hint: 'One that comes back is written down again when it is ticked done.'
		},
		...(n && t.about_kind && t.about_id
			? [
				{ name: 'about_kind', label: 'About', type: 'select' as const, value: t.about_kind, options: [{ value: t.about_kind, label: n.text }, { value: '', label: 'Nothing in particular' }] },
				{ name: 'about_id', label: '', type: 'hidden' as const, value: t.about_id }
			]
			: []),
		{ name: 'notes', label: 'Notes', type: 'textarea', max: NOTES, value: t.notes }
	];
}
function said(f: FormData): Said {
	const kind = str(f, 'about_kind', 40);
	return {
		title: str(f, 'title', TITLE), notes: str(f, 'notes', NOTES), due_on: str(f, 'due_on', 10) || null, repeats: str(f, 'repeats', 10) as Repeat,
		staff_id: intOf(f, 'staff_id'), about_kind: kind, about_id: kind || !f.has('about_kind') ? intOf(f, 'about_id') : null
	};
}
const KEYS = ['title', 'notes', 'due_on', 'repeats', 'staff_id', 'about_kind', 'about_id'];
const again = (f: FormData) => Object.fromEntries(KEYS.map((k) => [k, String(f.get(k) ?? '')]));
const done = async (ctx: PageContext & { form: FormData }) => {
	const r = await finishTask(ctx, intOf(ctx.form, 'id') ?? 0);
	return r.ok ? { ok: true, message: r.next ? `Done. The next one is due ${day(`${r.next.due_on}T12:00:00Z`, 'UTC')}.` : 'Done.' } : r;
};

/** "Add a task" on a record, or the ones it has. */
async function links(ctx: Pick<HookContext, 'db'>, kind: string, id: number): Promise<BlockLink[]> {
	const n = (await about(ctx.db, kind, id)).length;
	return [
		...(n ? [{ label: n === 1 ? '1 task to do' : `${n} tasks to do`, href: `${HOME}?show=all&kind=${kind}&id=${id}` as const }] : []),
		{ label: 'Add a task', href: `${HOME}/add?kind=${kind}&id=${id}` }
	];
}

async function list(ctx: PageContext) {
	const q = ctx.url.searchParams, asked = q.get('show') as View, view: View = Object.hasOwn(VIEWS, asked) ? asked : 'mine', today = toDay(ctx.now, ctx.zone);
	const kind = q.get('kind') ?? '', id = intOf(q, 'id'), of = kind && id ? { sql: ' AND t.about_kind = ? AND t.about_id = ?', args: [kind, id] } : null;
	const rows = await tasksWhere(ctx.db, `${WHERE[view]}${of?.sql ?? ''}`, [...(view === 'mine' ? [ctx.staffId] : []), ...(of?.args ?? [])]);
	if (view === 'done') rows.sort((a, b) => String(b.done_at).localeCompare(String(a.done_at)));
	const name = await namesOf(ctx, [...rows, ...(of ? [{ about_kind: kind, about_id: id }] : [])]), here = of ? name({ about_kind: kind, about_id: id }) : null;
	const EMPTY: Record<View, string> = { mine: 'Nothing for you to do.', all: 'Nothing to do.', nobody: 'Every task has somebody.', done: 'Nothing done yet.' };
	return {
		title: 'Tasks', intro: here ? `About ${here.text}.` : 'What there is to do, by when, and whose it is.',
		...(here ? { up: { label: here.text, href: here.href } } : {}),
		blocks: [
			{ type: 'links' as const, head: true, items: [{ label: 'Add a task', href: `${HOME}/add${of ? `?kind=${kind}&id=${id}` : ''}`, primary: true }] },
			{
				type: 'links' as const, style: 'choices' as const, label: 'Show',
				items: (Object.keys(VIEWS) as View[]).map((v) => ({ label: VIEWS[v], href: `${HOME}?show=${v}${of ? `&kind=${kind}&id=${id}` : ''}`, ...(v === view ? { current: true } : {}) }))
			},
			{
				type: 'table' as const, caption: VIEWS[view], columns: ['Task', view === 'done' ? 'Done' : 'By', 'Who', 'About'], empty: EMPTY[view],
				rows: rows.map((t) => {
					const n = name(t), actions: RowAction[] = t.done_at ? [] : [{ label: 'Done', action: 'done', values: { id: t.id }, name: `Done: ${t.title.slice(0, 60)}` }];
					if (!t.done_at && !t.staff_id) actions.push({ label: 'I’ll do it', action: 'take', values: { id: t.id }, name: `I’ll do it: ${t.title.slice(0, 60)}` });
					return {
						cells: [
							{ text: t.title, href: `${HOME}/task?id=${t.id}`, ...(t.repeats ? { note: REPEATS[t.repeats] } : {}) },
							t.done_at ? { text: when(t.done_at, ctx.zone), note: t.doer ?? 'An app or a workflow' } : dueWords(t, today), t.who ?? 'Nobody yet', n ? { text: n.text, href: n.href } : ''
						],
						actions
					};
				})
			}
		]
	};
}

const what: Record<string, Box> = {
	notes: textBox('notes', NOTES), due_on: dayBox('due_on', 'The day it is due.'), staff_id: idBox('staff_id', 'Who of the staff does it.'),
	repeats: oneBox('repeats', Object.keys(REPEATS).filter(Boolean), 'How often it comes back; left out, once.'),
	about_kind: textBox('about_kind', 40, 'What it is about: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`.'),
	about_id: wholeBox('about_id', 1, 2_000_000_000, 'The id of what it is about.')
};
export const tasks: Plugin = withPageApi({
	id: ID,
	name: 'Tasks',
	description: 'What the staff have to do: whose it is, by when, and the booking, item or person it is about.',
	version: 1,
	category: 'People',
	bestFor: ['everyone'],
	icon: 'hands',
	adds: [
		'A list of what is yours to do, and what is nobody’s yet', '“Add a task” on every record’s page, and what is still to do about it',
		'Tasks that come back every day, week or month', 'A line under the bell on the day'
	],
	worksWith: [{ id: 'calendar', line: 'tasks stand on the day they are due.' }],
	migrations,
	autoEmails: [{
		key: 'due', on: false, label: 'A task is due today', when: 'The day a task is due', to: 'Whoever it was given to', without: 'It still shows on Home and under the bell.',
		subject: 'Due today: {{task}}', body: 'Hello {{name}},\n\n{{task}} is due today.\n\n{{notes}}\n\n{{business}}',
		placeholders: [{ key: 'name', label: 'whose it is' }, { key: 'task', label: 'what is to be done' }, { key: 'notes', label: 'its notes' }]
	}],
	events: [
		{ type: 'added', label: 'A task is added (Tasks plugin)', actions: ['task_added'], about: 'task' },
		{ type: 'changed', label: 'A task is changed (Tasks plugin)', actions: ['task_changed'], about: 'task' },
		{ type: 'due', label: 'A task is due today (Tasks plugin)', actions: ['due_tasks_due'], about: 'task' },
		{ type: 'done', label: 'A task is done (Tasks plugin)', actions: ['task_done'], about: 'task' },
		{ type: 'reopened', label: 'A task that was done is opened again (Tasks plugin)', actions: ['task_reopened'], about: 'task' },
		{ type: 'removed', label: 'A task is removed (Tasks plugin)', actions: ['task_removed'], about: 'task' }
	],
	menu: [{
		label: 'Tasks', href: HOME, group: 'counter', icon: 'hands', words: 'to do todo list chores checklist',
		sub: [{ label: 'Everybody’s', href: `${HOME}?show=all` }, { label: 'Nobody’s yet', href: `${HOME}?show=nobody` }, { label: 'Done', href: `${HOME}?show=done` }]
	}],
	homeWidgets, figures, reports,
	provides: {
		/** Tasks due between two days, for the Calendar: `{ from, to }` (days, to not included). */
		calendar: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { from?: unknown; to?: unknown };
			return (await tasksWhere(ctx.db, 't.done_at IS NULL AND t.due_on >= ? AND t.due_on < ?', [String(a.from ?? ''), String(a.to ?? '')], 500))
				.map((t) => ({ id: t.id, day: t.due_on!, what: 'Task', who: t.title, href: `${HOME}/task?id=${t.id}`, detail: t.who ?? 'Nobody yet', status: 'To do' }));
		}
	},
	hooks: {
		async waiting(ctx) {
			const n = await mineDue(ctx);
			return n ? { count: n, label: n === 1 ? 'task of yours is due' : 'tasks of yours are due', href: HOME } : null;
		},
		bookingLinks: (ctx, e) => links(ctx, 'booking', e.bookingId),
		recordLinks: (ctx, e) => links(ctx, e.kind, e.id),
		aboutLinks: (ctx, e) => (e.kind === 'task' ? [] : links(ctx, e.kind, e.id)),
		async bookingNotices(ctx, e) {
			const open = await about(ctx.db, 'booking', e.bookingId);
			return open.length ? [{
				tone: 'info' as const, title: open.length === 1 ? 'Something to do' : `${open.length} things to do`, text: open.slice(0, 5).map((t) => `${t.title}${t.who ? ` (${t.who})` : ''}`).join('; '),
				action: { label: open.length === 1 ? 'Open the task' : 'Open the tasks', href: open.length === 1 ? `${HOME}/task?id=${open[0].id}` : `${HOME}?show=all&kind=booking&id=${e.bookingId}` }
			}] : [];
		},
		async find(ctx, e) {
			const rows = await tasksWhere(ctx.db, "t.done_at IS NULL AND lower(t.title) LIKE ? ESCAPE '\\'", [`%${e.words.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`], 6);
			const today = toDay(ctx.now, ctx.zone);
			return rows.length
				? { label: 'Tasks', rows: rows.map((t) => ({ label: t.title, note: `${dueWords(t, today)}${t.who ? `, ${t.who}` : ''}`, href: `${HOME}/task?id=${t.id}` as const, icon: 'hands' as const })) }
				: null;
		},
		async staffHolds(ctx, e) {
			const n = (await tasksWhere(ctx.db, 't.done_at IS NULL AND t.staff_id = ?', [e.staffId])).length;
			return n ? [{ key: 'tasks', count: n, label: n === 1 ? '1 task to do' : `${n} tasks to do`, then: 'give' as const, href: `${HOME}?show=all` }] : [];
		},
		async staffLeaves(ctx, e) {
			if (!e.keys.includes('tasks')) return;
			const mine = await tasksWhere(ctx.db, 't.done_at IS NULL AND t.staff_id = ?', [e.staffId]);
			for (const t of mine) {
				await ctx.db.run(`UPDATE ${T} SET staff_id = ? WHERE id = ?`, e.to?.id ?? null, t.id);
				await ctx.core.audit('task_changed', 'task', t.id, e.to ? { staff: e.to.id } : {});
			}
			return mine.length ? [`${mine.length === 1 ? '1 task is' : `${mine.length} tasks are`} ${e.to ? `${e.to.name}’s now` : 'nobody’s now: they are under Tasks, Nobody’s yet'}.`] : [];
		},
		async tick(ctx) {
			await followRecords(ctx, T, 'loose');
			await sayDue(ctx);
			await ctx.db.run(`DELETE FROM ${T} WHERE done_at < ?`, new Date(ctx.now.getTime() - KEEP * 86_400_000).toISOString());
		}
	},
	pages: inSiteWords({
		'': {
			load: list,
			actions: {
				done,
				async take(ctx) {
					const t = await taskOf(ctx.db, intOf(ctx.form, 'id') ?? 0);
					if (!t || t.done_at || t.staff_id) return { ok: false, message: t?.who ? `${t.who} has it already.` : 'That task isn’t here any more.' };
					const r = await changeTask(ctx, t.id, { ...t, staff_id: ctx.staffId });
					return r.ok ? { ok: true, message: 'It is yours.' } : r;
				}
			}
		},
		add: {
			async load(ctx) {
				const q = ctx.url.searchParams,
					kind = q.get('kind') ?? '',
					id = intOf(q, 'id'),
					n = kind && id ? (await namesOf(ctx, [{ about_kind: kind, about_id: id }]))({ about_kind: kind, about_id: id }) : null;
				return {
					title: 'Add a task', ...(n ? { intro: `About ${n.text}.` } : {}), up: n ? { label: n.text, href: n.href } : { label: 'Tasks', href: HOME },
					blocks: [{ type: 'form', action: 'add', submit: 'Add it', fields: await boxes(ctx, { staff_id: ctx.staffId, ...(n ? { about_kind: kind, about_id: id } : {}) }, n) }, ...(n ? [] : [{ type: 'text' as const, muted: true, text: 'Is it about a record, like a booking or a piece of gear? Open that page and choose “Add a task” there.' }])]
				};
			},
			actions: {
				async add(ctx) {
					const r = await addTask(ctx, said(ctx.form));
					return r.ok ? { redirect: `${HOME}/task?id=${r.id}&saved=1` } : refuse(r.message, r.field === 'about' ? 'about_id' : r.field, again(ctx.form));
				}
			}
		},
		task: {
			record: { kind: 'task', name: 'A task', named: namedBy('p_tasks_tasks', "title") },
			async load(ctx) {
				const t = await taskOf(ctx.db, intOf(ctx.url.searchParams, 'id') ?? 0);
				if (!t) return { title: 'No such task', up: { label: 'Tasks', href: HOME }, blocks: [{ type: 'text', text: 'It was removed, or done over a year ago.' }] };
				const n = (await namesOf(ctx, [t]))(t), today = toDay(ctx.now, ctx.zone), one = [{ id: t.id }];
				return {
					title: t.title, up: { label: 'Tasks', href: HOME },
					blocks: [
						...(ctx.url.searchParams.has('saved') ? [{ type: 'notice' as const, tone: 'ok' as const, title: 'Saved.' }] : []),
						{ type: 'facts', items: [
							{
								label: 'By', value: dueWords(t, today), ...(t.due_on && t.due_on < today && !t.done_at ? { flagged: true } : {})
							}, { label: 'Who does it', value: t.who ?? 'Nobody yet' }, { label: 'How often', value: REPEATS[t.repeats] },
							{ label: 'Written down', value: `${t.maker ?? 'An app or a workflow'}, ${when(t.created_at, ctx.zone)}` }, ...(t.done_at
								? [{ label: 'Done', value: `${t.doer ?? 'An app or a workflow'}, ${when(t.done_at, ctx.zone)}` }]
								: [])
						] },
						...(t.notes ? [{ type: 'text' as const, text: t.notes }] : []),
						...(n ? [{ type: 'links' as const, items: [{ label: `Open ${n.text}`, href: n.href }], style: 'plain' as const }] : []),
						...one.map(({ id }) =>
							({
								type: 'form' as const, action: t.done_at ? 'reopen' : 'done', submit: t.done_at ? 'Open it again' : 'Done',
								fields: [{ name: 'id', label: '', type: 'hidden' as const, value: id }]
							})),
						{
							type: 'fold', id: 'change', title: 'Change it',
							blocks: [{ type: 'form', action: 'save', submit: 'Save', fields: [{ name: 'id', label: '', type: 'hidden', value: t.id }, ...(await boxes(ctx, t, n))] }]
						},
						{
							type: 'fold', id: 'remove', title: 'Remove it',
							blocks: [{ type: 'form', action: 'remove', submit: 'Remove the task', tone: 'danger', fields: [{ name: 'id', label: '', type: 'hidden', value: t.id }] }]
						}
					]
				};
			},
			actions: {
				done,
				reopen: async (ctx) => { const r = await reopenTask(ctx, intOf(ctx.form, 'id') ?? 0); return r.ok ? { ok: true, message: 'It is open again.' } : r; },
				async save(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0, r = await changeTask(ctx, id, said(ctx.form));
					return r.ok ? { redirect: `${HOME}/task?id=${id}&saved=1` } : refuse(r.message, r.field === 'about' ? 'about_id' : r.field, again(ctx.form));
				},
				remove: async (ctx) => { const r = await removeTask(ctx, intOf(ctx.form, 'id') ?? 0); return r.ok ? { redirect: HOME } : r; }
			}
		}
	})
}, {
	scope: 'tasks',
	scopes: [
		{ key: 'tasks:read', label: 'Read tasks', hint: 'What the staff have to do, from Tasks.', permission: `${ID}.use` },
		{ key: 'tasks:write', label: 'Add, change and finish tasks', hint: 'And give one to somebody, or remove it.', permission: `${ID}.use` }
	],
	records: [{
		schema: 'Task', word: 'task', table: T, path: '/tasks',
		fields: {
			title: ['t.title', S.str], notes: ['t.notes', S.str], due_on: ['t.due_on', nullable({ type: 'string', format: 'date' })],
			repeats: ['t.repeats', { type: 'string', enum: Object.keys(REPEATS), description: 'Empty for one that is done once.' }], staff_id: ['t.staff_id', nullable(S.id)],
			who: ["coalesce((SELECT s.name FROM staff s WHERE s.id = t.staff_id), '')", S.str], about_kind: ['t.about_kind', S.str], about_id: ['t.about_id', nullable(S.id)],
			created_at: ['t.created_at', S.time], done_at: ['t.done_at', nullable(S.time)]
		},
		list: {
			op: 'listTasks', summary: 'List tasks', only: {
				state: {
					sql: "CASE WHEN t.done_at IS NULL THEN 'open' ELSE 'done' END = ?",
					param: { type: 'string', values: ['open', 'done'], description: 'Only what is still to do, or only what is done.' }
				},
				staff_id: { sql: 't.staff_id = ?', param: { type: 'integer', description: 'Only this person’s.' } },
				due_by: { sql: 't.due_on <= ?', param: { type: 'string', format: 'date', description: 'Only those due on this day or before.' } },
				about_kind: { sql: 't.about_kind = ?', param: { type: 'string', description: 'Only about this kind of record.' } },
				about_id: { sql: 't.about_id = ?', param: { type: 'integer', description: 'Only about the record with this id. Use it with `about_kind`.' } }
			}
		},
		get: { op: 'getTask', summary: 'One task' }
	}],
	acts: [
		{
			op: 'addTask', path: '/tasks', page: 'add', action: 'add', summary: 'Add a task',
			takes: { title: textBox('title', TITLE, 'What is to be done.', true), ...what }, answers: 'Task', which: 'made'
		},
		{
			op: 'updateTask', path: '/tasks/{id}', method: 'PATCH', page: 'task', action: 'save', id: 'id', idOf: 'The task.', summary: 'Change a task, or give it to somebody', description: 'What is left out stays as it is.',
			takes: { title: textBox('title', TITLE), ...what }, answers: 'Task', undoes: true,
			fill: async (ctx, id) => { const t = await taskOf(ctx.db, id ?? 0); return t ? Object.fromEntries(KEYS.map((k) => [k, t[k as keyof Task]])) : {}; }
		},
		{
			op: 'finishTask', path: '/tasks/{id}/done', page: 'task', action: 'done', id: 'id', idOf: 'The task.', summary: 'Tick a task done',
			description: 'One that repeats is written down again for its next day.', answers: 'Task', undoes: true
		},
		{ op: 'reopenTask', path: '/tasks/{id}/reopen', page: 'task', action: 'reopen', id: 'id', idOf: 'The task.', summary: 'Open a task again', answers: 'Task', undoes: true },
		{ op: 'removeTask', path: '/tasks/{id}', method: 'DELETE', page: 'task', action: 'remove', id: 'id', idOf: 'The task.', summary: 'Remove a task', undoes: true }
	]
});
