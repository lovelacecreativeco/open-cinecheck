// The door of a demo server (opencinecheck.com/docs/hosting/demo): it finds whose copy a request is for and lets the program answer it there. A
// visitor without a copy gets no further than /demo, where they choose one. Which copy is said by a cookie nobody can guess,
// and by nothing else: no address, form or header names another visitor's.
import { randomBytes } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import { readPath, sameApp } from '../../addresses.ts';
import { minuteJobs } from '../plugins.ts';
import { inPlace } from '../place.ts';
import { allowFrom } from '../rate.ts';
import { sheetLimits } from '../../sheet-limits.ts';
import { awake, copyOf, demoSettings, ENDED, FULL, inCopy, lobby, makeReady, tick, tidy, type Copy } from './copies.ts';
import { shutWaysOut } from './no-way-out.ts';

/** The cookie that says which copy is this visitor's. */
export const DEMO_COOKIE = 'cc_demo';
/** Set while this visitor hid what the server's owner says to visitors, until they close the browser. */
export const HID_NOTE = 'cc_demo_note';
/** What answers without a copy, in the empty program: the demo's own pages and what any page needs around it. */
const OPEN = /^\/(?:demo(?:\/.*)?|healthz|robots\.txt|theme\.css|scheme|logo|favicon\.(?:svg|ico)|manifest\.webmanifest|app-icon(?:\/.*)?)$/;
/** The most requests one network may make in a minute: many people at one school are fine, a script isn't. */
const PER_MINUTE = 1500;
/** The most one request may bring: with a file in it, where a photo fits; without; and to the demo's own pages. Then the
 *  most lines in it, and the most lists one network may have read in a minute. */
const FILE = 8_000_000, WORDS = 1_000_000, CHOICE = 10_000, LINES = 600, LISTS = 20;
/** What takes the server a while. One visitor has one of these at a time, and this many wait their turn. */
const LONG = /\b(?:pdf|csv|xlsx|export|backups?|import|sheets)\b/, WAIT = 3;

/** Why this request brings too much, in words. Null when it may go on. */
async function tooMuch(event: RequestEvent, path: string, most: number): Promise<[number, string] | null> {
	const { request } = event, long = request.headers.get('content-length');
	if (!request.body) return null;
	if (long === null) return [411, 'A demo server wants to know how much is coming: send a content-length.'];
	const file = most !== CHOICE && !!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/'), limit = file ? FILE : most;
	if (!(Number(long) <= limit)) return [413, `That is too big for a demo: at most ${limit >= 1_000_000 ? `${limit / 1_000_000} MB` : `${limit / 1000} KB`} at once.`];
	if (Number(long) <= LINES) return null;
	// Long lists cost far more than their size says. A picture has no lines to count, except where a list is wanted.
	let text = '';
	if (file) {
		const f = await request.clone().formData().catch(() => null);
		for (const v of f?.values() ?? []) {
			const t = typeof v === 'string' ? v : await v.text();
			if (typeof v === 'string' || !t.slice(0, 1000).includes('\0') || LONG.test(path)) text += `${t}\n`;
		}
	} else text = await request.clone().text();
	return (text.match(/\r\n?|\n|%0D%0A|%0A|%0D|\\n/gi)?.length ?? 0) > LINES ? [413, `That is too long for a demo: at most ${LINES} lines at once.`] : null;
}

const lanes = new WeakMap<Copy, { waiting: number; last: Promise<unknown> }>();
/** One long thing after another in a copy. Null: enough are waiting already. */
async function inTurn(c: Copy, fn: () => Promise<Response>): Promise<Response | null> {
	const lane = lanes.get(c) ?? { waiting: 0, last: Promise.resolve() };
	lanes.set(c, lane);
	if (lane.waiting > WAIT) return null;
	lane.waiting++;
	const mine = lane.last.then(fn);
	lane.last = mine.catch(() => {}).then(() => lane.waiting--);
	return mine;
}

/** The copy this visitor has, if any. */
export const copyFor = (event: Pick<RequestEvent, 'cookies'>): Copy | null => copyOf(event.cookies.get(DEMO_COOKIE));

/** Makes a copy this browser's. */
export function giveCopy(event: Pick<RequestEvent, 'cookies' | 'url'>, c: Copy): void {
	event.cookies.set(DEMO_COOKIE, c.id, { path: '/', httpOnly: true, sameSite: 'lax', secure: event.url.protocol === 'https:', maxAge: 86400 });
}

const wantsJson = (event: RequestEvent) => /^\/(?:api|mcp|admin\/api)(?:\/|$)/.test(event.url.pathname) || event.request.headers.get('accept') === 'application/json';
const said = (event: RequestEvent, status: number, message: string) =>
	event.request.headers.get('x-sveltekit-action') === 'true' ? Response.json({ type: 'error', status, error: { message } }, { status }) : wantsJson(event) ? Response.json({ error: { code: 'demo', message } }, { status }) : new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } });

/** Where a request comes from. Empty when the settings name a proxy's header that it doesn't have. */
function addressOf(event: RequestEvent): string {
	try {
		return event.getClientAddress();
	} catch {
		return '';
	}
}

