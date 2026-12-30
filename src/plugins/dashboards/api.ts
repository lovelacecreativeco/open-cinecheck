// Reports, dashboards and tracking in the API: what the pages show and do, by the same rules. A person signed in from an
// app sees what their role allows. A key is nobody: “Read every report” gives it every figure, and what belongs to a
// person (their dashboards, stars and alerts) is refused.
import type { ApiContext as Ctx } from '../../lib/types/plugin-context.ts';
import { Bad, fault, fields, listOf, mayAll, notFound, nullable, ok, oneOf, S, shape, textField } from '../../lib/api-kit.ts';
import { at } from '../../lib/addresses.ts';
import { EVERY, SPANS, WAS } from '../../lib/figures.ts';
import type { ApiAnswer, ApiCall, ApiParam, ApiRoute, ApiScope, HookContext, PageContext, ReportNow, StaffReports } from '../../lib/plugin-api.ts';
import type { Change } from '../../lib/widgets.ts';
import { alertRows, alertWords, dropAlert, HOW, setAlert, toggleAlert, type AlertRow } from './alerts.ts';
import { readAsking, type Asking } from './asking.ts';
import { arrangeBoard, boardBy, boardList, changeBoard, firstBoard, goalsOf, kindsFor, newBoard, openFirst, placedOn, removeBoard, type BoardHead } from './boards.ts';
import { boardPaper, fileName, paperCsv, paperPdf, reportPaper, widgetNow } from './files.ts';
import { dropGoal, OVER, setGoal, type GoalNow } from './goals.ts';
import { namedDays, setStar, starsOf } from './reports.ts';
import { FREQS, idsFrom, readSchedule } from './rules.ts';
import { offeredSends, removeSend, saveSend, SC, scheduleOf, sendNow, toggleSend, type ScheduleRow } from './sends.ts';

const ADMIN = 'dashboards.admin', READ = 'reports:read', WRITE = 'reports:write', MANAGE = 'reports:manage';

export const apiScopes: ApiScope[] = [
	{ key: READ, label: 'Read every report', hint: 'Every figure, money and names included, the shared dashboards, goals and what is sent by itself.', permission: 'reports' },
	{ key: WRITE, label: 'Make dashboards and alerts', hint: 'For a person signed in from an app: their own dashboards, stars and alerts.', permission: 'reports' },
	{ key: MANAGE, label: 'Set goals and schedule reports', hint: 'Goals for everybody, and reports emailed to staff every day, week or month.', permission: ADMIN }
];

