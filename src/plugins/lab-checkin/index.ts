// Lab check in and out: each lab has its own rules (an icon, a title and a line each, shown as cards). A borrower
// checks in at a kiosk signed in as staff, ticking that they agree to the lab's rules, and checks out when they
// leave. Staff see who is in each lab now. One open visit per person: they can't be in two labs at once.
import type { Block, PageContext, Plugin, PluginIcon, RowAction } from '../../lib/plugin-api.ts';
import { PLUGIN_ICONS } from '../../lib/plugin-api.ts';
import { borrowerField, csvCell, intOf, kept, mig, refuse, str, timeOnly, toDay, toWall, keptBy } from '../kit.ts';
import { homeWidgets } from './home.ts';
import { dimensions, figures, reports } from './figures.ts';

const LABS = 'p_lab_checkin_labs';
const RULES = 'p_lab_checkin_rules';
const V = 'p_lab_checkin_visits';

interface Lab { id: number; name: string; intro: string; active: number; class_id?: number | null; class_name?: string }
interface Rule { id: number; lab_id: number; icon: string; title: string; text: string; sort: number }

const ICON_WORDS: Record<string, string> = {
	door: 'Door', key: 'Key', food: 'Food and drink', quiet: 'Quiet', phone: 'Phone', safety: 'Safety', trash: 'Clean up',
	calendar: 'Calendar', film: 'Film', star: 'Star', chart: 'Chart', swap: 'Swap', bolt: 'Power', hands: 'Hands', light: 'Lights',
	mic: 'Microphone', clock: 'Time', camera: 'Camera', people: 'People', alert: 'Warning', info: 'Information', ok: 'OK', check: 'Check',
	box: 'Box', gear: 'Gear', scan: 'Scan', plug: 'Plug', bookings: 'List', checkin: 'Sign in', checkout: 'Sign out', chat: 'Talk',
	receipt: 'Receipt'
};
const iconOk = (v: string): v is PluginIcon => (PLUGIN_ICONS as readonly string[]).includes(v);

/** Close a lab or open it again. Closing checks out everyone still in it, at once and in the same transaction, so
 *  nobody is left "in" a lab no page shows. */
export async function toggleLab(ctx: Pick<PageContext, 'db' | 'core' | 'now'>, labId: number): Promise<Record<string, unknown>> {
	return await ctx.core.transaction(async () => {
		const lab = await ctx.db.get<{ active: number }>(`SELECT active FROM ${LABS} WHERE id = ?`, labId);
		if (!lab) return { ok: false, message: 'No such lab.' };
		if (!lab.active) {
			await ctx.db.run(`UPDATE ${LABS} SET active = 1 WHERE id = ?`, labId);
			return { ok: true, message: 'The lab is open again.' };
		}
		const out = await ctx.db.run(`UPDATE ${V} SET out_at = ? WHERE lab_id = ? AND out_at IS NULL`, ctx.now.toISOString(), labId);
		await ctx.db.run(`UPDATE ${LABS} SET active = 0 WHERE id = ?`, labId);
		return { ok: true, message: out.changes ? `The lab is closed. ${out.changes} ${out.changes === 1 ? 'person was' : 'people were'} checked out.` : 'The lab is closed.' };
	});
}

/** Close visits left open longer than `hours` (someone forgot to check out), so nobody is "in" for days. */
async function closeForgotten(ctx: Pick<PageContext, 'db' | 'now' | 'settings'>) {
	const h = Number(ctx.settings.autoOutHours ?? 12);
	if (!(h > 0)) return;
	const before = new Date(ctx.now.getTime() - h * 3_600_000).toISOString();
	// Closed at check-in plus the hours, not at whenever someone next opens the page: a visit forgotten on Friday
	// counts h hours, never the whole weekend.
	for (const v of await ctx.db.all<{ id: number; in_at: string }>(`SELECT id, in_at FROM ${V} WHERE out_at IS NULL AND in_at < ? LIMIT 500`, before))
		await ctx.db.run(`UPDATE ${V} SET out_at = ?, out_how = 'auto' WHERE id = ? AND out_at IS NULL`, new Date(new Date(v.in_at).getTime() + h * 3_600_000).toISOString(), v.id);
}

