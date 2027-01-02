// The visitors' copies on a demo server (opencinecheck.com/docs/hosting/demo). A sample program of each kind is made once a day; choosing one
// copies its file, and that copy is one visitor's alone: they may change anything in it. It is deleted when it wasn't used
// for DEMO_MINUTES. The files lie in a folder of their own under the system's temporary one, never beside a real database.
import { randomBytes } from 'node:crypto';
import { copyFile } from 'node:fs/promises';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OutgoingEmail } from '../../plugin-api.ts';
import { sql } from 'kysely';
import { nowIso, openCopy, openStore, run, type Store } from '../db.ts';
import { breathe } from '../breathe.ts';
import { demoWord, inPlace, type Place } from '../place.ts';
import { networkKey } from '../rate.ts';
import { setSetting } from '../settings.ts';
import { DEMO_KINDS, fillDemo, sampleDay, ZONE, type DemoKind } from './sample.ts';

/** An email a visitor's program would have sent. */
export interface KeptMail { at: string; to: string; subject: string; text: string; files: string[] }

/** One visitor's own program. */
export interface Copy extends Place {
	readonly id: string;
	readonly kind: DemoKind;
	/** When it was last used, and when it was made. */
	used: number;
	readonly made: number;
	/** What it would have sent, newest first. */
	readonly mails: KeptMail[];
}

/** The most pieces of gear in one copy. */
const ITEMS = 800;
/** What the database says when somebody adds one more than that. */
export const FULL = 'demo_full';
/** What a request under way gets when its copy ends. */
export const ENDED = 'This demo has ended.';
/** How a demo server is set up, from the environment. */
export interface DemoSettings {
	minutes: number; visitors: number;
	/** What whoever runs the server tells its visitors, in their own words: that it is a small one, say. */
	note?: string;
}
const MB = 1024 * 1024;
/** The most one visitor's file may grow to. A sample is about 2 MB. */
export const COPY_BYTES = 48 * MB;
/** The most emails kept to look at, and the most of each. */
const MAILS = 50, MAIL_TEXT = 20_000;
/** The most characters in DEMO_NOTE. */
const NOTE = 300;
/** A copy nobody used for this long keeps its file and lets go of the memory. */
const REST_MS = 2 * 60_000;
/** A copy nobody used for this long gets no minute jobs until somebody is back. */
const AWAKE_MS = 5 * 60_000;

const whole = (v: string | undefined, min: number, max: number, usual: number): number | null => {
	if (!v?.trim()) return usual;
	return /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max ? Number(v) : null;
};

/**
 * Reads DEMO and its settings.
 * @returns The settings; null when this isn't a demo server; or, in words, what is wrong. The server doesn't start then:
 *   somebody who meant a demo mustn't open their real records to strangers, nor the other way round.
 */
export function demoSettings(env: NodeJS.ProcessEnv = process.env): DemoSettings | string | null {
	const word = demoWord();
	if (!word) return null;
	if (word !== 'on') return `DEMO is “${word}”. Write DEMO=on for a demo server, or leave it out.`;
	if (env.DATABASE_URL) return 'DEMO=on and DATABASE_URL are both set. A demo server makes its own databases and throws them away, so it doesn’t start beside a real one. Leave one of the two out.';
	const minutes = whole(env.DEMO_MINUTES, 5, 1440, 60), visitors = whole(env.DEMO_VISITORS, 1, 500, 40);
	if (minutes === null) return 'DEMO_MINUTES is a whole number of minutes from 5 to 1440, like 60.';
	if (visitors === null) return 'DEMO_VISITORS is a whole number from 1 to 500, like 40.';
	const note = env.DEMO_NOTE?.trim() || undefined;
	if (note && note.length > NOTE) return `DEMO_NOTE is ${note.length} characters long. Keep it to ${NOTE}: a sentence or two.`;
	return { minutes, visitors, note };
}

