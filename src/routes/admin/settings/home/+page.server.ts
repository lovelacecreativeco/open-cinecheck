import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { text } from '$lib/server/forms';
import { pictureProblem } from '$lib/server/pictures';
import { requirePerm } from '$lib/server/roles';
import { dropDraft, hasDraft, homeParts, ownGearList, pluginHasGear, publishDraft, readHome, saveHome, siteMenu } from '$lib/server/site';
import { readSettings } from '$lib/server/settings';
import { can } from '$lib/permissions';
import { defaultSteps, defaultWords, mailOf, telOf } from '$lib/home';

/**
 * The home page's settings, and the unsaved draft if there is one.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	// Changes looked at but not saved are still in the boxes.
	const draft = can(locals.staff, 'settings') && (await hasDraft());
	const [home, p, parts, menu] = await Promise.all([readHome(undefined, draft ? 'home_draft' : 'home'), readSettings(), homeParts({ url }), siteMenu({ url })]);
	const usual = defaultWords(p.terms, p.name, false);
	const own = await ownGearList();
	return {
		home, draft, live: (await readHome()).on, published: url.searchParams.has('published'), shop: await pluginHasGear(), isAdmin: can(locals.staff, 'settings'), origin: (process.env.ORIGIN ?? url.origin).replace(/\/+$/, ''),
		// What shows while a box is empty.
		usual: {
			headline: parts.intro?.headline || parts.intro?.name || usual.headline, words: parts.intro?.words || usual.words,
			steps: parts.steps ?? defaultSteps(p.terms), places: parts.places.length > 0
		},
		// What plugins add on their own, by name.
		adds: [...(parts.dates ? ['A date picker'] : []), ...parts.sections.map((s) => s.title), ...(parts.hours ? ['Opening hours'] : [])], sections: parts.sections.length > 0,
		menu: menu.filter((m) => !(own && m.href === '/gear')).map((m) => m.label)
	};
};

// Read well past what is allowed, so a refusal counts the letters right.
const LONG = 20_000;

/** Saves the form as the page or as its draft. Both are checked the same way. */
async function keep({ request, locals }: RequestEvent, to: 'home' | 'home_draft') {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const area = String(f.get('address') ?? '').slice(0, 1000).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
		const v = {
			on: f.get('on') === 'yes', headline: text(f, 'headline', LONG), words: text(f, 'words', LONG), notice: text(f, 'notice', LONG), address: area.join('\n'),
			phone: text(f, 'phone', 80), email: text(f, 'email', 200), showSteps: f.get('showSteps') === 'yes', showGear: f.get('showGear') === 'yes', showList: f.get('showList') === 'yes', keep: f.get('keep') === 'top'
				? ('top' as const)
				: f.get('keep') === 'bottom' ? ('bottom' as const) : ('middle' as const), photoAlt: text(f, 'photoAlt', LONG),
			steps: [1, 2, 3].map((i) => ({ title: text(f, `step${i}`, LONG), text: text(f, `step${i}text`, LONG) }))
		};
		const errors: Record<string, string> = {};
		const long = (k: string, s: string, max: number) => { if (s.length > max) errors[k] = `Keep it to ${max} characters (it has ${s.length}).`; };
		long('headline', v.headline, 80);
		long('words', v.words, 300);
		long('notice', v.notice, 200);
		long('photoAlt', v.photoAlt, 250);
		if (area.length > 5 || area.some((l) => l.length > 80)) errors.address = 'Use up to 5 lines of up to 80 characters.';
		if (v.phone && (v.phone.length > 40 || !telOf(v.phone))) errors.phone = 'That doesn’t look like a phone number.';
		if (v.email && (v.email.length > 120 || !mailOf(v.email))) errors.email = 'That doesn’t look like an email address. It should look like name@example.com.';
		const named = v.steps.filter((s) => s.title);
		v.steps.forEach((s, i) => {
			long(`step${i + 1}`, s.title, 60);
			long(`step${i + 1}text`, s.text, 200);
			if (!s.title && (s.text || named.length)) errors[`step${i + 1}`] = 'Fill in all three steps, or leave all three empty.';
		});
		const file = f.get('photo');
		let photo: Uint8Array | 'remove' | null = f.get('removePhoto') === 'yes' ? 'remove' : null;
		if (file instanceof File && file.size > 0) {
			photo = new Uint8Array(await file.arrayBuffer());
			const problem = pictureProblem(photo);
			if (problem) errors.photo = problem;
		}
		if (Object.keys(errors).length) return fail(400, { errors, values: v });
		const was = await readHome(), from = (await hasDraft()) ? 'home_draft' : 'home';
		await saveHome({ ...v, steps: named.length ? v.steps : [] }, photo, undefined, to, from);
		if (to === 'home_draft') redirect(303, '/?draft');
		await note(was, locals.staff!.id);
		return { saved: true, on: v.on };
}
/** Activity says what changed for visitors, however it was saved. */
async function note(was: Awaited<ReturnType<typeof readHome>>, who: number) {
	const now = await readHome();
	await audit(
		'home_page_saved', 'settings', null,
		{ home: now.on === was.on ? 'same' : now.on ? 'on' : 'off', photo: now.photo?.src === was.photo?.src ? 'same' : now.photo ? 'new' : 'removed' },
		who
	);
}

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves the home page.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /?draft.
	 */
	save: (e) => keep(e, 'home'),
	/**
	 * Keeps the same fields as an unsaved draft and shows the page as it would be, to administrators only.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /?draft.
	 */
	draft: (e) => keep(e, 'home_draft'),
	/**
	 * Makes the draft the home page.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/home?published.
	 */
	publish: async ({ locals }) => {
		requirePerm(locals, 'settings');
		const was = await readHome();
		if (await publishDraft()) await note(was, locals.staff!.id);
		redirect(303, '/admin/settings/home?published');
	},
	/**
	 * Throws the draft away.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/home.
	 */
	drop: async ({ locals }) => {
		requirePerm(locals, 'settings');
		await dropDraft();
		redirect(303, '/admin/settings/home');
	}
};
