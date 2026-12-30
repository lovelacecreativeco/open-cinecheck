import { escapeHtml as esc } from '$lib/text';
import { requirePerm } from '$lib/server/roles';
// The plugin guide and the worked example, served by the app: the administrator on the Plugins
// page may never see the server's folder, and the Docker image carries neither file. Read at build time.
import { error } from '@sveltejs/kit';
import guide from '../../../../../../../docs/plugins.md?raw';
import example from '../../../../../../../examples/plugins/notice-board.mjs?raw';
import type { RequestHandler } from './$types';

const FILES: Record<string, { body: string; type: string; download?: boolean }> = {
	'plugins.md': { body: guide, type: 'text/plain; charset=utf-8' },
	'notice-board.mjs': { body: example, type: 'text/javascript; charset=utf-8', download: true }
};

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The guide as a readable page: a language, a title, its headings as headings with a contents list, code kept as
 *  written and the rest as plain text. No scripts; `?raw` gives the Markdown file itself. */
function guidePage(md: string): string {
	const out: string[] = [];
	const toc: string[] = [];
	let code: string[] | null = null;
	let para: string[] = [];
	const flush = () => { if (para.length) out.push(`<p>${esc(para.join('\n'))}</p>`); para = []; };
	for (const line of md.split('\n')) {
		if (line.startsWith('```')) {
			if (code) { out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); code = null; } else { flush(); code = []; }
			continue;
		}
		if (code) { code.push(line); continue; }
		const h = /^(#{1,4})\s+(.*)$/.exec(line);
		if (h) {
			flush();
			const n = Math.min(h[1].length, 4);
			const id = slug(h[2]);
			if (n === 2) toc.push(`<li><a href="#${id}">${esc(h[2])}</a></li>`);
			out.push(`<h${n} id="${id}">${esc(h[2])}</h${n}>`);
		} else if (!line.trim()) flush();
		else para.push(line);
	}
	flush();
	if (code) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
	const nav = toc.length ? `<nav aria-label="Contents"><h2>Contents</h2><ul>${toc.join('')}</ul></nav>` : '';
	const body = out.join('\n');
	const first = body.indexOf('</h1>');
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plugin guide</title><style>
:root { color-scheme: light dark; --text: light-dark(#15181d, #f5f1ea); --muted: light-dark(#5b6270, #9e9687); --line: light-dark(#dcdfe5, #45403a); --canvas: light-dark(#fff, #0b0a09); --code: light-dark(#f1f3f6, #1f1c18); --link: light-dark(#1e5bc6, #8fb3ff); }
body { margin: 0; background: var(--canvas); color: var(--text); font: 1rem/1.55 system-ui, sans-serif; }
main { max-width: 72ch; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
p { white-space: pre-wrap; overflow-wrap: anywhere; }
pre { background: var(--code); border: 1px solid var(--line); border-radius: 10px; padding: 0.75rem 1rem; overflow-x: auto; font-size: 0.875rem; }
h1 { font-size: 2rem; line-height: 1.15; } h2 { font-size: 1.375rem; margin-top: 2.5rem; } h3 { font-size: 1.125rem; margin-top: 1.75rem; }
nav ul { columns: 16rem; padding-left: 1.25rem; } a { color: var(--link); } nav a { display: inline-block; padding: 0.625rem 0; }
</style></head><body><main>${first >= 0 ? body.slice(0, first + 5) + nav + body.slice(first + 5) : nav + body}</main></body></html>`;
}

/**
 * How to write a plugin, as this version has it, and an example plugin to start from.
 * @throws error(403) without `settings.see`; error(401) when nobody is signed in; error(404) when there is no such
 * thing.
 */
export const GET: RequestHandler = ({ params, locals, url }) => {
	requirePerm(locals, 'settings.see');
	if (!locals.staff) error(401, 'Sign in first.');
	const f = Object.hasOwn(FILES, params.file) ? FILES[params.file] : undefined;
	if (!f) error(404, 'No such file.');
	if (params.file === 'plugins.md' && !url.searchParams.has('raw')) {
		return new Response(guidePage(f.body), {
			headers: {
				'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=300',
				'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
			}
		});
	}
	return new Response(f.body, {
		headers: {
			'content-type': f.type,
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, max-age=300',
			...(f.download ? { 'content-disposition': `attachment; filename="${params.file}"` } : {})
		}
	});
};
