// Reports, dashboards and tracking. The figures themselves belong to whoever counts them (src/lib/server/figures.ts and each
// plugin's figures.ts): this plugin is the place to look at them. Reports: one page for every report, with any days, held
// against the days before, narrowed, as a file. Dashboards: pages people put together from the same figures. Tracking: goals,
// alerts when a figure crosses a line, and files sent by themselves. Nothing here keeps a number of its own.
import { plural } from '../../lib/format.ts';
import { findSettings } from '../../lib/find-setting.ts';
import type { Plugin } from '../../lib/plugin-api.ts';
import { mig } from '../kit.ts';
import { A, alertRows, checkAlerts } from './alerts.ts';
import { apiRoutes, apiSchemas, apiScopes } from './api.ts';
import { B, firstBoard, menuBoards, OLD_CARDS as L } from './boards.ts';
import { csvFile, oldDays, pdfFile, widgetFile } from './files.ts';
import { G } from './goals.ts';
import { homeWidgets } from './home.ts';
import { boardActions, boardPage, trackingActions, trackingPage } from './pages.ts';
import { allPage, menuSections, reportPage, ST, star } from './reports.ts';
import { idsFrom } from './rules.ts';
import { claimRun, R, runSchedules, SC, type ScheduleRow } from './sends.ts';

export { claimRun, runSchedules };
const ID = 'dashboards', SV = 'p_dashboards_saved';

