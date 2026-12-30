// User agreement: a borrower signs the program's rules once per period (each school year from a day set in
// Settings, or once ever), at the counter, or staff record that they signed it on paper. No gear goes out to a
// borrower without one for the period it goes out in. Signatures are rows the database won't change or delete.
import type { Block, Plugin, PluginDb, PluginNotice } from '../../lib/plugin-api.ts';
import { readSignature } from '../../lib/plugin-api.ts';
import { backTo, idColumn, plainDefault, type Dialect, borrowerName, shownTerms, TERMS_CHANGED, TermsChanged, currentText, lockedRows, saveText, sections, signedValues, textsTable, textVersion } from '../agreement-kit.ts';
import { cap, lw } from '../kit.ts';
import { moreOf } from '../../lib/more.ts';
import { fingerprint, keepRecord, keptExtra, readKeptRecord, recordSpec, staffName, withKeptRecord } from '../signoff-kit.ts';
import type { CoreApi } from '../../lib/plugin-api.ts';
import { periodOf, type Period } from './period.ts';
import { periodWords } from './words.ts';

const T = 'p_user_agreement_texts';
const S = 'p_user_agreement_signatures';
export const ID = 'user-agreement';

const DEFAULT_BODY = `## Who can borrow
Gear is for students in the program, for school work. I won’t lend it to anyone else.

## Booking and pickup
I will book what I need ahead of time, pick it up myself, and check that everything is there before I leave.

## Returns
I will bring gear back on time and clean, with every piece I took. Late returns may stop me booking for a while.

## Safety
I will follow the safety rules I was taught for each piece of gear, and stop and ask when I’m not sure.`;

/** The first default was written for a school; this one fits any program and replaces the untouched first one. */
const PLAIN_BODY = DEFAULT_BODY.replace('Gear is for students in the program, for school work. I won’t lend it to anyone else.', 'Gear is lent to me alone. I won’t lend it to anyone else.');

export interface UserSignature {
	id: number; borrower_id: number; period: string; version: number; how: 'signed' | 'paper'; reason: string; name: string;
	drawing: string | null; no_draw: number; ticks: number; signed_at: string; terms_print?: string | null; kept?: string | null
}

const period = (settings: Record<string, unknown>, now: Date, zone: string): Period => periodOf(now, zone, String(settings.renews ?? ''));

export async function signatureFor(db: PluginDb, borrowerId: number, p: Period): Promise<UserSignature | undefined> {
	return await db.get<UserSignature>(`SELECT * FROM ${S} WHERE borrower_id = ? AND period = ? ORDER BY id DESC LIMIT 1`, borrowerId, p.key);
}

const signHref = (borrowerId: number, back?: string) => `/p/${ID}/sign?borrower=${borrowerId}${back ? `&back=${encodeURIComponent(back)}` : ''}`;
const recordHref = (borrowerId: number) => `/p/${ID}/record?borrower=${borrowerId}`;
const printOf = async (db: PluginDb, s: UserSignature) =>
	fingerprint({
		body: (await textVersion(db, T, s.version))?.body ?? '', version: s.version, name: s.how === 'paper' ? `paper:${s.reason}` : s.name,
		drawing: s.drawing, signedAt: s.signed_at,
		extra: `${s.borrower_id}|${s.period}${s.terms_print ? `|terms:${s.terms_print}` : ''}${keptExtra(readKeptRecord(s.kept))}`
	});

