import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
export default {
	preprocess: vitePreprocess(),
	kit: {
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
		alias: { $server: 'src/lib/server', $plugins: 'src/plugins' }
	}
};
