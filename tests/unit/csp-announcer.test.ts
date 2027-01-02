import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

describe('CSP', () => {
	it('allows only the route announcer’s style attribute, by its exact hash', async () => {
		const root = readFileSync(join(dirname(createRequire(import.meta.url).resolve('@sveltejs/kit/package.json')), 'src/runtime/components/root.svelte'), 'utf8');
		const style = /id="svelte-announcer"[^>]*style="([^"]+)"/.exec(root)?.[1];
		expect(style).toBeTruthy();
		const hash = createHash('sha256').update(style!).digest('base64');
		const config = readFileSync('vite.config.ts', 'utf8');
		expect(config).toContain(`'sha256-${hash}'`);
		expect(config.match(/sha256-/g)).toHaveLength(1);
		expect(config).not.toContain('unsafe-inline');
	});
	it('no page writes a style attribute', async () => {
		const files = readdirSync('src', { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`);
		expect(files.length).toBeGreaterThan(300);
		expect(files.filter((f) => /style=["{]/.test(readFileSync(f, 'latin1')))).toEqual([]);
	});
});
