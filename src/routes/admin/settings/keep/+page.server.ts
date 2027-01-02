// Settings → What is kept: how long old emails, old activity and the details of people who have stopped coming stay. Two
// steps on purpose: first what would go, with names, then the save. The nightly run is old-records.ts.
import { fail } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { cut } from '$lib/server/more';
import { KEEP_CHOICES, keepRules, lastRun, saveKeepRules, shorter, WAIT_DAYS, wouldGo, type KeepRules } from '$lib/server/old-records';

/** The three times as sent. Anything that isn't one of the choices means "for good". */
const read = (v: (k: keyof KeepRules) => FormDataEntryValue | null): KeepRules => {
	const one = (k: keyof KeepRules) => ((KEEP_CHOICES[k] as readonly number[]).includes(Number(v(k))) ? Number(v(k)) : 0);
	return { emails: one('emails'), activity: one('activity'), people: one('people') };
};

/**
 * What is kept now, and with `?look=1` what the times in the address would remove, with the people named. Nothing changes.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings');
	const rules = await keepRules(), asked = url.searchParams.get('look') === '1' ? read((k) => url.searchParams.get(k)) : null;
	const go = asked ? await wouldGo(asked) : null, shown = go && cut(url, go.people, 'more-people', 10), stay = go && cut(url, go.kept, 'more-kept', 10);
	return {
		rules, asked, choices: KEEP_CHOICES, wait: WAIT_DAYS, last: await lastRun(),
		would: go && shown && stay ? { emails: go.emails, activity: go.activity, people: shown.rows, morePeople: shown.more, kept: stay.rows, moreKept: stay.more, sooner: shorter(asked!, rules) } : null
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves how long each is kept. A time that is new or shorter needs the tick, and starts a week later.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	save: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData(), r = read((k) => f.get(k));
		if (shorter(r, await keepRules()) && f.get('sure') !== 'yes') return fail(400, { message: 'Tick the box to say you mean it. Nothing was changed.' });
		const wrong = await saveKeepRules(r, locals.staff!.id);
		if (wrong) return fail(400, { message: wrong });
		return { saved: true };
	}
};
