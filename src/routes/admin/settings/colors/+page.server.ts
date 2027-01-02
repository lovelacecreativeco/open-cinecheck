// Colors: one main color, and the second and third made from it (src/lib/palette.ts). theme.css serves the result
// to every page; the look hash in readSettings changes with it, so browsers fetch the new colors at once.
import { requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { isHex, readSettings, setSetting } from '$lib/server/settings';
import { text } from '$lib/server/forms';
import { whatChanged } from '$lib/activity';
import { isHarmony } from '$lib/palette';
import { can } from '$lib/permissions';

/**
 * The program's colors.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'settings.see');
	return { palette: (await readSettings()).palette, isAdmin: can(locals.staff, 'settings') };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves the colors.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	colors: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const accent = text(f, 'accent', 7);
		const harmony = text(f, 'harmony', 10);
		const errors: Record<string, string> = {};
		if (!isHex(accent)) errors.accent = 'Choose a main color.';
		if (!isHarmony(harmony)) errors.harmony = 'Choose how the matching colors are made.';
		const own = (k: 'secondary' | 'tertiary') => (f.get(`own_${k}`) === 'yes' ? text(f, k, 7) : '');
		const secondary = own('secondary');
		const tertiary = own('tertiary');
		if (secondary && !isHex(secondary)) errors.secondary = 'Choose a second color.';
		if (tertiary && !isHex(tertiary)) errors.tertiary = 'Choose a third color.';
		if (Object.keys(errors).length) return fail(400, { which: 'colors', errors });
		const reset = f.get('reset') === 'yes';
		const was = (await readSettings()).palette;
		await setSetting('accent', accent.toLowerCase());
		await setSetting('palette_harmony', harmony);
		await setSetting('palette_secondary', reset ? '' : secondary.toLowerCase());
		await setSetting('palette_tertiary', reset ? '' : tertiary.toLowerCase());
		await setSetting('palette_buttons', f.get('buttons') === 'brand' ? 'brand' : 'dark');
		await setSetting('palette_tint', f.get('tint') === 'yes' ? '1' : '');
		await audit(
			'colors_saved', 'settings', null,
			{
				accent, harmony, reset,
				...whatChanged([['Main color', was.base, accent.toLowerCase()], ['Buttons', was.buttons, f.get('buttons') === 'brand' ? 'brand' : 'dark'], ['Tint', was.tint, f.get('tint') === 'yes']])
			},
			locals.staff!.id
		);
		return { which: 'colors', saved: true, reset };
	}
};
