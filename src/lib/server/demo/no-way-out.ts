// Nothing leaves a demo server. Every way out a program has (web requests, mail servers, webhooks, payments) ends in opening
// a connection, so that is where it is refused: whatever a visitor sets up, and whatever part of the app or plugin tries.
// Looking a name up is refused too, since that alone tells another computer something.
import dns from 'node:dns';
import dgram from 'node:dgram';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';

/** What a refused connection says. */
export const NO_WAY_OUT = 'This is a demo: nothing leaves this server.';
const refusal = () => Object.assign(new Error(NO_WAY_OUT), { code: 'EDEMO' });

let shut = false;
/** Shuts every way out, for as long as this server runs. Being visited still works: that is a connection coming in. */
export function shutWaysOut(): void {
	if (shut) return;
	shut = true;
	net.Socket.prototype.connect = function (this: net.Socket) {
		process.nextTick(() => this.destroy(refusal()));
		return this;
	} as typeof net.Socket.prototype.connect;
	dgram.Socket.prototype.send = function () { throw refusal(); } as typeof dgram.Socket.prototype.send;
	const say = (...args: unknown[]) => {
		const done = args.at(-1);
		if (typeof done === 'function') process.nextTick(() => (done as (e: Error) => void)(refusal()));
	};
	const names = Object.keys(dns).filter((k) => /^(lookup|resolve|reverse)/.test(k));
	// The server looks its own address up to listen on it: a plain address or this computer asks nobody.
	const own = dns.lookup as (...a: unknown[]) => void;
	const lookup = (...args: unknown[]) => (args[0] === 'localhost' || (typeof args[0] === 'string' && net.isIP(args[0])) ? own(...args) : say(...args));
	for (const k of names) (dns as unknown as Record<string, unknown>)[k] = k === 'lookup' ? lookup : say;
	for (const k of Object.keys(dns.promises).filter((k) => /^(lookup|resolve|reverse)/.test(k))) (dns.promises as unknown as Record<string, unknown>)[k] = async () => { throw refusal(); };
	for (const r of [dns.Resolver, dns.promises.Resolver]) for (const k of Object.getOwnPropertyNames(r.prototype).filter((k) => /^(resolve|reverse)/.test(k)))
		(r.prototype as unknown as Record<string, unknown>)[k] = r === dns.Resolver ? say : async () => { throw refusal(); };
	syncBuiltinESMExports();
}