/** One signature as a PDF. */
export async function userRecordPdf(ctx: { db: PluginDb; core: CoreApi; zone: string }, sigId: number) {
	const sig = await ctx.db.get<UserSignature>(`SELECT * FROM ${S} WHERE id = ?`, sigId);
	const who = sig ? await borrowerName(ctx.db, sig.borrower_id) : undefined;
	if (!sig || !who) return { ok: false as const, message: 'There is no such signature.' };
	const text = (await textVersion(ctx.db, T, sig.version))!;
	// What it showed at signing, kept on the row: the borrower's name, the terms as filled, the letterhead, the zone.
	const k = readKeptRecord(sig.kept);
	const spec = recordSpec({
		kind: 'user-agreement-record', ref: sig.id, title: text.title, version: sig.version, sections: sections(text), borrower: k?.borrower ?? who, name: sig.name, drawing: sig.drawing, signedAt: sig.signed_at,
		fingerprint: await printOf(ctx.db, sig), zone: k?.zone ?? ctx.zone, paper: sig.how === 'paper' ? { where: sig.reason, by: k?.by } : null, ...(k?.word ? { word: k.word } : {}),
		facts: [{ label: 'Covers', value: sig.period === 'always' ? 'From now on' : `The year from ${sig.period}` }]
	});
	return ctx.core.document(await withKeptRecord(ctx.core, spec, k, sig.how === 'paper'));
}

/** The borrower's copy by email when email is set up and they have an address. Never throws. */
async function emailCopy(ctx: { db: PluginDb; core: CoreApi; zone: string }, borrowerId: number, sigId: number) {
	try {
		const b = await ctx.db.get<{ name: string; email: string }>('SELECT name, email FROM borrowers WHERE id = ?', borrowerId);
		if (!b) return;
		await ctx.core.autoEmail(`${ID}.signed`, {
			to: b.email, kind: 'agreement_copy', about: { entity: 'borrower', id: borrowerId }, values: { borrower: b.name },
			attachments: async () => {
				const pdf = await userRecordPdf(ctx, sigId);
				return pdf.ok ? [{ filename: 'user-agreement.pdf', type: 'application/pdf', content: pdf.pdf }] : [];
			}
		});
	} catch (e) {
		console.error('[user-agreement] copy not emailed:', (e as Error).name);
	}
}

/** Write a signature with the Terms plugin's terms pinned to it (when installed): what applies is worked out first
 *  for the row's fingerprint, then pinned under the new row's id, in one transaction. */
async function insertPinned(
	core: CoreApi, write: (termsPrint: string | null, kept: string) => Promise<{ lastInsertRowid: number }>, at: string,
	keep: { borrower: string; title: string; zone: string; word?: string; by?: string }, shownPrint?: string
) {
	await core.transaction(async () => {
		const t = await core.use<{ print: string } | null>('terms', 'pin', { kind: 'user-agreement-record', at, dry: true });
		// Signed at the counter: the terms pinned must be the terms the page showed (`shownPrint`), else it rolls back.
		if (shownPrint !== undefined && (t?.print ?? '') !== shownPrint) throw new TermsChanged();
		// Kept as shown: the terms filled as the sign page filled them, the name, the letterhead, the zone.
		const kept = await keepRecord(core, {
			kind: 'user-agreement-record', at, fill: { title: keep.title, borrower: keep.borrower }, borrower: keep.borrower, zone: keep.zone,
			word: keep.word, by: keep.by
		});
		const r = await write(typeof t?.print === 'string' ? t.print : null, kept);
		if (t) await core.use('terms', 'pin', { kind: 'user-agreement-record', ref: Number(r.lastInsertRowid), at });
	});
}

const how = (s: UserSignature) => (s.how === 'paper' ? 'Signed on paper' : `Signed by ${s.name}`);

async function notice(db: PluginDb, borrowerId: number, p: Period, back?: string): Promise<PluginNotice> {
	const sig = await signatureFor(db, borrowerId, p);
	if (sig) return { tone: 'ok', title: 'User agreement signed', text: `${how(sig)}${p.from ? ' for this year' : ''}.`, action: { label: 'See it', href: recordHref(borrowerId) } };
	return {
		tone: 'warn', title: p.from ? 'This year’s user agreement isn’t signed' : 'User agreement not signed',
		text: 'Nothing goes out to them until they sign it.', action: { label: 'Sign the user agreement', href: signHref(borrowerId, back) }
	};
}

