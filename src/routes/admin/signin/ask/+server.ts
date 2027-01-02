// A question for a passkey to answer (src/lib/server/passkeys.ts). The page's script asks for it when the button is pressed.
import { error } from '@sveltejs/kit';
import { SESSION_COOKIE, whoWaits } from '$lib/server/auth';
import { askPasskey, passkeysWork } from '$lib/server/passkeys';
import { allowFrom } from '$lib/server/rate';
import { credentialsOf } from '$lib/server/second-step';
import { readSettings } from '$lib/server/settings';

/**
 * `{"for": "in"}` for signing in, `{"for": "add"}` for a new passkey. Whoever is asked for a second step gets the ids of
 * their own passkeys with it; nobody else's are ever said.
 * @throws error(403) for a new passkey without being signed in; error(409) at an address passkeys don't work at;
 *   error(429) past 60 a minute from one network.
 */
export const POST = async ({ request, cookies, locals, url, getClientAddress }) => {
	if (!allowFrom('passkey-ask', getClientAddress(), 60, 60_000)) error(429, 'Too many tries. Wait a minute and try again.');
	if (!passkeysWork(url)) error(409, 'Passkeys don’t work at this address. Use an authenticator app instead.');
	const add = ((await request.json().catch(() => null)) as { for?: unknown } | null)?.for === 'add';
	const waits = locals.staff ? null : await whoWaits(cookies.get(SESSION_COOKIE));
	const who = locals.staff ?? waits;
	if (add && (!who || locals.kiosk || (waits && waits.waits !== 'enroll'))) error(403, 'Sign in first.');
	return Response.json({
		question: askPasskey(add ? `add:${who!.id}` : 'in'), host: url.hostname, program: (await readSettings()).name, known: who ? await credentialsOf(who.id) : [],
		...(add ? { person: { id: Buffer.from(`staff-${who!.id}`).toString('base64url'), name: who!.email, label: who!.name } } : {})
	}, { headers: { 'cache-control': 'no-store' } });
};
