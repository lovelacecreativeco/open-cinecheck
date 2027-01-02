import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// Several test runs at once (verify's copies share node_modules) each need a cache of their own, or they trip over it.
	cacheDir: process.env.TEST_CACHE_DIR || undefined,
	plugins: [sveltekit({
		preprocess: vitePreprocess(),
		adapter: adapter({ out: 'build' }),
		// Strict CSP: no inline scripts (SvelteKit's own boot script gets a hash/nonce), no style="" attributes.
		csp: {
			mode: 'auto',
			directives: {
				'default-src': ['self'],
				'script-src': ['self'],
				'style-src': ['self'],
				// The one exception: SvelteKit's route announcer's fixed style attribute, by its exact hash
				// (tests/unit/csp-announcer.test.ts fails if SvelteKit changes it). Never add a second hash.
				'style-src-attr': ['unsafe-hashes', 'sha256-S8qMpvofolR8Mpjy4kQvEm7m1q8clzU4dfDH0AmvZjo='],
				'img-src': ['self', 'data:', 'blob:'],
				'font-src': ['self'],
				'connect-src': ['self'],
				'form-action': ['self'],
				'frame-ancestors': ['none'],
				'base-uri': ['self'],
				'object-src': ['none']
			}
		},
		// SvelteKit's own cross-site check answers with one bare sentence. hooks.server.ts makes a stricter one
		// (any write whose Origin isn't this app's address is refused, src/lib/server/cross-site.ts) and says in plain words what to fix.
		csrf: { trustedOrigins: ['*'] },
		alias: { $lib: 'src/lib', $server: 'src/lib/server', $plugins: 'src/plugins' }
	})],
	// The time a test may take is there to end one that hangs. The longest take 10 to 20 seconds on their own, and several
	// times that with four workers on a small machine.
	test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 180_000, hookTimeout: 180_000, globalSetup: ['tests/pg-sweep.ts'], setupFiles: ['tests/after-each-file.ts'] }
});