export const dashboards: Plugin = {
	id: ID,
	name: 'Reports and dashboards',
	description: 'Every figure the program and its plugins count, in reports with any days beside the days before. Dashboards each person puts together, goals, alerts, and files sent by themselves.',
	version: 2,
	category: 'Reports',
	bestFor: ['everyone'],
	worksWith: [
		{ id: 'pricing', line: 'sales, money and what is owed' }, { id: 'workflows', line: 'an alert can start one' },
		{ id: 'semesters', line: 'a term can be counted, and held against the one before' },
		{ id: 'insights', line: 'its counts can be sent as a file too' }
	],
	icon: 'chart',
	adds: [
		'A report for each part of the work, with any days beside the days before or last year',
		'Dashboards of figures, charts and lists: ready-made ones, your own, and shared ones',
		'Goals for a month, a quarter or a year, and alerts when a figure crosses a line',
		'Any report as a CSV or a PDF, now or sent every day, week or month', 'Any figure on your Home'
	],
	autoEmails: [
		{
			key: 'report', label: 'Scheduled report', when: 'A report’s day and hour come', to: 'The staff it is set to go to',
			subject: 'Report: {{report}}', body: '{{report}}\n\nThe report is attached ({{file}}).\n\nSent {{schedule}} from Reports → Tracking.',
			placeholders: [{ key: 'report', label: 'its name' }, { key: 'file', label: 'the file’s name' }, { key: 'schedule', label: 'how often' }]
		},
		{
			key: 'alert', on: false, label: 'Alert on a figure', when: 'A figure crosses the line an alert was set at',
			to: 'The staff the alert tells', subject: '{{figure}}: {{value}}',
			body: '{{figure}} is {{value}} now.\n\nYou are told because of this alert: {{rule}}.\n\nIt speaks once, and again only after the figure has been back on the other side. Change it under Reports → Tracking.',
			placeholders: [{ key: 'figure', label: 'the figure’s name' }, { key: 'value', label: 'what it is now' }, { key: 'rule', label: 'the alert in words' }]
		}
	],
	events: [
		{ type: 'figure_alert_over', label: 'A figure is back within the line of its alert (Reports and dashboards plugin)', actions: ['figure_settled'] },
		{
			type: 'alert_changed', label: 'An alert on a figure is added, paused, resumed or removed (Reports and dashboards plugin)',
			actions: ['figure_alert_added', 'figure_alert_resumed', 'figure_alert_paused', 'figure_alert_removed']
		},
		{ type: 'goal_changed', label: 'A goal for a figure is set or removed (Reports and dashboards plugin)', actions: ['goal_set', 'goal_removed'] },
		{
			type: 'schedule_changed', label: 'A report sent by itself is added, paused, resumed or removed (Reports and dashboards plugin)',
			actions: ['report_schedule_added', 'report_schedule_paused', 'report_schedule_resumed', 'report_schedule_removed']
		},
		{ type: 'report_sent', label: 'A scheduled report goes out (Reports and dashboards plugin)', actions: ['report_sent'] },
		{ type: 'figure_alert', label: 'A figure crosses the line of an alert (Reports and dashboards plugin)', actions: ['figure_crossed'] }
	],
	migrations: [
		mig('001_dashboards', `CREATE TABLE ${L} (owner INTEGER NOT NULL, card TEXT NOT NULL, sort INTEGER NOT NULL, PRIMARY KEY (owner, card));
CREATE TABLE ${SV} (owner INTEGER PRIMARY KEY);
CREATE TABLE ${SC} (id INTEGER PRIMARY KEY, report TEXT NOT NULL, title TEXT NOT NULL, days INTEGER NOT NULL, freq TEXT NOT NULL, hour INTEGER NOT NULL, weekday INTEGER NOT NULL, recipients TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by INTEGER REFERENCES staff(id));
CREATE TABLE ${R} (id INTEGER PRIMARY KEY, schedule_id INTEGER NOT NULL, slot TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX p_dashboards_runs_once ON ${R}(schedule_id, slot)`),
		mig('002_reports', `CREATE TABLE ${ST} (staff_id INTEGER NOT NULL REFERENCES staff(id), report TEXT NOT NULL, PRIMARY KEY (staff_id, report));
CREATE TABLE ${B} (id INTEGER PRIMARY KEY, owner INTEGER REFERENCES staff(id), name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', shared INTEGER NOT NULL DEFAULT 0, first INTEGER NOT NULL DEFAULT 0, span TEXT NOT NULL DEFAULT '30', was TEXT NOT NULL DEFAULT 'before', layout TEXT, cards_of INTEGER, created_at TEXT, changed_at TEXT);
INSERT INTO ${B} (owner, name, about, shared, first, cards_of) SELECT owner, 'My dashboard', 'The cards you arranged before.', 0, 0, owner FROM ${SV} WHERE owner <> 0 AND owner IN (SELECT id FROM staff);
INSERT INTO ${B} (owner, name, about, shared, first, cards_of) SELECT NULL, 'Dashboard', 'What an administrator chose for everybody.', 1, 1, 0 FROM ${SV} WHERE owner = 0;
INSERT INTO ${ST} (staff_id, report) SELECT owner, 'board:' || CAST(id AS TEXT) FROM ${B} WHERE owner IS NOT NULL;
CREATE TABLE ${G} (id INTEGER PRIMARY KEY, figure TEXT NOT NULL, every TEXT NOT NULL, target DOUBLE PRECISION NOT NULL, most INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, created_by INTEGER REFERENCES staff(id));
CREATE UNIQUE INDEX p_dashboards_goals_one ON ${G}(figure, every);
CREATE TABLE ${A} (id INTEGER PRIMARY KEY, figure TEXT NOT NULL, span TEXT NOT NULL, how TEXT NOT NULL, than DOUBLE PRECISION NOT NULL, was TEXT NOT NULL, recipients TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'pending', value DOUBLE PRECISION, note TEXT NOT NULL DEFAULT '', checked_at TEXT, since TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES staff(id));
ALTER TABLE ${SC} ADD COLUMN span TEXT NOT NULL DEFAULT '';
ALTER TABLE ${SC} ADD COLUMN format TEXT NOT NULL DEFAULT 'csv';
ALTER TABLE ${SC} ADD COLUMN monthday INTEGER NOT NULL DEFAULT 1`)
	],
	menu: [
		{ label: 'Reports', href: '/p/dashboards/all', group: 'reports', icon: 'list', sub: menuSections },
		{ label: 'Dashboards', href: '/p/dashboards', group: 'reports', icon: 'chart', sub: menuBoards },
		{ label: 'Tracking', href: '/p/dashboards/tracking', group: 'reports', icon: 'star' }
	],
	homeWidgets,
	apiRoutes,
	apiSchemas,
	apiScopes,
	hooks: {
		/** Any report, by its name or what it answers. */
		async find(ctx, e) {
			const all = (await ctx.core.reports?.(ctx.staffId))?.sections() ?? [];
			const rows = all.flatMap((s) => s.reports.map((r) => ({ label: r.title, where: s.label, words: `${r.about} ${r.words}`, href: `/p/dashboards/report?name=${r.key}` })));
			return { label: 'Reports', rows: findSettings(rows, e.words).map((r) => ({ label: r.label, note: r.where, href: r.href, icon: 'chart' as const })) };
		},
		async staffHolds(ctx, e) {
			const mine = (await ctx.db.all<ScheduleRow>(`SELECT * FROM ${SC} ORDER BY id`)).filter((s) => idsFrom(s.recipients).includes(e.staffId)),
				alone = mine.filter((s) => idsFrom(s.recipients).length === 1).length;
			const alerts = (await alertRows(ctx.db)).filter((a) => a.created_by === e.staffId || idsFrom(a.recipients).includes(e.staffId)).length;
			return [
				{
					key: 'reports', count: mine.length, label: `${plural(mine.length, 'scheduled report')} sent to them`, then: 'give',
					href: '/p/dashboards/tracking',
					hint: alone
						? `Nobody else gets ${mine.length === 1 ? 'it' : alone === mine.length ? 'them' : `${alone === 1 ? 'one' : alone} of them`}: ${alone === 1 ? 'it is' : 'they are'} paused if you choose nobody.`
						: undefined
				},
				{
					key: 'alerts', count: alerts, label: `${plural(alerts, 'alert')} on figures that they set or get`, then: 'give',
					href: '/p/dashboards/tracking',
					hint: alerts ? 'An alert counts with the rights of whoever set it: it is paused if you choose nobody.' : undefined
				}
			];
		},
		async staffLeaves(ctx, e) {
			const said: string[] = [], without = (v: string) => [...new Set(idsFrom(v).flatMap((id) => (id !== e.staffId ? [id] : e.to ? [e.to.id] : [])))];
			let paused = 0, quiet = 0;
			if (!e.keys || e.keys.includes('reports')) for (const s of await ctx.db.all<ScheduleRow>(`SELECT * FROM ${SC}`)) {
				if (!idsFrom(s.recipients).includes(e.staffId)) continue;
				const now = without(s.recipients);
				if (!now.length && Number(s.active)) paused++;
				await ctx.db.run(`UPDATE ${SC} SET recipients = ?, active = ? WHERE id = ?`, now.join(','), now.length ? s.active : 0, s.id);
			}
			if (!e.keys || e.keys.includes('alerts')) for (const a of await alertRows(ctx.db)) {
				if (a.created_by !== e.staffId && !idsFrom(a.recipients).includes(e.staffId)) continue;
				const now = without(a.recipients), by = a.created_by === e.staffId ? e.to?.id ?? null : a.created_by, on = a.active && now.length && by ? 1 : 0;
				if (a.active && !on) quiet++;
				await ctx.db.run(`UPDATE ${A} SET recipients = ?, created_by = ?, active = ? WHERE id = ?`, now.join(','), by, on, a.id);
			}
			if (paused) said.push(`${plural(paused, 'scheduled report is', 'scheduled reports are')} paused: nobody is left to get ${paused === 1 ? 'it' : 'them'}.`);
			if (quiet) said.push(`${plural(quiet, 'alert is', 'alerts are')} paused: set ${quiet === 1 ? 'it' : 'them'} again under Tracking.`);
			return said;
		},
		async tick(ctx) {
			await runSchedules(ctx);
			await checkAlerts(ctx);
		}
	},
	files: {
		'report.csv': { make: csvFile },
		'report.pdf': { make: pdfFile },
		'widget.json': { make: widgetFile },
		/** The file the first Dashboard page had. */
		'figures.csv': {
			async make(ctx) {
				const made = await ctx.core.use<{ filename: string; csv: string }>('insights', 'report', { key: 'all', ...(await oldDays(ctx)), terms: ctx.terms });
				return made ? { filename: made.filename, type: 'text/csv', body: made.csv } : { filename: 'no-figures.txt', type: 'text/plain', body: 'Install Insights: the figures come from it.\r\n' };
			}
		}
	},
	pages: {
		'': { load: boardPage, actions: boardActions },
		all: { load: allPage, actions: { star } },
		report: { load: reportPage, actions: { star, put: boardActions.put, home: boardActions.home } },
		tracking: { load: trackingPage, actions: trackingActions },
		// The two pages there were before: their addresses still answer.
		default: { admin: true, load: async (ctx) => { const key = await firstBoard(ctx); return { redirect: `/p/dashboards?board=${key}${/^\d+$/.test(key) ? '&edit=1' : ''}` }; } },
		reports: { admin: true, load: async () => ({ redirect: '/p/dashboards/tracking' }) }
	}
};
