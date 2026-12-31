// Attacks tried on a running copy in the December 2026 audit, each kept here so it stays refused.
import { performance } from 'node:perf_hooks';
import { scryptSync } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import addressparser from 'nodemailer/lib/addressparser';
import { describe, expect, it } from 'vitest';
import { forgiveTry, hashPassword, networkKey, networkWaitMs, noteFailure, oldHash, PASSWORD_MAX, passwordProblem, slowdownMs, verifyPassword } from '$lib/server/auth';
import { allowFrom, countsTheProxy, noteProxy } from '$lib/server/rate';
import { SAMPLES } from '$lib/server/sample-pictures';
import { plainPicture, sniffImage } from '$lib/images';
import { networkKey as visitorKey } from '$lib/server/public-context';
import { sameApp } from '$lib/addresses';
import { fromElsewhere } from '$lib/server/cross-site';
import { unlockTries, unlockWaitMs } from '$lib/server/kiosk';
import { isEmailAddress } from '$lib/email-address';
import { insideProblem, metadataAddress } from '../../src/plugins/net';

/** A hash as CineCheck made them before 0.26. */
const before = (pw: string) => {
	const salt = Buffer.from('0123456789abcdef');
	return `scrypt$16384$${salt.toString('base64')}$${scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64')}`;
};
const took = async (f: () => Promise<unknown>) => {
	const ms: number[] = [];
	for (let i = 0; i < 5; i++) {
		const t = performance.now();
		await f();
		ms.push(performance.now() - t);
	}
	return ms.sort((a, b) => a - b)[2];
};

describe('passwords', () => {
	it('cost what OWASP asks of scrypt; one kept from before still opens and is marked to be made again', async () => {
		const now = await hashPassword('correct horse battery');
		expect(now).toMatch(/^scrypt\$16384:8:5\$/);
		expect(oldHash(now)).toBe(false);
		const old = before('correct horse battery');
		expect(oldHash(old)).toBe(true);
		for (const h of [now, old]) {
			expect(await verifyPassword('correct horse battery', h)).toBe(true);
			expect(await verifyPassword('correct horse batterz', h)).toBe(false);
		}
		for (const h of ['', 'x', 'scrypt$$$', 'scrypt$16384:8:5$$', 'scrypt$99999999$YQ==$YQ==']) expect(await verifyPassword('', h)).toBe(false);
	});
	it('no account, an old hash and a current one take the same time to refuse', async () => {
		const now = await hashPassword('correct horse battery'), old = before('correct horse battery');
		const known = await took(() => verifyPassword('wrong', now));
		for (const h of [null, old]) {
			const other = await took(() => verifyPassword('wrong', h));
			expect(other / known).toBeGreaterThan(0.5);
			expect(other / known).toBeLessThan(2);
		}
	});
	it('a whole upload is never hashed as one, and can’t be chosen as one', async () => {
		const long = 'a'.repeat(PASSWORD_MAX + 1);
		expect(passwordProblem(long)).toMatch(/under 1000/);
		expect(passwordProblem('short')).toMatch(/at least 10/);
		expect(passwordProblem('long enough')).toBeNull();
		expect(await verifyPassword(long, before(long))).toBe(false);
	});
});

describe('guesses sent side by side', () => {
	it('at sign-in count each other before any is answered', () => {
		const email = 'side-by-side@example.org', net = networkKey('198.51.100.7'), now = 5_000_000;
		// As the sign-in does: read the waits, count the try, and only then check the password.
		const waits = Array.from({ length: 60 }, () => {
			const w = [slowdownMs(email, now), networkWaitMs(net, now)];
			noteFailure(`email|${email}`);
			noteFailure(net);
			return w.includes(null) ? null : Math.max(...(w as number[]));
		});
		expect(waits.filter((w) => w === 0).length).toBeLessThanOrEqual(4);
		expect(waits.filter((w) => w === null).length).toBeGreaterThan(30);
		// The right password takes its own count back.
		const one = networkKey('198.51.100.8');
		noteFailure(one);
		forgiveTry(one);
		for (let i = 0; i < 29; i++) noteFailure(one);
		expect(networkWaitMs(one, now)).toBe(0);
	});
	it('at a locked kiosk wait in line, and a line over 10 s is refused', () => {
		const waits = Array.from({ length: 60 }, () => unlockWaitMs('screen-a', 7_000_000));
		expect(waits.slice(0, 5)).toEqual([0, 0, 0, 500, 1500]);
		expect(waits.filter((w) => w !== null).length).toBeLessThan(10);
		expect(unlockWaitMs('screen-b', 7_000_000)).toBe(0);
		// Someone who waits still gets in: never locked for good.
		expect(unlockWaitMs('screen-a', 7_000_000 + 20_000)).toBe(10_000);
		unlockTries.delete('screen-a');
		expect(unlockWaitMs('screen-a', 7_000_000 + 40_000)).toBe(0);
	});
});

