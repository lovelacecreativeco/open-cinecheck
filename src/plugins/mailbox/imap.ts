// Talking to a mail server (IMAP, RFC 3501 and the small additions every server has: UID MOVE, special folders). Only what
// a mailbox page needs, over one connection, one question at a time. What a server sends is somebody else's data: every
// answer has a largest size, a longest wait, and is read as text and numbers, never run.
import { connect as plainConnect, isIP, type LookupFunction, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

/** Text, bytes (a "literal"), nothing, or a list of those: how an answer looks once it is read. */
export type Value = string | Buffer | null | Value[];
/** One line of an answer: its text with literals left out, and its values. */
export interface Line { text: string; values: Value[] }

/** Why a mail server didn't do it. `auth`: the password or permission was refused, so asking again is no use. */
export class ImapError extends Error {
	readonly kind: 'auth' | 'net' | 'refused';
	constructor(kind: 'auth' | 'net' | 'refused', message: string) { super(message); this.kind = kind; }
}

/** The most bytes taken for one question, and how long a silence may be. */
export const MOST_BYTES = 40_000_000, SILENCE = 25_000;

/**
 * Reads one answer line, which may hold literals, into values.
 * @param pieces Its text, cut where a literal stood, with the literals between.
 */
export function readValues(pieces: Array<string | Buffer>): Value[] {
	const root: Value[] = [], open: Value[][] = [root];
	const put = (v: Value) => open[open.length - 1].push(v);
	for (const p of pieces) {
		if (typeof p !== 'string') { put(p); continue; }
		for (let i = 0; i < p.length;) {
			const c = p[i];
			if (c === ' ') i++;
			else if (c === '(') { const l: Value[] = []; put(l); open.push(l); i++; if (open.length > 60) return root; }
			else if (c === ')') { if (open.length > 1) open.pop(); i++; }
			else if (c === '"') {
				let s = '';
				for (i++; i < p.length && p[i] !== '"'; i++) { if (p[i] === '\\') i++; s += p[i] ?? ''; }
				put(s); i++;
			} else {
				// A word. `BODY[HEADER.FIELDS (FROM TO)]<0>` is one word, spaces and brackets and all.
				let j = i, deep = 0;
				for (; j < p.length; j++) { if (p[j] === '[') deep++; else if (p[j] === ']') deep--; else if (deep <= 0 && (p[j] === ' ' || p[j] === '(' || p[j] === ')')) break; }
				const w = p.slice(i, j);
				put(/^nil$/i.test(w) ? null : w);
				i = j;
			}
		}
	}
	return root;
}

/** A folder's name as people read it: IMAP writes other letters as &…- (modified UTF-7). */
export function folderName(v: string): string {
	return v.replace(/&([^-]*)-/g, (_, b: string) => {
		if (!b) return '&';
		const u = Buffer.from(b.replace(/,/g, '/'), 'base64');
		let s = '';
		for (let i = 0; i + 1 < u.length; i += 2) s += String.fromCharCode(u.readUInt16BE(i));
		return s;
	});
}

/** What it takes to reach a mailbox. `token` is a sign-in with Google or Microsoft; else `pass`. */
export interface Way { host: string; port: number; secure: 'tls' | 'starttls' | 'none'; login: string; pass?: string; token?: string; lookup?: LookupFunction }

const latin = (b: Buffer) => b.toString('latin1');
const plain = (s: string) => /^[\x20-\x7e]*$/.test(s);
/** A word for a question: in quotes, or as bytes when it holds something quotes can't. */
export const word = (s: string): string | Buffer => (plain(s) ? `"${s.replace(/[\\"]/g, '\\$&')}"` : Buffer.from(s, 'utf8'));

/** One connection to a mailbox. */
export class Imap {
	#sock: Socket;
	#held: Buffer = Buffer.alloc(0);
	#pieces: Array<string | Buffer> = [];
	#need = -1;
	#tag = 0;
	#took = 0;
	#on: { tag: string; lines: Line[]; more: (() => void) | null; done: (r: { lines: Line[]; text: string }) => void; fail: (e: Error) => void } | null = null;
	#greet: { done: () => void; fail: (e: Error) => void } | null = null;
	#dead: Error | null = null;
	#queue: Promise<unknown> = Promise.resolve();
	/** What the server says it can do, in capitals. */
	can = new Set<string>();
	/** The folder that is open, as the server names it. */
	folder: string | null = null;

	private constructor(sock: Socket) { this.#sock = sock; this.#listen(); }
	/** Whether it can still be asked something. */
	get alive() { return !this.#dead; }

	#listen() {
		this.#sock.setTimeout(SILENCE, () => this.#die(new ImapError('net', 'The mail server stopped answering.')));
		this.#sock.on('data', (b: Buffer) => { try { this.#take(b); } catch (e) { this.#die(e as Error); } });
		this.#sock.on('error', (e: NodeJS.ErrnoException) => this.#die(new ImapError('net', netWords(e))));
		this.#sock.on('close', () => this.#die(new ImapError('net', 'The mail server closed the connection.')));
	}
	#die(e: Error) {
		if (this.#dead) return;
		this.#dead = e;
		this.#sock.destroy();
		this.#on?.fail(e); this.#greet?.fail(e);
		this.#on = null; this.#greet = null;
	}
	#take(b: Buffer) {
		this.#took += b.length;
		if (this.#took > MOST_BYTES) throw new ImapError('refused', 'The mail server sent more than can be read here.');
		this.#held = this.#held.length ? Buffer.concat([this.#held, b]) : b;
		for (;;) {
			if (this.#need >= 0) {
				if (this.#held.length < this.#need) return;
				this.#pieces.push(Buffer.from(this.#held.subarray(0, this.#need)));
				this.#held = this.#held.subarray(this.#need);
				this.#need = -1;
			}
			const end = this.#held.indexOf('\r\n');
			if (end < 0) { if (this.#held.length > 2_000_000) throw new ImapError('refused', 'The mail server sent a line that is too long.'); return; }
			const s = latin(this.#held.subarray(0, end));
			this.#held = this.#held.subarray(end + 2);
			const lit = /\{(\d{1,9})\}$/.exec(s);
			if (lit) {
				if (Number(lit[1]) > MOST_BYTES) throw new ImapError('refused', 'That email is too big to read here.');
				this.#pieces.push(s.slice(0, lit.index)); this.#need = Number(lit[1]);
				continue;
			}
			this.#pieces.push(s);
			const whole = this.#pieces;
			this.#pieces = [];
			this.#line(whole);
		}
	}
	#line(p: Array<string | Buffer>) {
		const text = p.filter((x) => typeof x === 'string').join(''), on = this.#on;
		if (this.#greet) {
			const g = this.#greet;
			this.#greet = null;
			return /^\* (OK|PREAUTH)/i.test(text) ? (this.#caps(text), g.done()) : g.fail(new ImapError('refused', 'The mail server turned the connection away.'));
		}
		if (text.startsWith('+')) return on?.more?.();
		if (text.startsWith('* ')) {
			this.#caps(text);
			if (/^\* BYE/i.test(text) && !on) return this.#die(new ImapError('net', 'The mail server closed the connection.'));
			on?.lines.push({ text: text.slice(2), values: /^\* (OK|NO|BAD|BYE|CAPABILITY)\b/i.test(text) ? [] : readValues([(p[0] as string).slice(2), ...p.slice(1)]) });
			return;
		}
		if (!on || !text.startsWith(`${on.tag} `)) return;
		this.#on = null;
		const said = text.slice(on.tag.length + 1);
		this.#caps(said);
		if (/^OK\b/i.test(said)) on.done({ lines: on.lines, text: said });
		else on.fail(
			new ImapError(
				/\[(AUTHENTICATIONFAILED|AUTHORIZATIONFAILED|EXPIRED|PRIVACYREQUIRED)\]/i.test(said) ? 'auth' : 'refused',
				said.replace(/^(NO|BAD)\s*/i, '').replace(/^\[[^\]]*\]\s*/, '').slice(0, 200) || 'The mail server said no.'
			)
		);
	}
	#caps(text: string) {
		const m = /\bCAPABILITY ([^\]]*)/i.exec(text);
		if (m) this.can = new Set(m[1].trim().toUpperCase().split(/\s+/));
	}

	/**
	 * Asks one thing. Text goes as it is; bytes go as a literal, when the server says it is ready for them.
	 * @param parts The question, without its tag.
	 * @param more What to say when the server asks for more in the middle of it (signing in).
	 */
	ask(parts: Array<string | Buffer>, more?: () => string): Promise<{ lines: Line[]; text: string }> {
		const run = () => new Promise<{ lines: Line[]; text: string }>((done, fail) => {
			if (this.#dead) return fail(this.#dead);
			const tag = `A${++this.#tag}`, rest = [...parts];
			this.#took = 0;
			const send = () => {
				let out = '';
				while (rest.length) {
					const p = rest.shift()!;
					if (typeof p === 'string') { out += p; continue; }
					this.#sock.write(Buffer.from(`${out}{${p.length}}\r\n`, 'latin1'));
					this.#on!.more = () => { this.#on!.more = null; this.#sock.write(p); send(); };
					return;
				}
				this.#sock.write(`${out}\r\n`, 'latin1');
				this.#on!.more = more ? () => void this.#sock.write(`${more()}\r\n`, 'latin1') : null;
			};
			this.#on = { tag, lines: [], more: null, done, fail };
			rest.unshift(`${tag} `);
			send();
		});
		const next = this.#queue.then(run, run);
		this.#queue = next.catch(() => {});
		return next;
	}

	/** Opens the connection and signs in. */
	static async open(w: Way): Promise<Imap> {
		const sock = w.secure === 'tls'
			? tlsConnect({ host: w.host, port: w.port, servername: isIP(w.host) ? '' : w.host, minVersion: 'TLSv1.2', lookup: w.lookup })
			: plainConnect({ host: w.host, port: w.port, lookup: w.lookup });
		const c = new Imap(sock);
		try {
			await new Promise<void>((done, fail) => { c.#greet = { done, fail }; });
			if (w.secure === 'starttls') {
				if (!c.can.size) await c.ask(['CAPABILITY']);
				if (!c.can.has('STARTTLS')) throw new ImapError('refused', 'That mail server doesn’t offer a protected connection on this port.');
				await c.ask(['STARTTLS']);
				await c.#protect(w.host);
				c.can.clear();
			}
			if (!c.can.size) await c.ask(['CAPABILITY']);
			await c.#signIn(w);
			if (!c.can.size) await c.ask(['CAPABILITY']);
			return c;
		} catch (e) {
			c.#die(e as Error);
			throw e;
		}
	}
	#protect(host: string): Promise<void> {
		// What came before the protection began is dropped: somebody in between could have put it there.
		this.#sock.removeAllListeners();
		this.#held = Buffer.alloc(0); this.#pieces = []; this.#need = -1;
		return new Promise((done, fail) => {
			const t = tlsConnect({ socket: this.#sock, servername: isIP(host) ? '' : host, minVersion: 'TLSv1.2' }, () => { t.removeListener('error', bad); this.#sock = t; this.#listen(); done(); });
			const bad = (e: NodeJS.ErrnoException) => fail(new ImapError('net', netWords(e)));
			t.once('error', bad);
		});
	}
	async #signIn(w: Way) {
		const auth = (e: unknown): never => { throw e instanceof ImapError && e.kind === 'refused' ? new ImapError('auth', e.message) : e; };
		this.can = new Set([...this.can].filter((x) => x === 'SASL-IR' || x === 'LOGINDISABLED' || x.startsWith('AUTH=')));
		const caps = this.can;
		this.can = new Set();
		if (w.token) {
			const say = Buffer.from(`user=${w.login}\x01auth=Bearer ${w.token}\x01\x01`, 'utf8').toString('base64');
			let said = caps.has('SASL-IR');
			// A refusal comes as a question; an empty line lets the server say no.
			await this.ask([`AUTHENTICATE XOAUTH2${said ? ` ${say}` : ''}`], () => (said ? '' : ((said = true), say))).catch(auth);
			return;
		}
		if (caps.has('LOGINDISABLED')) throw new ImapError('refused', 'That mail server wants a protected connection before a password.');
		await this.ask(['LOGIN ', word(w.login), ' ', word(w.pass ?? '')]).catch(auth);
	}

	/** Says goodbye. Never throws. */
	async close() {
		if (this.#dead) return;
		await Promise.race([this.ask(['LOGOUT']).catch(() => {}), new Promise((done) => setTimeout(done, 1500))]);
		this.#die(new ImapError('net', 'The connection was closed.'));
	}

	/** Every folder, with the marks the server puts on them (\Sent, \Trash…). */
	async folders(): Promise<Array<{ path: string; between: string; marks: string[] }>> {
		const r = await this.ask([this.can.has('SPECIAL-USE') && this.can.has('LIST-EXTENDED') ? 'LIST "" "*" RETURN (SPECIAL-USE)' : 'LIST "" "*"']);
		return r.lines.filter((l) => /^LIST /i.test(l.text)).map((l) => {
			const [, marks, between, path] = l.values;
			return { path: str(path), between: str(between), marks: Array.isArray(marks) ? marks.map((m) => str(m).toLowerCase()) : [] };
		}).filter((f) => f.path && !f.marks.includes('\\noselect') && !f.marks.includes('\\nonexistent'));
	}
	/**
	 * Opens a folder.
	 * @returns How many emails it holds, the number the next one gets, and the number that changes when all others are void.
	 */
	async open(path: string): Promise<{ count: number; next: number; valid: number }> {
		this.folder = null;
		const r = await this.ask(['SELECT ', word(path)]);
		this.folder = path;
		const of = (re: RegExp) => Number(re.exec(r.lines.map((l) => l.text).join('\n'))?.[1] ?? 0);
		return { count: of(/^(\d+) EXISTS/im), next: of(/\[UIDNEXT (\d+)\]/i), valid: of(/\[UIDVALIDITY (\d+)\]/i) };
	}
	/** The numbers (UIDs) of the emails in the open folder that fit, lowest first. */
	async search(parts: Array<string | Buffer>): Promise<number[]> {
		const r = await this.ask(['UID SEARCH ', ...parts]);
		return r.lines.filter((l) => /^SEARCH\b/i.test(l.text)).flatMap((l) => l.values.slice(1).map(Number)).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
	}
	/** What is asked about these emails of the open folder, by UID: each a map from what was asked, in capitals, to its value. */
	async fetch(uids: number[], what: string): Promise<Map<number, Map<string, Value>>> {
		const out = new Map<number, Map<string, Value>>();
		if (!uids.length) return out;
		const r = await this.ask([`UID FETCH ${ranges(uids)} (UID ${what})`]);
		for (const l of r.lines) {
			if (String(l.values[1]).toUpperCase() !== 'FETCH' || !Array.isArray(l.values[2])) continue;
			const m = new Map<string, Value>(), v = l.values[2];
			for (let i = 0; i + 1 < v.length; i += 2) m.set(str(v[i]).toUpperCase(), v[i + 1]);
			const uid = Number(m.get('UID'));
			if (uid > 0) out.set(uid, new Map([...(out.get(uid) ?? []), ...m]));
		}
		return out;
	}
	/** Puts marks on emails of the open folder, or takes them off. */
	async mark(uids: number[], marks: string[], on: boolean) {
		if (uids.length) await this.ask([`UID STORE ${ranges(uids)} ${on ? '+' : '-'}FLAGS.SILENT (${marks.join(' ')})`]);
	}
	/** Moves emails of the open folder to another one. */
	async move(uids: number[], to: string) {
		if (!uids.length) return;
		if (this.can.has('MOVE')) { await this.ask([`UID MOVE ${ranges(uids)} `, word(to)]); return; }
		await this.ask([`UID COPY ${ranges(uids)} `, word(to)]);
		await this.mark(uids, ['\\Deleted'], true);
		// Without UIDPLUS, EXPUNGE would also take what another program had marked: left marked, it is hidden everywhere.
		if (this.can.has('UIDPLUS')) await this.ask([`UID EXPUNGE ${ranges(uids)}`]);
	}
	/** Takes emails of the open folder away for good. Only for a draft that is replaced or sent. */
	async drop(uids: number[]) {
		if (!uids.length) return;
		await this.mark(uids, ['\\Deleted'], true);
		if (this.can.has('UIDPLUS')) await this.ask([`UID EXPUNGE ${ranges(uids)}`]);
	}
	/** Puts an email into a folder. Answers its UID there, where the server says it. */
	async add(path: string, mail: Buffer, marks: string[]): Promise<number | null> {
		const r = await this.ask(['APPEND ', word(path), ` (${marks.join(' ')}) `, mail]);
		return Number(/\[APPENDUID \d+ (\d+)\]/i.exec(r.text)?.[1] ?? 0) || null;
	}
}

/** A value as text. Bytes are read as UTF-8 where they are, else letter by letter. */
export function str(v: Value | undefined): string {
	if (typeof v === 'string') return v;
	return Buffer.isBuffer(v) ? v.toString('utf8') : '';
}
/** 1,2,3,7 as `1:3,7`: a question about 2,000 emails stays short. */
export function ranges(uids: number[]): string {
	const s = [...new Set(uids)].sort((a, b) => a - b), out: string[] = [];
	for (let i = 0; i < s.length;) {
		let j = i;
		while (s[j + 1] === s[j] + 1) j++;
		out.push(i === j ? `${s[i]}` : `${s[i]}:${s[j]}`);
		i = j + 1;
	}
	return out.join(',');
}
/** What went wrong on the way, in words somebody can act on. */
export function netWords(e: { code?: string; message?: string }): string {
	const c = e.code ?? '';
	if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'No mail server has that name. Check it for a typing mistake.';
	if (c === 'ECONNREFUSED') return 'Nothing answers on that port. Check the server’s name and port.';
	if (c === 'ETIMEDOUT' || c === 'EHOSTUNREACH' || c === 'ENETUNREACH') return 'The mail server couldn’t be reached.';
	if (c === 'EINSIDE') return 'That address leads to the server’s own network, not a mail server.';
	if (/CERT|TLS|SSL|ALTNAME/i.test(`${c} ${e.message ?? ''}`)) return 'The mail server’s certificate couldn’t be trusted, or it doesn’t speak TLS on that port.';
	return 'The connection to the mail server broke off.';
}