/** Somebody without a copy: on to where they choose one, and from there to the page they came for. */
function choose(event: RequestEvent): Response {
	const enhanced = event.request.headers.get('x-sveltekit-action') === 'true', reads = event.request.method === 'GET' || event.request.method === 'HEAD';
	const next = reads && event.url.pathname !== '/' && sameApp(event.url.pathname) && !event.isDataRequest ? `?next=${encodeURIComponent(event.url.pathname + event.url.search)}` : '';
	const to = `/demo${next || '?ended=1'}`;
	if (event.isDataRequest) return Response.json({ type: 'redirect', location: '/demo?ended=1' });
	if (enhanced) return Response.json({ type: 'redirect', status: 303, location: '/demo?ended=1' });
	if (wantsJson(event)) return said(event, 403, 'This is a demo server. Open /demo in a browser and choose what to try; the API then answers in that browser.');
	return new Response(null, { status: 303, headers: { location: event.url.pathname === '/' ? '/demo' : to } });
}

/** A demo server that has started. */
export interface Demo { door: (input: Parameters<Handle>[0], program: Handle) => Promise<Response>; error: HandleServerError }

/**
 * Starts the demo, when DEMO=on says so. A setting that makes no sense, or one that looks like a real program's, stops the
 * server with the reason in words.
 * @returns Null on any other server: nothing has happened then.
 */
export async function openDemo(): Promise<Demo | null> {
	const set = demoSettings();
	if (set === null) return null;
	if (typeof set === 'string') {
		console.error(`[demo] ${set}`);
		process.exit(1);
	}
	process.env.SECRET_KEY ||= randomBytes(32).toString('hex');
	process.env.PLUGIN_UPLOADS = 'off'; // uploaded code runs as the server itself, past every copy's walls
	// The server's own mail account would show on every visitor's Settings.
	for (const k of Object.keys(process.env)) if (/^(?:SMTP_|EMAIL_FROM$)/.test(k)) delete process.env[k];
	// One big file would hold up everybody else while it is read.
	Object.assign(sheetLimits, { rows: 500, bytes: 1_000_000, labeled: 500 });
	shutWaysOut();
	console.log(`Demo server: each visitor gets a copy of a sample program, for ${set.minutes} minutes after they last used it, ${set.visitors} visitors at most. Nothing leaves this server and nothing is kept.`);
	void makeReady().catch((e: Error) => console.error('[demo] the samples couldn’t be made:', e.message));
	let ticking = false;
	setInterval(() => void tidy(set).catch((e: Error) => console.error('[demo]', e.message)), 30_000).unref();
	if (process.env.JOBS !== 'off') setInterval(() => {
		if (ticking) return;
		ticking = true;
		// One copy after another: forty at once would hold up everybody's pages. It doesn't count as use.
		void (async () => { for (const c of awake()) await inCopy(c, minuteJobs, false); tick(); })().catch((e: Error) => console.error('[demo]', e.message)).finally(() => (ticking = false));
	}, 60_000).unref();

	const answer = async ({ event, resolve }: Parameters<Handle>[0], program: Handle): Promise<Response> => {
		const path = readPath(event.url.pathname);
		if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
		if (path === null) return said(event, 400, 'That address can’t be read.');
		const from = path === '/healthz' ? null : addressOf(event);
		if (from === '') return said(event, 500, 'This server expects a proxy in front of it (ADDRESS_HEADER), and this request came without one, or through fewer than XFF_DEPTH says. Whoever runs it: open it at its public address, or put those two right.');
		if (from !== null && !(await inPlace(lobby, async () => allowFrom('demo', from, PER_MINUTE, 60_000)))) return said(event, 429, 'That is a lot of requests for a demo. Wait a minute, then try again.');
		const copy = copyFor(event), run = async () => program({ event, resolve });
		const own = !copy || /^\/demo(?:\/|$)/.test(path), no = await tooMuch(event, path, own ? CHOICE : WORDS);
		if (no) return said(event, ...no);
		if (event.request.method === 'POST' && /\b(?:import|sheets)\b/.test(path) && !(await inPlace(lobby, async () => allowFrom('demo-lists', from ?? '', LISTS, 60_000))))
			return said(event, 429, 'That is a lot of spreadsheets for a demo. Wait a minute, then try again.');
		event.locals.demo = copy && { kind: copy.kind, mails: copy.mails.length, note: event.cookies.get(HID_NOTE) ? undefined : set.note };
		// The demo's own pages stand outside the copy, so they open whatever was done in it: a locked screen, a lost password.
		if (/^\/demo(?:\/|$)/.test(path) || (!copy && OPEN.test(path))) return inPlace(lobby, run);
		if (!copy) return choose(event);
		return inCopy(copy, async () => {
			const res = LONG.test(path) ? await inTurn(copy, run) : await run();
			if (!res) return said(event, 429, 'Your demo is still busy with the last ones you asked for. Try again in a moment.');
			const kept = res.headers.get('cache-control');
			// A cache in front of the server mustn't keep one visitor's picture for the next.
			if (kept?.includes('public')) res.headers.set('cache-control', kept.replace('public', 'private'));
			return res;
		});
	};
	return {
		door: async (input, program) => {
			const res = await answer(input, program);
			res.headers.set('X-Robots-Tag', 'noindex, nofollow');
			return res;
		},
		error: ({ kind, error, event }) => {
			// What the program itself said (error(403, …)) and a page that isn't there keep their own words.
			if (kind !== 'unknown') return;
			if ((error as Error | null)?.message === ENDED || (event.cookies.get(DEMO_COOKIE) && !copyFor(event))) return { message: 'This demo has ended. Start a new one at /demo.' };
			console.error(`[demo] ${event.request.method} ${event.route.id ?? event.url.pathname}:`, error);
			if ((error as { code?: string } | null)?.code === 'SQLITE_FULL' || (error as Error | null)?.message === FULL) return { message: 'This demo is full: a copy can only hold so much. Start over from the demo page.' };
		}
	};
}