class VisitorCopy implements Copy {
	readonly mails: KeptMail[] = [];
	readonly made = Date.now();
	used = Date.now();
	/** When somebody last came to it, new or after a rest. */
	woke = Date.now();
	/** Requests and jobs under way: its file isn't closed under them. */
	busy = 0;
	#store: Promise<Store> | null = null;
	#over = false;
	readonly id: string;
	readonly kind: DemoKind;
	readonly file: string;
	readonly net: string;
	constructor(id: string, kind: DemoKind, file: string, net: string) {
		this.id = id;
		this.kind = kind;
		this.file = file;
		this.net = net;
	}
	open(): Promise<Store> {
		if (this.#over) return Promise.reject(new Error(ENDED));
		return (this.#store ??= openCopy(this.file, COPY_BYTES));
	}
	mail(m: OutgoingEmail) {
		this.mails.unshift({ at: new Date().toISOString(), to: m.to, subject: m.subject, text: m.text.slice(0, MAIL_TEXT), files: (m.attachments ?? []).map((a) => a.filename) });
		this.mails.length = Math.min(this.mails.length, MAILS);
	}
	jobsSince() {
		return this.woke;
	}
	async rest() {
		const s = this.#store;
		this.#store = null;
		await (await s)?.close();
	}
	async end() {
		this.#over = true;
		await this.rest().catch(() => {});
		for (const x of ['', '-wal', '-shm']) rmSync(this.file + x, { force: true });
	}
}

const copies = new Map<string, VisitorCopy>();
let folder = '';
/** The sample each choice copies, and the day it was made for. */
const samples = new Map<DemoKind, { day: string; file: Promise<string> }>();
let made = 0;

/** Folders of demo servers that ended without tidying up: each says whose it was, and that program isn't running. */
function sweepOld(): void {
	for (const name of readdirSync(tmpdir()).filter((n) => n.startsWith('cinecheck-demo-'))) {
		const dir = join(tmpdir(), name);
		try {
			const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
			// This program has no folder yet, so one with its number is an old one's: in a container every program is number 1.
			if (!pid || (pid !== process.pid && alive(pid))) continue;
			rmSync(dir, { recursive: true, force: true });
		} catch { /* not ours, or somebody else's to read */ }
	}
}
function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === 'EPERM';
	}
}

function place(): string {
	if (folder) return folder;
	sweepOld();
	folder = mkdtempSync(join(tmpdir(), 'cinecheck-demo-'));
	mkdirSync(join(folder, 'copies'), { recursive: true, mode: 0o700 });
	writeFileSync(join(folder, 'pid'), String(process.pid));
	process.once('exit', () => { try { rmSync(folder, { recursive: true, force: true }); } catch { /* the next start sweeps it */ } });
	return folder;
}

/** Makes one sample program: in a place of its own, so nothing of it is anywhere else. */
async function makeSample(kind: DemoKind, now: Date): Promise<string> {
	const file = join(place(), `${kind}-${++made}.db`), work = `${file}.work`;
	const store = await openStore(work);
	// It takes seconds, and visitors are being answered meanwhile: now and then they go first.
	const open = async () => {
		await breathe();
		return store;
	};
	try {
		await inPlace({ open, mail: () => {} }, () => fillDemo(kind, now));
		// The most gear a copy may hold, however it gets there: a page listing a hundred thousand pieces holds up everybody.
		await store.script(`CREATE TRIGGER demo_most_items BEFORE INSERT ON items WHEN (SELECT count(*) FROM items) >= ${ITEMS} BEGIN SELECT RAISE(ABORT, '${FULL}'); END`);
		await store.backup(file);
	} finally {
		await store.close();
		for (const x of ['', '-wal', '-shm']) rmSync(work + x, { force: true });
	}
	return file;
}

/**
 * The sample to copy. A new day gets a new one, so that "today" in it is today; until it is ready the old one serves.
 * @param kind A rental house or a school.
 * @returns Its file's path.
 */
export async function sampleFile(kind: DemoKind, now = new Date()): Promise<string> {
	const day = sampleDay(now), had = samples.get(kind);
	if (had?.day === day) return had.file;
	const file = makeSample(kind, now);
	if (!had) {
		samples.set(kind, { day, file });
		file.catch(() => { if (samples.get(kind)?.file === file) samples.delete(kind); });
		return file;
	}
	samples.set(kind, { day, file: had.file });
	file.then((f) => {
		samples.set(kind, { day, file });
		void had.file.then((old) => old !== f && rmSync(old, { force: true })).catch(() => {});
	}, (e: Error) => console.error('[demo] the day’s sample couldn’t be made:', e.message));
	return had.file;
}

/** The longest a copy stays, used or not: a screen that refreshes itself would keep a place for ever. */
const MOST_MS = 12 * 60 * 60_000;

/** The copy a visitor's cookie names, if it is still here. */
export function copyOf(id: string | undefined): Copy | null {
	return (id && copies.get(id)) || null;
}
/** How many visitors have a copy now. */
export const copyCount = () => copies.size;

/**
 * Does something as part of a visitor's program. Its database stays open meanwhile.
 * @param c Whose program.
 * @param fn What to do in it.
 * @param counts Whether it counts as use: a minute job doesn't.
 * @returns What `fn` answers.
 */
export async function inCopy<T>(c: Copy, fn: () => Promise<T>, counts = true): Promise<T> {
	const v = c as VisitorCopy;
	if (counts) {
		const at = Date.now();
		if (at - v.used >= AWAKE_MS) v.woke = at;
		v.used = at;
	}
	v.busy++;
	try {
		return await inPlace(v, fn);
	} finally {
		v.busy--;
		if (counts) v.used = Date.now();
	}
}

