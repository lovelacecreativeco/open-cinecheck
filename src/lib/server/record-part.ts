// A plugin's part of a record's page (the `recordParts` hook): its forms are pressed there and answered there, by the same
// action, and the same rights, as on the plugin's own page.
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { PartOf } from '../plugin-api.ts';
import { at, sameApp } from '../addresses.ts';
import { pageContext, pageFor, runPageAction } from './plugin-page.ts';
import { isPost, readPost } from './read-post.ts';

type Ev = RequestEvent<Record<string, string>>;
/**
 * The `part` action of a record's page: `of` names the plugin and `page` which of its pages has the action.
 * @param kind The kind of record. Its id comes from the page's address.
 * @returns The action, to put with the page's own.
 * @throws error(403) from the action when this person may not open the plugin's page; error(404) when it is off or has no such part.
 */
export const partAction = (kind: PartOf['kind']) => async (event: Ev) => {
	const plugin = event.url.searchParams.get('of') ?? '', sub = event.url.searchParams.get('page') ?? '', id = Number(event.params.id);
	// The plugin's page is asked for as if it were opened there: the same rights, and an address of its own.
	const ev = { locals: event.locals, url: new URL(at(`/p/${plugin}${sub ? `/${sub}` : ''}`) ?? '/', event.url), params: { plugin, ...(sub ? { sub } : {}) } };
	const { on, page } = await pageFor(ev);
	if (!on.plugin.hooks?.recordParts) error(404, 'That plugin has nothing on this page.');
	const form = await readPost(event.request);
	if (!isPost(form)) return fail(form.status, { part: { of: plugin, ...form.data } });
	const { status, answer, to } = await runPageAction(event.locals.staff, plugin, page, { ...(await pageContext(ev, on.settings)), record: { kind, id } }, String(form.get('_action') ?? ''), form);
	if (sameApp(to)) redirect(303, at(to));
	const part = { of: plugin, ...answer };
	return status === 200 ? { part } : fail(status, { part });
};
