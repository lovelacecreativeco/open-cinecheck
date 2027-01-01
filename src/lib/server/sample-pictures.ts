// The drawn pictures sample gear comes with, and giving them to models named like them. Apart from pictures.ts because the
// files are bundled in when the app is built: what plain Node loads (a script, a test's second process) stays clear of it.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { addPicture } from './pictures.ts';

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
