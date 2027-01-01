// The API reference against the running app: every form action on a record's page, sent a record that isn't there, answers
// as its page in the docs says (opencinecheck.com/docs/developers/code/pages-and-forms). A page written from comments is only as true as they are; this asks the app.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DOCS, pageText } from '../../scripts/docs-dir';
import { ready } from './helpers';

/** Each documented action on an address with an id, and whether the page says it refuses with 404. */
function documented(): Array<{ address: string; action: string; says404: boolean }> {
	const out: Array<{ address: string; action: string; says404: boolean }> = [];
	for (const file of readdirSync(join(DOCS!, 'developers/code')).filter((f) => f.endsWith('.md')))
		for (const section of pageText(`developers/code/${file.slice(0, -3)}`).split(/\n## /)) {
			const address = /^`([^`]+)`/.exec(section)?.[1];
			if (!address?.includes('[id]')) continue;
			for (const part of section.split(/\n### /).slice(1)) {
				const action = /^`(?:\?\/(\w+)|POST [^`]+)`/.exec(part);
				if (action) out.push({ address, action: action[1] ?? '', says404: /^- Refuses with .*\b404\b/m.test(part) });
			}
		}
	return out;
}

test('a record that isn’t there is answered as the reference says', async ({ page, baseURL }) => {
	test.skip(!DOCS, 'The docs’ repository isn’t here (DOCS_DIR).');
	await ready(page);
	const all = documented(), wrong: string[] = [];
	expect(all.length).toBeGreaterThan(40);
	for (const { address, action, says404 } of all) {
		const answer = await page.request.post(address.replace('[id]', '999999') + (action ? `?/${action}` : ''), {
			headers: { accept: 'application/json', 'x-sveltekit-action': 'true', origin: baseURL! },
			form: { code: 'NOPE', item: '999999', id: '999999', line: '999999', assignment: '999999', picture: '999999', held: '999999' },
			maxRedirects: 0
		});
		const got = (await answer.json()) as { type: string; status?: number };
		const is404 = answer.status() === 404 || got.status === 404;
		if (is404 !== says404) wrong.push(`${address} ?/${action}: ${got.type} ${got.status ?? answer.status()}, the page says ${says404 ? 404 : 'no 404'}`);
	}
	expect(wrong).toEqual([]);
});
