// Kiosks: named self-service screens. An administrator makes a kiosk ("Front desk"), ticks what it offers from the
// choices installed plugins make (`kioskModes`: rent gear, check in to a lab, sign the user agreement, find my
// booking), and opens its address on a staff device, then locks it as a kiosk. Several choices make a start screen
// of big buttons; one choice opens straight to it. The lock opens the start screen and its choices' pages only
// (`kioskPaths`), and each choice's page goes back to the start screen after a few quiet minutes.
//
// Nothing about the people who use a kiosk is kept here: a use is counted and audited by kiosk and choice only.
import type { PageData } from '../../lib/types/page-data.ts';
import { at } from '../../lib/addresses.ts';
import type { Block, FieldBlock, KioskOffer, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { day, intOf, kept, lw, mig, refuse, str } from '../kit.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { formatMoney } from '../../lib/money.ts';
import { and, lockPaths, resolve, screenOf, type Chosen } from './rules.ts';
import { perPlace } from '../../lib/per-place.ts';

export const ID = 'kiosks';
const K = 'p_kiosks_kiosks';
const C = 'p_kiosks_choices';
const MAX_CHOICES = 8;

interface Kiosk { id: number; name: string; intro: string; created_at: string; updated_at: string; removed_at: string | null; uses: number; used_at: string | null }
type Ctx = Pick<PageContext, 'db' | 'core'>;

const openHref = (id: number) => `/p/${ID}/open?k=${id}`;
const setupHref = (id: number) => `/p/${ID}/setup?k=${id}`;
const fieldKey = (o: { plugin: string; key: string }) => `${o.plugin}__${o.key}`;

async function kioskOf(ctx: Pick<PageContext, 'db'>, id: number | null): Promise<Kiosk | undefined> {
	return id ? await ctx.db.get<Kiosk>(`SELECT * FROM ${K} WHERE id = ? AND removed_at IS NULL`, id) : undefined;
}
async function chosenOf(ctx: Pick<PageContext, 'db'>, id: number): Promise<Chosen[]> {
	return (await ctx.db.all<Chosen>(`SELECT id, plugin, mode, value, sort FROM ${C} WHERE kiosk_id = ? ORDER BY sort, id`, id)).map((c) => ({ ...c, id: Number(c.id), sort: Number(c.sort) }));
}
/** Every plugin's kiosk choices now (an older core without the hook: none). */
async function offersOf(ctx: Ctx): Promise<KioskOffer[]> {
	return (await ctx.core.kioskModes?.()) ?? [];
}
/** A kiosk's buttons now, and what waits. */
export async function screen(ctx: Ctx, id: number) {
	return resolve(await chosenOf(ctx, id), await offersOf(ctx));
}

// ---- Find my booking (the Kiosks plugin's own choice). ----

/** Wrong answers per kiosk screen (the account and the page it is locked to), to slow guessing: one screen's
 *  guesses don't shut the others (the core also limits posts from one address). */
const tries = perPlace(() => new Map<string, number[]>());
const TRIES = 8, TRY_WINDOW = 10 * 60_000;

/** A booking by its number and the email on it, in words: its state, when, how much gear, and what is owed. The same
 *  answer for a number that doesn't exist and an email that doesn't match it. */
export async function findBooking(
	ctx: Pick<PageContext, 'db' | 'core' | 'zone' | 'staffId' | 'kiosk'>, number: number | null, email: string, nowMs = Date.now()
): Promise<{ ok: boolean; message: string }> {
	const key = `${ctx.staffId}|${ctx.kiosk ?? ''}`;
	const recent = (tries.get(key) ?? []).filter((t) => t > nowMs - TRY_WINDOW);
	if (recent.length >= TRIES) {
		const mins = Math.max(1, Math.ceil((recent[0] + TRY_WINDOW - nowMs) / 60_000));
		return { ok: false, message: `That was tried too many times. Try again in ${mins} minute${mins === 1 ? '' : 's'}, or ask at the counter.` };
	}
	const no = () => {
		tries.set(key, [...recent, nowMs]);
		if (tries.size > 5000) tries.delete(tries.keys().next().value!);
		return { ok: false, message: 'We couldn’t find a booking with that number and email. Check both, or ask at the counter.' };
	};
	email = email.trim().toLowerCase();
	if (!number || !/^[^\s@]+@[^\s@]+$/.test(email)) return no();
	const b = await ctx.db.get<{ id: number; status: string; pickup_at: string; return_at: string; email: string | null }>(
		`SELECT b.id, b.status, b.pickup_at, b.return_at, br.email FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?`,
		number
	);
	if (!b || !b.email || b.email.trim().toLowerCase() !== email || b.status === 'draft') return no();
	tries.set(key, recent);
	const items = Number((await ctx.db.get<{ n: number }>(`SELECT coalesce(sum(qty), 0) AS n FROM booking_lines WHERE booking_id = ?`, b.id))?.n ?? 0);
	const gear = `${items} ${items === 1 ? 'piece' : 'pieces'} of gear`;
	const words: Record<string, string> = {
		reserved: `Booking ${b.id} is booked: ${gear}, ready to pick up ${day(b.pickup_at, ctx.zone)}, ${isNoEnd(b.return_at) ? 'with no return date' : `back by ${day(b.return_at, ctx.zone)}`}.`,
		out: `Booking ${b.id} is out now: ${gear}, ${isNoEnd(b.return_at) ? 'with no return date' : `due back ${day(b.return_at, ctx.zone)}`}.`,
		returned: `Booking ${b.id} is returned. Thank you.`,
		cancelled: `Booking ${b.id} was cancelled.`
	};
	let message = words[b.status] ?? `Booking ${b.id}: ${b.status}.`;
	const inv = await ctx.core.use<{ owedCents: number; depositCents?: number; paidCents?: number; currency: string; status: string } | null>('pricing', 'invoiceSummary', { bookingId: b.id });
	if (inv && b.status !== 'cancelled') message += owedWords(inv, b.status, await ctx.core.emailReady());
	return { ok: true, message };
}

/** What is owed in the words the shop's done page uses: the deposit now and the rest at pick-up while nothing is
 *  paid and the gear isn't out yet, else what is still to pay. The emailed invoice is offered only when email is set
 *  up (with it off, nothing was emailed). */
export function owedWords(inv: { owedCents: number; depositCents?: number; paidCents?: number; currency: string; status: string }, status: string, emailed = false): string {
	const m = (c: number) => formatMoney(c, inv.currency);
	const pay = emailed ? 'Pay at the counter or from the invoice we emailed you.' : 'Pay at the counter.';
	if (inv.status === 'paid') return ' Its invoice is paid.';
	if (inv.status !== 'open' || inv.owedCents <= 0) return '';
	const deposit = inv.depositCents ?? 0;
	if (status === 'reserved' && !inv.paidCents && deposit > 0 && deposit < inv.owedCents)
		return ` Deposit to pay now: ${m(deposit)}. The rest, ${m(inv.owedCents - deposit)}, when you pick up. ${pay}`;
	return ` Still to pay: ${m(inv.owedCents)}. ${pay}`;
}

// ---- Setup: the choices form. ----

/** Read the choices form against what installed plugins offer: the rows to keep, or what to fix. */
export function readChoices(form: FormData, offers: KioskOffer[]): { ok: true; rows: Array<{ plugin: string; mode: string; value: string; sort: number }> }
	| { ok: false; errors: Record<string, string> } {
	const rows: Array<{ plugin: string; mode: string; value: string; sort: number }> = [];
	const errors: Record<string, string> = {};
	offers.filter((o) => o.ready).forEach((o, i) => {
		const k = fieldKey(o);
		if (form.get(`use_${k}`) !== 'yes') return;
		let value = '';
		if (o.choose) {
			value = String(form.get(`pick_${k}`) ?? '').slice(0, 60);
			if (!o.choose.options.length) {
				errors[`use_${k}`] = `There is nothing to pick for “${o.label}” yet.`;
				return;
			}
			if (!o.choose.options.some((x) => x.value === value)) {
				errors[`pick_${k}`] = `Choose ${o.choose.label.toLowerCase()} for “${o.label}”.`;
				return;
			}
		}
		const at = intOf(form, `at_${k}`);
		rows.push({ plugin: o.plugin, mode: o.key, value, sort: at && at <= 99 ? at : 50 + i });
	});
	if (rows.length > MAX_CHOICES) errors._ = `A kiosk shows at most ${MAX_CHOICES} choices: untick some.`;
	return Object.keys(errors).length ? { ok: false, errors } : { ok: true, rows };
}

/** What was ticked, picked and placed, kept on a refused save so nothing has to be ticked again. */
export function keptChoices(form: FormData, offers: KioskOffer[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const o of offers.filter((x) => x.ready)) {
		const k = fieldKey(o);
		out[`use_${k}`] = form.get(`use_${k}`) === 'yes' ? 'yes' : '';
		if (o.choose) out[`pick_${k}`] = String(form.get(`pick_${k}`) ?? '').slice(0, 60);
		out[`at_${k}`] = String(form.get(`at_${k}`) ?? '').slice(0, 3);
	}
	return out;
}

function choicesForm(offers: KioskOffer[], chosen: Chosen[]): Block {
	const ready = offers.filter((o) => o.ready);
	const fields: FieldBlock[] = [];
	for (const o of ready) {
		const k = fieldKey(o);
		const mine = chosen.find((c) => c.plugin === o.plugin && c.mode === o.key);
		const group = `${o.label} (${o.pluginName})`;
		const nothing = !!o.choose && !o.choose.options.length;
		const hint = nothing ? `${o.description} Nothing to pick for “${o.choose!.label}” yet: add one first.` : o.blocked ? `${o.description} Can’t show now: ${o.blocked}` : o.description;
		fields.push({ name: `use_${k}`, label: 'Show on this kiosk', type: 'checkbox', value: !!mine, hint, group });
		if (o.choose && !nothing) fields.push({ name: `pick_${k}`, label: o.choose.label, type: 'select', value: mine?.value ?? '', options: o.choose.options, group, optionalText: false });
		fields.push({
			name: `at_${k}`, label: 'Place on the start screen', type: 'number', min: 1, max: 99,
			value: mine ? (mine.sort < 50 ? mine.sort : '') : '', hint: 'Lower numbers come first. Left empty: in this list’s order.', group
		});
	}
	return { type: 'form', id: 'choices', title: 'What this kiosk offers', action: 'choices', submit: 'Save the choices', layout: 'groups', fields };
}

/** What an open kiosk draws: its buttons, or that it is gone or empty. */
async function openKiosk(ctx: PageContext) {
	const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
	if (!k) return { title: 'Kiosk', view: 'missing' as const, admin: ctx.staffRole === 'admin' };
	const { shown, waiting } = await screen(ctx, k.id);
	const locked = !!ctx.kiosk;
	if (locked && shown.length === 1) return { redirect: shown[0].href };
	return {
		title: k.name, view: shown.length ? ('start' as const) : ('empty' as const), name: k.name, intro: k.intro, locked, k: k.id,
		choices: shown.map((s) => ({ id: s.id, label: s.label, prompt: s.prompt, icon: s.icon })),
		// Staff see what a locked screen does before locking it; a customer never sees setup words.
		preview: locked ? null : { one: shown.length === 1, waiting: waiting.map((w) => `${w.label}: ${w.why}`), setup: ctx.staffRole === 'admin' ? setupHref(k.id) : null }
	};
}
/** What it draws, by its `view`. */
export type OpenKiosk = PageData<typeof openKiosk>;

export const kiosks: Plugin = {
	id: ID,
	name: 'Kiosks',
	description: 'Self-service screens. Make a kiosk and choose what it offers: rent gear, check in to a lab, sign an agreement, find a booking. Then open it on a staff device and lock it.',
	version: 1,
	category: 'Checkout',
	bestFor: ['education', 'rental'],
	worksWith: [{ id: 'pricing', line: 'a walk-in borrower sees the invoice and pays on their phone' }],
	icon: 'scan',
	adds: [
		'A Kiosks page: your kiosks and their addresses', 'A start screen of big buttons for each kiosk, or straight to its one choice',
		'Find my booking: a borrower checks a booking by its number and email'
	],
	events: [
		{ type: 'used', label: 'Somebody uses a kiosk (Kiosks plugin)', actions: ['kiosks_used'] }
	],
	migrations: [
		mig(
			'001_kiosks',
			`CREATE TABLE ${K} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, intro TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, removed_at TEXT, uses INTEGER NOT NULL DEFAULT 0, used_at TEXT);
			 CREATE TABLE ${C} (id INTEGER PRIMARY KEY, kiosk_id INTEGER NOT NULL REFERENCES ${K}(id), plugin TEXT NOT NULL, mode TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
			 CREATE INDEX ${C}_kiosk ON ${C}(kiosk_id, sort);`
		)
	],
	menu: [{ label: 'Kiosks', href: `/p/${ID}`, group: 'program', icon: 'scan' }],
	kioskModes: [{
		key: 'status', label: 'Find my booking', icon: 'bookings', path: `/p/${ID}/status`,
		prompt: 'See if your booking is ready and what is left to pay.',
		description: 'Borrowers type their booking number and email to see if it is booked, out or returned, when it is due and what is still to pay.'
	}],
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${K} WHERE removed_at IS NULL`))?.n ?? 0);
		return n
			? `${n} ${n === 1 ? 'kiosk stops' : 'kiosks stop'} at once: a screen locked to one is signed out and goes back to the sign-in. Every kiosk and its choices are kept for when it is installed again.`
			: null;
	},
	pages: {
		'': {
			adminActions: ['add'],
			async load(ctx) {
				const list = await ctx.db.all<Kiosk>(`SELECT * FROM ${K} WHERE removed_at IS NULL ORDER BY lower(name)`);
				const admin = ctx.staffRole === 'admin';
				const blocks: Block[] = [];
				if (ctx.url.searchParams.get('removed') === '1') blocks.push({ type: 'notice', tone: 'ok', title: 'Removed the kiosk.' });
				if (!list.length) blocks.push({
					type: 'notice', tone: 'info', title: 'No kiosks yet',
					text: admin ? 'Add one below, choose what it offers, then open it on the device by the counter or the door.' : 'An administrator adds kiosks.'
				});
				else {
					const rows = [];
					for (const k of list) {
						const s = await screen(ctx, k.id);
						rows.push({
							cells: [
								{ text: k.name, href: openHref(k.id) }, s.shown.map((x) => x.label).join(', ') || 'Nothing yet',
								s.waiting.length ? `${s.waiting.length} waiting` : '—', `${k.uses}${k.used_at ? `, last ${day(k.used_at, ctx.zone)}` : ''}`,
								...(admin ? [{ text: 'Set up', href: setupHref(k.id) }] : [])
							]
						});
					}
					blocks.push({ type: 'table', caption: 'Kiosks', columns: ['Kiosk', 'Offers', 'Can’t show now', 'Choices pressed', ...(admin ? ['Change'] : [])], rows });
					blocks.push({
						type: 'text', muted: true,
						text: 'Open a kiosk on the device it runs on, signed in as staff, then press Lock this screen as a kiosk. The password of the account signed in there unlocks it. The lock keeps passers-by on the kiosk’s pages; clearing that browser’s cookies signs it out rather than unlocking it. Keep the device’s own account locked down too.'
					});
				}
				if (admin) blocks.push({
					type: 'form', id: 'add', title: 'Add a kiosk', action: 'add', submit: 'Add the kiosk', inline: true,
					fields: [{ name: 'name', label: 'Name', type: 'text', max: 60, required: true, hint: 'Where it stands, like “Front counter”.' }]
				});
				return { title: 'Kiosks', intro: `Self-service screens for ${lw(ctx.terms.borrowers, 'borrowers')}.`, blocks };
			},
			actions: {
				async add(ctx) {
					const name = str(ctx.form, 'name', 60);
					if (!name) return refuse('Give the kiosk a name.', 'name');
					const at = ctx.now.toISOString();
					const id = Number((await ctx.db.run(`INSERT INTO ${K} (name, created_at, updated_at) VALUES (?, ?, ?)`, name, at, at)).lastInsertRowid);
					await ctx.core.audit('kiosks_created', 'kiosk', id);
					return { ok: true, redirect: setupHref(id) };
				}
			}
		},
		setup: {
			admin: true,
			async load(ctx) {
				const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
				if (!k) return { title: 'No such kiosk', blocks: [{ type: 'notice', tone: 'error', title: 'That kiosk doesn’t exist or was removed.', action: { label: 'All kiosks', href: `/p/${ID}` } }] };
				const offers = await offersOf(ctx);
				const chosen = await chosenOf(ctx, k.id);
				const { shown, waiting } = resolve(chosen, offers);
				const origin = ctx.core.origin();
				const kind = screenOf(shown);
				const blocks: Block[] = [
					// With nothing saved yet the page's intro says to tick a choice: a second message here would argue with a
					// refused save's own ("Check the marked field below").
					...(kind === 'none'
						? []
						: [{
							type: 'notice' as const, tone: 'info' as const,
							title: kind === 'one' ? `Opens straight to “${shown[0].label}”` : `A start screen of ${shown.length} buttons`,
							text: kind === 'one' ? 'With one choice there is no start screen. Tick another to get one.' : shown.map((s) => s.label).join(', ') + '.'
						}]),
					{
						type: 'copy', label: 'This kiosk’s address', value: origin ? `${origin}${at(openHref(k.id))}` : at(openHref(k.id)),
						hint: 'Open it on the kiosk’s device signed in as staff, then press Lock this screen as a kiosk.'
					},
					{ type: 'links', items: [{ label: 'Open this kiosk', href: openHref(k.id) }, { label: 'All kiosks', href: `/p/${ID}` }], style: 'plain' }
				];
				blocks.push(
					offers.some((o) => o.ready)
						? choicesForm(offers, chosen)
						: { type: 'notice', tone: 'warn', title: 'No choices to offer yet', text: 'Install a plugin below to give this kiosk something to do.' }
				);
				if (waiting.length) blocks.push({
					type: 'table', caption: 'Chosen, but can’t show now', columns: ['Choice', 'Why'],
					rows: waiting.map((w) => ({ cells: [w.label, { text: w.why, tone: 'warn' }] }))
				});
				const later = offers.filter((o) => !o.ready && !chosen.some((c) => c.plugin === o.plugin && c.mode === o.key));
				if (later.length) blocks.push({
					type: 'table', caption: 'Not available yet', columns: ['Choice', 'What it does', 'To use it'],
					rows: later.map((o) => ({ cells: [o.label, o.description, { text: `Install ${and(o.missing)} to use this`, href: '/settings/plugins' }] }))
				});
				blocks.push({
					type: 'fold', id: 'name', title: 'Rename this kiosk',
					blocks: [{
						type: 'form', id: 'rename', action: 'rename', submit: 'Save',
						fields: [
							{ name: 'name', label: 'Name', type: 'text', max: 60, required: true, value: k.name },
							{ name: 'intro', label: 'A line on its start screen', type: 'text', max: 160, value: k.intro, hint: 'Like “Rent gear, or check on a booking.”' }
						]
					}]
				});
				blocks.push({
					type: 'fold', id: 'remove', title: 'Remove this kiosk',
					blocks: [{
						type: 'form', id: 'remove-form', action: 'remove', submit: 'Remove the kiosk', tone: 'danger',
						fields: [{ name: 'sure', label: `Yes, remove ${k.name}`, type: 'checkbox', required: true, hint: 'A screen locked to it goes back to the sign-in. Its uses stay in the audit log.' }]
					}]
				});
				return {
					title: `Set up ${k.name}`,
					intro: kind === 'none'
						? 'This kiosk offers nothing yet: tick at least one choice below. Choices come from the plugins you have installed.'
						: 'Choose what this kiosk offers. Choices come from the plugins you have installed.',
					blocks
				};
			},
			actions: {
				async choices(ctx) {
					const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
					if (!k) return { ok: false, message: 'That kiosk was removed.' };
					const offers = await offersOf(ctx);
					const r = readChoices(ctx.form, offers);
					if (!r.ok) return {
						ok: false, message: r.errors._ ?? 'Check the choices.',
						errors: Object.fromEntries(Object.entries(r.errors).filter(([f]) => f !== '_')), values: keptChoices(ctx.form, offers)
					};
					const ready = new Set(offers.filter((o) => o.ready).map(fieldKey));
					await ctx.core.transaction(async () => {
						// Choices of plugins not installed now are kept: they come back when it is installed again.
						for (const c of await chosenOf(ctx, k.id)) if (ready.has(fieldKey({ plugin: c.plugin, key: c.mode }))) await ctx.db.run(`DELETE FROM ${C} WHERE id = ?`, c.id);
						for (const row of r.rows) await ctx.db.run(`INSERT INTO ${C} (kiosk_id, plugin, mode, value, sort) VALUES (?, ?, ?, ?, ?)`, k.id, row.plugin, row.mode, row.value, row.sort);
						await ctx.db.run(`UPDATE ${K} SET updated_at = ? WHERE id = ?`, ctx.now.toISOString(), k.id);
					});
					await ctx.core.audit('kiosks_changed', 'kiosk', k.id, { choices: r.rows.length });
					const n = (await screen(ctx, k.id)).shown.length;
					return { ok: true, message: n === 0 ? 'Saved. It offers nothing yet.' : n === 1 ? 'Saved. With one choice the kiosk opens straight to it.' : `Saved. The start screen shows ${n} choices.` };
				},
				async rename(ctx) {
					const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
					if (!k) return { ok: false, message: 'That kiosk was removed.' };
					const name = str(ctx.form, 'name', 60);
					if (!name) return refuse('Give the kiosk a name.', 'name', kept(ctx.form, ['intro']));
					await ctx.db.run(`UPDATE ${K} SET name = ?, intro = ?, updated_at = ? WHERE id = ?`, name, str(ctx.form, 'intro', 160), ctx.now.toISOString(), k.id);
					await ctx.core.audit('kiosks_changed', 'kiosk', k.id, { renamed: true });
					return { ok: true, message: `Saved ${name}.` };
				},
				async remove(ctx) {
					const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
					if (!k) return { ok: false, message: 'That kiosk was already removed.' };
					if (ctx.form.get('sure') !== 'yes') return refuse('Tick that you want to remove it.', 'sure');
					await ctx.db.run(`UPDATE ${K} SET removed_at = ? WHERE id = ?`, ctx.now.toISOString(), k.id);
					await ctx.core.audit('kiosks_removed', 'kiosk', k.id);
					return { ok: true, redirect: `/p/${ID}?removed=1` };
				}
			}
		},
		// The kiosk itself: its start screen, or straight to its one choice once locked.
		open: {
			kiosk: true,
			async kioskPaths(ctx) {
				const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
				return k ? lockPaths((await screen(ctx, k.id)).shown) : [];
			},
			load: openKiosk,

			actions: {
				async open(ctx) {
					const k = await kioskOf(ctx, intOf(ctx.url.searchParams, 'k'));
					if (!k) return { ok: false, message: 'This kiosk was removed. Ask at the counter.' };
					const id = intOf(ctx.form, 'choice');
					const s = (await screen(ctx, k.id)).shown.find((x) => x.id === id);
					if (!s) return { ok: false, message: 'That choice isn’t on this kiosk any more. Choose another.' };
					await ctx.db.run(`UPDATE ${K} SET uses = uses + 1, used_at = ? WHERE id = ?`, ctx.now.toISOString(), k.id);
					await ctx.core.audit('kiosks_used', 'kiosk', k.id, { plugin: s.plugin, choice: s.key });
					return { ok: true, redirect: s.href };
				}
			}
		},
		// Find my booking: number and email, posted (never in the address), the answer in words.
		status: {
			kiosk: true,
			load: async (ctx) => ({
				title: 'Find my booking',
				intro: 'Type your booking number and the email address on it.',
				blocks: [
					{
						type: 'form', id: 'find', action: 'find', submit: 'Find my booking',
						fields: [
							{
								name: 'number', label: 'Booking number', type: 'number', min: 1, required: true,
								hint: (await ctx.core.emailReady()) ? 'On your confirmation email or receipt.' : 'Shown when you booked, and on your receipt.'
							},
							{ name: 'email', label: 'Email address', type: 'email', required: true }
						]
					}
				]
			}),
			actions: {
				async find(ctx) {
					const r = await findBooking(ctx, intOf(ctx.form, 'number'), str(ctx.form, 'email', 200));
					return r.ok ? r : { ...r, values: { number: str(ctx.form, 'number', 9) } };
				}
			}
		}
	}
};
