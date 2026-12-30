// Sign-in tries: a lock per network address that no cookie can dodge, and wrong passwords for one email answered one
// after another, not side by side.
import { describe, expect, it } from 'vitest';
import { clearTries, hashPassword, networkKey, networkWaitMs, noteFailure, slowdownMs, tooManyTries, verifyPassword } from '$lib/server/auth';

describe('sign-in tries', () => {
	it('after 30 wrong passwords from one network, whatever browser key each came with, its tries wait in line 3 s apart', () => {
		const net = networkKey('203.0.113.9');
		const now = 2_000_000;
		for (let i = 0; i < 29; i++) {
			noteFailure(`fresh-cookie-${i}|a@example.org`);
			noteFailure(net);
		}
		expect(networkWaitMs(net, now)).toBe(0);
		noteFailure(net);
		// Never locked outright, so the right password still gets in; guessing slows to 20 a minute.
		expect([0, 1, 2].map(() => networkWaitMs(net, now))).toEqual([3000, 6000, 9000]);
		expect(networkWaitMs(net, now)).toBeNull();
		expect(networkWaitMs(net, now + 9000)).toBe(3000);
		expect(networkWaitMs(networkKey('203.0.113.10'), now)).toBe(0);
	});

	it('counts an IPv6 network by its /64, and an IPv4 address written as IPv6 as itself', () => {
		expect(networkKey('2001:db8:1:2:aaaa::1')).toBe(networkKey('2001:0db8:0001:0002:ffff:1:2:3'));
		expect(networkKey('2001:db8:1:2::5')).not.toBe(networkKey('2001:db8:1:3::5'));
		expect(networkKey('::ffff:203.0.113.9')).toBe(networkKey('203.0.113.9'));
		expect(networkKey('::1')).toBe('net|0:0:0:0::/64');
	});

	it('checks a password off the main thread with the same answer', async () => {
		const h = await hashPassword('correct horse battery');
		expect(await verifyPassword('correct horse battery', h)).toBe(true);
		expect(await verifyPassword('wrong', h)).toBe(false);
	});

	it('still locks one browser after 10', () => {
		const key = 'browser-key-0123456789|b@example.org';
		for (let i = 0; i < 9; i++) noteFailure(key);
		expect(tooManyTries(key)).toBe(false);
		noteFailure(key);
		expect(tooManyTries(key)).toBe(true);
	});

	it('queues tries for an email so parallel guesses wait in line, and refuses a queue over 10 s', () => {
		const email = 'c@example.org';
		const now = 1_000_000;
		expect(slowdownMs(email, now)).toBe(0);
		for (let i = 0; i < 13; i++) noteFailure(`email|${email}`); // 13 wrong: 3 s a try
		const waits = [0, 1, 2].map(() => slowdownMs(email, now));
		expect(waits).toEqual([3000, 6000, 9000]);
		expect(slowdownMs(email, now)).toBeNull();
		// Later, the line has moved on.
		expect(slowdownMs(email, now + 9000)).toBe(3000);
		clearTries(email);
		expect(slowdownMs(email, now)).toBe(0);
	});
});

describe('a browser known to the account', () => {
	it('carries a mark for each email it signed in to, at most five, and only that email’s mark counts', async () => {
		const { knownBrowser, knownMark, withKnown } = await import('$lib/server/auth');
		let c = withKnown(undefined, 'Owner@Example.org');
		expect(knownBrowser(c, 'owner@example.org')).toBe(true);
		expect(knownBrowser(c, 'someone@example.org')).toBe(false);
		expect(knownBrowser('forged.cookie', 'owner@example.org')).toBe(false);
		for (const e of ['a@x.org', 'b@x.org', 'c@x.org', 'd@x.org', 'e@x.org']) c = withKnown(c, e);
		expect(c.split('.')).toHaveLength(5);
		expect(knownBrowser(c, 'owner@example.org')).toBe(false); // the oldest falls off
		expect(c.split('.')[0]).toBe(knownMark('e@x.org'));
	});
	it('a full line for the email refuses strangers, while the owner’s known browser is not made to wait', async () => {
		const { knownBrowser, withKnown } = await import('$lib/server/auth');
		const email = 'held@example.org';
		for (let i = 0; i < 14; i++) noteFailure(`email|${email}`);
		const now = Date.now();
		let refused = false;
		for (let i = 0; i < 6; i++) if (slowdownMs(email, now) === null) refused = true;
		expect(refused).toBe(true);
		// The sign-in page asks knownBrowser before slowdownMs: the owner's browser skips the line.
		expect(knownBrowser(withKnown(undefined, email), email)).toBe(true);
		clearTries(email);
	});
});