/** The first migration, for either database. */
const firstMigration = (d: Dialect) => `${textsTable(T, 'User agreement', DEFAULT_BODY, d)}
			CREATE TABLE ${S} (
				${idColumn(d)},
				borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
				period TEXT NOT NULL,
				version INTEGER NOT NULL REFERENCES ${T}(version),
				how TEXT NOT NULL CHECK (how IN ('signed', 'paper')),
				reason TEXT NOT NULL DEFAULT '',
				name TEXT NOT NULL DEFAULT '',
				drawing TEXT,
				no_draw INTEGER NOT NULL DEFAULT 0 CHECK (no_draw IN (0, 1)),
				ticks INTEGER NOT NULL DEFAULT 0,
				signed_at TEXT NOT NULL,
				staff_id INTEGER,
				CHECK (how = 'paper' OR drawing IS NOT NULL OR no_draw = 1),
				CHECK (how = 'signed' OR length(reason) >= 3)
			);
			CREATE INDEX ${S}_borrower ON ${S}(borrower_id, period);
			${lockedRows(S, 'signature', d)}`;

export const userAgreement: Plugin = {
	id: ID,
	name: 'User agreement',
	description: 'Each borrower signs the program’s rules once a year (or once ever) before their first checkout. Staff can record a paper signature.',
	version: 1,
	category: 'Agreements',
	bestFor: ['education', 'high-school', 'higher-ed'],
	worksWith: [{ id: 'checkout-agreement', line: 'both are signed in one visit' }, { id: 'terms', line: 'a signature records the terms it agreed to' }],
	icon: 'people',
	adds: ['A yearly agreement each borrower signs once', 'Nothing goes out until it’s signed', 'A signed record on each borrower’s page'],
	settings: [
		{ key: 'renews', label: 'Borrowers sign again every year on', hint: 'Month and day, like 08-01 for August 1. Leave it empty to sign once, ever.', type: 'monthday', default: '08-01' },
		{
			key: 'email_copy', label: 'Email the borrower their signed copy', type: 'boolean', default: true,
			hint: 'A PDF of what they signed, when they sign. Needs email set up under Settings → Email and an address on the borrower.'
		}
	],
	files: {
		'record.pdf': {
			async make(ctx) {
				const id = Number(ctx.url.searchParams.get('id'));
				const pdf = Number.isInteger(id) ? await userRecordPdf(ctx, id) : { ok: false as const, message: 'No signature chosen.' };
				if (!pdf.ok) return { filename: 'no-record.txt', type: 'text/plain', body: '', missing: pdf.message };
				return { filename: `user-agreement-${id}.pdf`, type: 'application/pdf', body: pdf.pdf };
			}
		}
	},
	autoEmails: [{
		key: 'signed', label: 'Copy of the user agreement', when: 'A borrower signs the user agreement', to: 'The borrower',
		setting: 'email_copy', subject: 'Your signed user agreement',
		body: 'Hi {{borrower}},\n\nHere is a copy of the user agreement you signed.', placeholders: [{ key: 'borrower', label: 'their name' }]
	}],
	events: [
		{ type: 'signed', label: 'Somebody signs the user agreement (User agreement plugin)', actions: ['user_agreement_signed'] },
		{ type: 'on_paper', label: 'A paper user agreement is recorded (User agreement plugin)', actions: ['user_agreement_paper'] }
	],
	migrations: [
		{
			name: '001_agreement',
			sql: firstMigration('sqlite'),
			postgres: firstMigration('postgres')
		},
		// The terms that applied at signing, as a hash for the fingerprint (the rows' guard stays).
		{ name: '002_terms_print', sql: `ALTER TABLE ${S} ADD COLUMN terms_print TEXT;` },
		// What the record showed at signing: the same in either database.
		{ name: '003_kept', sql: `ALTER TABLE ${S} ADD COLUMN kept TEXT;` },
		{ name: '004_plain_default', sql: plainDefault(T, DEFAULT_BODY, PLAIN_BODY) }
	],
	menu: [{ label: 'User agreement', href: `/p/${ID}`, group: 'people', icon: 'key', sub: [{ label: 'Signed', href: `/p/${ID}?show=signed` }] }],
	// Signing at a kiosk (the Kiosks plugin's start screen): find your name, then the same sign page staff hand over.
	kioskModes: [
		{
			key: 'sign', label: 'Sign the user agreement', icon: 'key', path: `/p/${ID}/kiosk`, also: [`/p/${ID}/sign`],
			prompt: 'Find your name, read the agreement and sign it.',
			description: 'People find their name, read the agreement, tick each part and sign. Their signature shows on their page at once.'
		}
	],
	// For other plugins, through ctx.core.use('user-agreement', …): the checkout agreement's locked sign page goes on here.
	provides: {
		/** For a booking still out or to go out: its borrower's sign page (back to the booking) and whether this
		 *  period's signature is still due. */
		signStep: async (ctx, args) => {
			const id = Number((args as { bookingId?: unknown })?.bookingId);
			const b = Number.isInteger(id) && id > 0 ? await ctx.db.get<{ borrower_id: number; status: string }>('SELECT borrower_id, status FROM bookings WHERE id = ?', id) : undefined;
			if (!b || (b.status !== 'reserved' && b.status !== 'out')) return null;
			return { href: signHref(b.borrower_id, `/bookings/${id}`), due: !await signatureFor(ctx.db, b.borrower_id, period(ctx.settings, ctx.now, ctx.zone)) };
		}
	},
	hooks: {
		async beforeCheckout(ctx, e) {
			const b = await ctx.db.get<{ borrower_id: number; name: string }>('SELECT b.borrower_id, br.name FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?', e.bookingId);
			if (!b) return { ok: true };
			const p = period(ctx.settings, ctx.now, ctx.zone);
			if (await signatureFor(ctx.db, b.borrower_id, p)) return { ok: true };
			return {
				ok: false, hold: true, reason: `${b.name} hasn’t signed ${p.from ? 'this year’s' : 'the'} user agreement yet.`,
				action: { label: 'Sign the user agreement', href: signHref(b.borrower_id, `/bookings/${e.bookingId}`) }
			};
		},
		// A handoff of gear that is out passes it to someone new: they must have signed first, as a scan would ask.
		async beforeTransfer(ctx, e) {
			if (!e.gearOut) return { ok: true };
			const p = period(ctx.settings, ctx.now, ctx.zone);
			if (await signatureFor(ctx.db, e.toBorrowerId, p)) return { ok: true };
			const who = (await ctx.db.get<{ name: string }>('SELECT name FROM borrowers WHERE id = ?', e.toBorrowerId))?.name ?? 'They';
			return {
				ok: false, hold: true,
				reason: `${who} hasn’t signed ${p.from ? 'this year’s' : 'the'} user agreement yet. Gear that is out goes to them once they have.`,
				action: { label: `${who} signs now`, href: signHref(e.toBorrowerId, `/bookings/${e.bookingId}`) }
			};
		},
		async bookingNotices(ctx, e) {
			if (e.status !== 'reserved' && e.status !== 'out') return [];
			const p = period(ctx.settings, ctx.now, ctx.zone);
			const said = await notice(ctx.db, e.borrowerId, p, `/bookings/${e.bookingId}`);
			// With the checkout agreement on, that one can only be signed once gear is on the booking: signing this one
			// first would mean a second hand-over later. So on an empty booking it waits, and both are signed together.
			if (said.tone === 'warn' && (await ctx.core.installed()).includes('checkout-agreement') && !await ctx.db.get('SELECT 1 FROM booking_lines WHERE booking_id = ? LIMIT 1', e.bookingId))
				return [{ tone: 'info', title: said.title, text: 'Scan the gear first. Then hand the screen over once: they sign for the gear and this agreement, one after the other.' }];
			return [said];
		},
		async bookingSteps(ctx, e) {
			const p = period(ctx.settings, ctx.now, ctx.zone), signed = await signatureFor(ctx.db, e.borrowerId, p);
			return [signed
				? { done: true, label: 'You signed the user agreement' }
				: { done: false, label: `Sign ${p.from ? 'this year’s' : 'the'} user agreement`, text: 'You can book without it. We ask you to sign when you pick up.' }];
		},
		async borrowerNotices(ctx, e) {
			return [await notice(ctx.db, e.borrowerId, period(ctx.settings, ctx.now, ctx.zone), `/borrowers/${e.borrowerId}`)];
		}
	},
	pages: {
		'': {
			async load({ db, settings, now, zone, url, terms, rowsAtATime }) {
				const p = period(settings, now, zone);
				const text = await currentText(db, T);
				const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
				const show = url.searchParams.get('show') === 'all' ? 'all' : url.searchParams.get('show') === 'signed' ? 'signed' : 'todo';
				const from = `FROM borrowers br
					 LEFT JOIN ${S} s ON s.id = (SELECT max(id) FROM ${S} WHERE borrower_id = br.id AND period = ?)
					 WHERE br.forgotten_at IS NULL AND (? = '' OR lower(br.name) LIKE lower('%' || ? || '%') OR lower(br.group_name) LIKE lower('%' || ? || '%'))`;
				const n = (await db.get<{ total: number; signed: number }>(`SELECT count(*) AS total, count(s.id) AS signed ${from}`, p.key, q, q, q))!;
				const signed = Number(n.signed), total = Number(n.total);
				const more = moreOf(url, show === 'all' ? total : show === 'signed' ? signed : total - signed, 'more', undefined, rowsAtATime);
				const people = await db.all<{ id: number; name: string; group_name: string; how: string | null; signed_at: string | null }>(
					`SELECT br.id, br.name, br.group_name, s.how, s.signed_at ${from} ${show === 'all' ? '' : show === 'signed' ? 'AND s.id IS NOT NULL' : 'AND s.id IS NULL'}
					 ORDER BY (s.id IS NOT NULL), lower(br.name), br.id LIMIT ?`,
					p.key, q, q, q, more.shown
				);
				return {
					title: 'User agreement',
					// The program's word for the people who sign ("Each student signs…").
					person: lw(terms.borrower, 'borrower'),
					period: p,
					text,
					sections: sections(text),
					q,
					show,
					counts: { signed, todo: total - signed, all: total },
					people,
					more
				};
			},
			adminActions: ['saveText'],
			actions: {
				saveText: ({ db, form, staffId }) => saveText(db, T, form, staffId),
				async paper({ db, form, staffId, settings, now, zone, core, terms }) {
					const id = Number(form.get('borrower'));
					const name = Number.isInteger(id) ? await borrowerName(db, id) : undefined;
					if (!name) return { ok: false, message: 'That person doesn’t exist.', paperFor: id };
					const reason = String(form.get('reason') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
					if (reason.length < 3) return {
						ok: false, message: 'Say where the paper copy is (at least 3 characters), so someone can find it.', paperFor: id,
						errors: { reason: 'Say where the paper copy is.' }
					};
					const p = period(settings, now, zone);
					if (await signatureFor(db, id, p)) return { ok: true, message: `${name} has already signed it for this period.` };
					const text = await currentText(db, T);
					await insertPinned(
						core,
						(print, kept) =>
							db.run(
								`INSERT INTO ${S} (borrower_id, period, version, how, reason, signed_at, staff_id, terms_print, kept) VALUES (?, ?, ?, 'paper', ?, ?, ?, ?, ?)`,
								id, p.key, text.version, reason, now.toISOString(), staffId, print, kept
							),
						now.toISOString(), { borrower: name, title: text.title, zone, word: terms.borrower, by: await staffName(db, staffId) }
					);
					await db.run(
						`INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (?, ?, 'user_agreement_paper', 'borrower', ?, ?)`,
						now.toISOString(), staffId, id, JSON.stringify({ version: text.version })
					);
					return { ok: true, message: `Recorded: ${name} signed it on paper.` };
				}
			}
		},
		// Find your name to sign, on a kiosk: names show only after three letters are typed, and only those who haven't
		// signed for this period.
		kiosk: {
			kiosk: true,
			async load({ db, url, settings, now, zone }) {
				const p = period(settings, now, zone);
				const find = (url.searchParams.get('find') ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
				const blocks: Block[] = [];
				if (url.searchParams.get('signed') === ID) blocks.push({ type: 'notice', tone: 'ok', title: 'Thank you: it’s signed.', text: 'You can go now. The next person can find their name below.' });
				blocks.push({
					type: 'form', id: 'find', method: 'get', action: '', title: 'Find your name', submit: 'Find my name', inline: true,
					fields: [{ name: 'find', label: 'Type your name', type: 'text', value: find, required: true, hint: 'At least three letters, then Find my name.', optionalText: false }]
				});
				if (find.length >= 3) {
					const rows = await db.all<{ id: number; name: string; signed: number | null }>(
						`SELECT br.id, br.name, (SELECT max(id) FROM ${S} WHERE borrower_id = br.id AND period = ?) AS signed FROM borrowers br WHERE br.forgotten_at IS NULL AND lower(br.name) LIKE ? ORDER BY lower(br.name) LIMIT 31`,
						p.key, `%${find.toLowerCase().replace(/[%_\\]/g, '')}%`
					);
					const todo = rows.filter((r) => !r.signed).slice(0, 30);
					if (todo.length) blocks.push({ type: 'links', items: todo.map((r) => ({ label: `Sign as ${r.name}`, href: signHref(r.id, `/p/${ID}/kiosk`) })) });
					else if (rows.length) blocks.push({ type: 'notice', tone: 'ok', title: 'Already signed', text: `Everyone called “${find}” has signed for this period.` });
					else blocks.push({ type: 'notice', tone: 'warn', title: `No one called “${find}” was found.`, text: 'Check the spelling, or ask at the counter.' });
				}
				return { title: 'Sign the user agreement', intro: periodWords(p), blocks };
			}
		},
		// The customer holds the screen here: staff can lock it as a kiosk (no menu, the account's password to leave).
		sign: {
			kiosk: true,
			// Locked here from a booking, the screen also opens that booking's checkout agreement, so they sign both.
			async kioskPaths({ url, core }) {
				const m = /^\/bookings\/(\d+)$/.exec(url.searchParams.get('back') ?? '');
				if (!m) return [];
				const next = await core.use<{ href: string } | null>('checkout-agreement', 'signStep', { bookingId: Number(m[1]) });
				return next ? [next.href] : [];
			},
			async load({ db, url, settings, now, zone, core, kiosk, terms }) {
				const id = Number(url.searchParams.get('borrower'));
				const name = Number.isInteger(id) ? await borrowerName(db, id) : undefined;
				if (!name) return { title: 'Sign the user agreement', missing: true, people: cap(terms.borrowers, 'Borrowers') };
				const p = period(settings, now, zone);
				const text = await currentText(db, T);
				// The program's terms that signing would pin and print on the record, shown with a tick each (filled as the PDF fills them).
				const shown = await shownTerms(core, 'user-agreement-record', now, { title: text.title, borrower: name });
				return {
					title: 'Sign the user agreement', borrower: { id, name }, period: p, text, sections: [...sections(text), ...shown.sections],
					termsPrint: shown.print, termsCount: shown.sections.length,
					termsChanged: url.searchParams.get('changed') === 'terms' ? TERMS_CHANGED : null, signed: !!await signatureFor(db, id, p),
					back: backTo(url.searchParams.get('back'), `/borrowers/${id}`), locked: !!kiosk,
					done: !!kiosk && url.searchParams.get('done') === '1',
					after: url.searchParams.get('then') === 'checkout-agreement' ? 'checkout agreement' : null
				};
			},
			actions: {
				async sign({ db, form, staffId, settings, now, zone, core, terms }) {
					const id = Number(form.get('borrower'));
					const name = Number.isInteger(id) ? await borrowerName(db, id) : undefined;
					if (!name) return { ok: false, message: 'That person doesn’t exist.' };
					const p = period(settings, now, zone);
					const back = backTo(form.get('back'), `/borrowers/${id}`);
					const sep = back.includes('?') ? '&' : '?';
					if (await signatureFor(db, id, p)) return { ok: true, redirect: `${back}${sep}signed=${ID}` };
					const text = await textVersion(db, T, Number(form.get('version')));
					if (!text) return { ok: false, message: 'That version of the agreement doesn’t exist.' };
					const shownPrint = String(form.get('terms_print') ?? '');
					const would = await core.use<{ docs: unknown[]; print: string } | null>('terms', 'pin', { kind: 'user-agreement-record', at: now.toISOString(), dry: true });
					if ((would?.print ?? '') !== shownPrint) return { ok: false, changed: true, message: TERMS_CHANGED, redirect: `${signHref(id, back)}&changed=terms` };
					const r = readSignature(form, sections(text).length + (would?.docs.length ?? 0), name);
					if (!r.ok) return { ok: false, message: 'Not signed yet. Check the parts marked below.', errors: r.errors, kept: r.kept };
					const v = signedValues(r.value, staffId, now);
					try {
						await insertPinned(
							core,
							(print, kept) =>
								db.run(
									`INSERT INTO ${S} (borrower_id, period, version, how, name, drawing, no_draw, ticks, signed_at, staff_id, terms_print, kept) VALUES (?, ?, ?, 'signed', ?, ?, ?, ?, ?, ?, ?, ?)`,
									id, p.key, text.version, v.name, v.drawing, v.no_draw, v.ticks, v.signed_at, v.staff_id, print, kept
								),
							v.signed_at, { borrower: name, title: text.title, zone, word: terms.borrower }, shownPrint
						);
					} catch (e) {
						if (e instanceof TermsChanged) return { ok: false, changed: true, message: TERMS_CHANGED, redirect: `${signHref(id, back)}&changed=terms` };
						throw e;
					}
					await db.run(
						`INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (?, ?, 'user_agreement_signed', 'borrower', ?, ?)`,
						v.signed_at, staffId, id, JSON.stringify({ version: text.version, drawn: v.no_draw ? 0 : 1 })
					);
					const made = await signatureFor(db, id, p);
					if (made) await emailCopy({ db, core, zone }, id, made.id);
					// Signed from a booking: straight on to its checkout agreement when that is due too, so the borrower signs
					// both in one hand-over (locked or not: the same person is holding the screen).
					const fromBooking = /^\/bookings\/(\d+)$/.exec(back);
					if (fromBooking) {
						const next = await core.use<{ href: string; due: boolean } | null>('checkout-agreement', 'signStep', { bookingId: Number(fromBooking[1]) });
						if (next?.due) return { ok: true, redirect: `${next.href}&then=${ID}` };
					}
					return { ok: true, redirect: `${back}${sep}signed=${ID}` };
				}
			}
		},
		record: {
			async load({ db, url, settings, now, zone, terms }) {
				const id = Number(url.searchParams.get('borrower'));
				const name = Number.isInteger(id) ? await borrowerName(db, id) : undefined;
				if (!name) return { title: 'Signed user agreements', missing: true, people: cap(terms.borrowers, 'Borrowers') };
				const sigs = [];
				for (const s of await db.all<UserSignature>(`SELECT * FROM ${S} WHERE borrower_id = ? ORDER BY id DESC`, id)) {
					const text = (await textVersion(db, T, s.version))!;
					// The program's terms it kept are part of what was agreed, each with its own tick.
					const k = readKeptRecord(s.kept);
					const own = sections(text);
					const all = [...own, ...(k?.terms ?? []).map((t) => ({ heading: t.heading, body: t.text }))];
					sigs.push({ ...s, text, sections: all, total: k ? all.length : Math.max(s.ticks, own.length), fingerprint: await printOf(db, s), pdf: `/p/${ID}/files/record.pdf?id=${s.id}` });
				}
				return { title: 'Signed user agreements', borrower: { id, name }, period: period(settings, now, zone), signatures: sigs };
			}
		}
	}
};
