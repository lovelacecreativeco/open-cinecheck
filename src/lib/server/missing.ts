// A file somebody at the counter opened and that isn't there (an invoice's PDF, a list): the program's own page that
// says so, with its menu and a way back. Without this the browser shows a bare page, since a file has no page around it.
import { error, type RequestEvent } from '@sveltejs/kit';

/** Where the way back goes, and what it says after "Back to". */
export interface WayBack { label: string; href: string }

/**
 * Answers for a file that isn't there. A browser gets the "not found" page of the app; anything else (a script, a
 * download tool) the words with a 404.
 * @param event The request for the file.
 * @param message What isn't there, as one sentence.
 * @param back The page to go back to.
 * @returns The page, with status 404.
 * @throws error(404) with the words, when a page wasn't asked for.
 */
export async function missingFile(event: Pick<RequestEvent, 'request' | 'fetch' | 'url'>, message: string, back?: WayBack): Promise<Response> {
	if (!/\btext\/html\b/.test(event.request.headers.get('accept') ?? '')) error(404, message);
	// As many steps deep as the file's own address: the page's files are named from where it stands.
	const depth = event.url.pathname.split('/').length - 3;
	const said = encodeURIComponent(JSON.stringify({ message, back }));
	const r = await event.fetch(`/admin/missing${'/-'.repeat(Math.max(0, depth))}`, { headers: { accept: 'text/html', 'x-missing': said } });
	return new Response(r.body, { status: 404, headers: r.headers });
}
