import { cut } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, get, immediate, run } from '$lib/server/db';
import { int, text } from '$lib/server/forms';
import { can } from '$lib/permissions';
import { parseLocal, toLocalInput, dayAt, currentZone } from '$lib/format';
import { LENT_ONLY, namesIn, RULES, ruleDef, parseValue, resolve, valueWords, checkBooking, isOff, minutesWords, type Scope } from '$lib/rules';
import { addGroup, gapMinutes, lendOnlyTo, lentOnly, lineFacts, listGroups, stopLendingTo, namer, readRules, recentRefusals, removeException, removeGroup, renameGroup, setRule, syncGroups } from '$lib/server/rules';
import { closerThan, gapBroken } from '$lib/server/custody';
import { beforeBooking, enabledPlugins } from '$lib/server/plugins';

// Settings → Rules (opencinecheck.com/docs/settings/rules): the checkout rules an administrator sets, with exceptions for a group, a
// category or a model; the borrower groups; a "Try a checkout" check that says which value counts and why; and the
// latest refusals. Anyone who may open Settings reads it; changing it needs `settings` (the hook checks too).

const scopeOf = (raw: string): { scope: Exclude<Scope, 'all'>; id: number } | null => {
	const m = /^(group|category|model):(\d+)$/.exec(raw);
	return m ? { scope: m[1] as Exclude<Scope, 'all'>, id: Number(m[2]) } : null;
};

