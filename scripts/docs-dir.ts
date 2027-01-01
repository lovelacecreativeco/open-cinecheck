// Where the documentation is: a site of its own (opencinecheck.com/docs), written in the repository open-cinecheck-docs.
// Scripts write its reference pages there and tests hold its pages to the code, when it is on this computer: in the
// folder DOCS_DIR names, else beside this one. Without it those checks are skipped, and nothing else changes.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const at = resolve(process.env.DOCS_DIR || '../open-cinecheck-docs', 'docs');
/** The folder of the site's pages, or null when its repository isn't here. */
export const DOCS: string | null = existsSync(at) ? at : null;

/** The file of a page (`developers/api`), or null when there is none. */
export function pageFile(page: string): string | null {
	if (!DOCS) return null;
	// A file named like its folder (people/people.mdx) answers at the folder's own address.
	const last = page.split('/').pop();
	return [page, `${page}/index`, `${page}/${last}`, ...(page ? [] : ['index'])].flatMap((f) => [`${f}.md`, `${f}.mdx`]).map((f) => join(DOCS!, f)).find((f) => existsSync(f)) ?? null;
}

/** A page's text without the lines above it that only the site reads. */
export function pageText(page: string): string {
	const file = pageFile(page);
	if (!file) throw new Error(`The docs have no page ${page}.`);
	return readFileSync(file, 'utf8').replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---\n+/, '');
}

/** What stands above a page's text: its title, what search engines show under it, and where it stands in the menu. */
export const pageHead = (title: string, description: string, position?: number): string =>
	`---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\n${position === undefined ? '' : `sidebar_position: ${position}\n`}---\n\n`;
