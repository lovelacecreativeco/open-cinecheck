import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// tsconfig.json extends a file SvelteKit writes. A fresh clone or copy doesn't have it yet, and no test would load.
if (!existsSync('.svelte-kit/tsconfig.json')) execFileSync(process.execPath, ['node_modules/@sveltejs/kit/svelte-kit.js', 'sync'], { stdio: 'ignore' });

export default defineConfig({
	// Several test runs at once (verify's copies share node_modules) each need a cache of their own, or they trip over it.
	cacheDir: process.env.TEST_CACHE_DIR || undefined,
	test: { include: ['verify/**/*.test.ts'], testTimeout: 600_000, hookTimeout: 120_000, setupFiles: ['tests/after-each-file.ts'] }
});
