// Outgoing calls to an address an administrator typed (a webhook, the AI helper's endpoint): the name is resolved
// before each call, and the cloud's metadata service and link-local addresses are refused whatever the name says, so a
// public name that points inside can't reach the server's own credentials. Your own
// network (10.x, 192.168.x, a container name) stays allowed: Ollama, n8n and Home Assistant live there.
import { lookup as ask } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

// Read as numbers, never as text: ::ffff:169.254.169.254 and ::ffff:a9fe:a9fe are one address. An IPv4 rule also covers
// that address written as IPv6 (::ffff:…); the other ways to carry IPv4 inside IPv6 (::…, NAT64, 6to4) are named here.
const PLUMBING = new BlockList();
PLUMBING.addSubnet('169.254.0.0', 16);
PLUMBING.addSubnet('0.0.0.0', 8);
PLUMBING.addAddress('100.100.100.200');
for (const [net, bits] of [
	['fe80::', 10], ['fd00:ec2::254', 128], ['::', 128], ['::a9fe:0', 112], ['::6464:64c8', 128], ['64:ff9b::a9fe:0', 112],
	['64:ff9b::6464:64c8', 128], ['2002:a9fe::', 32], ['2002:6464:64c8::', 48]
] as const) PLUMBING.addSubnet(net, bits, 'ipv6');

// This machine and the networks nobody outside can reach, for a call whose answer is shown to somebody.
const OWN = new BlockList();
for (const [net, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10], ['198.18.0.0', 15]] as const) OWN.addSubnet(net, bits);
for (const [net, bits] of [
	['::1', 128], ['fc00::', 7], ['fec0::', 10], ['::', 96],
	['64:ff9b::7f00:0', 104], ['64:ff9b::a00:0', 104], ['64:ff9b::ac10:0', 108], ['64:ff9b::c0a8:0', 112],
	['2002:7f00::', 24], ['2002:a00::', 24], ['2002:ac10::', 28], ['2002:c0a8::', 32]
] as const) OWN.addSubnet(net, bits, 'ipv6');
/** An address of this machine or of a private network. */
export function ownAddress(address: string): boolean {
	const ip = address.replace(/%.*$/, ''), v = isIP(ip);
	return v === 0 || OWN.check(ip, v === 6 ? 'ipv6' : 'ipv4');
}
/** Whether the server's owner lets the program call machines beside it (WEBHOOKS_ALLOW_HTTP=1). */
export const ownNetworkAllowed = () => process.env.WEBHOOKS_ALLOW_HTTP === '1';
const BESIDE = 'That address is on this server or its own network. Whoever runs the server can allow those with WEBHOOKS_ALLOW_HTTP=1.';

/** An address that belongs to the machine's own cloud plumbing, never to a receiver (nor anything that isn't an address). */
export function metadataAddress(address: string): boolean {
	const ip = address.replace(/%.*$/, '');
	const v = isIP(ip);
	return v === 0 || PLUMBING.check(ip, v === 6 ? 'ipv6' : 'ipv4');
}

/** Why this host can't be called, or null. Names are resolved; a name that doesn't resolve is left to the call.
 *  @param outside Refuse this machine and private networks too: for a call whose answer somebody reads. */
export async function insideProblem(host: string, outside = false): Promise<string | null> {
	const h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
	if (h === 'metadata.google.internal' || h === 'metadata') return 'That address belongs to the server’s own network, not a receiver.';
	let ips: string[];
	if (isIP(h)) ips = [h];
	else {
		try {
			ips = (await lookup(h, { all: true })).map((x) => x.address);
		} catch {
			return null;
		}
	}
	if (ips.some(metadataAddress)) return 'That address leads to the server’s own network, not a receiver.';
	return outside && ips.some(ownAddress) ? BESIDE : null;
}

