import { error, fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { sameApp } from '$lib/addresses';
import { deviceName } from '$lib/device-name';
import { DEMO_TRY } from '$lib/plugin-sets';
import { mayOpen } from '$lib/permissions';
import { SESSION_COOKIE, createSession, staffForSession } from '$lib/server/auth';
import { holderFor } from '$lib/server/roles';
import { all, get } from '$lib/server/db';
import { demoSettings, endCopy, inCopy, joinCode, newCopy, type Copy } from '$lib/server/demo/copies';
import { HID_NOTE, copyFor, giveCopy } from '$lib/server/demo/door';
import { DEMO_KINDS, type DemoKind } from '$lib/server/demo/sample';
import { qrPath } from '$lib/server/qr';
import { allowFrom } from '$lib/server/rate';
import type { RequestEvent } from './$types';

// Where a visitor to a demo server chooses what to try (opencinecheck.com/docs/hosting/demo). On any other server there is no such page.
// It stands outside the visitor's copy, so it opens whatever they did in it, and goes into the copy only through `inCopy`.

/** This server's demo settings. @throws error(404) where there is no demo. */
const settings = () => {
	const set = demoSettings();
	if (!set || typeof set === 'string') error(404, 'Not found');
	return set;
};

/** Signs this browser in to its own copy as one of its people. */
async function signInAs(event: RequestEvent, copy: Copy, id?: number): Promise<boolean> {
	return inCopy(copy, async () => {
		const who = await get<{ id: number }>(sql`SELECT id FROM staff WHERE removed_at IS NULL AND ${id === undefined ? sql`role = 'admin'` : sql`id = ${id}`} ORDER BY id LIMIT 1`);
		if (!who) return false;
		const { token, expires } = await createSession(who.id, undefined, deviceName(event.request.headers.get('user-agent')), true);
		event.cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: event.url.protocol === 'https:', expires });
		return true;
	});
}

/** Who this browser is signed in as in its copy, and what of the list to try that person may open. */
async function signedIn(event: Pick<RequestEvent, 'cookies'>, copy: Copy) {
	const who = await staffForSession(event.cookies.get(SESSION_COOKIE)), list = DEMO_TRY[copy.kind];
	if (!who) return { me: null, look: list };
	const may = await holderFor({ role: who.role, role_id: who.role_name ? who.role_id : null, role_perms: who.role_perms });
	return { me: who.id, look: list.filter((x) => mayOpen(may, x.href)) };
}

/**
 * The two kinds to choose from, and for a visitor who chose: the people they can sign in as and a picture that opens
 * their copy on a phone.
 * @throws error(404) on a server that isn't a demo.
 */
export const load = async (event) => {
	const set = settings(), copy = copyFor(event), next = event.url.searchParams.get('next');
	event.setHeaders({ 'cache-control': 'no-store' });
	const mine = copy && await inCopy(copy, async () => ({
		kind: copy.kind, mails: copy.mails.length, ...(await signedIn(event, copy)),
		people: await all<{ id: number; name: string; role: string }>(sql`SELECT s.id, s.name, CASE WHEN s.role = 'admin' THEN 'Administrator' ELSE COALESCE(r.name, 'Staff') END AS role
			FROM staff s LEFT JOIN roles r ON r.id = s.role_id WHERE s.removed_at IS NULL ORDER BY s.id LIMIT 30`)
	}));
	return {
		minutes: set.minutes, note: set.note ?? null, mine, ended: event.url.searchParams.has('ended') && !copy, next: sameApp(next) ? next : null,
		phone: copy ? qrPath(`${event.url.origin}/demo/join/${joinCode(copy)}`) : null
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** A copy of the kind chosen, in place of the one this visitor had, signed in as its administrator. */
	start: async (event) => {
		const set = settings(), f = await event.request.formData(), kind = String(f.get('kind')), next = f.get('next');
		if (!DEMO_KINDS.includes(kind as DemoKind)) return fail(400, { message: 'Choose a rental house or a school.' });
		if (!allowFrom('demo-new', event.getClientAddress(), 30, 10 * 60_000)) return fail(429, { message: 'That is a lot of new demos from your network. Wait ten minutes, then try again.' });
		const had = copyFor(event);
		if (had) await endCopy(had.id);
		const r = await newCopy(kind as DemoKind, event.getClientAddress(), set);
		if (!r.ok) return fail(503, { message: r.message });
		giveCopy(event, r.copy);
		await signInAs(event, r.copy);
		redirect(303, sameApp(next) && !next.startsWith('/demo') ? next : '/admin');
	},
	/** Signed in as somebody else of the sample, to see what their role sees. */
	as: async (event) => {
		settings();
		const copy = copyFor(event), id = Number((await event.request.formData()).get('id'));
		if (!copy) redirect(303, '/demo?ended=1');
		if (!Number.isSafeInteger(id) || !(await signInAs(event, copy, id))) return fail(400, { message: 'That person isn’t in your demo any more.' });
		redirect(303, '/admin');
	},
	/** Takes the owner's note off the bar, for this visitor. The first page still says it. */
	hide: async (event) => {
		settings();
		const next = (await event.request.formData()).get('next');
		event.cookies.set(HID_NOTE, 'off', { path: '/', httpOnly: true, sameSite: 'lax', secure: event.url.protocol === 'https:' });
		redirect(303, sameApp(next) ? next : '/admin');
	},
	/** The visitor is done: their copy goes now, not in an hour. */
	end: async (event) => {
		settings();
		const copy = copyFor(event);
		if (copy) await endCopy(copy.id);
		event.cookies.delete('cc_demo', { path: '/' });
		event.cookies.delete(SESSION_COOKIE, { path: '/' });
		event.cookies.delete(HID_NOTE, { path: '/' });
		redirect(303, '/demo');
	}
};
