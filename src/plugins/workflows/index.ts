// Workflows: things that happen by themselves, put together from steps instead of written in code. The pages, the
// drawing and the API are in files of their own; what a run may and may not do is decided in engine.ts.
import type { Plugin } from '../../lib/plugin-api.ts';
import { apiRoutes, apiSchemas, apiScopes } from './api.ts';
import { ID, migrations } from './store.ts';
import { onEmail, tick } from './engine.ts';
import { findHere, forList } from './links.ts';
import { buttonsFor, fromWeb } from './starts.ts';
import { PAGE } from './triggers.ts';
import { editPage } from './editor.ts';
import { listPage, questionsFor, runPage, runsPage, newPage, startPage, templatesPage } from './pages.ts';
import { homeWidgets } from './home.ts';
import { GROUPS } from './templates.ts';

export const workflows: Plugin = {
	id: ID,
	name: 'Workflows',
	description: 'When something happens, do something: put together from steps, with conditions, waits, loops and questions to people.',
	version: 1,
	category: 'Connections',
	bestFor: ['everyone'],
	icon: 'bolt',
	adds: ['An editor where a workflow is drawn as you build it', 'Every action the API has, as a step', 'A page for each run that says what every step did'],
	migrations,
	menu: [
		{
			label: 'Workflows', href: '/p/workflows', group: 'workflows', icon: 'bolt',
			sub: [
				{ label: 'On', href: '/p/workflows?show=active' }, { label: 'Off', href: '/p/workflows?show=paused' },
				{ label: 'Drafts', href: '/p/workflows?show=draft' }, { label: 'Archived', href: '/p/workflows?show=archived' }
			]
		},
		{
			label: 'Runs', href: '/p/workflows/runs', group: 'workflows', icon: 'list',
			sub: [
				{ label: 'Started by you', href: '/p/workflows/runs?mine=1' }, { label: 'Under way', href: '/p/workflows/runs?show=going' },
				{ label: 'Failed', href: '/p/workflows/runs?show=failed' }, { label: 'Completed', href: '/p/workflows/runs?show=done' }
			]
		},
		{
			label: 'Ready to use', href: '/p/workflows/templates', group: 'workflows', icon: 'star',
			sub: GROUPS.map((g) => ({ label: g, href: `/p/workflows/templates?group=${encodeURIComponent(g)}` as const }))
		}
	],
	pages: { '': listPage, edit: editPage, runs: runsPage, run: runPage, templates: templatesPage, start: startPage, new: newPage },
	events: [
		{ type: `${ID}.published`, label: 'A workflow was published', actions: ['workflow_published'], about: 'workflow' },
		{ type: `${ID}.failed`, label: 'A workflow’s run failed', actions: ['workflow_failed'], about: 'workflow' },
		{ type: `${ID}.paused`, label: 'A workflow was turned off', actions: ['workflow_paused'], about: 'workflow' }
	],
	autoEmails: [
		{
			key: 'message', label: 'Emails from workflows', when: 'A workflow has a “Send an email” step', to: 'Whoever the step says',
			without: 'The step fails, and the run says why.', subject: '{{subject}}', body: '{{words}}',
			placeholders: [{ key: 'subject', label: 'the step’s subject' }, { key: 'words', label: 'the step’s words' }]
		},
		{
			key: 'failed', event: `${ID}.failed`, label: 'A workflow failed', when: 'A run failed, or a workflow turned itself off',
			to: 'Whoever published it, or the administrators when they left', without: 'There is a notice under the bell instead.',
			subject: '{{what}}', body: '{{what}}.\n\n{{why}}\n\nSee what it did, and what to do now:\n{{link}}',
			placeholders: [{ key: 'workflow', label: 'its name' }, { key: 'what', label: 'what went wrong, in a line' }, { key: 'why', label: 'why' }, { key: 'link', label: 'the link to it' }]
		}
	],
	apiRoutes,
	apiScopes,
	apiSchemas,
	incoming: { start: fromWeb },
	homeWidgets,
	hooks: {
		autoEmail: (ctx, e) => onEmail(ctx, e),
		async tick(ctx) { await tick(ctx); },
		async waiting(ctx) {
			const n = (await questionsFor(ctx, ctx.staffRole === 'admin')).length;
			return n ? { count: n, label: n === 1 ? 'question from a workflow' : 'questions from workflows', href: '/p/workflows' } : null;
		},
		bookingLinks: async (ctx, e) => (await buttonsFor(ctx, 'booking')).map((f) => ({ label: f.name, href: `/p/workflows/start?id=${f.id}&kind=booking&about=${e.bookingId}` })),
		recordLinks: async (ctx, e) => (await buttonsFor(ctx, e.kind)).map((f) => ({ label: f.name, href: `/p/workflows/start?id=${f.id}&kind=${e.kind}&about=${e.id}` })),
		aboutLinks: async (ctx, e) => (await buttonsFor(ctx, e.kind)).map((f) => ({ label: f.name, href: `/p/workflows/start?id=${f.id}&kind=${encodeURIComponent(e.kind)}&about=${e.id}` })),
		pageLinks: async (ctx, e) => (await buttonsFor(ctx, `${PAGE}${e.href}`)).map((f) => ({ label: f.name, href: `/p/workflows/start?id=${f.id}` })),
		listLinks: forList,
		find: findHere
	}
};
