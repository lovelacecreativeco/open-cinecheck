import { error } from '@sveltejs/kit';
import { sameApp } from '$lib/addresses';

/**
 * The page for a file that isn't there: the server asks for it itself (src/lib/server/missing.ts) and says in a header
 * what is missing. Opened by its address it is any page that isn't there.
 * @throws error(404) always.
 */
export const load = ({ request }) => {
	let said: { message?: unknown; back?: { label?: unknown; href?: unknown } } = {};
	try {
		said = JSON.parse(decodeURIComponent(request.headers.get('x-missing') ?? '')) ?? {};
	} catch {
		/* opened by its address */
	}
	const b = said.back;
	error(404, {
		message: typeof said.message === 'string' ? said.message.slice(0, 200) : 'There is no such page.',
		...(b && typeof b.label === 'string' && sameApp(b.href) ? { back: { label: b.label.slice(0, 80), href: b.href } } : {})
	});
};
