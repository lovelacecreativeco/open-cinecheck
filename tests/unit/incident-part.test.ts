// Which part of a thing broke: a word or two, offered again on the same model, and counted without regard to capitals.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Block } from '../../src/lib/plugin-api';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { staffReports } from '../../src/lib/server/figures';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { getIncident, incidents, openIncident } from '../../src/plugins/incidents/index';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store, me: number, cams: number[], pod: number;
const now = new Date();
const ctx = () => ({ db: pluginDb(s), core: coreFor(me, s), zone: 'UTC', now, settings: {}, staffId: me }) as never;
const page = (q = '') => ({ ...(ctx() as object), url: new URL(`http://x/p/incidents${q}`), staffRole: 'admin', terms: {} });
const act = (key: string, name: string, f: Record<string, string>) => {
	const form = new FormData();
	for (const [k, v] of Object.entries(f)) form.set(k, v);
	return incidents.pages![key].actions![name]({ ...page(), form } as never) as Promise<{ ok: boolean; message: string; redirect?: string }>;
};
const broke = async (itemId: number, part?: string) => {
	const r = await openIncident(ctx(), { target: { itemId }, kind: 'damage', summary: 'Broken', part, source: 'staff', force: true });
	if (!r.ok) throw new Error(r.message);
	return r.id;
};
/** The words offered in the part's box on a page. */
const offered = async (key: string, q: string) => {
	const blocks = ((await incidents.pages![key].load!(page(q) as never)) as { blocks: Block[] }).blocks;
	const forms = blocks.flatMap((b) => (b.type === 'fold' || b.type === 'section' ? b.blocks : [b])).filter((b) => b.type === 'form');
	return forms.flatMap((f) => (f.type === 'form' ? f.fields : [])).find((f) => f.name === 'part')?.suggest;
};

beforeEach(async () => {
	s = await openStore(await freshWhere('incident-part'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	me = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
	for (const id of ['incidents', 'dashboards']) await setEnabled(id, true, null, s);
	cams = await addItems(await modelId('Camera', 'Cameras', s), 3, [], null, s);
	[pod] = await addItems(await modelId('Tripod', 'Grip', s), 1, [], null, s);
});

describe('which part broke', () => {
	it('is kept on one line, offered again on the same model, and changed later', async () => {
		const a = await broke(cams[0], '  HDMI \n port '), b = await broke(cams[1], 'hdmi port'), c = await broke(cams[2]), d = await broke(pod, 'Leg lock');
		expect((await getIncident(pluginDb(s), a))!.part).toBe('HDMI port');
		expect(await offered('incident', `/incident?id=${c}`)).toEqual(['HDMI port']);
		expect(await offered('incident', `/incident?id=${d}`)).toEqual(['Leg lock']);
		expect(await offered('', '')).toEqual(['HDMI port', 'Leg lock']);
		expect(await act('incident', 'part', { id: String(c), part: 'Screen' })).toMatchObject({ ok: true, message: 'Saved: Screen.' });
		expect(await act('incident', 'part', { id: String(b), part: '' })).toMatchObject({ ok: true, message: 'No part is named now.' });
		expect((await getIncident(pluginDb(s), b))!.part).toBe('');
		expect(await act('incident', 'part', { id: '999', part: 'Screen' })).toMatchObject({ ok: false });
		// The activity record says that a part was named, never the words.
		const said = await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'incident_part' ORDER BY id LIMIT 1`, s);
		expect(said!.data).not.toContain('Screen');
	});
	it('a report is made with it, and the reports count it', async () => {
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${pod}`, s))!.code;
		const r = await act('', 'report', { what: code, kind: 'damage', summary: 'Leg slips', part: 'Leg lock' });
		expect(r.redirect).toMatch(/incident\?id=/);
		await broke(cams[0], 'HDMI port'); await broke(cams[1], 'hdmi PORT'); await broke(cams[2]);
		const part = (await (await staffReports(me, s, new Date(+now + 60_000)))!.part('incidents.opened', 'incident_part', { span: 'this_year' }))!.part;
		expect(part.rows.map((x) => [x.label, x.value]).sort()).toEqual([['HDMI port', 2], ['Leg lock', 1], ['No part', 1]]);
	});
});