/** Check someone in. Refused when they're already in a lab, or didn't agree to its rules. */
export async function checkIn(
	ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'staffId' | 'settings'>, labId: number, borrowerId: number, agreed: boolean
): Promise<{ ok: boolean; message: string; field?: string }> {
	if (!agreed) return { ok: false, message: 'Tick that you agree to the lab’s rules to check in.', field: 'agree' };
	return await ctx.core.transaction(async () => {
		await closeForgotten(ctx);
		const lab = await ctx.db.get<Lab>(`SELECT * FROM ${LABS} WHERE id = ? AND active = 1`, labId);
		if (!lab) return { ok: false, message: 'That lab isn’t open.' };
		const who = (await ctx.core.borrowers()).find((b) => b.id === borrowerId);
		if (!who) return { ok: false, message: 'Choose your name from the list.', field: 'borrower' };
		// A lab for one class (Class rosters): only its students. With Class rosters off it is open to everyone.
		if (lab.class_id) {
			const classes = await ctx.core.use<Array<{ id: number }>>('rosters', 'classesOf', { borrowerId });
			if (classes && !classes.some((c) => c.id === lab.class_id)) return { ok: false, message: `${lab.name} is for ${lab.class_name || 'one class'}, and ${who.name} isn’t in it.`, field: 'borrower' };
		}
		const open = await ctx.db.get<{ name: string; lab_id: number }>(`SELECT l.name, v.lab_id FROM ${V} v JOIN ${LABS} l ON l.id = v.lab_id WHERE v.borrower_id = ? AND v.out_at IS NULL`, borrowerId);
		if (open) return { ok: false, message: open.lab_id === labId ? `${who.name} is already checked in here.` : `${who.name} is checked in to ${open.name}. Check out there first.`, field: 'borrower' };
		const rules = await ctx.db.all<{ id: number }>(`SELECT id FROM ${RULES} WHERE lab_id = ? ORDER BY id`, labId);
		await ctx.db.run(
			`INSERT INTO ${V} (lab_id, borrower_id, in_at, rules_seen, staff_id) VALUES (?, ?, ?, ?, ?)`, labId, borrowerId,
			ctx.now.toISOString(), rules.map((r) => r.id).join(','), ctx.staffId
		);
		await ctx.core.audit('lab_in', 'borrower', borrowerId, { lab: labId });
		return { ok: true, message: `Welcome, ${who.name}. You’re checked in to ${lab.name}.` };
	});
}

/** The lab a locked kiosk is for, or null when this browser isn't a locked kiosk. */
const kioskLab = (ctx: PageContext): number | null => {
	if (!ctx.kiosk) return null;
	const n = Number(new URL(ctx.kiosk, 'http://x').searchParams.get('lab'));
	return Number.isInteger(n) && n > 0 ? n : -1;
};

export async function checkOut(
	ctx: Pick<PageContext, 'db' | 'now' | 'core'>,
	visitOrBorrower: { visit?: number; borrower?: number; /** Only someone in this lab (a locked kiosk). */ lab?: number }
): Promise<{ ok: boolean; message: string }> {
	const v = await ctx.db.get<{ id: number; name: string; borrower_id: number; lab_id: number }>(
		`SELECT v.id, b.name, v.borrower_id, v.lab_id FROM ${V} v JOIN borrowers b ON b.id = v.borrower_id WHERE v.out_at IS NULL AND ${visitOrBorrower.visit ? 'v.id = ?' : 'v.borrower_id = ?'}${visitOrBorrower.lab !== undefined ? ' AND v.lab_id = ?' : ''}`,
		visitOrBorrower.visit ?? visitOrBorrower.borrower ?? 0,
		...(visitOrBorrower.lab !== undefined ? [visitOrBorrower.lab] : [])
	);
	if (!v) return { ok: false, message: 'They aren’t checked in.' };
	await ctx.db.run(`UPDATE ${V} SET out_at = ?, out_how = 'self' WHERE id = ? AND out_at IS NULL`, ctx.now.toISOString(), v.id);
	await ctx.core.audit('lab_out', 'borrower', v.borrower_id, { lab: v.lab_id });
	return { ok: true, message: `Goodbye, ${v.name}. You’re checked out.` };
}

