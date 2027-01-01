// Fetching a picture from an address somebody else chose (a search result): only from the public internet, whatever the
// address says or leads to. The name is looked up by the connection itself, and every answer must be public, so the
// address that was checked is the one connected to; each redirect is checked again from the start. Https on its usual
// port only, no cookies, no word about the page or the program, a time limit, and the size counted while it is read.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Gather } from './body.ts';

// Everything that isn't somebody's public address: this machine, a home or office network, a carrier's inside, the cloud's
// own plumbing, documentation and test ranges, multicast. Read as numbers; an IPv4 rule also covers ::ffff:….
const INSIDE = new BlockList();
for (const [net, bits] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
	['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
	['168.63.129.16', 32], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const) INSIDE.addSubnet(net, bits);
// IPv6 hands out public addresses from 2000::/3 only; inside it, these carry an IPv4 address or are for documents.
const GIVEN_OUT = new BlockList();
GIVEN_OUT.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) INSIDE.addSubnet(net, bits, 'ipv6');

/** Somebody's public address: not this machine, not its network, not an address that hides one of those. */
export function publicAddress(address: string): boolean {
	const v = isIP(address);
	if (v === 4) return !INSIDE.check(address);
	return v === 6 && GIVEN_OUT.check(address, 'ipv6') && !INSIDE.check(address, 'ipv6');
}

/** The name's addresses, only when every one of them is public. */
const publicLookup: LookupFunction = (host, opts, done) => {
	dnsLookup(host, { all: true, family: opts.family, hints: opts.hints }, (err, found) => {
		const all = (found ?? []) as LookupAddress[];
		if (err || !all.length) return done(err ?? Object.assign(new Error('not found'), { code: 'ENOTFOUND' }), '', 4);
		if (!all.every((a) => publicAddress(a.address))) return done(Object.assign(new Error('not a public address'), { code: 'EINSIDE' }), '', 4);
		if (opts.all) (done as unknown as (e: null, a: LookupAddress[]) => void)(null, all);
		else done(null, all[0].address, all[0].family);
	});
};

/** A stand-in for the pictures of other sites, for the tests only: an address on this machine (`http://127.0.0.1` and a port).
 *  Anything else in PICTURES_TEST_ORIGIN is ignored. */
export function testOrigin(): string | null {
	const v = process.env.PICTURES_TEST_ORIGIN ?? '';
	return /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(v) ? v : null;
}

/**
 * An address a picture may be fetched from, or null. A plain http address is asked for over https.
 * @param raw What was pasted or found.
 * @param base The page it was found on, for an address that isn't a whole one.
 * @returns Null for anything but https on its usual port, and for a private network's number.
 */
export function pictureUrl(raw: string, base?: URL): URL | null {
	let u: URL;
	try {
		u = new URL(raw, base);
	} catch {
		return null;
	}
	if (u.href.length > 2000 || u.username || u.password) return null;
	u.hash = '';
	if (u.origin === testOrigin()) return u;
	if (u.protocol === 'http:' && !u.port) u.protocol = 'https:';
	if (u.protocol !== 'https:' || u.port) return null;
	const host = u.hostname.replace(/^\[|\]$/g, '');
	// A number is checked here: the connection looks up names only.
	return isIP(host) && !publicAddress(host) ? null : u;
}

/** The file, or why there is none: not allowed, too large, not there, or on a site `may` said no to (and which). */
export type Fetched = { ok: true; body: Uint8Array } | { ok: false; why: 'refused' | 'large' | 'gone' } | { ok: false; why: 'site'; site: string };
const TIMEOUT_MS = 15_000;
const REDIRECTS = 3;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; CineCheck; equipment checkout)', accept: 'image/jpeg, image/png, image/webp;q=0.9', 'accept-encoding': 'identity' };

/**
 * The bytes at an address, at most `max` of them. What they are is for the caller to check.
 * @param raw The address.
 * @param max The most bytes.
 * @param may Whether a site may be asked, by its name: for the first address and for each one it leads to.
 */
export async function fetchPublic(raw: string, max: number, may?: (site: string) => boolean): Promise<Fetched> {
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	let at = pictureUrl(raw);
	for (let hop = 0; at && hop <= REDIRECTS; hop++) {
		if (may && !may(at.hostname)) return { ok: false, why: 'site', site: at.hostname };
		const r = await one(at, max, signal);
		if (!('to' in r)) return r;
		at = pictureUrl(r.to, at);
	}
	return { ok: false, why: 'refused' };
}

/**
 * One request, without following a redirect: the caller checks the next address first. Its own name lookup refuses
 * an address inside this network.
 */
function one(url: URL, max: number, signal: AbortSignal): Promise<Fetched | { to: string }> {
	const local = url.origin === testOrigin();
	return new Promise((done) => {
		const fail = (why: 'refused' | 'large' | 'gone') => done({ ok: false, why });
		const req = (local ? httpRequest : httpsRequest)(url, { headers: HEADERS, signal, agent: false, ...(local ? {} : { lookup: publicLookup }) }, (res) => {
			const stop = <T>(answer: () => T) => { answer(); req.destroy(); };
			const status = res.statusCode ?? 0, to = res.headers.location;
			if (status >= 300 && status < 400 && to) return stop(() => done({ to }));
			if (status !== 200) return stop(() => fail('gone'));
			if (Number(res.headers['content-length'] ?? 0) > max) return stop(() => fail('large'));
			const got = new Gather(max);
			res.on('data', (b: Buffer) => {
				if (!got.add(b)) stop(() => fail('large'));
			});
			res.on('end', () => done({ ok: true, body: got.bytes() }));
			res.on('error', () => fail('gone'));
			res.on('aborted', () => fail('gone'));
		});
		req.on('error', (e: NodeJS.ErrnoException) => fail(e.code === 'EINSIDE' ? 'refused' : 'gone'));
		// An answer that is none (101, another protocol) closes the connection and says nothing else.
		req.on('close', () => fail('gone'));
		req.end();
	});
}
