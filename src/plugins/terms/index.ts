// Terms: the program's own terms, written once and printed where an administrator chooses (invoices, quotes,
// signed records). Each save is a new version. A record that is fixed (an invoice issued, a quote sent, a credit
// note made, an agreement signed) keeps the versions that applied then: its plugin calls the `pin` service at that
// moment, and every later PDF of it prints exactly those (a record fixed before pins existed gets the versions in
// force at its time). Drafts follow the newest version. The version number is printed beside each heading.
// It works through the pdfSections hook and the `pin` service: no other plugin needs it installed.
import type { Block, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { siteWords } from '../../lib/terms.ts';
import { idColumn, lockedRows, type Dialect } from '../agreement-kit.ts';
import { createHash } from 'node:crypto';
import { bookingRef } from '../kit.ts';
import { blankWarning, dayWords, fillTerms, headingOf, inForce, PLACEHOLDERS, PLACES, PLACE_KEYS, readTerms, BODY_MAX, termsPrintSource, type DocRow, type VersionRow } from './terms.ts';

export const ID = 'terms';
const D = 'p_terms_docs';
const V = 'p_terms_versions';
const R = 'p_terms_records';
const P = 'p_terms_pins';

interface Doc { id: number; version: number; title: string; body: string; places: string; created_at: string }

const migration = (d: Dialect) => `CREATE TABLE ${D} (
	${idColumn(d)},
	created_at TEXT NOT NULL,
	removed_at TEXT
);
CREATE TABLE ${V} (
	doc_id INTEGER NOT NULL REFERENCES ${D}(id),
	version INTEGER NOT NULL,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	places TEXT NOT NULL DEFAULT '[]',
	created_at TEXT NOT NULL,
	created_by INTEGER,
	PRIMARY KEY (doc_id, version)
);
${lockedRows(V, 'terms version', d)}`;

// One row per fixed record (kind, its id, the moment it was fixed), and one per terms version that applied to it. A
// record with no pins had no terms. Both are append-only.
const pinMigration = (d: Dialect) => `CREATE TABLE ${R} (
	kind TEXT NOT NULL,
	ref INTEGER NOT NULL,
	at TEXT NOT NULL,
	print TEXT NOT NULL,
	created_at TEXT NOT NULL,
	PRIMARY KEY (kind, ref, at)
);
CREATE TABLE ${P} (
	kind TEXT NOT NULL,
	ref INTEGER NOT NULL,
	at TEXT NOT NULL,
	doc_id INTEGER NOT NULL,
	version INTEGER NOT NULL,
	PRIMARY KEY (kind, ref, at, doc_id)
);
${lockedRows(R, 'pinned terms record', d)}
${lockedRows(P, 'pinned terms version', d)}`;

const iso = (x: unknown): string | null => {
	const t = typeof x === 'string' || x instanceof Date ? new Date(x as string).getTime() : NaN;
	return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** The versions in force for `kind` at `at` (see `inForce`), read from the tables. */
async function inForceAt(db: PluginDb, kind: string, at: string): Promise<VersionRow[]> {
	const docs = await db.all<DocRow>(`SELECT id, created_at, removed_at FROM ${D} WHERE created_at <= ?`, at);
	if (!docs.length) return [];
	const versions = await db.all<VersionRow>(`SELECT doc_id, version, title, body, places, created_at FROM ${V} WHERE created_at <= ?`, at);
	return inForce(docs.map((d) => ({ ...d, id: Number(d.id) })), versions.map((v) => ({ ...v, doc_id: Number(v.doc_id), version: Number(v.version) })), kind, at);
}

/** The versions pinned to a fixed record, or null when it was never pinned. */
async function pinned(db: PluginDb, kind: string, ref: number, at: string): Promise<VersionRow[] | null> {
	if (!(await db.get(`SELECT 1 AS x FROM ${R} WHERE kind = ? AND ref = ? AND at = ?`, kind, ref, at))) return null;
	return (
		await db.all<VersionRow>(
			`SELECT v.doc_id, v.version, v.title, v.body, v.places, v.created_at FROM ${P} p JOIN ${V} v ON v.doc_id = p.doc_id AND v.version = p.version WHERE p.kind = ? AND p.ref = ? AND p.at = ? ORDER BY p.doc_id`,
			kind, ref, at
		)
	).map((v) => ({ ...v, doc_id: Number(v.doc_id), version: Number(v.version) }));
}

/** What a fixed record prints: its pins, else (fixed before pins existed) what was in force at its time. */
export async function termsFor(db: PluginDb, kind: string, ref: number, at: string): Promise<VersionRow[]> {
	return (await pinned(db, kind, ref, at)) ?? (await inForceAt(db, kind, at));
}

const printOf = (vs: VersionRow[]) => createHash('sha256').update(termsPrintSource(vs)).digest('hex');

/** Pin the terms that apply now to a record being fixed. Once per record and moment: asked again, it answers with
 *  what was pinned first. */
export async function pinTerms(db: PluginDb, kind: string, ref: number, at: string, now: Date): Promise<{ docs: Array<{ id: number; version: number }>; print: string }> {
	const had = await pinned(db, kind, ref, at);
	const vs = had ?? (await inForceAt(db, kind, at));
	if (!had) {
		const won = await db.run(`INSERT INTO ${R} (kind, ref, at, print, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, kind, ref, at, printOf(vs), now.toISOString());
		if (won.changes) for (const v of vs) await db.run(`INSERT INTO ${P} (kind, ref, at, doc_id, version) VALUES (?, ?, ?, ?, ?)`, kind, ref, at, v.doc_id, v.version);
		else {
			// Someone pinned it in the same moment: theirs stands.
			const theirs = (await pinned(db, kind, ref, at)) ?? vs;
			return { docs: theirs.map((v) => ({ id: v.doc_id, version: v.version })), print: printOf(theirs) };
		}
	}
	return { docs: vs.map((v) => ({ id: v.doc_id, version: v.version })), print: printOf(vs) };
}

/** Every live document at its newest version, oldest document first. */
export async function currentDocs(db: PluginDb): Promise<Doc[]> {
	return db.all<Doc>(
		`SELECT d.id, v.version, v.title, v.body, v.places, v.created_at FROM ${D} d JOIN ${V} v ON v.doc_id = d.id
		 WHERE d.removed_at IS NULL AND v.version = (SELECT max(version) FROM ${V} WHERE doc_id = d.id) ORDER BY d.id`
	);
}
const placesOf = (d: { places: string }): string[] => {
	try {
		const p = JSON.parse(d.places);
		return Array.isArray(p) ? p.filter((x) => PLACE_KEYS.includes(x)) : [];
	} catch {
		return [];
	}
};
const placeWords = (p: string[]) => (p.length ? PLACES.filter((x) => p.includes(x.value)).map((x) => x.label).join(', ') : 'Nowhere yet');

export const terms: Plugin = {
	id: ID,
	name: 'Terms',
	description: 'Write your terms, cancellation policy or house rules once, and choose which documents print them: invoices, quotes, refunds, signed agreements.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [
		{ id: 'pricing', line: 'each invoice keeps the version of your terms it was made under' },
		{ id: 'checkout-agreement', line: 'a signature records the terms it agreed to' },
		{ id: 'user-agreement', line: 'a signature records the terms it agreed to' }
	],
	icon: 'key',
	adds: ['A Terms page where administrators write terms with placeholders like {{borrower}}', 'Each terms document prints on the documents you choose', 'Every change is a new version, kept'],
	events: [
		{ type: 'saved', label: 'A document people agree to is changed (Terms plugin)', actions: ['terms_saved'] }
	],
	migrations: [
		{ name: '001_terms', sql: migration('sqlite'), postgres: migration('postgres') },
		{ name: '002_pins', sql: pinMigration('sqlite'), postgres: pinMigration('postgres') }
	],
	// For other plugins, through ctx.core.use('terms', …): Pricing's contracts print the version an administrator chose.
	provides: {
		/** Every live document at its newest version: { id, version, title }. */
		async documents(ctx) {
			return (await currentDocs(ctx.db)).map((d) => ({ id: d.id, version: d.version, title: d.title }));
		},
		/** One document's text at its newest version (or the version asked for), its placeholders filled from `fill`:
		 *  { id, version, title, body } or null. */
		async text(ctx, args) {
			const a = (args ?? {}) as { id?: unknown; version?: unknown; fill?: unknown };
			const fill = Object.fromEntries(Object.entries(a.fill && typeof a.fill === 'object' ? a.fill : {}).filter(([, x]) => typeof x === 'string').map(([k, x]) => [k, String(x).slice(0, 300)]));
			const id = Number(a.id), version = a.version === undefined ? null : Number(a.version);
			if (!Number.isInteger(id) || id < 1 || (version !== null && !(Number.isInteger(version) && version > 0))) return null;
			const v = await ctx.db.get<{ version: number; title: string; body: string }>(
				version === null
					? `SELECT v.version, v.title, v.body FROM ${V} v JOIN ${D} d ON d.id = v.doc_id WHERE v.doc_id = ? AND d.removed_at IS NULL ORDER BY v.version DESC LIMIT 1`
					: `SELECT version, title, body FROM ${V} WHERE doc_id = ? AND version = ?`,
				...(version === null ? [id] : [id, version])
			);
			return v ? { id, version: Number(v.version), title: v.title, body: fillTerms(v.body, fill) } : null;
		},
		/** A record is fixed now (an invoice issued, a quote sent, a credit note made, an agreement signed): keep the
		 *  terms that apply to `kind` at `at` with it, so every later PDF of it prints those. Args { kind, ref, at };
		 *  pass the same `at` as the document's `fixedAt`. Answers { docs: [{ id, version }], print } where `print` is
		 *  a SHA-256 of the terms' words as written, for a signature's fingerprint; null for nonsense arguments. With
		 *  `dry: true` (no `ref` needed) it answers the same without keeping anything: call it again with the real id in
		 *  the same transaction. */
		/** What a record being signed now would pin and print, to show the signer before they sign: { docs: [{ id,
		 *  version, heading, text }], print }, the text filled from `fill` (with {{business}} and {{date}} as the
		 *  record's PDF fills them). Pass `print` back with the signature and compare with `pin`'s answer: different
		 *  means the terms changed since they were shown. Writes nothing; null for nonsense arguments. */
		async shown(ctx, args) {
			const a = (args ?? {}) as { kind?: unknown; at?: unknown; fill?: unknown };
			const kind = String(a.kind ?? ''), at = iso(a.at);
			if (!PLACE_KEYS.includes(kind) || !at) return null;
			const given = Object.fromEntries(
				Object.entries(a.fill && typeof a.fill === 'object' ? a.fill : {}).filter(([k, x]) => /^[a-z_]{1,30}$/.test(k) && typeof x === 'string').map(([k, x]) => [k, String(x).slice(0, 200)])
			);
			const fill = { business: ctx.program ?? '', date: dayWords(new Date(at), ctx.zone), ...given };
			const vs = await inForceAt(ctx.db, kind, at);
			return { docs: vs.map((v) => ({ id: v.doc_id, version: v.version, heading: headingOf(v), text: fillTerms(v.body, fill) })), print: printOf(vs) };
		},
		async pin(ctx, args) {
			const a = (args ?? {}) as { kind?: unknown; ref?: unknown; at?: unknown; dry?: unknown };
			const kind = String(a.kind ?? ''), ref = Number(a.ref), at = iso(a.at);
			if (!PLACE_KEYS.includes(kind) || !at) return null;
			// `dry`: what would be pinned, writing nothing (for a record whose id comes from the row it is about to write).
			if (a.dry === true) {
				const vs = await inForceAt(ctx.db, kind, at);
				return { docs: vs.map((v) => ({ id: v.doc_id, version: v.version })), print: printOf(vs) };
			}
			if (!Number.isInteger(ref) || ref < 1) return null;
			return pinTerms(ctx.db, kind, ref, at, ctx.now);
		}
	},
	menu: [{ label: 'Terms', href: `/p/${ID}`, group: 'program', icon: 'key' }],
	hooks: {
		async pdfSections(ctx, e) {
			// A fixed record prints the versions that applied to it; a draft (or a document about no record) the newest.
			const at = iso(e.fixedAt);
			if (at && e.ref !== null && Number.isInteger(e.ref)) return (await termsFor(ctx.db, e.kind, e.ref, at)).map((v) => ({ heading: headingOf(v), text: fillTerms(v.body, e.fill) }));
			return (await currentDocs(ctx.db)).filter((d) => placesOf(d).includes(e.kind)).map((d) => ({ heading: headingOf(d), text: fillTerms(d.body, e.fill) }));
		}
	},
	files: {
		'sample.pdf': {
			async make(ctx) {
				const id = Number(ctx.url.searchParams.get('id'));
				const d = (await currentDocs(ctx.db)).find((x) => x.id === id);
				if (!d) return { filename: 'no-terms.txt', type: 'text/plain', body: 'Those terms don’t exist.' };
				// A made-up document with these terms only, so the admin sees them in the letterhead as borrowers will.
				const pdf = await ctx.core.document({
					kind: 'terms-sample', title: 'Sample', number: 'SAMPLE-0001', parties: [{ label: 'For', lines: [`Sample ${ctx.terms?.borrower ?? 'Borrower'}`] }],
					facts: [{ label: 'Terms version', value: String(d.version) }],
					table: { columns: [{ label: 'Description', width: 5 }, { label: 'Amount', align: 'right' }], rows: [['Sample line', '—']] },
					sections: [{
						heading: headingOf(d),
						text: fillTerms(d.body, {
							business: '', borrower: `Sample ${ctx.terms?.borrower ?? 'Borrower'}`, number: 'SAMPLE-0001',
							booking: bookingRef(ctx.terms, 1), invoice: 'SAMPLE-0001',
							due: new Date(Date.now() + 14 * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: ctx.zone }),
							title: 'Sample',
							date: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: ctx.zone })
						})
					}],
					stamp: { text: 'Sample', tone: 'info' }
				});
				if (!pdf.ok) return { filename: 'no-terms.txt', type: 'text/plain', body: pdf.message };
				return { filename: `terms-${d.id}-sample.pdf`, type: 'application/pdf', body: pdf.pdf };
			}
		}
	},
	pages: {
		'': {
			adminActions: ['save', 'remove'],
			async load({ db, url, staffRole, terms: words }) {
				const docs = await currentDocs(db);
				const editId = Number(url.searchParams.get('edit'));
				const editing = docs.find((d) => d.id === editId);
				const admin = staffRole === 'admin';
				const said = url.searchParams.get('saved');
				const blocks: Block[] = [
					...(said === 'removed'
						? [{ type: 'notice' as const, tone: 'ok' as const, title: 'Removed. Documents made from now on don’t print them.' }]
						: said && editing
							? [{
								type: 'notice' as const, tone: 'ok' as const,
								title: said === 'same' ? 'Nothing changed, so no new version was made.' : `Saved version ${editing.version}.`,
								text: `Prints on: ${placeWords(placesOf(editing))}.`
							}]
							: []),
					...(said && said !== 'removed' && editing && blankWarning(editing.body, placesOf(editing))
						? [{ type: 'notice' as const, tone: 'warn' as const, title: 'Some placeholders print nothing on signed agreements', text: blankWarning(editing.body, placesOf(editing))! }]
						: []),
					{
						type: 'table',
						caption: 'Terms',
						columns: ['Heading', 'Prints on', 'Version'],
						empty: 'No terms yet. Write your first one below.',
						rows: docs.map((d) => ({
							cells: [{ text: d.title, href: `/p/${ID}?edit=${d.id}#terms-form` }, placeWords(placesOf(d)), `${d.version}`],
							actions: admin
								? [{
									label: 'Remove', action: 'remove', values: { id: d.id },
									confirm: `Stop printing “${d.title}”? Documents already made keep it; its versions stay on record.`,
									tone: 'danger' as const
								}]
								: undefined
						}))
					}
				];
				if (editing) blocks.push({ type: 'links', style: 'plain', items: [{ label: 'See these terms on a sample PDF', href: `/p/${ID}/files/sample.pdf?id=${editing.id}&view=1`, print: true }] });
				if (admin)
					blocks.push({
						type: 'form',
						id: 'terms-form',
						title: editing ? `Change “${editing.title}” (saves version ${editing.version + 1})` : 'Write new terms',
						action: 'save',
						submit: editing ? 'Save a new version' : 'Save',
						fields: [
							...(editing ? [{ name: 'id', label: 'id', type: 'hidden' as const, value: editing.id }] : []),
							{ name: 'title', label: 'Heading', type: 'text', required: true, value: editing?.title ?? '', hint: 'Printed above the terms, like “Terms of use” or “Cancellations”.' },
							{
								name: 'body', label: 'Terms', type: 'textarea', required: true, value: editing?.body ?? '',
								hint: siteWords(
									`Up to ${BODY_MAX} characters, as plain text. A line starting “- ” is a list item; “## ” starts a smaller heading. Placeholders, filled in on each document: ${PLACEHOLDERS.map((p) => `{{${p.key}}} (${p.what})`).join(', ')}. One that a document doesn’t have prints nothing.`,
									words ?? {}
								)
							},
							...PLACES.map((p) =>
								({ name: `place_${p.value}`, label: `Print on ${p.label.toLowerCase()}`, type: 'checkbox' as const, value: editing ? placesOf(editing).includes(p.value) : p.value === 'invoice' }))
						]
					});
				else blocks.push({ type: 'text', muted: true, text: 'Only an administrator can write or change terms.' });
				if (editing) {
					const old = await db.all<{ version: number; title: string; created_at: string }>(`SELECT version, title, created_at FROM ${V} WHERE doc_id = ? ORDER BY version DESC`, editing.id);
					if (old.length > 1)
						blocks.push({
							type: 'fold', title: 'Earlier versions', note: `${old.length - 1} kept`,
							blocks: [{
								type: 'table', caption: 'Versions', columns: ['Version', 'Heading', 'Saved'],
								rows: old.slice(1).map((o) => ({ cells: [o.version, o.title, new Date(o.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })] }))
							}]
						});
				}
				return {
					title: 'Terms',
					intro: 'Terms you write here print at the end of the documents you choose, under your letterhead, with their version number. A change makes a new version for drafts and documents made from now on; an invoice already issued, a quote already sent and an agreement already signed keep printing the version they were made with.',
					blocks
				};
			},
			actions: {
				async save({ db, form, staffId, now, core }) {
					const r = readTerms(form);
					if (!r.ok) return { ok: false, message: 'Not saved. Check the parts marked below.', errors: r.errors, values: r.values };
					const id = Number(form.get('id'));
					return core.transaction(async () => {
						let docId: number;
						let version = 1;
						if (Number.isInteger(id) && id > 0) {
							const cur = await db.get<{ v: number; title: string; body: string; places: string }>(
								`SELECT v.version AS v, v.title, v.body, v.places FROM ${V} v JOIN ${D} d ON d.id = v.doc_id WHERE v.doc_id = ? AND d.removed_at IS NULL ORDER BY v.version DESC LIMIT 1`,
								id
							);
							if (!cur) return { ok: false, message: 'Those terms were removed. Write them again as new terms.' };
							if (cur.title === r.value.title
								&& cur.body === r.value.body
								&& JSON.stringify(placesOf(cur)) === JSON.stringify(r.value.places)) return { ok: true, message: 'Nothing changed.', redirect: `/p/${ID}?edit=${id}&saved=same#terms-form` };
							docId = id;
							version = cur.v + 1;
						} else {
							docId = Number((await db.run(`INSERT INTO ${D} (created_at) VALUES (?)`, now.toISOString())).lastInsertRowid);
						}
						await db.run(
							`INSERT INTO ${V} (doc_id, version, title, body, places, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, docId,
							version, r.value.title, r.value.body, JSON.stringify(r.value.places), now.toISOString(), staffId
						);
						await core.audit('terms_saved', 'plugin', docId, { version, places: r.value.places.length });
						return { ok: true, message: 'Saved.', redirect: `/p/${ID}?edit=${docId}&saved=${version}#terms-form` };
					});
				},
				async remove({ db, form, now, core }) {
					const id = Number(form.get('id'));
					const r = await db.run(`UPDATE ${D} SET removed_at = ? WHERE id = ? AND removed_at IS NULL`, now.toISOString(), Number.isInteger(id) ? id : 0);
					if (r.changes) await core.audit('terms_removed', 'plugin', id, {});
					return {
						ok: r.changes > 0,
						message: r.changes ? 'Removed. Documents made from now on don’t print them.' : 'Those terms were already removed.',
						redirect: r.changes ? `/p/${ID}?saved=removed` : undefined
					};
				}
			}
		}
	}
};