const ruleCards = (rules: Rule[]): Block => ({ type: 'cards', label: 'Lab rules', items: rules.map((r) => ({ icon: iconOk(r.icon) ? r.icon : 'info', title: r.title, text: r.text || undefined })) });

/** Who can check in: everyone, or one class's students (with Class rosters). Without it, the lab says it is open. */
/** Past this many labs, a line each instead of a card or a button each. */
const MANY_LABS = 6;

async function classBlocks(ctx: PageContext, lab: Lab): Promise<Block[]> {
	const classes = await ctx.core.use<Array<{ id: number; name: string; term: string }>>('rosters', 'classes');
	if (!classes) return lab.class_id ? [{ type: 'text', muted: true, text: `It was set for ${lab.class_name || 'one class'}, but Class rosters is off, so everyone can check in.` }] : [];
	return [{ type: 'form', id: 'lab-class', title: 'Who can check in', action: 'setClass', submit: 'Save who can check in', fields: [
		{ name: 'lab', label: '', type: 'hidden', value: lab.id },
		{
			name: 'class', label: 'Who', type: 'select', required: true, value: lab.class_id ?? 0,
			options: [{ value: 0, label: 'Everyone' }, ...classes.map((c) => ({ value: c.id, label: c.term ? `Students in ${c.name} (${c.term})` : `Students in ${c.name}` }))],
			hint: 'Anyone else is told the lab is for that class.'
		}
	] }];
}

/** Rename a lab (and its line under the name). Refused when the name is empty. */
export async function editLab(ctx: Pick<PageContext, 'db'>, labId: number, name: string, intro: string): Promise<Record<string, unknown>> {
	if (!(await ctx.db.get(`SELECT 1 AS x FROM ${LABS} WHERE id = ?`, labId))) return { ok: false, message: 'No such lab.' };
	if (!name.trim()) return refuse('Give the lab a name.', 'name', { name, intro });
	await ctx.db.run(`UPDATE ${LABS} SET name = ?, intro = ? WHERE id = ?`, name.trim(), intro.trim(), labId);
	return { ok: true, message: `Saved ${name.trim()}.` };
}

/** Change a rule's title and line. Refused when the title is empty. */
export async function editRule(ctx: Pick<PageContext, 'db'>, ruleId: number, title: string, text: string): Promise<Record<string, unknown>> {
	if (!(await ctx.db.get(`SELECT 1 AS x FROM ${RULES} WHERE id = ?`, ruleId))) return refuse('Choose a rule.', 'id', { title, text });
	if (!title.trim()) return refuse('Give the rule a title.', 'title', { id: String(ruleId), title, text });
	await ctx.db.run(`UPDATE ${RULES} SET title = ?, text = ? WHERE id = ?`, title.trim(), text.trim(), ruleId);
	return { ok: true, message: `Saved “${title.trim()}”.` };
}

