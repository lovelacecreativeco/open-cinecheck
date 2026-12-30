// Pictures of gear: up to 8 for each model and kit model, the first the main one, shown as a thumbnail wherever gear
// is listed or picked (the gear list, a model's page, booking lines, the shop and its kiosk). Kept as uploaded
// (JPEG, PNG or WebP, checked by their bytes; no image library to shrink them), with words for people who can't see
// them. Pictures of gear hold nothing about a person, so they are served to anyone at /pictures/<id>-<hash>.<ext>
// (the address carries a hash of the bytes, so it never changes and caches keep it).
//
// The app carries drawn sample pictures (src/lib/samples/gear, made by scripts/sample-pictures.mjs) for the samples'
// models: the rental sample adds them, and an administrator can add them to any model named like one.
//
// The audit log gets ids and counts only.
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { plainPicture, sniffImage, wrongKind } from '../images.ts';
import type { ModelPicture, ModelPictures, PictureOf } from '../plugin-api.ts';

/** Pictures per model or kit model, at most. */
export const MAX_PICTURES = 8;
/** One picture's size, at most: sharp enough for a product shot, small enough to keep pages quick. */
export const PICTURE_MAX = 3 * 1024 * 1024;
/** The longest side a picture may have, in pixels. */
export const PICTURE_SIDE_MAX = 8000;

/** The model or kit model a picture belongs to. */
export type Target = { kind: 'model'; id: number } | { kind: 'kit'; id: number };
/** The model or kit model a plugin names. */
export const targetOf = (of: PictureOf): Target => ('modelId' in of ? { kind: 'model', id: Number(of.modelId) } : { kind: 'kit', id: Number(of.kitModelId) });
/** Is that model still there? A picture of nothing would never be found again. */
export const hasTarget = async (t: Target, s?: Store): Promise<boolean> =>
	!!(await get(t.kind === 'model' ? sql`SELECT 1 AS x FROM models WHERE id = ${t.id}` : sql`SELECT 1 AS x FROM kit_models WHERE id = ${t.id}`, s));