/** "Try a checkout": what the rules and the plugins would say to it. Nothing is booked. */
async function tryCheckout(url: URL) {
	const borrowerId = Number(url.searchParams.get('t_borrower'));
	const target = String(url.searchParams.get('t_gear') ?? '');
	const qty = Number(url.searchParams.get('t_qty') || '1');
	const pickup = parseLocal(url.searchParams.get('t_pickup') ?? '');
	const ret = parseLocal(url.searchParams.get('t_return') ?? '');
	const errors: Record<string, string> = {};
	if (!Number.isInteger(borrowerId) || borrowerId <= 0 || !(await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${borrowerId}`))) errors.t_borrower = 'Choose a borrower.';
	const m = /^(m|k)_(\d+)$/.exec(target);
	if (!m) errors.t_gear = 'Choose the gear.';
	else if (!(await get(
		m[1] === 'm' ? sql`SELECT 1 AS x FROM models WHERE id = ${Number(m[2])}` : sql`SELECT 1 AS x FROM kit_models WHERE id = ${Number(m[2])}`
	))) errors.t_gear = 'That gear isn’t in the catalog any more. Choose again.';
	if (!Number.isInteger(qty) || qty < 1 || qty > 500) errors.t_qty = 'Enter a whole number from 1 to 500.';
	if (!pickup) errors.t_pickup = 'Enter the pickup date and time.';
	if (!ret) errors.t_return = 'Enter the return date and time.';
	else if (pickup && ret <= pickup) errors.t_return = 'The return time must be after the pickup time.';
	if (Object.keys(errors).length) return { errors, rows: [], plugins: [], ok: false };
	const line = { modelId: m![1] === 'm' ? Number(m![2]) : null, kitModelId: m![1] === 'k' ? Number(m![2]) : null, qty };
	const byStaff = url.searchParams.get('t_by') !== 'borrower';
	const rules = await readRules();
	const f = await lineFacts(borrowerId, [line]);
	const name = await namer();
	const now = new Date();
	const broken = checkBooking(rules, { pickupAt: pickup!, returnAt: ret!, now, byStaff, lines: f.lines, groupId: f.groupId, zone: currentZone() }, name);
	// Each rule: the value that counts here (for a kit, the strictest of the gear inside it), where it came from, the
	// exceptions that matched and lost, and whether it passes.
	const want = line.modelId !== null ? { modelId: line.modelId } : { kitModelId: line.kitModelId! };
	const close = (await gapBroken([{ target: want, qty }], pickup!, ret!, { borrowerId, now }))[0];
	const plain = (sc: Scope, id: number | null) => name(sc, id).replace(/^\(for (.*)\)$/, '$1');
	const lineList = f.lines.length ? f.lines : [{ groupId: f.groupId, categoryId: null, modelId: null, name: '', qty }];
	const rows = RULES.filter((r) => !r.toggle).map((def) => {
		if (def.key === 'gap') {
			const mins = lineList.map((l) => resolve(rules, def.key, l)).reduce((a, b) => ((b.value ?? 0) > (a.value ?? 0) ? b : a));
			return {
				label: def.label, value: isOff(rules, def.key) ? 'Off' : valueWords(def, mins.value),
				why: mins.from === 'all' ? 'the default' : `the exception for ${plain(mins.from, mins.scopeId)}`, lost: '', ok: !close,
				message: close?.message ?? 'Counted in what is free.', skipped: !close
			};
		}
		const candidates = def.key === 'items' ? [resolve(rules, def.key, { groupId: f.groupId, categoryId: null, modelId: null })] : lineList.map((l) => resolve(rules, def.key, l));
		const r = candidates.reduce((a, b) => (a.value === null ? b : b.value === null ? a : b.value < a.value ? b : a));
		const why = r.from === 'all' ? 'the default' : `the exception for ${plain(r.from, r.scopeId)}`;
		const lost = (r.lost ?? []).map((x) => `${plain(x.scope, x.scopeId)} (${valueWords(def, x.value)})`);
		const skipped = def.key === 'notice' && byStaff && !rules.some((x) => x.rule === 'counter_notice' && x.value === 1);
		const b = broken.find((x) => x.rule === def.key);
		if (isOff(rules, def.key)) return { label: def.label, value: 'Off', why: 'turned off on this page', lost: '', ok: true, message: 'Not asked: the rule is off.', skipped: true };
		return {
			label: def.label, value: valueWords(def, r.value), why, lost: lost.length ? `Also matched, less strict: ${lost.join(', ')}.` : '',
			ok: !b,
			message: b?.message ?? (skipped ? 'Not asked: staff are making it at the counter, and notice is asked only of borrowers.' : ''),
			skipped
		};
	});
	// Gear lent only to some groups: said when it is, and which groups.
	const only = lineList.filter((l) => 'only' in l && l.only).map((l) => ('only' in l ? l.only! : null)!), no = broken.filter((x) => x.rule === LENT_ONLY);
	if (only.length) rows.push({
		label: 'Who may borrow it', value: [...new Set(only.map((o) => namesIn(o.groups.map((g) => g.name))))].join('; '),
		why: [...new Set(only.map((o) => plain(o.scope, o.scopeId)))].join(', '), lost: '', ok: !no.length,
		message: no.map((x) => x.message).join(' '), skipped: false
	});
	// Plugins' own checks too (certifications, holds, opening hours…), read only.
	let plugins: Array<{ source: string; reason: string }>;
	try {
		plugins = await beforeBooking(undefined, { borrowerId, pickupAt: pickup!, returnAt: ret!, byScan: false, lines: [{ ...line, optionId: null }] }, null);
	} catch {
		plugins = [];
	}
	return { errors, rows, plugins, ok: !broken.length && !close && !plugins.length };
}

/**
 * Every rule with its default and exceptions, the groups, and what a try-out in the address would answer.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	await immediate(() => syncGroups());
	const rows = await readRules();
	const groups = await listGroups();
	const categories = await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories ORDER BY lower(name)`);
	const models = await all<{ id: number; name: string }>(sql`SELECT id, name FROM models ORDER BY lower(name)`);
	const kits = await all<{ id: number; name: string }>(sql`SELECT id, name FROM kit_models ORDER BY lower(name)`);
	const name = await namer();
	const exists = (scope: Scope, id: number | null) =>
		(scope === 'group' ? groups.some((g) => g.id === id) : scope === 'category' ? categories.some((c) => c.id === id) : scope === 'model' ? models.some((m) => m.id === id) : true);
	const rules = RULES.map((def) => {
		const d = rows.find((r) => r.rule === def.key && r.scope === 'all');
		const exceptions = rows
			.filter((r) => r.rule === def.key && r.scope !== 'all' && exists(r.scope, r.scopeId))
			.map((r) => ({ scope: r.scope, scopeId: r.scopeId!, name: name(r.scope, r.scopeId).replace(/^\(for (.*)\)$/, '$1'), value: r.value, words: valueWords(def, r.value) }))
			.sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
		return { ...def, value: d?.value ?? null, words: valueWords(def, d?.value ?? null), exceptions, on: !isOff(rows, def.key) };
	});
	const tried = url.searchParams.has('t_borrower') ? await tryCheckout(url) : null;
	const now = new Date();
	now.setSeconds(0, 0);
	return {
		rules,
		only: await lentOnly(),
		groups,
		groupRows: cut(url, groups, 'more-groups'),
		categories,
		models,
		kits,
		borrowers: await all<{ id: number; name: string; group_name: string }>(sql`SELECT id, name, group_name FROM borrowers WHERE forgotten_at IS NULL ORDER BY lower(name) LIMIT 2000`),
		canEdit: can(locals.staff, 'settings'),
		tried,
		tryValues: {
			t_borrower: url.searchParams.get('t_borrower') ?? '',
			t_gear: url.searchParams.get('t_gear') ?? '',
			t_qty: url.searchParams.get('t_qty') ?? '1',
			t_pickup: url.searchParams.get('t_pickup') ?? toLocalInput(now),
			t_return: url.searchParams.get('t_return') ?? toLocalInput(dayAt(now, 1, 15)),
			t_by: url.searchParams.get('t_by') ?? 'staff'
		},
		refusals: await recentRefusals(15, undefined, 'booking_refused', Number(url.searchParams.get('older')) || undefined),
		allowed: await recentRefusals(15, undefined, 'booking_allowed_once'),
		// Installed plugins that ask their own rules of every booking: named here, set on their own settings.
		alsoAsked: (await enabledPlugins()).filter((x) => x.plugin.hooks?.beforeBooking).map((x) => ({ id: x.plugin.id, name: x.plugin.name, about: x.plugin.description ?? '' }))
	};
};

/** A longer time between bookings than some have already: said with how many before it is saved. Null when none has less. */
async function tooClose(f: FormData, change: { scope: Scope; id: number | null; value: number | null }) {
	if (f.get('sure') === 'yes' || !change.value) return null;
	// Saved, counted and taken back: the count goes by the rules exactly as they would be.
	let ids: number[] = [];
	await immediate(async () => {
		await setRule('gap', change.scope, change.id, change.value, null);
		await run(sql`DELETE FROM rules WHERE rule = 'gap_off'`);
		ids = await closerThan((t) => gapMinutes(t));
		throw new Undo();
	}).catch((e) => {
		if (!(e instanceof Undo)) throw e;
	});
	if (!ids.length) return null;
	return fail(400, {
		which: 'rule', rule: 'gap', ask: Object.fromEntries(['on', 'for', 'value'].flatMap((k) => (f.get(k) ? [[k, String(f.get(k))]] : []))), action: change.scope === 'all'
			? 'setDefault'
			: 'addException',
		message: `Nothing is saved yet. ${ids.length === 1 ? 'One checkout is' : `${ids.length} checkouts are`} already closer together than ${minutesWords(change.value)}: ${ids.slice(0, 12).map((i) => `#${i}`).join(', ')}${ids.length > 12 ? ' and more' : ''}. They stay as they are. New checkouts, and changes that make one longer, keep the time.`
	});
}
class Undo extends Error {}

const ruleFrom = (f: FormData) => ruleDef(text(f, 'rule', 40));

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Sets a rule for everyone, or turns it off.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	setDefault: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const def = ruleFrom(f);
		if (!def) return fail(400, { which: 'rule', rule: '', message: 'That rule isn’t one of these. Reload the page.' });
		const v = parseValue(def, String(f.get('value') ?? ''));
		if (!v.ok) return fail(400, { which: 'rule', rule: def.key, field: 'default', message: v.message });
		// On or off (every rule but the on/off one itself): off keeps the numbers and exceptions and asks nothing.
		const on = def.toggle ? true : f.get('on') === 'yes';
		const close = def.key === 'gap' && on ? await tooClose(f, { scope: 'all', id: null, value: v.value }) : null;
		if (close) return close;
		await immediate(async () => {
			await setRule(def.key, 'all', null, v.value, locals.staff!.id);
			if (!def.toggle && isOff(await readRules(), def.key) === on) await setRule(`${def.key}_off`, 'all', null, on ? 0 : 1, locals.staff!.id);
		});
		if (!on) return { which: 'rule', rule: def.key, ok: true, message: `${def.label} is off: nobody is asked it. Its numbers and exceptions are kept for when it is turned back on.` };
		return { which: 'rule', rule: def.key, ok: true, message: `${def.label}: ${valueWords(def, v.value)} for everyone, unless an exception says otherwise.` };
	},
	/**
	 * Gives one group, category or model its own number.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	addException: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const def = ruleFrom(f);
		if (!def) return fail(400, { which: 'rule', rule: '', message: 'That rule isn’t one of these. Reload the page.' });
		const who = scopeOf(String(f.get('for') ?? ''));
		if (!who || !def.scopes.includes(who.scope)) return fail(400, { which: 'rule', rule: def.key, field: 'for', message: 'Choose who or what the exception is for.' });
		const table = who.scope === 'group' ? 'borrower_groups' : who.scope === 'category' ? 'categories' : 'models';
		if (!(await get(sql`SELECT 1 AS x FROM ${sql.table(table)} WHERE id = ${who.id}`))) return fail(400, {
			which: 'rule', rule: def.key, field: 'for', message: 'That isn’t in the list any more. Choose again.'
		});
		// A blank number is no limit only when "No limit for them" is ticked: a forgotten number never lifts the limit.
		const raw = String(f.get('value') ?? '').trim();
		if (!raw && f.get('nolimit') !== 'yes') return fail(400, { which: 'rule', rule: def.key, field: 'exception', message: 'Enter the number, or tick No limit for them.' });
		const v = parseValue(def, f.get('nolimit') === 'yes' ? '' : raw);
		if (!v.ok) return fail(400, { which: 'rule', rule: def.key, field: 'exception', message: v.message });
		const close = def.key === 'gap' && !isOff(await readRules(), 'gap') ? await tooClose(f, { scope: who.scope, id: who.id, value: v.value }) : null;
		if (close) return close;
		await immediate(() => setRule(def.key, who.scope, who.id, v.value, locals.staff!.id));
		const n = (await namer())(who.scope, who.id).replace(/^\(for (.*)\)$/, '$1');
		return { which: 'rule', rule: def.key, ok: true, message: `${def.label} for ${n}: ${valueWords(def, v.value)}.` };
	},
	/**
	 * Removes an exception. The default counts there again.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	removeException: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const def = ruleFrom(f);
		const who = scopeOf(String(f.get('for') ?? ''));
		if (!def || !who) return fail(400, { which: 'rule', rule: def?.key ?? '', message: 'That exception isn’t there any more.' });
		const was = await immediate(() => removeException(def.key, who.scope, who.id, locals.staff!.id));
		if (!was) return fail(400, { which: 'rule', rule: def.key, message: 'That exception was already gone. Nothing changed.' });
		return { which: 'rule', rule: def.key, ok: true, message: `Removed the exception. ${def.label} follows the default there now.` };
	},
	/**
	 * Lends a category or a model only to a group, or to one more group.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	lendOnly: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData(), what = scopeOf(String(f.get('for') ?? '')), group = int(f, 'group') ?? 0;
		if (!what || what.scope === 'group') return fail(400, { which: 'only', field: 'for', message: 'Choose the gear.', group });
		const scope = what.scope, r = await immediate(() => lendOnlyTo(scope, what.id, group, locals.staff!.id));
		return r.ok ? { which: 'only', ok: true, message: r.message } : fail(400, { which: 'only', field: 'group', message: r.message, for: `${what.scope}:${what.id}` });
	},
	/**
	 * Takes a group off who may borrow a category or a model.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	stopLending: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData(), what = scopeOf(String(f.get('for') ?? '')), group = int(f, 'group') ?? 0;
		if (!what || what.scope === 'group') return fail(400, { which: 'only', message: 'That was already gone. Nothing changed.' });
		const scope = what.scope, r = await immediate(() => stopLendingTo(scope, what.id, group, locals.staff!.id));
		return r.ok ? { which: 'only', ok: true, message: r.message } : fail(400, { which: 'only', message: r.message });
	},
	/**
	 * Adds a group of people that rules can name.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	addGroup: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const r = await immediate(() => addGroup(text(f, 'name', 120), text(f, 'note', 200), locals.staff!.id));
		return r.ok ? { which: 'groups', ok: true, message: r.message } : fail(400, { which: 'groups', field: 'new', message: r.message, name: text(f, 'name', 120) });
	},
	/**
	 * Renames a group.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	renameGroup: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const id = int(f, 'id') ?? 0;
		const r = await immediate(() => renameGroup(id, text(f, 'name', 120), locals.staff!.id));
		return r.ok ? { which: 'groups', ok: true, message: r.message } : fail(400, { which: 'groups', id, message: r.message });
	},
	/**
	 * Removes a group.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	removeGroup: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const id = int(f, 'id') ?? 0;
		if (f.get('sure') !== 'yes') return fail(400, { which: 'groups', id, message: 'Tick “Yes, remove it” first. Nothing was removed.' });
		const r = await immediate(() => removeGroup(id, locals.staff!.id));
		return r.ok ? { which: 'groups', ok: true, message: r.message } : fail(400, { which: 'groups', id, message: r.message });
	}
};