const keysOf = <T extends object>(o: T) => Object.keys(o) as Array<Extract<keyof T, string>>;
const enumOf = (o: object, description?: string) => ({ type: 'string', enum: Object.keys(o), ...(description ? { description } : {}) });
const cents = 'Money in whole cents, a share in percent.';
const DATE = { type: 'string', format: 'date' };
const FIGURE_KEY = { type: 'string', maxLength: 90, description: 'Its `key` in `GET /figures`, like `core.picked_up`.' };
const figureProps = {
	key: S.str, label: S.str, about: { type: 'string', description: 'What it counts, in a sentence.' }, unit: { type: 'string', enum: ['number', 'money', 'percent', 'hours', 'days'] }, now: {
		...S.yes, description: 'How things stand now, whatever days are asked for.'
	}, section: S.str,
	value: { ...nullable({ type: 'number' }), description: cents }, shown: { type: 'string', description: 'As a person reads it: “$1,200.00”.' }, was: {
		...nullable({ type: 'number' }), description: 'The same over the days it is held against.'
	}, was_shown: nullable(S.str),
	change: { ...nullable({ type: 'number' }), description: 'As a share: 0.12 is 12% more.' }, good: {
		...nullable({ type: 'boolean' }), description: 'Whether the change is good news; null when it is neither.'
	},
	series: {
		...listOf({ type: 'number', nullable: true }), description: 'One number for each of `days.stretches`.'
	}, was_series: listOf({ type: 'number', nullable: true }), by: { ...listOf(S.str), description: 'What it can be told apart by.' }
};
const cell = {
	type: 'object',
	properties: { text: S.str, href: { type: 'string', description: 'The page it opens.' }, figure: { type: 'boolean', description: 'It is a number, to line up at the right.' } }
};
const boardProps = {
	board: {
		type: 'string', description: 'What to ask for it by: a name for a ready-made one, a number for the rest.'
	}, name: S.str, about: S.str, kind: {
		type: 'string', enum: ['made', 'mine', 'shared'], description: 'made: it came with the program.'
	}, shared: S.yes, first: { ...S.yes, description: 'It opens first for everybody who hasn’t chosen their own.' },
	span: enumOf(SPANS, 'The days it starts from.'), was: enumOf(WAS, 'What they are held against.'), may_change: S.yes
};
const goalProps = {
	id: S.id, figure: S.str, label: S.str, every: enumOf(OVER), period: {
		type: 'string', description: 'The stretch that runs now: “December 2026”.'
	}, target: { type: 'number', description: cents }, target_shown: S.str, most: { ...S.yes, description: 'It is one to stay under.' }, value: {
		...nullable({ type: 'number' }), description: cents
	}, shown: S.str,
	state: { type: 'string', enum: ['reached', 'ahead', 'behind', 'under', 'over', 'none'] }, words: S.str
};
const alertProps = {
	id: S.id, figure: S.str, words: {
		type: 'string', description: '“Overdue now is above 5”.'
	}, how: enumOf(HOW), than: { type: 'number', description: cents }, span: enumOf(SPANS), was: enumOf(WAS), state: {
		type: 'string', enum: ['pending', 'calm', 'alerting', 'error', 'paused']
	}, value: { ...nullable({ type: 'number' }), description: cents },
	note: {
		type: 'string', description: 'What is wrong with it, when something is.'
	}, since: nullable(S.time), checked_at: nullable(S.time), tells: { ...listOf(S.id), description: 'The members of staff.' }
};
const sendProps = {
	id: S.id, what: {
		type: 'string', description: 'As in `sendable`: `report/core.bookings`, `board/overview`.'
	}, title: S.str, format: { type: 'string', enum: ['pdf', 'csv'] }, span: S.str, freq: enumOf(FREQS), weekday: {
		type: 'integer', minimum: 1, maximum: 7, description: 'Weekly: 1 is Monday.'
	}, monthday: {
		type: 'integer', minimum: 1, maximum: 28, description: 'Monthly.'
	}, hour: { type: 'integer', minimum: 0, maximum: 23 }, to: { ...listOf(S.id), description: 'The members of staff.' }, on: S.yes
};
export const apiSchemas = {
	ReportSections: {
		type: 'object',
		properties: {
			sections: listOf({
				type: 'object',
				properties: {
					key: S.str, label: S.str,
					reports: listOf({ type: 'object', properties: { name: { type: 'string', description: 'What to ask for it by: `core.bookings`.' }, title: S.str, about: S.str, starred: S.yes } })
				}
			})
		}
	},
	ReportDays: {
		type: 'object', description: 'The days that were counted.',
		properties: {
			from: DATE, to: DATE, words: { type: 'string', description: '“last 30 days”.' }, dates: S.str,
			was: nullable({ type: 'object', properties: { from: DATE, to: DATE, words: S.str, stretches: listOf({ type: 'object', properties: { from: DATE, to: DATE, say: S.str } }) } }),
			every: enumOf(EVERY),
			stretches: { ...listOf({ type: 'object', properties: { from: DATE, to: DATE, label: S.str, say: S.str } }), description: 'What a chart has a point for.' }
		}
	},
	Figure: { type: 'object', description: 'A figure worked out.', properties: figureProps },
	FigurePart: {
		type: 'object', description: 'A figure by who or what it belongs to, the most first.',
		properties: {
			title: S.str, figure: S.str, unit: S.str, by: S.str, by_label: S.str,
			rows: listOf({
				type: 'object',
				properties: {
					key: { ...nullable(S.str), description: 'To narrow a report to it, with `only`. Null: it belongs to none.' }, label: S.str,
					href: nullable(S.str), value: nullable({ type: 'number' }), shown: S.str,
					share: { ...nullable({ type: 'number' }), description: 'Of the whole: 0.25 is a quarter.' }, was: nullable({ type: 'number' }),
					was_shown: nullable(S.str), change: nullable({ type: 'number' }), good: nullable({ type: 'boolean' })
				}
			}),
			more: nullable({ type: 'object', description: 'What isn’t in `rows`.', properties: { count: S.int, value: nullable({ type: 'number' }), shown: nullable(S.str) } })
		}
	},
	Report: {
		type: 'object',
		properties: {
			name: S.str, title: S.str, about: S.str, section: S.str, section_label: S.str, currency: S.str, at: S.time, days: shape('ReportDays'),
			figures: listOf(shape('Figure')), drawn: { ...nullable(S.str), description: 'The figure its chart is of.' },
			unfinished: { ...nullable(S.str), description: 'What isn’t counted yet, in words: while it says something, the sums are too small.' },
			parts: listOf(shape('FigurePart')),
			lists: listOf({
				type: 'object',
				properties: {
					key: S.str, title: S.str, about: S.str, columns: listOf(S.str),
					empty: { type: 'string', description: 'What to say when there is nothing in it.' }, rows: listOf(listOf(cell)),
					count: { ...S.int, description: 'How many there are in all.' }
				}
			}),
			filters: listOf({
				type: 'object', description: 'What it can be narrowed to.',
				properties: { by: S.str, label: S.str, chosen: nullable(S.str), options: listOf({ type: 'object', properties: { key: S.str, label: S.str } }) }
			})
		}
	},
	FigureList: {
		type: 'object',
		properties: {
			currency: S.str,
			figures: listOf({
				type: 'object',
				properties: {
					key: S.str, label: S.str, about: S.str, section: S.str, section_label: S.str, unit: S.str, average: S.yes, now: S.yes,
					by: listOf({ type: 'object', properties: { key: S.str, label: S.str } }),
					report: { ...nullable(S.str), description: 'The report it is on.' }
				}
			})
		}
	},
	FigureRead: { type: 'object', properties: { ...figureProps, currency: S.str, days: shape('ReportDays'), part: { ...nullable(shape('FigurePart')), description: 'With `by`.' } } },
	ReportStar: { type: 'object', required: ['name', 'on'], properties: { name: { type: 'string', maxLength: 90 }, on: S.yes } },
	Dashboards: { type: 'object', properties: { first: { type: 'string', description: 'The `board` that opens first.' }, dashboards: listOf(shape('Dashboard')) } },
	Dashboard: { type: 'object', properties: boardProps },
	DashboardWhole: {
		type: 'object',
		properties: {
			...boardProps, days: shape('ReportDays'),
			widgets: listOf({
				type: 'object',
				properties: {
					id: { type: 'string', description: 'Its place, for a step.' }, key: S.str, title: S.str,
					size: { type: 'string', enum: ['sixth', 'quarter', 'third', 'half', 'full'] }, choice: nullable(S.str), text: S.str,
					body: nullable(shape('HomeBody')), failed: S.yes
				}
			})
		}
	},
	DashboardWidgets: {
		type: 'object',
		properties: {
			widgets: listOf({
				type: 'object',
				properties: { key: S.str, title: S.str, about: S.str, section: S.str, sizes: listOf(S.str), choices: listOf({ type: 'object', properties: { key: S.str, label: S.str } }) }
			})
		}
	},
	NewDashboard: { type: 'object', properties: { name: { type: 'string', maxLength: 80 }, from: { type: 'string', maxLength: 40, description: 'The `board` to copy. Empty without it.' } } },
	DashboardChange: {
		type: 'object', minProperties: 1,
		properties: {
			name: { type: 'string', maxLength: 80 }, about: { type: 'string', maxLength: 300 }, span: enumOf(SPANS), was: enumOf(WAS),
			shared: { type: 'boolean', description: 'Everybody who may see reports sees it.' },
			first: { type: 'boolean', description: 'It opens first for everybody who hasn’t chosen their own: for an administrator.' }
		}
	},
	DashboardStep: {
		type: 'object', required: ['do'],
		properties: {
			do: { type: 'string', enum: ['add', 'remove', 'earlier', 'later', 'place', 'size', 'choose', 'words'] },
			id: { type: 'string', description: 'The widget on this dashboard, for every step but `add`.' },
			key: { type: 'string', description: 'Which one to add.' }, size: S.str, choice: S.str, text: S.str,
			before: { type: 'string', description: 'With `place`, the widget to go before. At the end without it.' }
		}
	},
	DashboardFirst: { type: 'object', required: ['board'], properties: { board: { type: 'string', maxLength: 40, description: 'Empty goes back to the usual one.' } } },
	Goals: { type: 'object', properties: { goals: listOf(shape('Goal')) } },
	Goal: { type: 'object', properties: goalProps },
	NewGoal: {
		type: 'object', required: ['figure', 'every', 'target'],
		properties: {
			figure: FIGURE_KEY, every: enumOf(OVER, 'When it starts again.'), target: { type: 'number', minimum: 0, description: cents },
			most: { type: 'boolean', description: 'Stay under it.' }
		}
	},
	FigureAlerts: { type: 'object', properties: { alerts: listOf(shape('FigureAlert')) } },
	FigureAlert: { type: 'object', properties: alertProps },
	NewFigureAlert: {
		type: 'object', required: ['figure', 'how', 'than'],
		properties: {
			figure: FIGURE_KEY, how: enumOf(HOW, 'above and below: the figure itself. rises and falls: its change, in percent.'),
			than: { type: 'number', description: cents }, span: enumOf(SPANS, 'The days it is counted over. 30 when left out.'),
			was: { type: 'string', enum: ['before', 'year'], description: 'What a change is held against.' },
			to: { ...listOf(S.int), description: 'Members of staff to tell: for an administrator. You, when left out.' }
		}
	},
	ReportSends: {
		type: 'object',
		properties: { sends: listOf(shape('ReportSend')), sendable: { ...listOf({ type: 'object', properties: { what: S.str, label: S.str, group: S.str } }), description: 'What can be sent.' } }
	},
	ReportSend: { type: 'object', properties: sendProps },
	NewReportSend: {
		type: 'object', required: ['what', 'freq', 'hour', 'to'],
		properties: {
			what: { type: 'string', maxLength: 100 }, format: { type: 'string', enum: ['pdf', 'csv'] },
			span: enumOf(SPANS, 'The last 7 days when left out.'), freq: sendProps.freq, weekday: sendProps.weekday, monthday: sendProps.monthday,
			hour: sendProps.hour, to: sendProps.to
		}
	}
};