describe('limits by visitor', () => {
	it('an IPv6 visitor’s addresses count as one, on public pages and in what plugins are given', () => {
		const got = Array.from({ length: 8 }, (_, i) => allowFrom('test', `2001:db8:5:6::${(i + 1).toString(16)}`, 5, 60_000));
		expect(got).toEqual([true, true, true, true, true, false, false, false]);
		expect(allowFrom('test', '2001:db8:5:7::1', 5, 60_000)).toBe(true);
		expect(visitorKey('2001:db8:5:6::1')).toBe(visitorKey('2001:db8:5:6:ffff::9'));
		expect(visitorKey('2001:db8:5:6::1')).not.toBe(visitorKey('2001:db8:5:7::1'));
	});
});

describe('email addresses', () => {
	it('takes real ones and nothing a mail program would read as a list, a name or a comment', () => {
		for (const v of ['ada@example.org', 'ada.park+gear@mail.example.co.uk', "o'neil_9@ex-ample.org", 'zoë@bücher.example', '1@2.io']) expect(isEmailAddress(v), v).toBe(true);
		for (const v of ['1,ada@example.org', 'x;ada@example.org', '(hi)ada@example.org', 'x<ada@example.org', '"a"ada@example.org', 'x:ada@example.org', 'ada@example.org,b.co', 'ada@example.org;b.co', 'ada@example.org\r\nBcc: b@b.co', 'ada@[10.0.0.1]', 'ada@-example.org', 'ada@example', 'ada@@example.org', 'a b@example.org', '@example.org', 'ada@', '', `${'a'.repeat(250)}@b.co`, null, 7])
			expect(isEmailAddress(v), String(v)).toBe(false);
	});
	it('the mail library reads each one taken as that one address', () => {
		for (const v of ['ada@example.org', 'ada.park+gear@mail.example.co.uk', "o'neil_9@ex-ample.org"]) expect(addressparser(v).map((a) => ('address' in a ? a.address : null)), v).toEqual([v]);
	});
});

