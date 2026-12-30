import { describe, expect, it } from 'vitest';
import { GOALS, TEMPLATES, goalsFor } from '../../src/lib/templates';
import { PLUGINS } from '../../src/plugins/registry';

describe('first-run ticks', () => {
	it('name only plugins that exist, and the menu labels those plugins add', () => {
		for (const g of GOALS) {
			const ps = g.plugins.map((id) => PLUGINS.find((p) => p.id === id));
			expect(ps.every(Boolean), g.id).toBe(true);
			const labels = ps.flatMap((p) => (p!.menu ?? []).map((m) => m.label));
			for (const m of g.menu) expect(labels, `${g.id}: ${m}`).toContain(m);
		}
	});
	it('suggest school ticks for a school and rental ticks for a rental house', () => {
		expect(goalsFor('college')).toContain('classes');
		expect(goalsFor('rental')).toEqual(expect.arrayContaining(['pricing', 'website']));
		expect(goalsFor('rental')).not.toContain('classes');
		expect(TEMPLATES.every((t) => goalsFor(t.key).every((id) => GOALS.some((g) => g.id === id)))).toBe(true);
	});
});