/** The questions a report, a figure and a dashboard take, as their pages do. */
const ASK: ApiParam[] = [
	{ name: 'span', type: 'string', description: 'Which days. The last 30 when nothing is asked.', values: keysOf(SPANS) },
	{ name: 'from', type: 'string', format: 'date', description: 'Or the first day, with `to`.' }, { name: 'to', type: 'string', format: 'date', description: 'And the last.' },
	{ name: 'was', type: 'string', description: 'What to hold them against.', values: keysOf(WAS) },
	{ name: 'every', type: 'string', description: 'What a chart counts in. As fits the days when left out.', values: keysOf(EVERY) },
	{ name: 'only', type: 'string', description: 'Only what belongs to these: `category:3,group:12`, by a `key` from a part’s rows.' }
];
const NAME: ApiParam = { name: 'name', type: 'string', description: 'The report, as in `GET /reports`.' },
	BOARD: ApiParam = { name: 'board', type: 'string', description: 'The dashboard, as in `GET /dashboards`.' };

/** What else a call may see: a person by their role, a key by its scopes. */
const rightsOf = (call: ApiCall) => (permission: string) => mayAll(call, [permission]);
/** Who asks. A key owns nothing, so it is nobody's number and no administrator. */
function whose(ctx: Ctx, call: ApiCall): PageContext {
	const can = call.can ?? (() => false),
		core = {
			...ctx.core, reports: (id: number | null) => ctx.core.reports!(id || null, rightsOf(call)),
			audit: (action, entity, id, data) => ctx.core.audit(action, entity, id, { ...(data ?? {}), ...call.by })
		} as HookContext['core'];
	return { ...ctx, core, staffId: ctx.staffId ?? 0, staffRole: can(ADMIN) ? 'admin' : 'staff', can, url: new URL('/p/dashboards', ctx.origin || 'http://localhost') } as unknown as PageContext;
}
/** The reports they may see. A role without them never gets here: the scope asks for it. What a plugin keeps to administrators
 *  (what a booking earned) takes that plugin's own scope besides. */