/** This machine or your own network: where a plain http call (and a key sent over it) stays off the internet. */
export function nearHost(host: string): boolean {
	const h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
	if (h === 'localhost' || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
	const m = /^172\.(\d{1,3})\./.exec(h);
	if (m) return Number(m[1]) >= 16 && Number(m[1]) <= 31;
	return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(h) && !/^\d+$/.test(h);
}

/** WEBHOOKS_ALLOW_HTTP=1 lets plain http reach addresses on the server's own network. */
const httpAllowed = ownNetworkAllowed;

/** A private IPv4 address, or a name with no dots (a container or a machine on the same network). */
export function privateHost(host: string): boolean {
	if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
	const m = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
	if (m) return Number(m[1]) >= 16 && Number(m[1]) <= 31;
	return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(host) && !/^\d+$/.test(host);
}

/** An address people can post to: http(s), no user name or password in it. */
export function urlProblem(v: string): string | null {
	let u: URL;
	try {
		u = new URL(v);
	} catch {
		return 'That isn’t a web address. It starts with https://.';
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'Only https addresses can be posted to.';
	// One spelling per host: no brackets, no trailing dot, an IPv4 address written as IPv6 read as IPv4.
	const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1')
		.replace(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/, (_, a: string, b: string) => [parseInt(a, 16) >> 8, parseInt(a, 16) & 255, parseInt(b, 16) >> 8, parseInt(b, 16) & 255].join('.'));
	// The cloud's metadata address hands out the server's own credentials (AWS's IPv6 one is in fc00::/7, the
	// private IPv6 range, with link-local fe80::). Refused first, whatever the switch below says.
	if (/^169\.254\./.test(host)
		|| host === 'metadata.google.internal'
		|| /^fe80:/i.test(host)
		|| /^f[cd][0-9a-f]{0,2}:/i.test(host)) return 'That address belongs to the server’s own network, not a receiver.';
	const local = host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
	// Plain http is readable on the wire: only to this machine (a receiver beside the server, or a test), or, when the
	// server's owner sets WEBHOOKS_ALLOW_HTTP=1, to an address on their own network (n8n or Home Assistant beside it).
	if (u.protocol === 'http:' && !local && !(httpAllowed() && privateHost(host)))
		return httpAllowed()
			? 'Plain http works only for this machine and your own network (10.x, 172.16–31.x, 192.168.x, or a name with no dots such as n8n). Use an https address for anything else.'
			: 'Use an https address: a plain http post can be read on the way. (http works only for localhost, unless the server is started with WEBHOOKS_ALLOW_HTTP=1, which allows it on your own network.)';
	if (u.username || u.password) return 'Leave the user name and password out of the address; the signature proves it came from here.';
	if (v.length > 500) return 'That address is too long.';
	return null;
}

/** What another system answered; or why it didn't, and whether it may have got the request all the same. */
export type Called = { ok: true; status: number; type: string; body: string } | { ok: false; message: string; sent: 'no' | 'maybe' };
/** Resolves a name for the connection itself, so a name that changes between a check and the call can't lead inside. Give it
 *  to anything that connects to an address somebody typed. */
export const guarded: LookupFunction = (host, options, done) => found(host, options, done, metadataAddress);
/** The same, and this machine and private networks are refused too. */
const outsideOnly: LookupFunction = (host, options, done) => found(host, options, done, (a) => metadataAddress(a) || ownAddress(a));
function found(host: string, options: Parameters<LookupFunction>[1], done: Parameters<LookupFunction>[2], wrong: (address: string) => boolean): void {
	ask(host, { ...options, all: true }, (e, found) => {
		if (e) return done(e, '', 0);
		const bad = found.some((x) => wrong(x.address));
		if (bad || !found.length) return done(Object.assign(new Error('inside'), { code: 'EINSIDE' }), '', 0);
		if (options.all) (done as unknown as (e: null, all: typeof found) => void)(null, found);
		else done(null, found[0].address, found[0].family);
	});
}
/**
 * One call to another system, with no redirect followed.
 * @param url Checked with `urlProblem` first.
 * @param o.max The most bytes to read of the answer.
 * @param o.outside Only addresses on the internet: not this machine, nor a private network.
 * @returns `sent: 'no'` only when it is sure that nothing arrived there: then it can be tried again.
 */
export async function callOut(url: string, o: { method: string; headers: Record<string, string>; body?: string; ms?: number; max?: number; outside?: boolean }): Promise<Called> {
	const u = new URL(url), inside = await insideProblem(u.hostname, o.outside), max = o.max ?? 1_000_000;
	if (inside) return { ok: false, message: inside, sent: 'no' };
	return new Promise((done) => {
		let there = false;
		const fail = (message: string) => done({ ok: false, message, sent: there ? 'maybe' : 'no' }), secure = u.protocol === 'https:';
		const req = (secure ? httpsRequest : httpRequest)(u, {
			method: o.method,
			headers: { ...o.headers, 'accept-encoding': 'identity', ...(o.body === undefined ? {} : { 'content-length': String(Buffer.byteLength(o.body)) }) },
			signal: AbortSignal.timeout(o.ms ?? 15_000), agent: false, lookup: o.outside ? outsideOnly : guarded
		}, (res) => {
			const got: Buffer[] = [];
			let n = 0;
			res.on('data', (b: Buffer) => {
				n += b.length;
				if (n > max) { fail(`It answered with more than ${max < 1_000_000 ? `${Math.round(max / 1000)} KB` : `${Math.round(max / 1_000_000)} MB`}.`); req.destroy(); } else got.push(b);
			});
			res.on('end', () => done({ ok: true, status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), body: Buffer.concat(got).toString('utf8') }));
			res.on('error', () => fail('The connection broke off before the whole answer came.'));
		});
		req.on('socket', (s) => s.once(secure ? 'secureConnect' : 'connect', () => { there = true; }));
		req.on(
			'error',
			(e: NodeJS.ErrnoException) =>
				fail(e.code === 'EINSIDE'
					? 'That address leads to the server’s own network, not a receiver.'
					: e.name === 'TimeoutError' || e.name === 'AbortError'
						? 'It didn’t answer in time.'
						: e.code === 'ENOTFOUND' ? 'There is no such address.' : e.code === 'ECONNREFUSED' ? 'Nothing answers at that address.' : 'The connection failed.')
		);
		req.on('close', () => fail('The connection broke off.'));
		req.end(o.body);
	});
}
