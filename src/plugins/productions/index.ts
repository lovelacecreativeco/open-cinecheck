// Productions: a production is sent for approval; an administrator approves it (a number is issued, never in
// sequence) or sends it back with a note. With "Require a production" on, nothing goes out on a booking until an
// approved production is linked to it: the scan waits, with a link to link one.
import type { Plugin } from '../../lib/plugin-api.ts';
import { day, mig, toDay, keptBy } from '../kit.ts';
import { fieldsFor, ordered } from './form.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { dimensions, figures, reports } from './figures.ts';
import { P, L, Q, A, M, type Prod, type Ctx, mayDecide, linkedTo, questionList } from './approve.ts';
import { D, prodFields } from './fields.ts';
import { draftPage, scenePage, linkPage } from './request-pages.ts';
import { listPage, viewPage } from './view-page.ts';
import { formPage, questionPage } from './question-pages.ts';

export {
	newNumber, approverRule, approveProduction, linkedTo, withdrawProduction, takeBackApproval, questionsOf, questionList, mayApprove
} from './approve.ts';

export const productions: Plugin = withPageApi({
	id: 'productions',
	name: 'Productions',
	description: 'Staff send a production for approval on a form the program shapes: questions once and for each scene, follow-ups, and answers that flag it for review. An approver gives it a number. Optionally, nothing goes out on a booking until an approved production is linked to it.',
	version: 1,
	category: 'Checkout',
	bestFor: ['education', 'high-school', 'higher-ed'],
	worksWith: [
		{ id: 'calendar', line: 'shoot days show on the week' },
		{ id: 'rosters', line: 'pick the class on the form: its students fill the crew, and its instructor can approve' },
		{ id: 'certifications', line: 'a production warns when someone on it lacks a certification its gear needs' }
	],
	icon: 'film',
	adds: [
		'A Productions page: send one, see what’s waiting',
		'The form: questions of seven kinds, asked once or for each scene, follow-ups, and answers that flag a production for review; ready-made sets to start from',
		'Who approves: anyone with Approve productions, or the class’s instructor (with Class rosters); two approvers for a flagged one',
		'Link a production to a booking, and optionally require one before checkout'
	],
	settings: [
		{ key: 'require', label: 'Require an approved production before anything goes out', type: 'boolean', default: false, hint: 'A scan on a booking with none linked waits, with a link to link one.' },
		{
			key: 'approvers', label: 'Who approves', type: 'text', default: 'any',
			options: [{ value: 'any', label: 'Anyone whose role has Approve productions' }, { value: 'instructor', label: 'The class’s instructor (with Class rosters)' }],
			hint: 'Administrators always can. Give a role Approve productions under Settings → Roles.'
		},
		{
			key: 'twoForFlagged', label: 'A flagged production needs two approvers', type: 'boolean', default: false,
			hint: 'Two different people approve one with a flagged answer. Where only one person besides the sender can approve, one approval is enough, and the production says so.'
		},
		{ key: 'prefix', label: 'Number prefix', type: 'text', default: 'P', hint: 'Letters before the number, like P-26-4817.' },
		{
			key: 'notify', label: 'Who is told when one is sent', type: 'text', default: '',
			hint: 'Email addresses, separated by commas: the people who approve, or a shared inbox. Leave empty to rely on their list on Home.'
		},
		{ key: 'tellSender', label: 'Email the sender when it is approved or sent back', type: 'boolean', default: true },
		{
			key: 'ownApproved', label: 'An approver’s own production is approved as they send it', type: 'boolean', default: true,
			hint: 'Never one with a flagged answer. Off: someone else always approves, so every production gets a second look.'
		},
		{ key: 'needDates', label: 'The first and last day are required', type: 'boolean', default: false },
		{ key: 'needAbout', label: '“What it is” is required', type: 'boolean', default: false }
	],
	permissions: [{ key: 'productions.approve', label: 'Approve productions', hint: 'Approve, send back and take back approvals. Administrators always can.', admin: true }],
	autoEmails: [
		{
			key: 'sent', label: 'Production to approve', when: 'A production is sent for approval',
			to: 'Who approves it, and the addresses in the plugin’s settings', subject: 'Production to approve: {{title}}',
			body: '“{{title}}” was sent for approval.\n\nOpen Productions to approve it or send it back.',
			placeholders: [{ key: 'title', label: 'its title' }]
		},
		{
			key: 'approved', label: 'Production approved', when: 'A production is approved', to: 'Who sent it', setting: 'tellSender',
			subject: 'Approved: {{title}} ({{number}})', body: '“{{title}}” is approved. Its number is {{number}}.',
			placeholders: [{ key: 'title', label: 'its title' }, { key: 'number', label: 'its number' }]
		},
		{
			key: 'returned', label: 'Production sent back', when: 'A production is sent back for changes', to: 'Who sent it',
			setting: 'tellSender', subject: 'Sent back: {{title}}', body: '“{{title}}” was sent back.\n\nWhat needs changing: {{note}}',
			placeholders: [{ key: 'title', label: 'its title' }, { key: 'note', label: 'what needs changing' }]
		}
	],
	events: [
		{ type: 'approval_given', label: 'One approval of a production is given (Productions plugin)', actions: ['production_approval_given'], about: 'production' },
		{ type: 'form_changed', label: 'The production form changes (Productions plugin)', actions: ['production_form_changed'] },
		{ type: 'sent', label: 'A production form comes in (Productions plugin)', actions: ['production_submitted'], about: 'production' },
		{ type: 'approved', label: 'A production is approved (Productions plugin)', actions: ['production_approved'], about: 'production' },
		{ type: 'sent_back', label: 'A production is sent back (Productions plugin)', actions: ['production_sent_back'], about: 'production' },
		{ type: 'linked', label: 'A booking is put on a production (Productions plugin)', actions: ['production_linked'], about: 'booking' }
	],
	migrations: [
		mig('001_productions', `CREATE TABLE ${P} (id INTEGER PRIMARY KEY, title TEXT NOT NULL, borrower_id INTEGER NOT NULL REFERENCES borrowers(id), starts_on TEXT, ends_on TEXT, about TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'returned', 'withdrawn')), number TEXT UNIQUE, note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at TEXT NOT NULL, decided_by INTEGER, decided_at TEXT);
CREATE TABLE ${L} (booking_id INTEGER PRIMARY KEY REFERENCES bookings(id), production_id INTEGER NOT NULL REFERENCES ${P}(id), linked_by INTEGER, linked_at TEXT NOT NULL);
CREATE INDEX ${L}_production ON ${L}(production_id)`),
		mig('002_answers', `ALTER TABLE ${P} ADD COLUMN answers TEXT NOT NULL DEFAULT '{}'`),
		mig('003_form', `CREATE TABLE ${Q} (id INTEGER PRIMARY KEY, section TEXT NOT NULL DEFAULT 'production', position INTEGER NOT NULL DEFAULT 0, label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text', choices TEXT NOT NULL DEFAULT '', required INTEGER NOT NULL DEFAULT 0, hint TEXT NOT NULL DEFAULT '', follow_of INTEGER, follow_when TEXT NOT NULL DEFAULT '', flag_when TEXT NOT NULL DEFAULT '', flag_note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE ${D} (id INTEGER PRIMARY KEY, created_by INTEGER, data TEXT NOT NULL, scenes TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
CREATE TABLE ${A} (production_id INTEGER NOT NULL, staff_id INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (production_id, staff_id));
CREATE TABLE ${M} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
ALTER TABLE ${P} ADD COLUMN form TEXT NOT NULL DEFAULT '';
ALTER TABLE ${P} ADD COLUMN scenes TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ${P} ADD COLUMN flags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ${P} ADD COLUMN class_id INTEGER;
ALTER TABLE ${P} ADD COLUMN class_name TEXT NOT NULL DEFAULT '';
ALTER TABLE ${P} ADD COLUMN crew TEXT NOT NULL DEFAULT '[]'`),
		// A draft keeps the questions it was started with, so a change to the form never moves its answers.
		mig('004_draft_form', `ALTER TABLE ${D} ADD COLUMN form TEXT NOT NULL DEFAULT ''`)
	],
	menu: [{
		label: 'Productions', href: '/p/productions', group: 'planning', icon: 'film',
		sub: [{ label: 'The form', href: '/p/productions/form' }, { label: 'As people see it', href: '/p/productions/preview' }]
	}],
	provides: {
		// Whether the class's instructor approves (the setting), so Class rosters can say which instructors no staff
		// account matches.
		instructorApproves: async (ctx) => ctx.settings.approvers === 'instructor',
		// Calendar's week: each shoot day of a production waiting or approved, from its first day to its last.
		calendar: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { from?: unknown; to?: unknown };
			const from = String(a.from ?? ''), to = String(a.to ?? '');
			if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
			const rows = await ctx.db.all<{ id: number; title: string; number: string | null; status: string; starts_on: string; ends_on: string | null; class_name: string; borrower: string }>(
				`SELECT p.id, p.title, p.number, p.status, p.starts_on, p.ends_on, p.class_name, b.name AS borrower FROM ${P} p JOIN borrowers b ON b.id = p.borrower_id
				 WHERE p.status IN ('submitted', 'approved') AND p.starts_on IS NOT NULL AND p.starts_on < ? AND coalesce(p.ends_on, p.starts_on) >= ? ORDER BY p.starts_on LIMIT 300`, to, from);
			const out: Array<{ day: string; what: string; who: string; href: string; detail: string; status: string }> = [];
			for (const r of rows)
				for (let d = r.starts_on > from ? r.starts_on : from,
					n = 0; d <= (r.ends_on ?? r.starts_on) && d < to && n < 31; d = new Date(Date.parse(d + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10), n++)
					out.push({
						day: d, what: 'Shoot day', who: r.number ? `${r.title} (${r.number})` : r.title, href: `/p/productions/view?id=${r.id}`,
						detail: r.class_name || r.borrower, status: r.status === 'approved' ? 'Approved' : 'Waiting for approval'
					});
			return out;
		}
	},
	pages: {
		'': listPage,
		draft: draftPage,
		form: formPage,
		question: questionPage,
		scene: scenePage,
		preview: {
			admin: true,
			async load(ctx) {
				const qs = await questionList(ctx);
				const sceneQs = ordered(qs, 'scene');
				return {
					title: 'The form, as people see it',
					intro: 'A preview: nothing here can be sent. The first part is asked once; the second, for each scene.',
					blocks: [
						{
							type: 'section', title: 'Asked once for the production',
							blocks: [{ type: 'form', id: 'preview-once', action: 'none', submit: 'Send for approval (preview)', fields: await prodFields(ctx, undefined, qs) }]
						},
						sceneQs.length
							? {
								type: 'section', title: 'Asked for each scene',
								blocks: [{
									type: 'form', id: 'preview-scene', action: 'none', submit: 'Add scene (preview)',
									layout: sceneQs.some((q) => q.kind === 'many') ? 'groups' : undefined,
									fields: [{ name: 'scene_name', label: 'Scene', type: 'text', max: 80, required: true, hint: 'A few words, like “Rooftop at night”.' }, ...fieldsFor(qs, 'scene')]
								}]
							}
							: { type: 'text', muted: true, text: 'No scene questions: a production has no scenes.' },
						{ type: 'links', style: 'plain', items: [{ label: 'Back to the form', href: '/p/productions/form' }] }
					]
				};
			},
			actions: {
				none: async () => ({ ok: false, message: 'This is a preview: nothing is sent. Send a real one from Productions.' })
			}
		},
		view: viewPage,
		link: linkPage
	},
	homeWidgets,
	dimensions, figures, reports,
	hooks: {
		keepsPerson: async (ctx, e) => [
			...(await keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${P} WHERE borrower_id IN (${q}) AND status = 'submitted'`, 'a production waiting for an answer')),
			...(e.before ? await keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${P} WHERE borrower_id IN (${q}) AND created_at >= ?`, 'a production sent since', e.before) : [])
		],
		// The production itself is the program's record; who was on it and what they wrote isn't.
		async forgetPerson(ctx, e) {
			await ctx.db.run(`UPDATE ${P} SET crew = '[]', answers = '{}', note = '' WHERE borrower_id = ?`, e.borrowerId);
		},
		// Who sent a production stays on it. A draft is nobody's record yet, so it can go to somebody else.
		async staffHolds(ctx, e) {
			const n = async (q: string) => Number((await ctx.db.get<{ n: number }>(q, e.staffId))?.n ?? 0);
			const drafts = await n(`SELECT count(*) AS n FROM ${D} WHERE created_by = ?`), back = await n(`SELECT count(*) AS n FROM ${P} WHERE status = 'returned' AND created_by = ?`);
			return [
				{ key: 'drafts', count: drafts, label: `${drafts} ${drafts === 1 ? 'production' : 'productions'} begun and not sent`, then: 'give' as const, hint: 'Only whoever began one sees it.' },
				{
					key: 'returned', count: back, label: `${back} ${back === 1 ? 'production' : 'productions'} sent back to them to change`,
					then: 'look' as const, href: '/p/productions' as const,
					hint: 'An administrator can change and send one again. It keeps who sent it first.'
				}
			];
		},
		async staffLeaves(ctx, e) {
			if (e.to) await ctx.db.run(`UPDATE ${D} SET created_by = ? WHERE created_by = ?`, e.to.id, e.staffId);
			return e.to ? [`${e.to.name} finds the productions they began under Productions.`] : [];
		},
		async waiting(ctx) {
			// Whoever may decide sees what waits for them; with two approvals needed, once they have given theirs it leaves.
			const open = await ctx.db.all<Prod>(`SELECT * FROM ${P} WHERE status = 'submitted' AND (created_by IS NULL OR created_by <> ?) ORDER BY id LIMIT 300`, ctx.staffId);
			const mineGiven = new Set((await ctx.db.all<{ production_id: number }>(`SELECT production_id FROM ${A} WHERE staff_id = ?`, ctx.staffId)).map((r) => Number(r.production_id)));
			const hctx = { ...ctx, can: (ctx as { can?: (p: string) => boolean }).can, staffId: ctx.staffId ?? 0 } as Ctx;
			let n = 0;
			for (const p of open) if (!mineGiven.has(Number(p.id)) && (await mayDecide(hctx, p))) n++;
			if (n) return { count: n, label: n === 1 ? 'production to approve' : 'productions to approve', href: '/p/productions' };
			// The sender hears back: what was sent back to them waits on their Home until they send it again or withdraw it.
			const back = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${P} WHERE status = 'returned' AND created_by = ?`, ctx.staffId))?.n ?? 0);
			return back ? { count: back, label: back === 1 ? 'production sent back to you' : 'productions sent back to you', href: '/p/productions' } : null;
		},
		async beforeCheckout(ctx, e) {
			if (ctx.settings.require !== true) return { ok: true };
			const p = await linkedTo(ctx.db, e.bookingId);
			const today = toDay(ctx.now, ctx.zone);
			if (p?.status === 'approved' && !(p.ends_on && p.ends_on < today)) return { ok: true };
			return {
				ok: false, hold: true,
				reason: p?.status === 'approved'
					? `Its production (${p.title}) ended on ${day(p.ends_on + 'T12:00:00Z', 'UTC')}. Link a current one.`
					: p ? `Its production (${p.title}) isn’t approved.` : 'It needs an approved production linked before anything goes out.',
				action: { label: 'Link a production', href: `/p/productions/link?booking=${e.bookingId}` }
			};
		},
		async bookingNotices(ctx, e) {
			const p = await linkedTo(ctx.db, e.bookingId);
			// A warning only when it really holds the gear (the setting is on): otherwise plain information, so the
			// checkout page never switches its button off for something that stops nothing.
			if (p) {
				const holds = ctx.settings.require === true && (p.status !== 'approved' || (!!p.ends_on && p.ends_on < toDay(ctx.now, ctx.zone)));
				const approved = p.status === 'approved';
				return [{
					tone: holds ? 'warn' : approved ? 'ok' : 'info', title: approved ? `Production ${p.number}` : 'Its production isn’t approved',
					text: holds || approved ? p.title : `${p.title}. Gear can still go out: an approved production isn’t required.`,
					action: { label: 'Change', href: `/p/productions/link?booking=${e.bookingId}` }
				}];
			}
			if (ctx.settings.require === true && ['reserved', 'draft'].includes(e.status)) return [{
				tone: 'warn', title: 'No production linked', text: 'An approved production is needed before anything goes out.',
				action: { label: 'Link a production', href: `/p/productions/link?booking=${e.bookingId}` }
			}];
			return [];
		},
		bookingLinks: async (ctx, e) =>
			(['reserved', 'out', 'draft'].includes(e.status) && !(await linkedTo(ctx.db, e.bookingId)) ? [{ label: 'Link a production', href: `/p/productions/link?booking=${e.bookingId}` }] : [])
	}
}, pageApi);
