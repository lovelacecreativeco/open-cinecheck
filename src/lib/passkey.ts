// Passkeys in the browser: asks the server for a question, the device for its answer, and gives back what a form posts.
// The server checks all of it (src/lib/server/passkeys.ts).

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytes = (t: string) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Can this browser do passkeys on this page? */
export const canPasskey = (): boolean => window.isSecureContext && typeof window.PublicKeyCredential === 'function';

interface Question { question: string; host: string; known: string[]; person?: { id: string; name: string; label: string }; program: string }
async function ask(what: 'in' | 'add'): Promise<Question> {
	const r = await fetch('/admin/signin/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ for: what }) });
	if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? 'The server didn’t answer. Try again.');
	return r.json() as Promise<Question>;
}
const known = (q: Question) => q.known.map((id) => ({ type: 'public-key' as const, id: bytes(id) }));

/**
 * Makes a new passkey on this device, or signs in with one.
 * @param what `add` makes one, `in` signs in.
 * @returns What the form posts, as text.
 * @throws When the person said no, the time ran out or the device has none; `passkeyWords` puts it in words.
 */
export async function usePasskey(what: 'in' | 'add'): Promise<string> {
	const q = await ask(what), challenge = bytes(q.question);
	if (what === 'in') {
		const c = (await navigator.credentials.get({ publicKey: { challenge, rpId: q.host, allowCredentials: known(q), userVerification: 'required', timeout: 120_000 } })) as PublicKeyCredential;
		const r = c.response as AuthenticatorAssertionResponse;
		return JSON.stringify({ id: b64(c.rawId), client: b64(r.clientDataJSON), device: b64(r.authenticatorData), signature: b64(r.signature) });
	}
	const p = q.person!;
	const c = (await navigator.credentials.create({
		publicKey: {
			challenge, rp: { id: q.host, name: q.program }, user: { id: bytes(p.id), name: p.name, displayName: p.label },
			pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key' as const, alg })), excludeCredentials: known(q),
			authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, attestation: 'none', timeout: 120_000
		}
	})) as PublicKeyCredential;
	const r = c.response as AuthenticatorAttestationResponse, key = r.getPublicKey();
	if (!key) throw new Error('This kind of passkey can’t be used here. Try another device.');
	return JSON.stringify({ id: b64(c.rawId), client: b64(r.clientDataJSON), device: b64(r.getAuthenticatorData()), key: b64(key) });
}

/** What went wrong with a passkey, in words. */
export function passkeyWords(e: unknown, what: 'in' | 'add'): string {
	const n = (e as { name?: string }).name;
	if (n === 'NotAllowedError' || n === 'AbortError') return what === 'in' ? 'No passkey was used. Try again, or sign in another way.' : 'No passkey was made. Try again when you are ready.';
	if (n === 'InvalidStateError') return 'This device has a passkey for you already.';
	if (n === 'SecurityError') return 'Passkeys don’t work at this address. Use an authenticator app instead.';
	return (e as Error).message || 'That didn’t work. Try again.';
}
