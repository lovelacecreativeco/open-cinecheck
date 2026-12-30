// "Best for" tags (Settings → Plugins): every bundled plugin says who it suits, only from the fixed list, and a school
// plugin narrowed to one kind of school is under Education too, so the Education filter never misses it.
import { describe, expect, it } from 'vitest';
import { PLUGIN_AUDIENCES } from '../../src/lib/plugin-api';
import { audiencesOf } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';

describe('plugin best-for tags', () => {
	it('every bundled plugin has tags from the list, and High school or Higher ed come with Education', () => {
		for (const p of PLUGINS) {
			expect(p.bestFor?.length, p.id).toBeGreaterThan(0);
			for (const t of p.bestFor!) expect(Object.keys(PLUGIN_AUDIENCES), `${p.id}: ${t}`).toContain(t);
			if (p.bestFor!.includes('high-school') || p.bestFor!.includes('higher-ed')) expect(p.bestFor, p.id).toContain('education');
		}
	});
	it('reads an uploaded plugin’s tags safely: unknown ones dropped, none means Everyone, the list’s order kept', () => {
		expect(audiencesOf(undefined)).toEqual(['everyone']);
		expect(audiencesOf(['nope', 42])).toEqual(['everyone']);
		expect(audiencesOf(['rental', 'education', 'rental'])).toEqual(['education', 'rental']);
	});
	it('both kinds of program find plugins of their own', () => {
		const of = (t: string) => PLUGINS.filter((p) => p.bestFor?.includes(t as never)).map((p) => p.id);
		expect(of('rental')).toEqual(expect.arrayContaining(['pricing', 'storefront', 'stripe', 'insurance']));
		expect(of('education')).toEqual(expect.arrayContaining(['user-agreement', 'rooms', 'student-workers', 'productions']));
	});
});