/**
 * A copy for a new visitor.
 * @param kind A rental house or a school.
 * @param address Where they come from: one network can take half of the places at most.
 * @param set How many places there are, and for how long.
 * @returns The copy, or why there is none, in words.
 */
export async function newCopy(kind: DemoKind, address: string, set: DemoSettings, now = Date.now()): Promise<{ ok: true; copy: Copy } | { ok: false; message: string }> {
	await tidy(set, now);
	const net = networkKey(address), full = () => {
		if (copies.size >= set.visitors) return `Every place in this demo is taken: ${set.visitors} people are trying it. One may be free again in about ${nextFree([...copies.values()], set, now)}.`;
		const near = [...copies.values()].filter((c) => c.net === net);
		if (set.visitors > 3 && near.length >= Math.ceil(set.visitors / 2)) return `Many people on your network are trying this demo already. A place may be free again in about ${nextFree(near, set, now)}.`;
		return null;
	};
	const no = full();
	if (no) return { ok: false, message: no };
	const id = randomBytes(24).toString('base64url'), file = join(place(), 'copies', `${randomBytes(12).toString('hex')}.db`), v = new VisitorCopy(id, kind, file, net);
	// It has its place from here on, so that two who ask at once can't both take the last one.
	copies.set(id, v);
	try {
		await copyFile(await sampleFile(kind), file);
	} catch (e) {
		copies.delete(id);
		console.error('[demo] a copy couldn’t be made:', (e as Error).message);
		return { ok: false, message: 'The demo couldn’t be made just now. Try again in a minute.' };
	}
	v.used = Date.now();
	return { ok: true, copy: v };
}
const nextFree = (taken: VisitorCopy[], set: DemoSettings, now: number) => {
	const n = Math.max(1, Math.ceil((Math.min(...taken.map((c) => c.used)) + set.minutes * 60_000 - now) / 60_000));
	return n === 1 ? 'a minute' : `${n} minutes`;
};

/** Ends a visitor's copy now: its file goes, and whoever held it starts again. */
export async function endCopy(id: string): Promise<void> {
	const v = copies.get(id);
	copies.delete(id);
	await v?.end();
}

/** Deletes what nobody used for long enough, and lets go of the memory of what rests. */
export async function tidy(set: DemoSettings, now = Date.now()): Promise<void> {
	for (const v of [...copies.values()]) {
		if (v.busy) continue;
		if (now - v.used >= set.minutes * 60_000 || now - v.made >= MOST_MS) await endCopy(v.id);
		else if (now - v.used >= REST_MS && existsSync(v.file)) await v.rest().catch((e: Error) => console.error('[demo] a copy couldn’t rest:', e.message));
	}
}

/** The copies somebody used in the last minutes: only those get their minute jobs. */
export const awake = (now = Date.now()): Copy[] => [...copies.values()].filter((v) => now - v.used < AWAKE_MS);

let hall: Promise<Store> | null = null, ticked = 0;
/** The minute came round: what a monitor asks about where there is no copy. */
export const tick = () => { ticked = Date.now(); };
/** Where somebody is before they chose: a program with nothing in it, that only the demo's own pages open in. */
export const lobby: Place = {
	open: () => (hall ??= (async () => {
		const s = await openStore(join(place(), 'lobby.db'));
		await setSetting('name', 'Open CineCheck demo', s);
		await setSetting('setup_done', '1', s);
		await setSetting('time_zone', ZONE, s); // the emails a copy kept are shown by the sample's clock
		// Nobody signs in here. Without an administrator every page would be the first setup.
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Nobody', 'nobody@example.org', 'none', 'admin', ${nowIso()})`, s);
		return s;
	})()),
	mail: () => {},
	jobsSince: () => ticked || Date.now() - process.uptime() * 1000
};

const JOIN_MS = 10 * 60_000;
const joins = new Map<string, { id: string; until: number }>();
/** A code that opens this copy on another device for ten minutes, for the picture a phone's camera reads. */
export function joinCode(c: Copy, now = Date.now()): string {
	for (const [k, v] of joins) if (v.until <= now || !copies.has(v.id)) joins.delete(k);
	const had = [...joins].find(([, v]) => v.id === c.id && v.until - now > JOIN_MS / 2);
	if (had) return had[0];
	const code = randomBytes(12).toString('base64url');
	joins.set(code, { id: c.id, until: now + JOIN_MS });
	return code;
}
/** The copy such a code opens. */
export const joined = (code: string, now = Date.now()): Copy | null => { const j = joins.get(code); return j && j.until > now ? copyOf(j.id) : null; };

/** Makes both samples now, so that the first visitor doesn't wait. */
export async function makeReady(): Promise<void> {
	for (const k of DEMO_KINDS) await sampleFile(k);
}
