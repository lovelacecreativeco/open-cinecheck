import { rowsAtATime } from '$lib/server/more';
import { audienceOf } from '$lib/templates';
import { sql } from 'kysely';
import { can } from '$lib/permissions';
import { systemStatus } from '$lib/server/status';
import { get } from '$lib/server/db';
import { dropEmptyCheckouts } from '$lib/server/custody';
import { greeting } from '$lib/widgets';
import { arrangeHome, homeFor, type Looker } from '$lib/server/widgets';
import { readSettings } from '$lib/server/settings';
import { enabledPlugins } from '$lib/server/plugins';
import { requirePerm } from '$lib/server/roles';
import { homeUnseen, keepHome } from '$lib/server/site';
import { fail, redirect } from '@sveltejs/kit';
import { sampleItemsLeft, sampleOf } from '$lib/server/sample';

const PANELS = ['1', 'add', 'shortcuts'] as const;
const who = (l: App.Locals): Looker => ({ id: l.staff!.id, role: l.staff!.role, all: l.staff!.all, perms: l.staff!.perms });

/**
 * Home: this person's own widgets and shortcuts, with what needs somebody first and the first steps of a new program.
 * `?edit` arranges it: `1` the widgets, `add` the list to add from, `shortcuts` the shortcuts.
 */
