import { deviceName } from '$lib/device-name';
import { fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, db, immediate, nowIso, run } from '$lib/server/db';
import { afterSignIn, createSession, hashPassword, passwordProblem, hasAdmin, SESSION_COOKIE } from '$lib/server/auth';
import { readSettings, setSetting } from '$lib/server/settings';
import { validZone } from '$lib/format';
import { categoryId, modelId } from '$lib/server/catalog';
import { emailOk, text } from '$lib/server/forms';
import { GOALS, TEMPLATES, goalsFor, templateFor } from '$lib/templates';
import { pluginList, setEnabled } from '$lib/server/plugins';
import { installRentalPlugins, makeGearSample, makeRentalSample } from '$lib/server/sample';
import { PLUGIN_SETS } from '$lib/plugin-sets';
import { installPluginSet } from '$lib/server/plugin-sets';
import { READY_ROLES } from '$lib/ready-roles';
import { makeReadyRoles } from '$lib/server/roles';
import { saveStepRules } from '$lib/server/second-step';
import { secretsProblem } from '$lib/server/secrets';

// The whole templates go to the page: its preview shows the words, menu and starter models of the one chosen.
/** Sends the person to sign-in once an administrator exists. This page works once, for the first one. */
export const load = async () => ({
	timeZone: (await readSettings()).timeZone, canSecond: !secretsProblem(),
	roles: READY_ROLES.map(({ key, name, line, for: kinds, manages }) => ({ key, name, line, kinds, manages: !!manages })),
	templates: TEMPLATES.map((t) => ({ key: t.key, label: t.label, hint: t.hint, terms: t.terms, models: t.models, goals: goalsFor(t.key) })),
	goals: GOALS.map(({ id, label, hint, menu }) => ({ id, label, hint, menu })),
	sets: PLUGIN_SETS.map(({ id, name, line, kind, plugins }) => ({ id, name, line, kind, goals: GOALS.filter((g) => g.plugins.every((p) => plugins.includes(p))).map((g) => g.id) }))
});

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Makes the program and its first administrator, signs them in, and installs what they ticked.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws redirect(303) to /admin/signin; redirect(303) to where the person goes next.
	 */
	default: async ({ request, cookies, url }) => {
		const f = await request.formData();
		const values = {
			name: text(f, 'name', 80), template: text(f, 'template', 20), staffName: text(f, 'staffName', 80),
			email: text(f, 'email', 120).toLowerCase(), timeZone: validZone(text(f, 'time_zone', 60)) ?? undefined
		};
		const password = String(f.get('password') ?? '');
		const sample = f.get('sample') === 'yes';
		const sampleGear = f.get('sample_gear') === 'yes';
		// What the program came for (Classes and terms, Prices and invoices…): known ids only.
		const goals = [...new Set(f.getAll('goals').map(String))].filter((g) => GOALS.some((x) => x.id === g));
		// Or a whole starter set (opencinecheck.com/docs/developers/core-and-plugins, step 7): none means the basics and the ticks only.
		const set = PLUGIN_SETS.find((x) => x.id === text(f, 'set', 40)) ?? null;
		// Ready-made roles for the people who work with them, and who of them needs a second step. Nobody, unless they say so.
		const roles = [...new Set(f.getAll('roles').map(String))].filter((k) => READY_ROLES.some((x) => x.key === k));
		const second = ['admins', 'managers', 'everyone'].find((v) => v === f.get('second')) ?? '';
		const errors: Record<string, string> = {};
		if (!values.name) errors.name = values.template === 'rental' ? 'Enter your shop’s name.' : 'Enter your program’s name.';
		const tpl = templateFor(values.template);
		if (!tpl) errors['template-high_school'] = 'Choose a template.';
		if (!values.staffName) errors.staffName = 'Enter your name.';
		if (!emailOk(values.email)) errors.email = 'Enter an email address, like name@school.org.';
		const pp = passwordProblem(password);
		if (pp) errors.password = pp;
		if (Object.keys(errors).length || !tpl) return fail(400, { errors, values: { ...values, sample, sampleGear, goals, roles, second, set: set?.id ?? '' } });
		const hash = await hashPassword(password);
		const id = await immediate(async () => {
			if (await hasAdmin()) return null;
			await setSetting('name', values.name);
			await setSetting('template', tpl.key);
			if (values.timeZone) await setSetting('time_zone', values.timeZone);
			await setSetting('terms', JSON.stringify(tpl.terms));
			for (const c of tpl.categories) await categoryId(c);
			for (const m of tpl.models) await modelId(m.name, m.category);
			const staff = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${values.staffName}, ${values.email}, ${hash}, 'admin', ${nowIso()})`)).lastInsertRowid;
			await setSetting('setup_done', '1');
			await audit('setup', 'program', null, { template: tpl.key, models: tpl.models.length }, staff);
			return staff;
		}, await db());
		if (id === null) redirect(303, '/admin/signin');
		// A rental house starts with prices and companies (Pricing and invoices, CRM), and with the tick a sample to
		// try them on: the shop too, gear with day rates, a rental going out today and an open invoice. Each in its own
		// transaction after the program is made: a sample that fails leaves the plugins installed and no sample.
		let sampleFailed = false;
		if (tpl.key === 'rental') {
			if (sample) {
				try {
					await makeRentalSample(id);
				} catch (e) {
					console.error('[setup] the rental sample failed:', (e as Error).message);
					sampleFailed = true;
				}
			}
			if (!sample || sampleFailed) await installRentalPlugins(false, id);
		} else if (sampleGear) {
			try {
				await makeGearSample(tpl.key, id);
			} catch (e) {
				console.error('[setup] the sample failed:', (e as Error).message);
				sampleFailed = true;
			}
		}
		// Then the plugins for what was ticked, each on its own: one that fails is skipped, the rest go on, and
		// Settings → Plugins can install it later.
		const on = new Set((await pluginList()).filter((p) => p.enabled).map((p) => p.id));
		for (const pid of GOALS.filter((g) => goals.includes(g.id)).flatMap((g) => g.plugins)) {
			if (on.has(pid)) continue;
			try {
				await setEnabled(pid, true, id);
				on.add(pid);
			} catch (e) {
				console.error(`[setup] ${pid} couldn’t be installed:`, (e as Error).message);
			}
		}
		// The set's plugins too, with its own choices; one that fails is skipped (Settings → Plugins can try again).
		if (set) await installPluginSet(set, id);
		const needing = secretsProblem() ? [] : second === 'everyone' ? roles : second === 'managers' ? roles.filter((k) => READY_ROLES.find((x) => x.key === k)?.manages) : [];
		await makeReadyRoles(roles, id, undefined, needing);
		if (second && !secretsProblem()) {
			const ids = (await all<{ id: number }>(sql`SELECT id FROM roles WHERE second_step = 1`)).map((r) => r.id);
			await saveStepRules({ admin: true, staff: second === 'everyone', sso: false, roles: ids, now: false }, id);
		}
		const { token, expires, waits } = await createSession(id, undefined, deviceName(request.headers.get('user-agent')));
		cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', expires });
		redirect(303, afterSignIn(waits, sampleFailed ? '/admin?welcome=1&sample=failed' : '/admin?welcome=1'));
	}
};