async function seen(ctx: Ctx, call: ApiCall): Promise<StaffReports> { return (await ctx.core.reports!(ctx.staffId, rightsOf(call)))!; }
/** The days and the rest of a question, or a refusal that names what is wrong with it. */
async function question(ctx: Ctx, q: URLSearchParams, usual: { span?: string; was?: string } = {}): Promise<Asking> {
	oneOf(q, 'span', keysOf(SPANS)); oneOf(q, 'was', keysOf(WAS)); oneOf(q, 'every', keysOf(EVERY));
	const p = new URLSearchParams();
	for (const k of ['span', 'from', 'to', 'was', 'every', 'figure']) if (q.get(k)) p.set(k, q.get(k)!);
	for (const part of (q.get('only') ?? '').split(',').filter(Boolean)) {
		const at = part.indexOf(':');
		if (!/^[a-z][a-z0-9_]{0,40}$/.test(part.slice(0, at))) throw new Bad('`only` is like `category:3`.', 'only');
		p.set(`only.${part.slice(0, at)}`, part.slice(at + 1));
	}
	const a = readAsking(p, await namedDays(ctx.core), usual);
	if (a.wrong) throw new Bad(a.wrong, p.get('from') ? 'to' : 'from');
	return a;
}
const top = (q: URLSearchParams) => { const t = q.get('top'); if (t !== null && !/^[1-9]\d{0,3}$/.test(t)) throw new Bad('`top` is 1 to 1000.', 'top'); return Math.min(1000, Number(t ?? 10)); };
const TOP: ApiParam = { name: 'top', type: 'integer', description: 'How many rows each part has at most. 10 when left out, up to 1000.' };
const person = (ctx: Ctx, what: string) => (ctx.staffId === null ? fault(409, 'refused', `${what} belong to a person. Sign in from an app, or use the page.`) : null);
const refuse = (r: { message: string; field?: string }, what: string) =>
	(/isn’t here any more/.test(r.message) ? notFound(what) : r.field ? fault(422, 'invalid', r.message, r.field === 'report' ? 'what' : r.field) : fault(409, 'refused', r.message));
const missing = (what: string) => fault(404, 'not_found', `There is no such ${what} here: its plugin is off, or this role can’t see it.`);

const headOf = (b: BoardHead) => ({ board: b.key, name: b.name, about: b.about, kind: b.kind, shared: b.shared, first: b.first, span: b.span, was: b.was, may_change: b.may });
async function board(ctx: Ctx, call: ApiCall, key: string, status = 200): Promise<ApiAnswer> {
	const who = whose(ctx, call), reports = await seen(ctx, call), b = await boardBy(who, key.slice(0, 40));
	if (!b) return notFound('dashboard');
	const asking = await question(ctx, call.query, b), widgets = placedOn(b, kindsFor(reports, await goalsOf(who, reports))), out = [];
	for (const w of widgets) {
		const own = w.key.startsWith('core.'), now = own ? null : await widgetNow(who, reports, w, asking.ask, asking.query);
		out.push({ id: w.id, key: w.key, title: now?.title || w.title, size: w.size, choice: w.choice, text: w.text, body: now?.body ?? null, failed: now?.failed ?? false });
	}
	return ok({ ...headOf(b), days: (await reports.read([], asking.ask)).days, widgets: out }, status);
}
const goalOut = (g: GoalNow) =>
	({
		id: g.id, figure: g.figure, label: g.label, every: g.every, period: g.period, target: g.target, target_shown: g.target_shown,
		most: g.most, value: g.value, shown: g.shown, state: g.state, words: g.words
	});
const alertOut = (a: AlertRow, r: StaffReports) =>
	({
		id: a.id, figure: a.figure, words: alertWords(a, r), how: a.how, than: a.than, span: a.span, was: a.was,
		state: a.active ? a.state : 'paused', value: a.value, note: a.note, since: a.since, checked_at: a.checked_at,
		tells: idsFrom(a.recipients)
	});
/** The alerts somebody sees: the ones on figures they may see that they set or get, or all of them for an administrator and a key. */
async function alerts(ctx: Ctx, call: ApiCall) {
	const r = await seen(ctx, call), can = new Set(r.figures().map((f) => f.key)), all = ctx.staffId === null || !!call.can?.(ADMIN);
	return { r, rows: (await alertRows(ctx.db)).filter((a) => can.has(a.figure) && (all || a.created_by === ctx.staffId || idsFrom(a.recipients).includes(ctx.staffId!))) };
}
async function onAlert(ctx: Ctx, call: ApiCall, how: (who: PageContext) => Promise<{ ok: boolean; message: string }>): Promise<ApiAnswer> {
	const no = person(ctx, 'Alerts');
	if (no) return no;
	const a = (await alerts(ctx, call)).rows.find((x) => x.id === call.id);
	if (!a) return notFound('alert');
	if (a.created_by !== ctx.staffId && !call.can?.(ADMIN)) return fault(409, 'refused', 'Whoever set this alert changes it, or an administrator.');
	const r = await how(whose(ctx, call)), now = (await alerts(ctx, call)).rows.find((x) => x.id === call.id) ?? a;
	return r.ok ? ok(alertOut(now, await seen(ctx, call))) : refuse(r, 'alert');
}
const sendOut = (s: ScheduleRow, title?: string) =>
	({
		id: Number(s.id), what: s.report, title: title ?? s.title, format: s.format === 'pdf' ? 'pdf' : 'csv', span: s.span || String(s.days),
		freq: s.freq, weekday: Number(s.weekday), monthday: Number(s.monthday), hour: Number(s.hour), to: idsFrom(s.recipients),
		on: !!Number(s.active)
	});
