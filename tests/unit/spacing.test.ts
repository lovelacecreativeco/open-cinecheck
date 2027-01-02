// Space comes off one scale (DESIGN.md, Rhythm): every margin, padding and gap in a style is a multiple of 4 px, or a nudge of
// 1 or 2 px inside a small control. Papers (pt), sizes that follow the letters (em) and the window (vw) are not on it.
import { globSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SPACE = /(?:^|[;{\s])((?:margin|padding|gap|row-gap|column-gap)(?:-[a-z]+)*)\s*:\s*([^;}]+)/g;

/** The declarations in a style that are off the 4 px grid. */
function offGrid(css: string): string[] {
	return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(SPACE)]
		.filter(([, , value]) => [...value.replace(/calc\([^;]*\)|var\([^)]*\)/g, ' ').matchAll(/(-?[\d.]+)(px|rem)\b/g)].some(([, n, unit]) => {
			const px = Math.abs(Number(n) * (unit === 'rem' ? 16 : 1));
			return px > 2 && px % 4 !== 0;
		}))
		.map(([, name, value]) => `${name}: ${value.trim()}`);
}
const styles = globSync('src/**/*.{svelte,css}').filter((f) => statSync(f).isFile()).map((file) => {
	const text = readFileSync(file, 'utf8');
	return { file: file.replaceAll('\\', '/'), css: file.endsWith('.css') ? text : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n') };
});

describe('space', () => {
	it('sees a value off the grid, and lets the scale and a nudge be', () => {
		expect(offGrid('a { padding: 0.8rem; } b { margin-top: 13px } c { gap: 6px var(--space-2); }')).toEqual(['padding: 0.8rem', 'margin-top: 13px', 'gap: 6px var(--space-2)']);
		expect(offGrid('a { padding: var(--space-3) 2px; margin: -1px 0 1.25rem; gap: 0.5rem; } b { margin: calc((3rem - 15px) / 2); }')).toEqual([]);
	});
	it('comes off the 4 px grid in every style', () => {
		expect(styles.length).toBeGreaterThan(100);
		expect(styles.flatMap(({ file, css }) => offGrid(css).map((d) => `${file} → ${d}`)), 'take a step from --space-1 to --space-8').toEqual([]);
	});
});
