// "Works with" lines (Settings → Plugins) and starter sets: every partner named is a bundled plugin, and each line has
// a real crossing behind it, a core.use call from one plugin to the other. Every plugin in a set exists, and a
// school plugin isn't in the rental set nor a rental-only one in a school set.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLUGINS } from '../../src/plugins/registry';
import { PLUGIN_SETS } from '../../src/lib/plugin-sets';

const sourceOf = (id: string): string => {
	const dir = join('src/plugins', id);
	const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.ts') ? [readFileSync(join(d, f), 'utf8')] : []));
	return walk(dir).join('\n');
};
// A call by name, or through a list of partners it loops over (NAMES_PARTNERS = ['productions', …]).
const calls = (from: string, to: string) => {
	const src = sourceOf(from);
	return new RegExp(`core\\.use\\??\\.?(<[^(]*>)?\\(\\s*'${to}'`).test(src) || (/core\.use\??\.?(<[^(]*>)?\(\s*id\b/.test(src) && new RegExp(`_PARTNERS = \\[[^\\]]*'${to}'`).test(src));
};

// Or through the core, which reads every plugin's figures out to the one that shows them.
const counts = (from: string, to: string) => /core\.reports\?\./.test(sourceOf(from)) && !!PLUGINS.find((p) => p.id === to)?.figures?.length;
// Or through an event: a workflow can start from any plugin's.
const starts = (from: string, to: string) => to === 'workflows' && !!PLUGINS.find((p) => p.id === from)?.events?.length;
// Or by asking every installed plugin for one service, which this one provides.
const asks = (from: string, to: string) => [...sourceOf(from).matchAll(/(?:core\.use(?:<[^(]*>)?\(\s*id|\beach\(ctx),\s*'(\w+)'/g)].some((m) => !!PLUGINS.find((p) => p.id === to)?.provides?.[m[1]]);
// Or by the way to somebody's own mail, which one offers and the other keeps; or by sending its emails another way.
const mails = (from: string, to: string) =>
	(/core\.ownMail\b/.test(sourceOf(from)) && !!PLUGINS.find((p) => p.id === to)?.ownMail) || (!!PLUGINS.find((p) => p.id === from)?.hooks?.sendAs && /core\.sendEmail\(/.test(sourceOf(to)));

describe('works with', () => {
	it('names only bundled plugins, never itself, with a plain line', () => {
		const ids = PLUGINS.map((p) => p.id);
		for (const p of PLUGINS)
			for (const w of p.worksWith ?? []) {
				expect(ids, `${p.id} → ${w.id}`).toContain(w.id);
				expect(w.id).not.toBe(p.id);
				expect(w.line.length, `${p.id} → ${w.id}`).toBeGreaterThan(10);
				expect(w.line, `${p.id} → ${w.id} starts lower case, as it follows a colon`).toMatch(/^[a-z]/);
			}
	});
	it('each line has a crossing behind it: one of the two calls the other', () => {
		for (const p of PLUGINS) for (const w of p.worksWith ?? []) expect(
			calls(p.id, w.id) || calls(w.id, p.id) || counts(p.id, w.id) || starts(p.id, w.id) || asks(p.id, w.id) || asks(w.id, p.id) || mails(p.id, w.id),
			`${p.id} works with ${w.id}, but neither calls the other`
		).toBe(true);
	});
	it('the school plugins that cross say so both ways', () => {
		const has = (a: string, b: string) => !!PLUGINS.find((p) => p.id === a)?.worksWith?.some((w) => w.id === b);
		for (const [a, b] of [['productions', 'rosters'], ['semesters', 'rosters'], ['semesters', 'hours'], ['semesters', 'holds']]) expect(has(a, b) && has(b, a), `${a} ↔ ${b}`).toBe(true);
	});
});

describe('starter sets', () => {
	it('hold only bundled plugins, each once', () => {
		const ids = PLUGINS.map((p) => p.id);
		for (const s of PLUGIN_SETS) {
			for (const id of s.plugins) expect(ids, `${s.id}: ${id}`).toContain(id);
			expect(new Set(s.plugins).size, s.id).toBe(s.plugins.length);
		}
	});
	it('fit who they are for: no rental-only plugin in a school set, no school-only one in the rental set', () => {
		const tags = (id: string) => PLUGINS.find((p) => p.id === id)!.bestFor ?? [];
		for (const s of PLUGIN_SETS) for (const id of s.plugins) {
			const t = tags(id);
			if (s.id.startsWith('school')) expect(t.includes('everyone') || t.includes('education'), `${s.id}: ${id} is ${t}`).toBe(true);
			else expect(t.includes('everyone') || t.includes('rental'), `${s.id}: ${id} is ${t}`).toBe(true);
		}
	});	it('tie each next step to a plugin in the set, so a second set doesn’t show steps the first one did', () => {
		for (const s of PLUGIN_SETS) for (const n of s.next ?? []) expect(s.plugins, `${s.id}: ${n.label}`).toContain(n.plugin);
	});
});

describe('a card offers only partners for this kind of program', () => {
	it('a rental house is not offered a school plugin, nor a school a rental one; a plugin for everyone or both always shows', async () => {
		const { fitsProgram } = await import('../../src/lib/server/plugin-view');
		expect(fitsProgram(['education', 'high-school'], 'rental')).toBe(false);
		expect(fitsProgram(['rental'], 'school')).toBe(false);
		expect(fitsProgram(['education', 'rental'], 'rental')).toBe(true);
		expect(fitsProgram(['everyone'], 'school')).toBe(true);
		expect(fitsProgram(['rental'], 'other')).toBe(true);
		for (const a of ['education', 'high-school', 'higher-ed'] as const) expect([fitsProgram([a], 'school'), fitsProgram([a], 'rental'), fitsProgram([a], 'other')], a).toEqual([true, false, true]);
		expect(fitsProgram(['rental'], 'rental')).toBe(true);
	});
	it('on the card itself: only partners that fit or are on, and an Open link only for who may open it', async () => {
		const { openStore, useStore, run } = await import('../../src/lib/server/db'), { sql } = await import('kysely'), { freshWhere } = await import('../fresh-db');
		const { setEnabled, setPluginSource } = await import('../../src/lib/server/plugins'),
			{ pluginViews } = await import('../../src/lib/server/plugin-view'),
			{ setSetting } = await import('../../src/lib/server/settings');
		const s = await openStore(await freshWhere('cc-plugin-cards'));
		useStore(s);
		setPluginSource(() => PLUGINS);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 's@example.org', 'x', 'admin', '2027-01-01')`, s);
		await setSetting('template', 'rental', s);
		const terms = { borrower: 'Customer', borrowers: 'Customers', booking: 'Rental', bookings: 'Rentals', gear: 'Gear' } as never;
		const who = (perms: string[], all = false) => ({ id: 1, name: 'Sam', email: '', role: all ? 'admin' : 'staff', all, perms }) as never;
		const card = async (id: string, staff: unknown = who([], true)) => (await pluginViews(staff as never, terms)).find((p) => p.id === id)!;
		// Productions is a school's; Class rosters works with it, and a rental house isn't offered it until it is on.
		expect(PLUGINS.find((p) => p.id === 'rosters')!.worksWith!.some((w) => w.id === 'productions')).toBe(true);
		expect((await card('rosters')).worksWith.map((w) => w.id)).not.toContain('productions');
		await setEnabled('productions', true, 1, s);
		expect((await card('rosters')).worksWith.find((w) => w.id === 'productions')).toMatchObject({ on: true, name: PLUGINS.find((p) => p.id === 'productions')!.name });
		await setEnabled('waitlist', true, 1, s);
		expect((await card('waitlist')).page).toBeTruthy();
		expect((await card('waitlist', who(['waitlist.use']))).page).toBeTruthy();
		expect((await card('waitlist', who(['bookings']))).page).toBeNull();
	});
});