describe('photos anyone can open', () => {
	const bytes = (...p: Array<string | number[] | Uint8Array>) => Uint8Array.from(p.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [...x])));
	const has = (b: Uint8Array, word: string) => Buffer.from(b).includes(word);
	/** Exif with which way up (6: turned) and a place after it, in either byte order. */
	const exif = (little: boolean, o = 6) => bytes(little ? [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, o, 0, 0, 0] : [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0], [0, 0, 0, 0], 'GPS 33.77N 118.19W Ada');
	const seg = (m: number, body: Uint8Array) => bytes([0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255], body);
	it('a JPEG keeps its picture and which way up it is, and loses the place, the names and what follows its end', () => {
		const clean = [...SAMPLES.values()][0];
		expect(Buffer.compare(plainPicture(clean), clean)).toBe(0);
		for (const little of [true, false]) {
			const photo = bytes(clean.slice(0, 2), seg(0xe1, bytes('Exif\0\0', exif(little))), seg(0xe1, bytes('http://ns.adobe.com/xap/1.0/\0Ada')), seg(0xed, bytes('Photoshop Ada')), seg(0xfe, bytes('GPS Ada')), clean.slice(2), 'GPS film clip Ada');
			const out = plainPicture(photo);
			expect(has(out, 'GPS')).toBe(false);
			expect(has(out, 'Ada')).toBe(false);
			expect(sniffImage(out)).toEqual(sniffImage(clean));
			// Only the 36 bytes that say "turned" are added to the picture itself.
			expect(Buffer.compare(bytes(out.slice(0, 2), out.slice(38)), clean)).toBe(0);
			expect([...out.slice(2, 38)]).toEqual([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
			expect(Buffer.compare(plainPicture(out), out)).toBe(0);
		}
	});
	it('which way up is found after other notes, and nothing is added when it is upright, unknown or nonsense', () => {
		const clean = [...SAMPLES.values()][0];
		const withExif = (t: Uint8Array) => plainPicture(bytes(clean.slice(0, 2), seg(0xe1, bytes('Exif\0\0', t)), clean.slice(2)));
		const two = (tag: number) => bytes([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 2, 1, 0x10, 0, 3, 0, 0, 0, 1, 0, 5, 0, 0, 1, tag, 0, 3, 0, 0, 0, 1, 0, 8, 0, 0, 0, 0, 0, 0]);
		expect(withExif(two(0x12))[31]).toBe(8);
		for (const t of [two(0x13), exif(true, 1), exif(true, 0), exif(false, 9), bytes([0x49, 0x49, 42, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]), bytes('short')]) expect(Buffer.compare(withExif(t), clean)).toBe(0);
	});
	it('every part that draws a picture stays: see-through, colors and moving ones', () => {
		const chunk = (name: string) => bytes([0, 0, 0, 1], name, [7, 1, 2, 3, 4]);
		const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13], 'IHDR', [0, 0, 0, 9, 0, 0, 0, 7, 8, 2, 0, 0, 0, 1, 2, 3, 4], ...['PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'IDAT', 'fdAT', 'IEND'].map(chunk));
		expect(Buffer.compare(plainPicture(png), png)).toBe(0);
		for (const name of ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'caBX']) expect(has(plainPicture(bytes(png.slice(0, 33), chunk(name), png.slice(33))), name)).toBe(false);
		const part = (name: string) => bytes(name, [2, 0, 0, 0, 7, 7]);
		const body = bytes('VP8X', [10, 0, 0, 0, 0x32, 0, 0, 0, 8, 0, 0, 6, 0, 0], ...['ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L'].map(part));
		const webp = bytes('RIFF', [body.length + 4, 0, 0, 0], 'WEBP', body);
		expect(Buffer.compare(plainPicture(webp), webp)).toBe(0);
		// A JPEG's color profile, JFIF and Adobe headers stay; other makers' blocks don't.
		const clean = [...SAMPLES.values()][0];
		const kept = bytes(clean.slice(0, 2), seg(0xe2, bytes('ICC_PROFILE\x00\x01\x01x')), seg(0xee, bytes('Adobe\0d')), clean.slice(2));
		expect(Buffer.compare(plainPicture(kept), kept)).toBe(0);
		for (const s of [seg(0xe2, bytes('MPF\0')), seg(0xe0, bytes('JFXX\0')), seg(0xeb, bytes('JP c2pa')), seg(0xe5, bytes('x'))]) expect(Buffer.compare(plainPicture(bytes(clean.slice(0, 2), s, clean.slice(2))), clean)).toBe(0);
	});
	it('so do PNG and WebP; a damaged one never throws and never brings the rest back', () => {
		const chunk = (name: string, body: Uint8Array) => bytes([0, 0, body.length >> 8, body.length & 255], name, body, [1, 2, 3, 4]);
		const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk('IHDR', bytes([0, 0, 0, 9, 0, 0, 0, 7, 8, 2, 0, 0, 0])), chunk('eXIf', exif(false)), chunk('tEXt', bytes('GPS Ada')), chunk('IDAT', bytes([1, 2, 3])), chunk('IEND', bytes()), 'GPS after');
		expect(has(plainPicture(png), 'GPS')).toBe(false);
		expect(plainPicture(png).length).toBe(8 + 25 + 15 + 12);
		const part = (name: string, body: Uint8Array) => bytes(name, [body.length & 255, body.length >> 8, 0, 0], body, body.length & 1 ? [0] : []);
		const webp = bytes('RIFF', [0, 0, 0, 0], 'WEBP', part('VP8X', bytes([0x0c, 0, 0, 0, 8, 0, 0, 6, 0, 0])), part('VP8 ', bytes([1, 2, 3])), part('EXIF', exif(true)), part('XMP ', bytes('GPS Ada')));
		const w = plainPicture(webp);
		expect(has(w, 'GPS')).toBe(false);
		expect(sniffImage(w)).toMatchObject({ type: 'image/webp', w: 9, h: 7 });
		expect(w[20]).toBe(0);
		expect(new DataView(w.buffer).getUint32(4, true)).toBe(w.length - 8);
		const jpeg = bytes(SAMPLES.values().next().value!.slice(0, 2), seg(0xe1, bytes('Exif\0\0', exif(true))), SAMPLES.values().next().value!.slice(2));
		for (const whole of [png, webp, jpeg]) for (let n = 0; n < Math.min(whole.length, 900); n++) expect(sniffImage(whole.slice(0, n)) && has(plainPicture(whole.slice(0, n)), 'GPS')).toBeFalsy();
	});
});

