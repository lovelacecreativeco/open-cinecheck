import { error, redirect } from '@sveltejs/kit';
import { joined } from '$lib/server/demo/copies';
import { giveCopy } from '$lib/server/demo/door';
import { demoOn } from '$lib/server/place';

// A visitor's demo on a second device: the picture on /demo leads here. Opening the page does nothing yet, so that a
// preview of the link in a chat isn't a visitor.

/** Whether the code still opens a demo. @throws error(404) on a server that isn't a demo. */
export const load = async ({ params, setHeaders }) => {
	if (!demoOn()) error(404, 'Not found');
	setHeaders({ 'cache-control': 'no-store' });
	return { works: !!joined(params.code) };
};

/** The form of this page. opencinecheck.com/docs/developers/code/pages-and-forms has its answer. */
export const actions = {
	/** This device is in the same demo from here on. It isn't signed in to it: the page it goes to offers that. */
	default: async (event) => {
		const copy = demoOn() ? joined(event.params.code) : null;
		if (!copy) redirect(303, '/demo?ended=1');
		giveCopy(event, copy);
		redirect(303, '/demo');
	}
};
