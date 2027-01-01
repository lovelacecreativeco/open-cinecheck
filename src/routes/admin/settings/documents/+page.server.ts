import { adminOnly, requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { cleanLetterheadLines, LETTERHEAD_LINE_MAX, LETTERHEAD_MAX_LINES, letterheadLines, setLetterheadLines } from '$lib/server/documents';
import { enabledPlugins } from '$lib/server/plugins';
import { groupBy, groupChoices, groupGaps, groupsInvoices, setGroupBy, setGroupsInvoices } from '$lib/server/gear-groups';
import { whatChanged } from '$lib/activity';
import { listValues, setListValues } from '$lib/server/gear-lists';

const ADMIN_ONLY = 'change how documents look.';

/**
 * The lines printed at the top of invoices and agreements.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'settings');
	adminOnly(locals.staff, ADMIN_ONLY);
	const plugins = await enabledPlugins(), on = new Set(plugins.map((e) => e.plugin.id));
	return {
		lines: await letterheadLines(), max: LETTERHEAD_MAX_LINES, lineMax: LETTERHEAD_LINE_MAX, termsOn: on.has('terms'),
		pricingOn: plugins.some((e) => e.plugin.pricedPapers), groups: await groupChoices(), group: (await groupBy()).value,
		gaps: await groupGaps(), groupsInvoices: await groupsInvoices(), values: await listValues()
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves those lines.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	letterhead: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const raw = String((await request.formData()).get('lines') ?? '');
		const typed = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
		if (typed.length > LETTERHEAD_MAX_LINES) return fail(400, { errors: { lines: `Use at most ${LETTERHEAD_MAX_LINES} lines (there are ${typed.length}).` }, kept: raw });
		if (typed.some((l) => l.length > LETTERHEAD_LINE_MAX)) return fail(400, { errors: { lines: `Keep each line under ${LETTERHEAD_LINE_MAX} characters.` }, kept: raw });
		await setLetterheadLines(raw);
		await audit('letterhead_saved', 'settings', null, { lines: cleanLetterheadLines(raw).length }, locals.staff!.id);
		return { saved: true };
	},
	/**
	 * Saves how gear is grouped on lists, invoices and agreements, whether papers with prices are grouped too, and whether
	 * lists show what gear is worth. What was sent or signed already keeps its groups.
	 * @returns fail(400) when gear can't be grouped by that (a field that was removed).
	 * @throws error(403) without an administrator.
	 */
	lists: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const by = String(f.get('group') ?? '');
		const was = [(await groupBy()).label, await groupsInvoices(), await listValues()];
		if (!(await setGroupBy(by))) return fail(400, { listErrors: { group: 'Choose one from the list.' } });
		// Not asked where nothing makes papers with prices: what was chosen before stays.
		const asked = (await enabledPlugins()).some((e) => e.plugin.pricedPapers);
		const invoices = asked ? f.get('invoices') === 'yes' : await groupsInvoices(), values = f.get('values') === 'yes';
		await setGroupsInvoices(invoices);
		await setListValues(values);
		await audit(
			'lists_saved', 'settings', null,
			{ group: by, invoices, values, ...whatChanged([['Group by', was[0], (await groupBy()).label], ['Group invoices too', was[1], invoices], ['Show what gear is worth', was[2], values]]) },
			locals.staff!.id
		);
		return { listsSaved: true };
	}
};
