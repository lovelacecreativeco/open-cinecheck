// The Pictures section's form actions, shared by a model's and a kit model's page: add, look on the web, keep one found,
// make main, remove. Looking is a form post, so its results come once, for the person who asked: going on to do something
// else on the page never searches (and pays) again. Each needs the catalog permission, like the page's other edits. Answers carry `which: 'pictures'`, so the section
// shows them in place.
import { fail, type RequestEvent } from '@sveltejs/kit';
import { requirePerm } from './roles.ts';
import { addPicture, cameFrom, hasTarget, makeMain, NOT_AN_ADDRESS, removePicture, type Target } from './pictures.ts';
import { addWebPicture, searchWeb } from './web-pictures.ts';

type Ev = RequestEvent<Record<string, string>>;
const which = 'pictures' as const;

const idOf = (f: FormData) => {
	const v = String(f.get('id') ?? '');
	return /^\d{1,9}$/.test(v) ? Number(v) : 0;
};

/**
 * The form actions of the Pictures section, for a model's page or a kit model's.
 * @param kind Which of the two. The id comes from the page's address.
 * @returns The actions, to spread into the page's own.
 * @throws error(403) from each action, for somebody who may not change the catalog.
 */
export function pictureActions(kind: Target['kind']) {
	const target = (e: Ev): Target => ({ kind, id: Number(e.params.id) });
	return {
		pictureAdd: async (e: Ev) => {
			requirePerm(e.locals, 'catalog');
			const t = target(e);
			if (!(await hasTarget(t))) return fail(404, { which, problem: 'That isn’t here any more.' });
			const f = await e.request.formData();
			const file = f.get('photo');
			const b = file && typeof file === 'object' && 'arrayBuffer' in file ? new Uint8Array(await (file as File).arrayBuffer()) : new Uint8Array();
			const alt = String(f.get('alt') ?? '').trim().slice(0, 250);
			const typed = String(f.get('from') ?? '').slice(0, 2100), values = { alt, from: typed };
			const from = cameFrom(typed);
			if (!from) return fail(400, { which, errors: { from: NOT_AN_ADDRESS }, values });
			const r = await addPicture(t, b, alt, e.locals.staff!.id, undefined, new Date(), from);
			if (!r.ok) return fail(400, { which, errors: { [r.field]: r.error }, values });
			return { which, done: 'Picture added.' };
		},
		pictureFind: async (e: Ev) => {
			requirePerm(e.locals, 'catalog');
			const found = await searchWeb(String((await e.request.formData()).get('find') ?? ''));
			return found.ok ? { which, found } : fail(400, { which, problem: found.message, find: found.words });
		},
		pictureFromWeb: async (e: Ev) => {
			requirePerm(e.locals, 'catalog');
			const t = target(e);
			if (!(await hasTarget(t))) return fail(404, { which, problem: 'That isn’t here any more.' });
			const f = await e.request.formData();
			const r = await addWebPicture(t, String(f.get('web') ?? ''), String(f.get('alt') ?? '').slice(0, 250), e.locals.staff!.id);
			if (!r.ok) return fail(400, { which, problem: r.error, page: r.page });
			return { which, done: 'Picture added, with a link to where it came from.' };
		},
		pictureMain: async (e: Ev) => {
			requirePerm(e.locals, 'catalog');
			const ok = await makeMain(target(e), idOf(await e.request.formData()));
			return ok ? { which, done: 'That is the main picture now.' } : fail(404, { which, problem: 'That picture isn’t here any more.' });
		},
		pictureRemove: async (e: Ev) => {
			requirePerm(e.locals, 'catalog');
			const ok = await removePicture(target(e), idOf(await e.request.formData()), e.locals.staff!.id);
			return ok ? { which, done: 'Picture removed.' } : fail(404, { which, problem: 'That picture isn’t here any more.' });
		}
	};
}

