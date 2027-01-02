// The set-up guide (opencinecheck.com/docs/settings/setup-guide): a few questions about how the place works, then what the answers would
// change, applied only when someone who may change Settings says so. An assistant's suggestions wait here too.
import { fail, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { GUIDE, type GuideAnswers } from '$lib/setup-guide';
import { applyProposal, decidedProposals, dismissProposal, openProposals, propose } from '$lib/server/setup-proposals';

/**
 * The setup guide's questions, and the suggestions waiting for an answer.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	return {
		questions: GUIDE.map((q) => ({ id: q.id, ask: q.ask, hint: q.hint, many: !!q.many, options: q.options.map((o) => ({ value: o.value, label: o.label })) })),
		open: await openProposals(),
		decided: await decidedProposals(),
		fresh: Number(url.searchParams.get('new')) || 0,
		isAdmin: can(locals.staff, 'settings')
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Turns the answers into a list of suggested changes. Nothing changes yet.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/guide?new=<id>#suggestion-<id>.
	 */
	ask: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const answers: GuideAnswers = {};
		for (const q of GUIDE) {
			const got = f.getAll(q.id).map(String).filter(Boolean);
			if (got.length) answers[q.id] = q.many ? got : got[0];
		}
		if (!Object.keys(answers).length) return fail(400, { which: 'ask', ok: false, message: 'Answer at least one question.', answers });
		const r = await propose({ source: `${locals.staff!.name}, with the guide`, answers }, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'ask', ok: false, message: r.message, answers });
		redirect(303, `/admin/settings/guide?new=${r.id}#suggestion-${r.id}`);
	},
	/**
	 * Makes the ticked changes.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	apply: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const r = await applyProposal(Number(f.get('id')), f.getAll('change').map(Number), locals.staff!.id);
		return r.ok ? { which: 'decide', ...r } : fail(400, { which: 'decide', ...r });
	},
	/**
	 * Puts a suggestion away.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	dismiss: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const r = await dismissProposal(Number((await request.formData()).get('id')), locals.staff!.id);
		return r.ok ? { which: 'decide', ...r } : fail(400, { which: 'decide', ...r });
	}
};
