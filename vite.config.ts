import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// Several test runs at once (verify's copies share node_modules) each need a cache of their own, or they trip over it.
	cacheDir: process.env.TEST_CACHE_DIR || undefined,
	plugins: [sveltekit()],
	// The time a test may take is there to end one that hangs. The longest take 10 to 20 seconds on their own, and several
	// times that with four workers on a small machine.
	test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 180_000, hookTimeout: 180_000, globalSetup: ['tests/pg-sweep.ts'], setupFiles: ['tests/after-each-file.ts'] }
});