/** What is said about a source that isn't a web address. */
export const NOT_AN_ADDRESS = 'Give the web address of the page it came from, like https://example.com/camera, or leave it empty.';
/** Where a picture came from, as typed: a web address and its site's name, both empty for nothing; null when it isn't one. */
export function cameFrom(raw: string): { text: string; url: string } | null {
	const t = raw.trim();
	if (!t) return { text: '', url: '' };
	if (t.length > 2000 || !/^https?:\/\/\S+$/i.test(t) || !URL.canParse(t)) return null;
	const u = new URL(t);
	return u.username || u.password || !u.hostname.includes('.') ? null : { text: u.hostname.replace(/^www\./, ''), url: u.href };
}
const col = (t: Target) => (t.kind === 'model' ? sql.ref('model_id') : sql.ref('kit_model_id'));
const ext = (type: string) => (type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg');
/**
 * A picture's address. Its content is in the name, so a browser may keep it for good and a new picture gets a new
 * address.
 */
export const pictureSrc = (r: { id: number; hash: string; type: string }) => `/pictures/${r.id}-${r.hash.slice(0, 16)}.${ext(r.type)}`;

/** A name as the sample pictures are filed: lowercase, anything but letters and digits one hyphen. */
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// The drawn sample pictures, bundled with the app (nothing is downloaded): the model's slug to its bytes.
const SAMPLE_FILES = import.meta.glob('../samples/gear/*.jpg', { eager: true, query: '?inline', import: 'default' }) as Record<string, string>;
/** The drawn pictures for sample gear, by name. */
export const SAMPLES: Map<string, Uint8Array> = new Map(
	Object.entries(SAMPLE_FILES).flatMap(([path, url]) => {
		const m = /\/([a-z0-9-]+)\.jpg$/.exec(path);
		const b64 = /^data:image\/jpeg;base64,(.+)$/.exec(String(url))?.[1];
		return m && b64 ? [[m[1], new Uint8Array(Buffer.from(b64, 'base64'))] as [string, Uint8Array]] : [];
	})
);

/** Why this upload can't be a picture, in words, or null when it can. */
export function pictureProblem(b: Uint8Array): string | null {
	if (!b.length) return 'Choose a picture to upload.';
	const s = sniffImage(b);
	if (!s) return wrongKind(b, 'Upload a JPEG, PNG or WebP picture.');
	if (b.length > PICTURE_MAX) return `That picture is ${(b.length / 1024 / 1024).toFixed(1)} MB; keep it under 3 MB (2000 pixels wide is plenty).`;
	if (!s.w || !s.h || s.w > PICTURE_SIDE_MAX || s.h > PICTURE_SIDE_MAX) return `That picture is ${s.w} × ${s.h} pixels; keep each side under ${PICTURE_SIDE_MAX}.`;
	return null;
}

/** A picture and where it came from, without the file itself. */
export interface PictureRow { id: number; sort: number; type: string; hash: string; w: number; h: number; alt: string; credit: string; credit_url: string }

/** A model's or kit model's pictures, main one first. */
export async function picturesOf(t: Target, s?: Store): Promise<Array<PictureRow & { src: string }>> {
	const rows = await all<PictureRow>(sql`SELECT id, sort, type, hash, w, h, alt, credit, credit_url FROM model_pictures WHERE ${col(t)} = ${t.id} ORDER BY sort, id`, s);
	return rows.map((r) => ({ ...r, id: Number(r.id), w: Number(r.w), h: Number(r.h), src: pictureSrc(r) }));
}

/**
 * The main picture of each model and kit model asked for, with how many each has: one query for each kind.
 * @param e The ids asked for.
 * @returns By id. One without a picture isn't there.
 */
export async function modelPictures(e: { modelIds?: number[]; kitModelIds?: number[] }, s?: Store): Promise<ModelPictures> {
	const out: ModelPictures = { models: {}, kitModels: {} };
	const pick = async (ids: number[] | undefined, c: 'model_id' | 'kit_model_id', into: Record<number, ModelPicture>) => {
		const want = [...new Set((ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
		for (let i = 0; i < want.length; i += 500) {
			const part = want.slice(i, i + 500);
			const rows = await all<PictureRow & { owner: number; n: number }>(
				sql`SELECT p.id, p.sort, p.type, p.hash, p.w, p.h, p.alt, p.credit, p.credit_url, p.${sql.ref(c)} AS owner, (SELECT count(*) FROM model_pictures c WHERE c.${sql.ref(c)} = p.${sql.ref(c)}) AS n
				    FROM model_pictures p
				    WHERE p.${sql.ref(c)} IN (${sql.join(part)}) AND p.id = (SELECT f.id FROM model_pictures f WHERE f.${sql.ref(c)} = p.${sql.ref(c)} ORDER BY f.sort, f.id LIMIT 1)`,
				s
			);
			for (const r of rows) into[Number(r.owner)] = { src: pictureSrc(r), alt: r.alt, w: Number(r.w), h: Number(r.h), count: Number(r.n) };
		}
	};
	await pick(e.modelIds, 'model_id', out.models);
	await pick(e.kitModelIds, 'kit_model_id', out.kitModels);
	return out;
}

const ids = (xs: number[]) => [...new Set(xs.map(Number).filter((n) => Number.isInteger(n) && n > 0))];

/** How a kit model looks: its own main picture, else its main model's (the 1200X lamp head for "Light kit"), and its
 *  main model's category. */
export interface KitModelLook { mainModelId: number | null; mainModel: string | null; picture: ModelPicture | null; category: string | null }
/**
 * What to show for kit models without a picture of their own: the main model inside, or its category.
 * @param kitModelIds The kit models asked for.
 * @returns By id.
 */
export async function kitModelLooks(kitModelIds: number[], s?: Store): Promise<Record<number, KitModelLook>> {
	const want = ids(kitModelIds);
	const out: Record<number, KitModelLook> = {};
	for (let i = 0; i < want.length; i += 500) {
		const rows = await all<{ id: number; model_id: number | null; model: string | null; category: string | null }>(
			sql`SELECT km.id, m.id AS model_id, m.name AS model, c.name AS category
			    FROM kit_models km LEFT JOIN models m ON m.id = km.main_model_id LEFT JOIN categories c ON c.id = m.category_id
			    WHERE km.id IN (${sql.join(want.slice(i, i + 500))})`,
			s
		);
		const pics = await modelPictures({ modelIds: rows.flatMap((r) => (r.model_id ? [Number(r.model_id)] : [])), kitModelIds: rows.map((r) => Number(r.id)) }, s);
		for (const r of rows)
			out[Number(r.id)] = {
				mainModelId: r.model_id == null ? null : Number(r.model_id),
				mainModel: r.model,
				picture: pics.kitModels[Number(r.id)] ?? (r.model_id ? pics.models[Number(r.model_id)] : undefined) ?? null,
				category: r.category
			};
	}
	return out;
}

/** How a kit looks: its main item's model's main picture and category (the lamp head of a light kit), else its kit
 *  model's (kitModelLooks). A main item counts only while it is still in the kit. `categoryFrom` says which. */
export interface KitLook { mainItemId: number | null; picture: ModelPicture | null; category: string | null; categoryFrom: 'item' | 'kind' | null }
/**
 * The same for kits.
 * @param kitIds The kits asked for.
 * @returns By id.
 */
export async function kitLooks(kitIds: number[], s?: Store): Promise<Record<number, KitLook>> {
	const want = ids(kitIds);
	const out: Record<number, KitLook> = {};
	for (let i = 0; i < want.length; i += 500) {
		const rows = await all<{ id: number; kit_model_id: number; main_item_id: number | null; model_id: number | null; category: string | null }>(
			sql`SELECT k.id, k.kit_model_id, mi.id AS main_item_id, mi.model_id, c.name AS category
			    FROM kits k LEFT JOIN items mi ON mi.id = k.main_item_id AND mi.kit_id = k.id
			    LEFT JOIN models m ON m.id = mi.model_id LEFT JOIN categories c ON c.id = m.category_id
			    WHERE k.id IN (${sql.join(want.slice(i, i + 500))})`,
			s
		);
		const pics = (await modelPictures({ modelIds: rows.flatMap((r) => (r.model_id ? [Number(r.model_id)] : [])) }, s)).models;
		const kinds = await kitModelLooks(rows.map((r) => Number(r.kit_model_id)), s);
		for (const r of rows) {
			const kind = kinds[Number(r.kit_model_id)];
			const item = r.model_id ? pics[Number(r.model_id)] : undefined;
			out[Number(r.id)] = {
				mainItemId: r.main_item_id == null ? null : Number(r.main_item_id),
				picture: item ?? kind?.picture ?? null,
				category: r.category ?? kind?.category ?? null,
				categoryFrom: r.category ? 'item' : kind?.category ? 'kind' : null
			};
		}
	}
	return out;
}

/** A program that keeps a copy asks what changed since: a picture is part of its model (the trigger sets the time). */
const changed = (t: Target, s?: Store) => run(t.kind === 'model' ? sql`UPDATE models SET name = name WHERE id = ${t.id}` : sql`UPDATE kit_models SET name = name WHERE id = ${t.id}`, s);

/**
 * Keep a picture: checked, at the end of the list (the main one when it is the first).
 * @param t The model or kit model.
 * @param upload The file.
 * @param alt What it shows, in words. Needed.
 * @param credit Where it came from: a name and an address.
 * @returns The picture's id, or what is wrong and with which box.
 */
export async function addPicture(
	t: Target, upload: Uint8Array, alt: string, staffId: number | null, s?: Store, now = new Date(),
	credit: { text: string; url: string } = { text: '', url: '' }
): Promise<{ ok: true; id: number } | { ok: false; error: string; field: 'photo' | 'alt' }> {
	const why = pictureProblem(upload);
	if (why) return { ok: false, error: why, field: 'photo' };
	// Asked again of what is kept: its size is then read from its own header, not from whatever came before it.
	const b = plainPicture(upload);
	const kept = b.length ? pictureProblem(b) : 'That file is damaged. Upload a JPEG, PNG or WebP picture.';
	if (kept) return { ok: false, error: kept, field: 'photo' };
	const words = alt.trim().slice(0, 250);
	if (!words) return { ok: false, error: 'Say what the picture shows, for people who can’t see it, like “Camcorder with its lens cap off, side view”.', field: 'alt' };
	const p = sniffImage(b)!;
	return immediate(async () => {
		// The model's row first: another picture for it, sent at the same moment, waits here, so the most it can have holds.
		await changed(t, s);
		const has = await get<{ n: number; top: number | null }>(sql`SELECT count(*) AS n, max(sort) AS top FROM model_pictures WHERE ${col(t)} = ${t.id}`, s);
		const n = Number(has?.n ?? 0);
		if (n >= MAX_PICTURES) return { ok: false, error: `It already has ${MAX_PICTURES} pictures, the most it can have. Remove one first.`, field: 'photo' };
		const r = await run(
			sql`INSERT INTO model_pictures (model_id, kit_model_id, sort, type, data, hash, w, h, size, alt, staff_id, created_at, credit, credit_url)
			    VALUES (${t.kind === 'model' ? t.id : null}, ${t.kind === 'kit' ? t.id : null}, ${n ? Number(has?.top ?? 0) + 1 : 0}, ${p.type}, ${Buffer.from(b).toString('base64')}, ${createHash('sha256').update(b).digest('hex')}, ${p.w}, ${p.h}, ${b.length}, ${words}, ${staffId}, ${now.toISOString()}, ${credit.text.slice(0, 400)}, ${/^https:\/\//.test(credit.url) ? credit.url.slice(0, 500) : ''})`,
			s
		);
		const id = Number(r.lastInsertRowid);
		await audit('picture_added', t.kind === 'model' ? 'model' : 'kit_model', t.id, { picture: id }, staffId, s);
		return { ok: true as const, id };
	}, s);
}

const ownerOf = (id: number, s?: Store) => get<{ model_id: number | null; kit_model_id: number | null }>(sql`SELECT model_id, kit_model_id FROM model_pictures WHERE id = ${id}`, s);
const same = (o: { model_id: number | null; kit_model_id: number | null } | undefined, t: Target) => !!o && t.id > 0 && Number(t.kind === 'model' ? o.model_id : o.kit_model_id) === t.id;

/** Make this picture of `t` the main one: it goes first, the others keep their order after it. */
export async function makeMain(t: Target, id: number, s?: Store): Promise<boolean> {
	if (!same(await ownerOf(id, s), t)) return false;
	const order = [id, ...(await picturesOf(t, s)).map((r) => r.id).filter((x) => x !== id)];
	for (let i = 0; i < order.length; i++) await run(sql`UPDATE model_pictures SET sort = ${i} WHERE id = ${order[i]}`, s);
	await changed(t, s);
	return true;
}

/** Take a picture of `t` off; the next one becomes the main one. */
export async function removePicture(t: Target, id: number, staffId: number | null, s?: Store): Promise<boolean> {
	if (!same(await ownerOf(id, s), t)) return false;
	await run(sql`DELETE FROM model_pictures WHERE id = ${id}`, s);
	await changed(t, s);
	await audit('picture_removed', t.kind === 'model' ? 'model' : 'kit_model', t.id, { picture: id }, staffId, s);
	return true;
}

/** The picture's bytes for its address, only when the hash in the address matches. */
export async function pictureFile(file: string, s?: Store): Promise<{ type: string; body: Uint8Array } | null> {
	const m = /^(\d{1,9})-([a-f0-9]{16})\.(jpg|png|webp)$/.exec(file);
	if (!m) return null;
	const r = await get<{ type: string; data: string; hash: string }>(sql`SELECT type, data, hash FROM model_pictures WHERE id = ${Number(m[1])}`, s);
	if (!r || !r.hash.startsWith(m[2]) || ext(r.type) !== m[3]) return null;
	// Cleaned here too: one kept before 0.26 still holds what its camera wrote in it.
	return { type: r.type, body: plainPicture(new Uint8Array(Buffer.from(r.data, 'base64'))) };
}

/** Models named like a sample picture and with no picture yet (ids given: only those). */
export async function sampleable(onlyIds?: number[], s?: Store): Promise<Array<{ id: number; name: string }>> {
	const models = await all<{ id: number; name: string }>(sql`SELECT m.id, m.name FROM models m WHERE NOT EXISTS (SELECT 1 FROM model_pictures p WHERE p.model_id = m.id) ORDER BY m.name`, s);
	return models.map((m) => ({ id: Number(m.id), name: m.name })).filter((m) => SAMPLES.has(slug(m.name)) && (!onlyIds || onlyIds.includes(m.id)));
}

/** Give each model named like a sample picture, and with no picture of its own, that sample picture. */
export async function addSamples(staffId: number | null, onlyIds?: number[], s?: Store): Promise<number> {
	let n = 0;
	for (const m of await sampleable(onlyIds, s)) {
		const r = await addPicture({ kind: 'model', id: m.id }, SAMPLES.get(slug(m.name))!, `${m.name} (sample picture, drawn)`, staffId, s);
		if (r.ok) n++;
	}
	return n;
}