export const labCheckin: Plugin = {
	id: 'lab-checkin',
	name: 'Lab check in and out',
	description: 'People check in to a lab at a kiosk, agreeing to that lab’s rules, and check out when they leave. Staff see who’s in each lab now.',
	version: 1,
	category: 'Spaces',
	bestFor: ['education', 'high-school', 'higher-ed'],
	worksWith: [{ id: 'rosters', line: 'a lab can be for one class: only its students check in' }],
	icon: 'checkin',
	adds: ['A Labs page: who’s in each lab now', 'A check-in screen per lab with its rules as cards', 'Rules per lab: an icon, a title and a line each (administrators)'],
	settings: [{
		key: 'autoOutHours', label: 'Check people out after this many hours', type: 'number', default: 12, min: 0, max: 72,
		hint: 'For someone who forgot. 0 keeps them in until checked out.'
	}],
	events: [
		{ type: 'in', label: 'Somebody checks in to a lab (Lab check in and out plugin)', actions: ['lab_in'], about: 'borrower' },
		{ type: 'out', label: 'Somebody checks out of a lab (Lab check in and out plugin)', actions: ['lab_out'], about: 'borrower' }
	],
	migrations: [
		mig('001_labs', `CREATE TABLE ${LABS} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, intro TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE ${RULES} (id INTEGER PRIMARY KEY, lab_id INTEGER NOT NULL REFERENCES ${LABS}(id), icon TEXT NOT NULL DEFAULT 'info', title TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE ${V} (id INTEGER PRIMARY KEY, lab_id INTEGER NOT NULL REFERENCES ${LABS}(id), borrower_id INTEGER NOT NULL REFERENCES borrowers(id), in_at TEXT NOT NULL, out_at TEXT, out_how TEXT, rules_seen TEXT NOT NULL DEFAULT '', staff_id INTEGER);
CREATE UNIQUE INDEX ${V}_one_open ON ${V}(borrower_id) WHERE out_at IS NULL;
CREATE INDEX ${V}_lab ON ${V}(lab_id, in_at)`),
		// A lab can be for one class (with Class rosters). Its name is kept too, for when the class is gone.
		mig('002_class', `ALTER TABLE ${LABS} ADD COLUMN class_id INTEGER;
ALTER TABLE ${LABS} ADD COLUMN class_name TEXT NOT NULL DEFAULT ''`)
	],
	menu: [{ label: 'Labs', href: '/p/lab-checkin', group: 'spaces', icon: 'door', sub: [{ label: 'Labs and their rules', href: '/p/lab-checkin/manage' }] }],
	// A lab's check-in screen as a choice on a kiosk's start screen (the Kiosks plugin): the lab is picked at setup.
	homeWidgets,
	dimensions, figures, reports,
	hooks: {
		keepsPerson: (ctx, e) => (e.before ? keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${V} WHERE borrower_id IN (${q}) AND in_at >= ?`, 'was in a lab since', e.before) : [])
	},
	kioskModes: [
		{
			key: 'checkin', label: 'Check in to a lab', icon: 'checkin', path: '/p/lab-checkin/kiosk', prompt: 'Find your name and check in, or check out when you leave.',
			description: 'People find their name, agree to the lab’s rules and check in, or check out when they leave.',
			choose: {
				label: 'Which lab', param: 'lab',
				options: async (ctx) => (await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${LABS} WHERE active = 1 ORDER BY lower(name)`)).map((l) => ({ value: l.id, label: l.name }))
			}
		}
	],
	files: {
		// Who came in, when and for how long, for a lab's records. Administrators only.
		visits: {
			admin: true,
			async make(ctx) {
				const from = new Date(ctx.now.getTime() - 90 * 86_400_000).toISOString();
				const rows = await ctx.db.all<{ lab: string; name: string; group_name: string; in_at: string; out_at: string | null; out_how: string | null }>(
					`SELECT l.name AS lab, b.name, b.group_name, v.in_at, v.out_at, v.out_how FROM ${V} v JOIN ${LABS} l ON l.id = v.lab_id JOIN borrowers b ON b.id = v.borrower_id WHERE v.in_at >= ? ORDER BY v.in_at`,
					from
				);
				const lines = [['Lab', 'Name', 'Group', 'Checked in', 'Checked out', 'Minutes', 'How it ended'].map(csvCell).join(',')];
				for (const r of rows) {
					const mins = r.out_at ? Math.round((new Date(r.out_at).getTime() - new Date(r.in_at).getTime()) / 60_000) : '';
					lines.push([
						r.lab, r.name, r.group_name, toWall(new Date(r.in_at), ctx.zone).replace('T', ' '),
						r.out_at ? toWall(new Date(r.out_at), ctx.zone).replace('T', ' ') : 'still in', mins,
						r.out_at ? (r.out_how === 'auto' ? 'Checked out automatically' : 'Checked out') : ''
					].map(csvCell).join(','));
				}
				return { filename: `lab-visits-${toDay(new Date(from), ctx.zone)}-to-${toDay(ctx.now, ctx.zone)}.csv`, type: 'text/csv', body: lines.join('\r\n') + '\r\n' };
			}
		}
	},
	pages: {
		'': {
			async load(ctx) {
				await closeForgotten(ctx);
				const labs = await ctx.db.all<Lab>(`SELECT * FROM ${LABS} WHERE active = 1 ORDER BY lower(name)`);
				const inNow = await ctx.db.all<{ id: number; lab_id: number; name: string; group_name: string; in_at: string }>(
					`SELECT v.id, v.lab_id, b.name, b.group_name, v.in_at FROM ${V} v JOIN borrowers b ON b.id = v.borrower_id WHERE v.out_at IS NULL ORDER BY v.in_at`
				);
				const today = new Date(ctx.now.getTime() - 86_400_000).toISOString();
				const visits = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${V} WHERE in_at > ?`, today);
				const blocks: Block[] = [{
					type: 'stats',
					items: [{ label: 'In a lab now', value: inNow.length }, { label: 'Visits in the last day', value: Number(visits?.n ?? 0) }, { label: 'Labs', value: labs.length }]
				}];
				if (!labs.length) blocks.push({
					type: 'notice', tone: 'info', title: 'No labs yet',
					text: ctx.staffRole === 'admin' ? 'Add a lab and its rules first.' : 'An administrator adds the labs first.',
					action: ctx.staffRole === 'admin' ? { label: 'Add a lab', href: '/p/lab-checkin/manage' } : undefined
				});
				if (labs.length > MANY_LABS) {
					// A card for each would be a very long page: who is in, then every lab as one line.
					const nameOf = new Map(labs.map((l) => [l.id, l.name]));
					const inLab = (id: number) => inNow.filter((v) => v.lab_id === id).length;
					blocks.push(
						{
							type: 'table', caption: 'In a lab now', columns: ['Who', 'Lab', 'Group', 'Since'], tags: [1, 2], empty: 'Nobody.', first: 10,
							rows: inNow.map((v) =>
								({
									cells: [v.name, nameOf.get(v.lab_id) ?? 'A closed lab', v.group_name || '—', timeOnly(v.in_at, ctx.zone)],
									actions: [{ label: 'Check out', name: `Check out ${v.name}`, action: 'out', values: { visit: v.id } }]
								}))
						},
						{
							type: 'table', caption: 'Labs', columns: ['Lab', 'In now', 'By its door'], tags: [0],
							rows: [...labs].sort((a, b) => inLab(b.id) - inLab(a.id)).map((l) => ({ cells: [l.name, inLab(l.id), { text: 'Open the check-in screen', href: `/p/lab-checkin/kiosk?lab=${l.id}` }] }))
						}
					);
				} else for (const l of labs) {
					const here = inNow.filter((v) => v.lab_id === l.id);
					blocks.push({
						type: 'section', title: l.name, note: `${here.length} in now`,
						blocks: [
							{ type: 'links', items: [{ label: `Open the check-in screen for ${l.name}`, href: `/p/lab-checkin/kiosk?lab=${l.id}` }] },
							{
								type: 'table', caption: `In ${l.name} now`, columns: ['Who', 'Group', 'Since'], tags: [1], empty: 'Nobody.',
								rows: here.map((v) => ({ cells: [v.name, v.group_name || '—', timeOnly(v.in_at, ctx.zone)], actions: [{ label: 'Check out', action: 'out', values: { visit: v.id } }] }))
							}
						]
					});
				}
				if (ctx.staffRole === 'admin') blocks.push({
					type: 'links', head: true,
					items: [{ label: 'Labs and their rules', href: '/p/lab-checkin/manage' }, { label: 'Download visits, last 90 days (CSV)', href: '/p/lab-checkin/files/visits' }]
				});
				return { title: 'Labs', intro: 'Who is in each lab now. Open a lab’s check-in screen on the computer by its door.', blocks };
			},
			actions: { out: async (ctx) => await checkOut(ctx, { visit: intOf(ctx.form, 'visit') ?? 0 }) }
		},
		kiosk: {
			kiosk: true,
			async load(ctx) {
				await closeForgotten(ctx);
				const labId = intOf(ctx.url.searchParams, 'lab') ?? 0;
				const lab = await ctx.db.get<Lab>(`SELECT * FROM ${LABS} WHERE id = ? AND active = 1`, labId);
				if (!lab) return { title: 'No such lab', blocks: [{ type: 'notice', tone: 'error', title: 'That lab isn’t open.', action: { label: 'All labs', href: '/p/lab-checkin' } }] };
				const rules = await ctx.db.all<Rule>(`SELECT * FROM ${RULES} WHERE lab_id = ? ORDER BY sort, id`, labId);
				const inside = await ctx.db.all<{ borrower_id: number; name: string }>(
					`SELECT v.borrower_id, b.name FROM ${V} v JOIN borrowers b ON b.id = v.borrower_id WHERE v.lab_id = ? AND v.out_at IS NULL ORDER BY lower(b.name)`,
					labId
				);
				const blocks: Block[] = [];
				if (lab.intro) blocks.push({ type: 'text', text: lab.intro });
				if (rules.length) blocks.push({ type: 'heading', text: 'The rules' }, ruleCards(rules));
				// The names are looked up on the server: the page holds no list of people until at
				// least three letters of a name are typed, with or without JavaScript, and then only the names that match.
				const find = (ctx.url.searchParams.get('find') ?? '').trim().slice(0, 60);
				const q = find.toLowerCase();
				blocks.push({
					type: 'form', id: 'find', method: 'get', action: '', title: 'Check in or out', submit: 'Find my name', inline: true,
					fields: [
						{ name: 'lab', label: '', type: 'hidden', value: lab.id },
						{ name: 'find', label: 'Type your name', type: 'text', value: find, required: true, hint: 'At least three letters, then Find my name.', optionalText: false }
					]
				});
				const matches = await (async () => {
					const f = await borrowerField(ctx.core, ctx.terms, { label: 'Your name', search: false });
					// Anyone already in a lab is left out: they check out first (the form below), never pick and be refused.
					const anyIn = new Set((await ctx.db.all<{ borrower_id: number }>(`SELECT borrower_id FROM ${V} WHERE out_at IS NULL`)).map((v) => String(v.borrower_id)));
					const opts = (f.options ?? []).filter((o) => !anyIn.has(String(o.value)) && q.length >= 3 && o.label.toLowerCase().includes(q));
					return { ...f, options: opts.slice(0, 30) };
				})();
				if (q.length >= 3 && !matches.options?.length && !inside.some((v) => v.name.toLowerCase().includes(q))) blocks.push({
					type: 'notice', tone: 'warn', title: `No one called “${find}” was found.`,
					text: 'Check the spelling. If you are still in another lab, check out there first.'
				});
				if (matches.options?.length) blocks.push({
					type: 'form', id: 'in', title: 'Is this you?', action: 'in', submit: 'Check in',
					fields: [
						{ name: 'lab', label: '', type: 'hidden', value: lab.id },
						matches,
						{ name: 'agree', label: rules.length ? 'I agree to these rules' : 'I’ll follow the lab’s rules', type: 'checkbox', required: true, hint: 'By checking in you agree to these rules.' }
					]
				});
				// Who is in shows only to someone who typed their name: a passer-by reads no list.
				const leaving = q.length >= 3 ? inside.filter((v) => v.name.toLowerCase().includes(q)).slice(0, 30) : [];
				if (leaving.length) blocks.push({
					type: 'form', id: 'out', title: 'Leaving? Check out', action: 'out', submit: 'Check out', tone: 'quiet',
					fields: [{ name: 'borrower', label: 'Your name', type: 'select', required: true, options: leaving.map((v) => ({ value: v.borrower_id, label: v.name })) }]
				});
				return { title: `Check in to ${lab.name}`, blocks };
			},
			actions: {
				async in(ctx) {
					// A locked kiosk checks people in to its own lab only, whatever the form says.
					const locked = kioskLab(ctx);
					const lab = intOf(ctx.form, 'lab') ?? 0;
					if (locked !== null && lab !== locked) return { ok: false, message: 'This screen checks people in to its own lab only.' };
					const r = await checkIn(ctx, lab, intOf(ctx.form, 'borrower') ?? 0, ctx.form.get('agree') === 'yes');
					return r.ok ? r : refuse(r.message, r.field, r.field === 'agree' ? kept(ctx.form, ['borrower']) : undefined);
				},
				out: async (ctx) => await checkOut(ctx, { borrower: intOf(ctx.form, 'borrower') ?? 0, lab: kioskLab(ctx) ?? undefined })
			}
		},
		manage: {
			admin: true,
			async load(ctx) {
				const labs = await ctx.db.all<Lab>(`SELECT * FROM ${LABS} ORDER BY active DESC, lower(name)`);
				const labId = intOf(ctx.url.searchParams, 'lab') ?? labs[0]?.id ?? 0;
				const lab = labs.find((l) => l.id === labId);
				const rules = lab ? await ctx.db.all<Rule>(`SELECT * FROM ${RULES} WHERE lab_id = ? ORDER BY sort, id`, lab.id) : [];
				const blocks: Block[] = [
					labs.length > MANY_LABS
						? {
							type: 'form', id: 'which', method: 'get', action: '', submit: 'Show its rules', inline: true, tone: 'quiet',
							fields: [{ name: 'lab', label: 'Lab', type: 'select', required: true, value: labId, options: labs.map((l) => ({ value: l.id, label: l.active ? l.name : `${l.name} (closed)` })) }]
						}
						: { type: 'links', items: [...labs.filter((l) => l.id !== labId).map((l) => ({ label: `Rules for ${l.name}`, href: `/p/lab-checkin/manage?lab=${l.id}` }))] },
					{
						type: 'form', id: 'lab', title: 'Add a lab', action: 'addLab', submit: 'Add the lab', inline: true,
						fields: [{ name: 'name', label: 'Name', type: 'text', max: 80, required: true }, { name: 'intro', label: 'A line under its name', type: 'text', max: 300 }]
					}
				];
				if (lab) {
					blocks.push({
						type: 'section', title: `${lab.name}: its rules`, note: 'Shown as cards on its check-in screen, in this order.',
						blocks: [
							rules.length > 8
								? { type: 'fold', title: 'How they look on the screen', blocks: [ruleCards(rules)] }
								: rules.length ? ruleCards(rules) : { type: 'text', text: 'No rules yet.', muted: true },
							{
								type: 'table', caption: `Rules for ${lab.name}`, columns: ['Icon', 'Title', 'Line'], ordered: true, empty: 'None yet.',
								rows: rules.map((r, i) =>
									({
										cells: [ICON_WORDS[r.icon] ?? r.icon, r.title, r.text || '—'],
										actions: <RowAction[]>[
											...(i > 0 ? [{ label: 'Move up', action: 'moveRule', values: { id: r.id, dir: 'up' } }] : []),
											...(i < rules.length - 1 ? [{ label: 'Move down', action: 'moveRule', values: { id: r.id, dir: 'down' } }] : []),
											{ label: 'Remove', action: 'dropRule', values: { id: r.id }, confirm: `Remove the rule “${r.title}”?`, tone: 'danger' as const }
										]
									}))
							},
							{
								type: 'form', id: 'rule', title: 'Add a rule', action: 'addRule', submit: 'Add the rule',
								fields: [
									{ name: 'lab', label: '', type: 'hidden', value: lab.id },
									{ name: 'icon', label: 'Icon', type: 'select', required: true, value: 'info', options: PLUGIN_ICONS.map((i) => ({ value: i, label: ICON_WORDS[i] ?? i })) },
									{ name: 'title', label: 'Title', type: 'text', max: 80, required: true, hint: 'Short, like “No food or drink”.' },
									{ name: 'text', label: 'A short line', type: 'text', max: 200, hint: 'Why, or what to do instead.' }
								]
							},
							// Typos are fixed in place: the lab's name and line, and a rule's words.
							{
								type: 'fold', id: 'edit-lab', title: 'Rename this lab',
								blocks: [{
									type: 'form', id: 'rename-lab', action: 'editLab', submit: 'Save the lab',
									fields: [
										{ name: 'lab', label: '', type: 'hidden', value: lab.id },
										{ name: 'name', label: 'Name', type: 'text', max: 80, required: true, value: lab.name },
										{ name: 'intro', label: 'A line under its name', type: 'text', max: 300, value: lab.intro ?? '' }
									]
								}]
							},
							...(rules.length
								? [{
									type: 'fold' as const, id: 'edit-rule', title: 'Change a rule’s words',
									blocks: [{
										type: 'form' as const, id: 'edit-rule-form', action: 'editRule', submit: 'Save the rule',
										fields: [
											{ name: 'id', label: 'Rule', type: 'select' as const, required: true, options: rules.map((r) => ({ value: r.id, label: r.title })) },
											{ name: 'title', label: 'New title', type: 'text' as const, max: 80, required: true },
											{ name: 'text', label: 'A short line', type: 'text' as const, max: 200, hint: 'Left blank, the rule has no line.' }
										]
									}]
								}]
								: []),
							...(await classBlocks(ctx, lab)),
							{
								type: 'form', id: 'toggle', action: 'toggleLab', submit: lab.active ? 'Close this lab' : 'Open this lab again',
								tone: lab.active ? 'danger' : undefined, fields: [{ name: 'lab', label: '', type: 'hidden', value: lab.id }]
							}
						]
					});
				}
				return { title: 'Labs and their rules', intro: 'Each lab has its own rules. People agree to them when they check in.', blocks };
			},
			actions: {
				async addLab(ctx) {
					const name = str(ctx.form, 'name', 80);
					if (!name) return refuse('Give the lab a name.', 'name');
					const id = (await ctx.db.run(`INSERT INTO ${LABS} (name, intro, created_at) VALUES (?, ?, ?)`, name, str(ctx.form, 'intro', 300), ctx.now.toISOString())).lastInsertRowid;
					return { redirect: `/p/lab-checkin/manage?lab=${id}` };
				},
				async addRule(ctx) {
					const lab = intOf(ctx.form, 'lab') ?? 0, icon = str(ctx.form, 'icon', 20), title = str(ctx.form, 'title', 80);
					const values = kept(ctx.form, ['icon', 'title', 'text']);
					if (!(await ctx.db.get(`SELECT 1 AS x FROM ${LABS} WHERE id = ?`, lab))) return { ok: false, message: 'No such lab.' };
					if (!iconOk(icon)) return refuse('Choose an icon from the list.', 'icon', values);
					if (!title) return refuse('Give the rule a title.', 'title', values);
					const last = await ctx.db.get<{ n: number | null }>(`SELECT max(sort) AS n FROM ${RULES} WHERE lab_id = ?`, lab);
					await ctx.db.run(`INSERT INTO ${RULES} (lab_id, icon, title, text, sort) VALUES (?, ?, ?, ?, ?)`, lab, icon, title, str(ctx.form, 'text', 200), Number(last?.n ?? 0) + 1);
					return { ok: true, message: `Added “${title}”.` };
				},
				async dropRule(ctx) {
					const r = await ctx.db.run(`DELETE FROM ${RULES} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
					return r.changes ? { ok: true, message: 'Removed.' } : { ok: false, message: 'That rule is already gone.' };
				},
				async moveRule(ctx) {
					return await ctx.core.transaction(async () => {
						const r = await ctx.db.get<Rule>(`SELECT * FROM ${RULES} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
						if (!r) return { ok: false, message: 'No such rule.' };
						const list = await ctx.db.all<Rule>(`SELECT * FROM ${RULES} WHERE lab_id = ? ORDER BY sort, id`, r.lab_id);
						const i = list.findIndex((x) => x.id === r.id), j = ctx.form.get('dir') === 'up' ? i - 1 : i + 1;
						if (j < 0 || j >= list.length) return { ok: false, message: 'It can’t move further.' };
						[list[i], list[j]] = [list[j], list[i]];
						for (let k = 0; k < list.length; k++) await ctx.db.run(`UPDATE ${RULES} SET sort = ? WHERE id = ?`, k + 1, list[k].id);
						return { ok: true, message: 'Moved.' };
					});
				},
				editLab: async (ctx) => await editLab(ctx, intOf(ctx.form, 'lab') ?? 0, str(ctx.form, 'name', 80), str(ctx.form, 'intro', 300)),
				async setClass(ctx) {
					const lab = intOf(ctx.form, 'lab') ?? 0;
					const want = intOf(ctx.form, 'class') ?? 0;
					const c = want ? (await ctx.core.use<Array<{ id: number; name: string }>>('rosters', 'classes'))?.find((x) => x.id === want) : null;
					if (want && !c) return refuse('Choose a class from the list.', 'class');
					const r = await ctx.db.run(`UPDATE ${LABS} SET class_id = ?, class_name = ? WHERE id = ?`, c?.id ?? null, c?.name ?? '', lab);
					return r.changes ? { ok: true, message: c ? `Only students in ${c.name} can check in now.` : 'Everyone can check in now.' } : { ok: false, message: 'No such lab.' };
				},
				editRule: async (ctx) => await editRule(ctx, intOf(ctx.form, 'id') ?? 0, str(ctx.form, 'title', 80), str(ctx.form, 'text', 200)),
				async toggleLab(ctx) {
					return await toggleLab(ctx, intOf(ctx.form, 'lab') ?? 0);
				}
			}
		}
	}
};