export const load = async ({ url, locals }) => {
	const now = new Date();
	await dropEmptyCheckouts(now);
	const n = async (q: ReturnType<typeof sql>) => (await get<{ n: number }>(q))?.n ?? 0;
	// Asked for together: on Postgres each is a trip of its own.
	const [items, borrowers, bookings, out, scans, labels] = await Promise.all([
		n(sql`SELECT count(*) AS n FROM items WHERE status NOT IN ('retired', 'lost')`),
		n(sql`SELECT count(*) AS n FROM borrowers`),
		n(sql`SELECT count(*) AS n FROM bookings`),
		// Counted stock (opencinecheck.com/docs/catalog/counted-stock) counts each piece out.
		n(sql`SELECT (SELECT count(*) FROM assignments WHERE in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) FROM bulk_moves) AS n`),
		n(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'scan_out'`),
		n(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'labels_printed'`)
	]);
	const counts = { items, borrowers, bookings, out, scans, labels };
	// A rental house's first day ends in a paid invoice, not only a scan: its steps add prices and an invoice.
	const template = (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'template'`))?.value ?? '';
	const on = new Set((await enabledPlugins()).map((p) => p.plugin.id));
	const money = template === 'rental'
		? {
				pricing: on.has('pricing'),
				rates: on.has('pricing') && (await n(sql`SELECT count(*) AS n FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate'`)) > 0,
				// Models with gear and no day rate: a rental of one says it costs nothing.
				unrated: on.has('pricing')
					? await n(sql`SELECT count(*) AS n FROM models m WHERE (m.on_hand > 0 OR EXISTS (SELECT 1 FROM items i WHERE i.model_id = m.id AND i.status IN ('in_service', 'maintenance')))
					    AND NOT EXISTS (SELECT 1 FROM record_fields f WHERE f.plugin = 'pricing' AND f.field = 'day_rate' AND f.entity = 'model' AND f.entity_id = m.id AND f.made = m.created_at)`)
					: 0,
				invoices: on.has('pricing') ? await n(sql`SELECT count(*) AS n FROM p_pricing_invoices WHERE status <> 'draft'`) : 0
			}
		: null;
	// A school with Class rosters and Productions on (the School set): its own first steps, the ones the set's note names.
	const schoolSteps = audienceOf(template) === 'school' && on.has('rosters') && on.has('productions')
		? {
				roster: (await n(sql`SELECT count(*) AS n FROM p_rosters_classes`).catch(() => 0)) > 0,
				questions: (await n(sql`SELECT count(*) AS n FROM p_productions_questions`).catch(() => 0)) > 0,
				approvers: (await get<{ settings: string }>(sql`SELECT settings FROM plugin_state WHERE id = 'productions'`))?.settings?.includes('"approvers"') ?? false
			}
		: null;
	// The sample a program may start with (Setup): where it is, and the way to the page that removes it.
	const made = await sampleOf();
	const sample = made
		? {
				items: await sampleItemsLeft(),
				booking: (await get(sql`SELECT 1 AS x FROM bookings WHERE id = ${made.booking}`)) ? made.booking : null,
				invoice: on.has('pricing') && made.invoice ? made.invoice : null,
				// Worded by the invoice's state on Home: open asks for a payment, paid says so.
				invoiceStatus: on.has('pricing') && made.invoice ? ((await get<{ status: string }>(sql`SELECT status FROM p_pricing_invoices WHERE id = ${made.invoice}`))?.status ?? null) : null,
				company: on.has('crm') && made.company ? made.company : null
			}
		: null;
	// The offer to install the School set, only while it isn't on (Setup's "Start with" may have installed it already).
	// Jobs that stopped or email that fails, to whoever can fix it: nobody else sees it, and nobody has to go looking.
	const trouble = can(locals.staff, 'settings') ? (await systemStatus(now)).filter((c) => c.today).map((c) => ({ key: c.key, name: c.name, says: c.says })) : [];
	const homeNew = can(locals.staff, 'settings') && (await homeUnseen());
	const e = url.searchParams.get('edit'), edit = PANELS.find((p) => p === e) ?? null;
	const { widgets, shortcuts, own, offered, pages } = await homeFor(who(locals), { url, all: url.searchParams.get('charts') === 'all', step: rowsAtATime() });
	const home = {
		hello: greeting(now, (await readSettings()).timeZone), edit, own, widgets, shortcuts,
		...(edit
			? { offered, pages, group: url.searchParams.get('group') ?? '', q: (url.searchParams.get('q') ?? '').slice(0, 60), firstIsOurs: can(locals.staff, 'settings') }
			: { offered: [], pages: [], group: '', q: '', firstIsOurs: false })
	};
	return {
		home, homeNew, trouble, counts, money, schoolSteps, sample, shop: template === 'rental',
		school: audienceOf(template) === 'school' && !schoolSteps, welcome: url.searchParams.has('welcome'),
		sampleFailed: url.searchParams.get('sample') === 'failed'
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Keeps the program's home page as it is, so Home stops asking about it.
	 * @throws error(403) without `settings`; redirect(303) to /admin.
	 */
	keepHome: async ({ locals }) => {
		requirePerm(locals, 'settings');
		await keepHome();
		redirect(303, '/admin');
	},
	/**
	 * Changes this person's own Home by one step: `do` says which (add, remove, earlier, later, place, size, choose, words;
	 * shortcut_add, shortcut_remove, shortcut_earlier, shortcut_place, shortcut_reset; reset; and for an administrator first
	 * and first_reset, the Home everybody starts from).
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) for the last two without `settings`; redirect(303) back to Home, still arranging when it was.
	 */
	arrange: async ({ request, locals }) => {
		const f = await request.formData(), me = who(locals), g = (k: string) => String(f.get(k) ?? '').slice(0, 1200), step = g('do'), back = PANELS.find((p) => p === g('back'));
		const to = (hash = '') => redirect(303, `/admin${back ? `?edit=${back}${back === 'add' && g('group') ? `&group=${encodeURIComponent(g('group'))}` : ''}` : ''}${hash}`);
		if (step === 'first' || step === 'first_reset') requirePerm(locals, 'settings');
		const r = await arrangeHome(me, { do: step, id: g('id'), key: g('key'), size: g('size'), choice: g('choice'), text: g('text'), before: g('before'), href: g('href') });
		if (!r.ok) return fail(400, { message: r.message });
		to(r.id && back !== 'add' ? `#w-${r.id}` : '');
	}
};