describe('the word about a proxy', () => {
	it('goes away an hour after the last request that said so', () => {
		const at = 1_000_000_000;
		expect(countsTheProxy(at)).toBe(false);
		noteProxy(new Headers({ accept: '*/*' }), at);
		expect(countsTheProxy(at)).toBe(false);
		noteProxy(new Headers({ 'x-forwarded-for': '203.0.113.9' }), at);
		expect(countsTheProxy(at + 60_000)).toBe(true);
		expect(countsTheProxy(at + 3_600_001)).toBe(false);
	});
});

describe('a redirect or link a plugin hands back', () => {
	it('stays in this app, read as a browser reads it', () => {
		const here = 'https://gear.example.org';
		const tries = ['/\t/evil.example', '/\n/evil.example', '/\r\\evil.example', '//evil.example', '/\\evil.example', '\t//evil.example', 'https://evil.example', 'javascript:alert(1)', 'java\tscript:alert(1)', '', '/bookings/1\n', '/%09/evil.example', '/.//evil.example', '/p/x?q=a b', '/bookings/12?back=/p/x#top', '/'];
		for (const t of tries) if (sameApp(t)) expect(new URL(t, here).origin, JSON.stringify(t)).toBe(here);
		expect(tries.filter(sameApp)).toEqual(['/%09/evil.example', '/.//evil.example', '/p/x?q=a b', '/bookings/12?back=/p/x#top', '/']);
		for (const v of [null, undefined, 4, ['/x']]) expect(sameApp(v)).toBe(false);
	});
	it('no other file keeps a looser rule of its own', () => {
		const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.(ts|svelte)$/.test(f));
		expect(files.filter((f) => readFileSync(`src/${f}`, 'utf8').includes(String.raw`(?![/\\])/.test`))).toEqual([]);
	});
});

describe('a write from another site', () => {
	const own = 'https://gear.example.org';
	const ask = (o: Partial<Parameters<typeof fromElsewhere>[0]>) => fromElsewhere({ method: 'POST', path: '/admin/borrowers/new', type: 'application/x-www-form-urlencoded', origin: 'https://evil.example', own, ...o });
	it('is refused whatever kind of body it says it is, or none', () => {
		for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'TEXT/PLAIN;charset=utf-8', 'application/json', 'application/x-sveltekit-formdata', 'application/json, text/plain', '', null])
			for (const origin of ['https://evil.example', 'null', null, 'https://gear.example.org.evil.example', 'http://gear.example.org'])
				for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(ask({ type, origin, method }), `${method} ${type} from ${origin}`).toBe(true);
	});
	it('this app’s own forms go through, and reading is never refused', () => {
		expect(ask({ origin: own })).toBe(false);
		expect(ask({ origin: own, type: 'multipart/form-data; boundary=x' })).toBe(false);
		for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(ask({ method })).toBe(false);
	});
	it('only the API and other systems’ posts take one, the API never as a form, and no address that only looks like theirs', () => {
		// These carry a signature or a secret and never a sign-in, and some systems can only post a form.
		for (const type of ['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain', null])
			for (const origin of ['https://evil.example', null]) expect(ask({ path: '/in/workflows/start', type, origin })).toBe(false);
		for (const path of ['/api/v1/items', '/api/v1']) {
			expect(ask({ path, type: 'application/json', origin: null }), path).toBe(false);
			expect(ask({ path }), path).toBe(true);
		}
		for (const path of ['/api/v10/items', '/api/v2/items', '/inside', '/in', '/admin/api/v1/items', '/account']) expect(ask({ path, type: 'application/json', origin: null }), path).toBe(true);
	});
});

describe('outgoing addresses', () => {
	it('refuses the cloud’s own addresses however IPv6 spells them', async () => {
		for (const u of ['http://[::ffff:169.254.169.254]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[64:ff9b::a9fe:a9fe]/', 'http://[64:ff9b::169.254.169.254]/', 'http://[::169.254.169.254]/', 'http://[2002:a9fe:a9fe::1]/', 'http://[fe90::1]/', 'http://[febf::1]/', 'http://[fd00:ec2:0::254]/', 'http://[::ffff:0:0]/', 'http://2852039166/', 'http://0xa9.0xfe.0xa9.0xfe/', 'http://0.1.2.3/'])
			expect(await insideProblem(new URL(u).hostname), u).toBeTruthy();
		for (const ip of ['::1', '::ffff:10.0.0.5', 'fd12::5', '2606:4700::1111', '172.20.0.3']) expect(metadataAddress(ip), ip).toBe(false);
	});
});
