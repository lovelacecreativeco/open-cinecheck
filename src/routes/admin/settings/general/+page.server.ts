import { adminOnly, requirePerm } from '$lib/server/roles';
import { validZone } from '$lib/format';
import { fail } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { deleteSetting, isHex, readSettings, setSetting } from '$lib/server/settings';
import { saveSettings, setEnabled } from '$lib/server/plugins';
import { text } from '$lib/server/forms';
import { whatChanged } from '$lib/activity';
import { can } from '$lib/permissions';
import { cleanTerms, DEFAULT_TERMS, TERM_LABELS, type Terms } from '$lib/terms';

const MAX_LOGO = 300_000;
const sniff = (b: Uint8Array): string | null =>
	b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
	: b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
	: b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 ? 'image/webp'
	: null;

// Each action reads a permission, never a role's name (opencinecheck.com/docs/settings/roles). The hook checks these too.
const ADMIN_ONLY = 'change settings.';
/**
 * The program's name, logo, words and time zone, and this device's colors.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, cookies }) => {
	requirePerm(locals, 'settings.see');
	return { settings: await readSettings(), termLabels: TERM_LABELS, termKeys: Object.keys(DEFAULT_TERMS), isAdmin: can(locals.staff, 'settings'), scheme: cookies.get('cc_scheme') ?? 'device' };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	// Appearance is per device, for anyone who runs the counter: a cookie, never a setting for everyone.
	/** Sets light, dark or the device's own colors on this device, in a cookie. */
	scheme: async ({ request, cookies, url }) => {
		const v = String((await request.formData()).get('scheme') ?? '');
		if (v === 'light' || v === 'dark') cookies.set('cc_scheme', v, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
		else cookies.delete('cc_scheme', { path: '/' });
		return { which: 'scheme', saved: true };
	},
	/**
	 * Installs or uninstalls a plugin. The Plugins page uses its own actions; this one stays for older pages.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	plugin: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const id = text(f, 'id', 40);
		const on = f.get('on') === 'yes';
		if (!await setEnabled(id, on, locals.staff!.id)) return fail(400, { which: 'plugin', message: 'No plugin has that name.' });
		return { which: 'plugin', saved: true, message: on ? 'Switched on.' : 'Switched off. Its records are kept.' };
	},
	/**
	 * Saves a plugin's settings.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	pluginSettings: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const id = text(f, 'id', 40);
		const r = await saveSettings(id, f, locals.staff!.id);
		return r.ok ? { which: 'plugin', of: id, saved: true, message: r.message } : fail(400, { which: 'plugin', of: id, message: r.message });
	},
	/**
	 * Saves the name, logo and time zone.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without an administrator.
	 */
	program: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const name = text(f, 'name', 80);
		const accent = f.has('accent') ? text(f, 'accent', 7) : null;
		const errors: Record<string, string> = {};
		if (!name) errors.name = 'Enter your program’s name.';
		if (accent !== null && !isHex(accent)) errors.accent = 'Choose a color.';
		const logo = f.get('logo');
		let logoData: string | null = null;
		if (logo instanceof File && logo.size > 0) {
			if (logo.size > MAX_LOGO) errors.logo = 'Use a picture under 300 KB.';
			else {
				const bytes = new Uint8Array(await logo.arrayBuffer());
				const mime = sniff(bytes);
				if (!mime) errors.logo = 'Use a PNG, JPEG or WebP picture.';
				else logoData = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
			}
		}
		const logoAlt = text(f, 'logo_alt', 120);
		const zone = validZone(text(f, 'time_zone', 60));
		if (f.has('time_zone') && !zone) errors.time_zone = 'Choose a time zone from the list.';
		if (Object.keys(errors).length) return fail(400, { which: 'program', errors });
		const was = await readSettings();
		await setSetting('name', name);
		if (accent) await setSetting('accent', accent.toLowerCase());
		await setSetting('logo_alt', logoAlt);
		if (zone) await setSetting('time_zone', zone);
		if (logoData) await setSetting('logo', logoData);
		if (f.get('remove_logo') === 'yes') await deleteSetting('logo');
		if (logoData || f.get('remove_logo') === 'yes') await setSetting('logo_v', Date.now().toString(36));
		await audit(
			'settings_saved', 'settings', null,
			{
				logo: !!logoData,
				...whatChanged([
					['Name', was.name, name], ['Time zone', was.timeZone, zone || was.timeZone],
					['Logo', '', logoData || f.get('remove_logo') === 'yes' ? 'x' : '', true], ['What the logo says', was.logoAlt, logoAlt]
				])
			},
			locals.staff!.id
		);
		return { which: 'program', saved: true };
	},
	/**
	 * Saves the program's own words for a borrower, a booking and the rest.
	 * @throws error(403) without an administrator.
	 */
	terms: async ({ request, locals }) => {
		adminOnly(locals.staff, ADMIN_ONLY);
		const f = await request.formData();
		const raw: Partial<Terms> = {};
		for (const k of Object.keys(DEFAULT_TERMS) as (keyof Terms)[]) raw[k] = text(f, k, 40);
		const was = (await readSettings()).terms, now = cleanTerms(raw);
		await setSetting('terms', JSON.stringify(now));
		await audit('terms_saved', 'settings', null, whatChanged((Object.keys(TERM_LABELS) as (keyof Terms)[]).map((k) => [TERM_LABELS[k], was[k], now[k]])), locals.staff!.id);
		return { which: 'terms', saved: true };
	},
};
