// Words only a screen reader reads stand apart from the words beside them. Svelte drops a space at the start or end of
// an element, so "Add<span> a deal</span>" is read as "Adda deal": the space goes outside it, as {' '}.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('no hidden words lose the space that parts them from the next word', () => {
	const files = readdirSync('src', { recursive: true }).map(String).filter((f) => f.endsWith('.svelte'));
	const stuck = files.flatMap((f) =>
		[...readFileSync(`src/${f}`, 'utf8').matchAll(/<span class="(?:sr-only|visually-hidden)">(?: \S[^<\n]*|[^<\n]*\S )<\/span>/g)].map((m) => `${f}: ${m[0]}`)
	);
	expect(files.length).toBeGreaterThan(100);
	expect(stuck).toEqual([]);
});