async function onSend(ctx: Ctx, call: ApiCall, how: (who: PageContext, s: ScheduleRow) => Promise<{ ok: boolean; message: string }>): Promise<ApiAnswer> {
	const s = await scheduleOf(ctx.db, call.id);
	if (!s) return notFound('scheduled report');
	const r = await how(whose(ctx, call), s);
	return r.ok ? ok(sendOut((await scheduleOf(ctx.db, call.id)) ?? s)) : refuse(r, 'scheduled report');
}
const links = (r: ReportNow) =>
	({
		parts: r.parts.map((p) => ({ ...p, rows: p.rows.map((x) => ({ ...x, href: x.href && at(x.href) })) })),
		lists: r.lists.map((l) => ({ ...l, rows: l.rows.map((row) => row.map((c) => (c.href ? { ...c, href: at(c.href) } : c))) }))
	});

const FROM = 'From the Reports and dashboards plugin (404 while it isn’t installed).', BOARD_ID = 'The dashboard’s number, its `board`. A ready-made one has a name instead: copy it first.';
/** Everything the pages do, for a program. */
export const apiRoutes: ApiRoute[] = [
	{
		op: 'listReports', method: 'GET', path: '/reports', scope: READ, summary: 'Every report', description: `${FROM} In its sections, with what is installed and this role may see.`, ok: {
			status: 200, schema: 'ReportSections'
		},
		async run(ctx, call) {
			const stars = await starsOf(ctx.db, ctx.staffId);
			return ok({
				sections: (await seen(ctx, call)).sections().map((s) =>
					({ key: s.key, label: s.label, reports: s.reports.map((r) => ({ name: r.key, title: r.title, about: r.about, starred: stars.has(r.key) })) }))
			});
		}
	},
	{
		op: 'getReport', method: 'GET', path: '/report', scope: READ, summary: 'One report, over any days', description: 'Its figures beside the days before, who and what they are made of, and its lists.', ok: { status: 200, schema: 'Report' },
		query: [NAME, ...ASK, { name: 'figure', type: 'string', description: 'The figure `drawn` and its parts are about, when it has several.' }, TOP],
		async run(ctx, call) {
			const { query } = call;
			const reports = await seen(ctx, call), r = await reports.report((query.get('name') ?? '').slice(0, 90), { ...(await question(ctx, query)).ask, top: top(query) });
			if (!r) return missing('report');
			const { key, ...rest } = r;
			return ok({ name: key, ...rest, ...links(r), currency: reports.currency });
		}
	},
	{
		op: 'getReportFile', method: 'GET', path: '/report-file', scope: READ, summary: 'A report or a dashboard as a PDF or a CSV', description: 'In `base64`, as the page’s buttons make it: to keep, or to attach to an email.', ok: { status: 200, schema: 'Paper' },
		query: [{ ...NAME, description: 'The report. Or a dashboard, in `board`.' }, BOARD, { name: 'format', type: 'string', description: 'pdf when left out.', values: ['pdf', 'csv'] }, ...ASK],
		async run(ctx, call) {
			const { query } = call,
				csv = oneOf(query, 'format', ['pdf', 'csv'] as const) === 'csv',
				who = whose(ctx, call),
				reports = await seen(ctx, call),
				key = query.get('board'),
				b = key ? await boardBy(who, key.slice(0, 40)) : null;
			const asking = await question(ctx, query, b ?? {}), r = key ? null : await reports.report((query.get('name') ?? '').slice(0, 90), { ...asking.ask, top: csv ? 1000 : 25 });
			const p = b ? await boardPaper(who, reports, b, asking.ask) : r ? reportPaper(r, reports, ctx.zone) : null;
			if (!p) return missing(key ? 'dashboard' : 'report');
			if (csv) return ok({ filename: fileName(p.title, 'csv'), base64: Buffer.from(paperCsv(p)).toString('base64') });
			const made = await paperPdf(ctx.core, p);
			return made.ok ? ok({ filename: fileName(p.title, 'pdf'), base64: Buffer.from(made.pdf).toString('base64') }) : fault(409, 'refused', made.message);
		}
	},
	{
		op: 'listFigures', method: 'GET', path: '/figures', scope: READ, summary: 'Every figure there is', description: 'What each counts, what it can be told apart by, and the report it is on.', ok: { status: 200, schema: 'FigureList' },
		async run(ctx, call) {
			const r = await seen(ctx, call);
			return ok({
				currency: r.currency,
				figures: r.figures().map((f) =>
					({ key: f.key, label: f.label, about: f.about, section: f.section, section_label: f.section_label, unit: f.unit, average: f.average, now: f.now, by: f.by, report: f.report }))
			});
		}
	},
	{
		op: 'getFigure', method: 'GET', path: '/figure', scope: READ, summary: 'One figure, over any days', description: 'The number a program or a workflow decides by. `by` also says who or what it is made of.', ok: { status: 200, schema: 'FigureRead' },
		query: [
			{ name: 'figure', type: 'string', description: 'Its `key` in `GET /figures`, like `core.overdue`.' },
			{ name: 'by', type: 'string', description: 'One of its `by`, like `model`.' }, ...ASK, TOP
		],
		async run(ctx, call) {
			const { query } = call;
			const r = await seen(ctx, call), key = (query.get('figure') ?? '').slice(0, 90), known = r.figures().find((f) => f.key === key), by = query.get('by');
			if (!known) return missing('figure');
			if (by && !known.by.some((x) => x.key === by)) throw new Bad(known.by.length ? `It can be told apart by ${known.by.map((x) => x.key).join(', ')}.` : 'It can’t be told apart by anything.', 'by');
			const { ask: { figure: _, ...ask } } = await question(ctx, query),
				{ days, figures: [f] } = await r.read([key], ask),
				part = by ? (await r.part(key, by, { ...ask, top: top(query) }))?.part : null;
			return ok({ ...f, currency: r.currency, days, part: part ? { ...part, rows: part.rows.map((x) => ({ ...x, href: x.href && at(x.href) })) } : null });
		}
	},
	{
		op: 'starReport', method: 'POST', path: '/reports/star', scope: WRITE, writes: true, undoes: true, summary: 'Star a report, or take its star off', description: 'Starred ones stand on top for the person signed in.', body: 'ReportStar', ok: { status: 200, schema: 'Said' },
		async run(ctx, call) {
			const v = fields(call.body, ['name', 'on']), name = textField(v, 'name', 90, true)!, no = person(ctx, 'Stars');
			if (typeof v.on !== 'boolean') throw new Bad('`on` is true or false.', 'on');
			if (no) return no;
			const r = await setStar(whose(ctx, call), name, v.on);
			return r.ok ? ok({ message: r.message }) : missing('report');
		}
	},
	{
		op: 'listDashboards', method: 'GET', path: '/dashboards', scope: READ, summary: 'The dashboards', description: 'The ready-made ones, the shared ones, and the ones of whoever is signed in.', ok: { status: 200, schema: 'Dashboards' },
		async run(ctx, call) { const who = whose(ctx, call); return ok({ first: await firstBoard(who), dashboards: (await boardList(who, await seen(ctx, call))).map(headOf) }); }
	},
	{
		op: 'getDashboard', method: 'GET', path: '/dashboard', scope: READ, summary: 'One dashboard, with what each widget shows',
		ok: { status: 200, schema: 'DashboardWhole' }, query: [BOARD, ...ASK],
		run: async (ctx, call) => board(ctx, call, call.query.get('board') || (await firstBoard(whose(ctx, call))))
	},
	{
		op: 'listDashboardWidgets', method: 'GET', path: '/dashboard-widgets', scope: READ, summary: 'What a dashboard can hold', ok: { status: 200, schema: 'DashboardWidgets' },
		async run(ctx, call) {
			const r = await seen(ctx, call);
			return ok({
				widgets: kindsFor(r, await goalsOf(whose(ctx, call), r)).map((k) => ({ key: k.key, title: k.title, about: k.about, section: k.section, sizes: k.sizes, choices: k.choices ?? [] }))
			});
		}
	},
	{
		op: 'addDashboard', method: 'POST', path: '/dashboards', scope: WRITE, writes: true, summary: 'Make a dashboard', description: 'For the person signed in: an empty one, or a copy.', body: 'NewDashboard', ok: {
			status: 201, schema: 'DashboardWhole'
		},
		async run(ctx, call) {
			const v = fields(call.body || '{}', ['name', 'from']), name = textField(v, 'name', 80) ?? '', from = textField(v, 'from', 40), no = person(ctx, 'Dashboards');
			if (no) return no;
			const r = await newBoard(whose(ctx, call), { name, from: from || undefined });
			return r.ok ? board(ctx, call, r.id, 201) : refuse(r, 'dashboard');
		}
	},
	{
		op: 'changeDashboard', method: 'PATCH', path: '/dashboards/{id}', scope: WRITE, writes: true, undoes: true, idOf: BOARD_ID, summary: 'Rename a dashboard, share it, or choose its days', body: 'DashboardChange', ok: {
			status: 200, schema: 'DashboardWhole'
		},
		async run(ctx, call) {
			const v = fields(call.body, ['name', 'about', 'span', 'was', 'shared', 'first']),
				no = person(ctx, 'Dashboards'),
				flag = (k: 'shared' | 'first') => { if (v[k] !== undefined && typeof v[k] !== 'boolean') throw new Bad(`\`${k}\` is true or false.`, k); return v[k] as boolean | undefined; };
			const o = { name: textField(v, 'name', 80), about: textField(v, 'about', 300), span: textField(v, 'span', 20), was: textField(v, 'was', 10), shared: flag('shared'), first: flag('first') };
			if (no) return no;
			const r = await changeBoard(whose(ctx, call), String(call.id), o);
			return r.ok ? board(ctx, call, r.id) : refuse(r, 'dashboard');
		}
	},
	{
		op: 'arrangeDashboard', method: 'POST', path: '/dashboards/{id}/arrange', scope: WRITE, writes: true, undoes: true, idOf: BOARD_ID, summary: 'Take one step in arranging a dashboard', description: 'Add, move, resize or remove a widget, as on its page.', body: 'DashboardStep', ok: {
			status: 200, schema: 'DashboardWhole'
		},
		async run(ctx, call) {
			const v = fields(call.body, ['do', 'id', 'key', 'size', 'choice', 'text', 'before']),
				no = person(ctx, 'Dashboards'),
				step = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string'));
			if (!step.do) throw new Bad('Say what to `do`.', 'do');
			if (no) return no;
			const r = await arrangeBoard(whose(ctx, call), await seen(ctx, call), String(call.id), { ...step, before: step.before || null } as unknown as Change);
			return r.ok ? board(ctx, call, String(call.id)) : refuse(r, 'dashboard');
		}
	},
	{
		op: 'openDashboardFirst', method: 'POST', path: '/dashboards/first', scope: WRITE, writes: true, undoes: true, summary: 'Choose the dashboard that opens first', description: 'For the person signed in.', body: 'DashboardFirst', ok: { status: 200, schema: 'Said' },
		async run(ctx, call) {
			const key = textField(fields(call.body, ['board']), 'board', 40) ?? '', no = person(ctx, 'Dashboards');
			if (no) return no;
			const r = await openFirst(whose(ctx, call), key);
			return r.ok ? ok({ message: r.message }) : refuse(r, 'dashboard');
		}
	},
	{
		op: 'deleteDashboard', method: 'DELETE', path: '/dashboards/{id}', scope: WRITE, writes: true, undoes: true, idOf: BOARD_ID, summary: 'Delete a dashboard', description: 'The numbers on it belong to the reports and stay.', ok: { status: 200, schema: 'Said' },
		async run(ctx, call) {
			const no = person(ctx, 'Dashboards');
			if (no) return no;
			const r = await removeBoard(whose(ctx, call), String(call.id));
			return r.ok ? ok({ message: r.message }) : refuse(r, 'dashboard');
		}
	},
	{
		op: 'listGoals', method: 'GET', path: '/goals', scope: READ, summary: 'The goals, and how each stands',
		ok: { status: 200, schema: 'Goals' }, run: async (ctx, call) => ok({ goals: (await goalsOf(ctx, await seen(ctx, call))).map(goalOut) })
	},
	{
		op: 'setGoal', method: 'POST', path: '/goals', scope: MANAGE, writes: true, undoes: true, summary: 'Set a goal', description: 'One for each figure and stretch: setting it again changes the number.', body: 'NewGoal', ok: { status: 201, schema: 'Goal' },
		async run(ctx, call) {
			const v = fields(call.body, ['figure', 'every', 'target', 'most']), reports = await ctx.core.reports!(ctx.staffId);
			if (typeof v.target !== 'number') throw new Bad('`target` is a number.', 'target');
			if (!reports) return missing('figure');
			const r = await setGoal(whose(ctx, call), reports, { figure: textField(v, 'figure', 90, true)!, every: textField(v, 'every', 10, true)!, target: v.target, most: v.most === true });
			return r.ok ? ok(goalOut((await goalsOf(ctx, reports)).find((g) => g.id === r.id)!), 201) : refuse(r, 'goal');
		}
	},
	{
		op: 'deleteGoal', method: 'DELETE', path: '/goals/{id}', scope: MANAGE, writes: true, undoes: true, idOf: 'The goal.', summary: 'Take a goal away', ok: { status: 200, schema: 'Said' },
		async run(ctx, call) { const r = await dropGoal(whose(ctx, call), call.id); return r.ok ? ok({ message: r.message }) : notFound('goal'); }
	},
	{
		op: 'listFigureAlerts', method: 'GET', path: '/figure-alerts', scope: READ, summary: 'The alerts on figures',
		description: 'The ones the person signed in set or gets; all of them for an administrator and a key.',
		ok: { status: 200, schema: 'FigureAlerts' },
		run: async (ctx, call) => { const { r, rows } = await alerts(ctx, call); return ok({ alerts: rows.map((a) => alertOut(a, r)) }); }
	},
	{
		op: 'addFigureAlert', method: 'POST', path: '/figure-alerts', scope: WRITE, writes: true, summary: 'Be told when a figure crosses a line', description: 'It counts with the rights of the person who sets it, speaks once when the line is crossed, and raises `figure_alert`, which a workflow can start from.', body: 'NewFigureAlert', ok: { status: 201, schema: 'FigureAlert' },
		async run(ctx, call) {
			const v = fields(call.body, ['figure', 'how', 'than', 'span', 'was', 'to']), figure = textField(v, 'figure', 90, true)!, no = person(ctx, 'Alerts');
			if (typeof v.than !== 'number') throw new Bad('`than` is a number.', 'than');
			if (v.to !== undefined && (!Array.isArray(v.to) || !v.to.every((x) => Number.isInteger(x)))) throw new Bad('`to` is a list of ids.', 'to');
			if (no) return no;
			const to = (v.to as number[] | undefined) ?? [ctx.staffId!], reports = await seen(ctx, call);
			if (!call.can?.(ADMIN) && to.some((id) => id !== ctx.staffId)) return fault(409, 'refused', 'Only an administrator sets an alert for somebody else.');
			const r = await setAlert(
				whose(ctx, call), reports,
				{ figure, how: textField(v, 'how', 10, true)!, than: v.than, span: textField(v, 'span', 20) ?? '30', was: textField(v, 'was', 10), to },
				(await ctx.core.staff()).map((s) => s.id)
			);
			return r.ok ? ok(alertOut((await alertRows(ctx.db)).find((a) => a.id === r.id)!, reports), 201) : refuse(r, 'alert');
		}
	},
	{
		op: 'pauseFigureAlert', method: 'POST', path: '/figure-alerts/{id}/pause', scope: WRITE, writes: true, undoes: true, idOf: 'The alert.',
		summary: 'Pause an alert', ok: { status: 200, schema: 'FigureAlert' },
		run: (ctx, call) => onAlert(ctx, call, (who) => toggleAlert(who, call.id, false))
	},
	{
		op: 'resumeFigureAlert', method: 'POST', path: '/figure-alerts/{id}/resume', scope: WRITE, writes: true, undoes: true,
		idOf: 'The alert.', summary: 'Turn an alert on again', description: 'It begins afresh.', ok: { status: 200, schema: 'FigureAlert' },
		run: (ctx, call) => onAlert(ctx, call, (who) => toggleAlert(who, call.id, true))
	},
	{
		op: 'deleteFigureAlert', method: 'DELETE', path: '/figure-alerts/{id}', scope: WRITE, writes: true, undoes: true, idOf: 'The alert.',
		summary: 'Take an alert away', description: 'Answers how it was.', ok: { status: 200, schema: 'FigureAlert' },
		run: (ctx, call) => onAlert(ctx, call, (who) => dropAlert(who, call.id))
	},
	{
		op: 'listReportSends', method: 'GET', path: '/report-sends', scope: MANAGE, summary: 'The reports that are sent by themselves', ok: { status: 200, schema: 'ReportSends' },
		async run(ctx, call) {
			const groups = await offeredSends(whose(ctx, call)), names = new Map(groups.flatMap((g) => g.options.map((o) => [o.value, o.label] as const)));
			return ok({
				sends: (await ctx.db.all<ScheduleRow>(`SELECT * FROM ${SC} ORDER BY id`)).map((s) => sendOut(s, names.get(s.report))),
				sendable: groups.flatMap((g) => g.options.map((o) => ({ what: o.value, label: o.label, group: g.label })))
			});
		}
	},
	{
		op: 'addReportSend', method: 'POST', path: '/report-sends', scope: MANAGE, writes: true, summary: 'Send a report every day, week or month', description: 'By email to staff, each with what they may see themselves.', body: 'NewReportSend', ok: { status: 201, schema: 'ReportSend' },
		async run(ctx, call) {
			const v = fields(call.body, ['what', 'format', 'span', 'freq', 'weekday', 'monthday', 'hour', 'to']),
				who = whose(ctx, call),
				names = new Map((await offeredSends(who)).flatMap((g) => g.options.map((o) => [o.value, o.label] as const)));
			if (!Array.isArray(v.to) || !v.to.every((x) => Number.isInteger(x))) throw new Bad('`to` is a list of ids.', 'to');
			const to = v.to as number[], staff = (await ctx.core.staff()).map((s) => s.id), odd = to.find((id) => !staff.includes(id));
			if (odd !== undefined) throw new Bad(`Nobody on the staff has the id ${odd}.`, 'to');
			const said: Record<string, unknown> = {
				report: v.what, format: v.format ?? 'pdf', span: v.span ?? '7', freq: v.freq, weekday: v.weekday ?? 1, monthday: v.monthday ?? 1,
				hour: v.hour, ...Object.fromEntries(to.map((id) => [`to_${id}`, 'yes']))
			};
			const r = readSchedule({ get: (k) => said[k], getAll: (k) => [said[k]] }, { reports: [...names.keys()], staffIds: staff });
			if (!r.ok) { const [field, message] = Object.entries(r.errors)[0]; return fault(422, 'invalid', message, field === 'report' ? 'what' : field); }
			return ok(sendOut((await scheduleOf(ctx.db, await saveSend(who, r.value, names.get(r.value.report)!)))!), 201);
		}
	},
	{
		op: 'sendReportNow', method: 'POST', path: '/report-sends/{id}/send', scope: MANAGE, writes: true, outside: true,
		idOf: 'The scheduled report.', summary: 'Send one now', description: 'Once a minute at most.',
		ok: { status: 200, schema: 'ReportSend' }, run: (ctx, call) => onSend(ctx, call, (who) => sendNow(who, call.id))
	},
	{
		op: 'pauseReportSend', method: 'POST', path: '/report-sends/{id}/pause', scope: MANAGE, writes: true, undoes: true,
		idOf: 'The scheduled report.', summary: 'Pause one', ok: { status: 200, schema: 'ReportSend' },
		run: (ctx, call) => onSend(ctx, call, async (who, s) => (Number(s.active) ? toggleSend(who, call.id) : { ok: true, message: '' }))
	},
	{
		op: 'resumeReportSend', method: 'POST', path: '/report-sends/{id}/resume', scope: MANAGE, writes: true, undoes: true,
		idOf: 'The scheduled report.', summary: 'Turn one on again', ok: { status: 200, schema: 'ReportSend' },
		run: (ctx, call) => onSend(ctx, call, async (who, s) => (Number(s.active) ? { ok: true, message: '' } : toggleSend(who, call.id)))
	},
	{
		op: 'deleteReportSend', method: 'DELETE', path: '/report-sends/{id}', scope: MANAGE, writes: true, undoes: true,
		idOf: 'The scheduled report.', summary: 'Take one away', description: 'Answers how it was. What was sent stays sent.',
		ok: { status: 200, schema: 'ReportSend' }, run: (ctx, call) => onSend(ctx, call, (who) => removeSend(who, call.id))
	}
];
