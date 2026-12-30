import { error, redirect } from '@sveltejs/kit';
import { copyFor } from '$lib/server/demo/door';
import { demoOn } from '$lib/server/place';

/**
 * What this visitor's demo would have emailed, newest first. Links to this server are links; others are only words.
 * @throws error(404) on a server that isn't a demo; redirect(303) to /demo for a visitor without a copy.
 */
export const load = async (event) => {
	if (!demoOn()) error(404, 'Not found');
	const copy = copyFor(event);
	if (!copy) redirect(303, '/demo?ended=1');
	event.setHeaders({ 'cache-control': 'no-store' });
	const own = event.url.origin;
	return {
		kind: copy.kind,
		mails: copy.mails.map((m) => ({
			at: m.at, to: m.to, subject: m.subject, files: m.files,
			parts: m.text.split(/(https?:\/\/[^\s<>"]+)/).filter(Boolean).map((t) => {
				const at = t.startsWith(`${own}/`) ? t.slice(own.length) : null;
				return { text: t, href: at };
			})
		}))
	};
};
