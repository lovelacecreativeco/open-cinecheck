// The linter: `npm run lint`. It looks for mistakes the type check can't see: a promise nobody waits for, a value set
// and never read, a list on a page without a key. How code is laid out is not its business, so it never argues about it.
import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import { defineConfig } from 'eslint/config';
import ts from 'typescript-eslint';

export default defineConfig(
	{ ignores: ['build/', '.svelte-kit/', '.100x/', 'node_modules/', 'test-data/', 'test-results/', 'playwright-report/', 'static/', 'docs/'] },
	js.configs.recommended,
	ts.configs.recommended,
	svelte.configs.recommended,
	{
		languageOptions: { globals: { ...globals.node, ...globals.browser } },
		linterOptions: { reportUnusedDisableDirectives: 'error' },
		rules: {
			// Text people paste is cleaned of control characters in many places, which is what those patterns are for.
			'no-control-regex': 'off',
			// The odd spaces in a printed page's snapshot are what the page prints.
			'no-irregular-whitespace': ['error', { skipTemplates: true }],
			// A name that starts with _ is left out on purpose: `const { id: _id, ...rest } = row`.
			'@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
			// Every address starts at the root of its own domain: the program is never served from a folder of another site.
			'svelte/no-navigation-without-resolve': 'off',
			// {' '} keeps a space that Svelte would drop at the edge of a block.
			'svelte/no-useless-mustaches': 'off',
			// The lists it finds are made and read inside one function, and no page ever watches them.
			'svelte/prefer-svelte-reactivity': 'off'
		}
	},
	{ files: ['**/*.svelte', '**/*.svelte.ts'], languageOptions: { parserOptions: { parser: ts.parser } } },
	{
		// With the types at hand: a promise that is dropped would hide its error.
		files: ['src/**/*.ts', 'src/**/*.svelte'],
		languageOptions: { parserOptions: { projectService: true, extraFileExtensions: ['.svelte'] } },
		rules: {
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
			'@typescript-eslint/await-thenable': 'error'
		}
	},
	{
		// A test reads what a page or the API answered field by field, and fails when a field isn't there.
		files: ['tests/**/*.ts', 'verify/**/*.ts'],
		rules: { '@typescript-eslint/no-explicit-any': 'off' }
	}
);
