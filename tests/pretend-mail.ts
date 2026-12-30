// A mail server that only pretends: IMAP and SMTP on this computer, for the tests of Mailboxes. It keeps its folders in
// memory, and what is sent to somebody who has a mailbox here lands in their inbox. No real mail server is ever asked.
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

export interface Kept { uid: number; raw: Buffer; flags: Set<string>; at: Date }
export interface Account { address: string; pass: string; token?: string; folders: Map<string, { marks: string[]; mails: Kept[]; next: number; valid: number }> }

const head = (raw: Buffer) => { const i = raw.indexOf('\r\n\r\n'); return i < 0 ? { head: raw.toString('latin1'), body: Buffer.alloc(0) } : { head: raw.subarray(0, i).toString('latin1'), body: raw.subarray(i + 4) }; };
const headerOf = (h: string, name: string) => new RegExp(`^${name}:((?:.*(?:\r\n[ \t].*)*))`, 'im').exec(h)?.[1].replace(/\r\n\s+/g, ' ').trim() ?? '';
interface Node { type: string; params: Record<string, string>; encoding: string; file: string; attached: boolean; body: Buffer; kids: Node[] }
function tree(raw: Buffer): Node {
	const { head: h, body } = head(raw), ct = headerOf(h, 'Content-Type') || 'text/plain', cd = headerOf(h, 'Content-Disposition');
	const params: Record<string, string> = {};
	for (const m of ct.matchAll(/;\s*([\w-]+)=(?:"([^"]*)"|([^;\s]+))/g)) params[m[1].toLowerCase()] = m[2] ?? m[3];
	const n: Node = { type: ct.split(';')[0].trim().toLowerCase(), params, encoding: headerOf(h, 'Content-Transfer-Encoding') || '7bit', file: /filename="?([^";]+)"?/.exec(cd)?.[1] ?? '', attached: /^attachment/i.test(cd), body, kids: [] };
	if (n.type.startsWith('multipart/')) {
		const text = body.toString('latin1'), parts = text.split(new RegExp(`(?:^|\r\n)--${params.boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \t]*(?:\r\n|$)`));
		n.kids = parts.slice(1, -1).map((p) => tree(Buffer.from(p, 'latin1')));
	}
	return n;
}
const q = (s: string) => (s ? `"${s.replace(/["\\]/g, '\\$&')}"` : 'NIL');
function structure(n: Node): string {
	if (n.kids.length) return `(${n.kids.map(structure).join('')} ${q(n.type.split('/')[1].toUpperCase())})`;
	const [a, b] = n.type.split('/'), p = Object.entries(n.params).filter(([k]) => k !== 'boundary');
	return `(${q(a.toUpperCase())} ${q(b.toUpperCase())} ${p.length ? `(${p.map(([k, v]) => `${q(k)} ${q(v)}`).join(' ')})` : 'NIL'} NIL NIL ${q(n.encoding.toUpperCase())} ${n.body.length}${a === 'text' ? ' 1' : ''} NIL ${n.file ? `("${n.attached ? 'ATTACHMENT' : 'INLINE'}" ("FILENAME" ${q(n.file)}))` : 'NIL'} NIL)`;
}
function piece(raw: Buffer, at: string): Buffer {
	let n = tree(raw);
	if (!n.kids.length) return at === '1' ? n.body : Buffer.alloc(0);
	for (const i of at.split('.')) { if (!n.kids[Number(i) - 1]) return Buffer.alloc(0); n = n.kids[Number(i) - 1]; }
	return n.body;
}

export class PretendMail {
	imapPort = 0; smtpPort = 0;
	/** Every question asked, without passwords, and every email sent. */
	asked: string[] = []; sent: Array<{ from: string; to: string[]; raw: string }> = [];
	/** Set to turn things away: a password that changed, a server that is down. */
	refuse = false; bounce = ''; dropAfterData = false;
	accounts: Account[] = [];
	#servers: Server[] = []; #socks = new Set<Socket>();
	#caps: string;
	constructor(o: { caps?: string } = {}) { this.#caps = o.caps ?? 'IMAP4rev1 SPECIAL-USE LIST-EXTENDED MOVE UIDPLUS AUTH=XOAUTH2 SASL-IR'; }
	add(address: string, pass: string, o: { token?: string; folders?: Record<string, string[]> } = {}): Account {
		const f = o.folders ?? { INBOX: [], Drafts: ['\\Drafts'], 'Sent Messages': ['\\Sent'], Archive: ['\\Archive'], Trash: ['\\Trash'], Junk: ['\\Junk'], Vendors: [] };
		const a: Account = { address, pass, token: o.token, folders: new Map(Object.entries(f).map(([k, marks]) => [k, { marks, mails: [], next: 1, valid: 7 }])) };
		this.accounts.push(a);
		return a;
	}
	/** Puts an email into a folder. */
	put(a: Account, folder: string, raw: string | Buffer, o: { flags?: string[]; at?: Date } = {}): number {
		const f = a.folders.get(folder)!, uid = f.next++;
		f.mails.push({ uid, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n')), flags: new Set(o.flags ?? []), at: o.at ?? new Date() });
		return uid;
	}
	async start() {
		const listen = (on: (c: Socket) => void) => new Promise<number>((done) => { const s = createServer((c) => { this.#socks.add(c); c.on('error', () => {}); c.on('close', () => this.#socks.delete(c)); on(c); }); this.#servers.push(s); s.listen(0, '127.0.0.1', () => done((s.address() as AddressInfo).port)); });
		this.imapPort = await listen((c) => this.#imap(c)); this.smtpPort = await listen((c) => this.#smtp(c));
		return this;
	}
	async stop() { for (const c of this.#socks) c.destroy(); await Promise.all(this.#servers.map((s) => new Promise((done) => s.close(done)))); }
	/** Cuts every open connection, as a server does after a while. */
	cut() { for (const c of this.#socks) c.destroy(); }

	#imap(c: Socket) {
		let me: Account | null = null, at: string | null = null, buf = Buffer.alloc(0), want = -1, line: Array<string | Buffer> = [], xo = '';
		const say = (s: string | Buffer) => c.write(typeof s === 'string' ? Buffer.from(s, 'latin1') : s);
		say(`* OK [CAPABILITY ${this.#caps}] ready\r\n`);
		const inSet = (set: string, uid: number, last: number) => set.split(',').some((r) => { const [a, b] = r.split(':').map((x) => (x === '*' ? last : Number(x))); return b === undefined ? uid === a : uid >= Math.min(a, b) && uid <= Math.max(a, b); });
		const run = (parts: Array<string | Buffer>) => {
			const words: string[] = [], bytes: Buffer[] = [];
			// Quoted words and literals become §n§, so the question reads as one line.
			const text = parts.map((p) => (typeof p === 'string' ? p.replace(/"((?:[^"\\]|\\.)*)"/g, (_, w: string) => (words.push(w.replace(/\\(.)/g, '$1')), `\u0001${words.length - 1}\u0001`)) : (words.push(p.toString('utf8')), bytes.push(p), `\u0001${words.length - 1}\u0001`))).join('');
			const arg = (s: string) => /\u0001(\d+)\u0001/.exec(s) ? words[Number(/\u0001(\d+)\u0001/.exec(s)![1])] : s;
			if (xo) { const t = xo; xo = ''; return say(`${t} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`); }
			const [tag, ...rest] = text.split(' '), verb = rest[0]?.toUpperCase() ?? '', all = rest.join(' ');
			this.asked.push(verb === 'LOGIN' ? 'LOGIN' : verb === 'AUTHENTICATE' ? 'AUTHENTICATE' : all.replace(/\u0001(\d+)\u0001/g, (_, i: string) => JSON.stringify(words[Number(i)].slice(0, 60))));
			const ok = (m = 'done') => say(`${tag} OK ${m}\r\n`), no = (m: string) => say(`${tag} NO ${m}\r\n`);
			if (verb === 'CAPABILITY') { say(`* CAPABILITY ${this.#caps}\r\n`); return ok(); }
			if (verb === 'LOGOUT') { say('* BYE\r\n'); ok(); return c.end(); }
			if (verb === 'LOGIN') {
				me = this.refuse ? null : this.accounts.find((a) => a.address === arg(rest[1]) && a.pass === arg(rest[2])) ?? null;
				return me ? ok(`[CAPABILITY ${this.#caps}] hello`) : no('[AUTHENTICATIONFAILED] Wrong password');
			}
			if (verb === 'AUTHENTICATE') {
				const m = /user=([^\u0001]*)\u0001auth=Bearer ([^\u0001]*)/.exec(Buffer.from(rest[2] ?? '', 'base64').toString());
				me = this.refuse ? null : this.accounts.find((a) => a.address === m?.[1] && a.token === m?.[2]) ?? null;
				if (me) return ok('hello');
				xo = tag; return say('+ eyJzdGF0dXMiOiI0MDEifQ==\r\n');
			}
			if (!me) return no('Sign in first');
			if (verb === 'LIST') { for (const [name, f] of me.folders) say(`* LIST (${f.marks.join(' ')}) "/" "${name}"\r\n`); return ok(); }
			if (verb === 'SELECT') {
				const f = me.folders.get(arg(rest[1]));
				if (!f) return no('[NONEXISTENT] No such folder');
				at = arg(rest[1]);
				say(`* ${f.mails.length} EXISTS\r\n* OK [UIDVALIDITY ${f.valid}] ok\r\n* OK [UIDNEXT ${f.next}] ok\r\n`);
				return ok('[READ-WRITE] open');
			}
			if (verb === 'APPEND') {
				const f = me.folders.get(arg(rest[1]));
				if (!f) return no('[TRYCREATE] No such folder');
				const uid = this.put(me, arg(rest[1]), bytes[bytes.length - 1], { flags: /\(([^)]*)\)/.exec(all)?.[1].split(' ').filter(Boolean) });
				return ok(`[APPENDUID ${f.valid} ${uid}] kept`);
			}
			const f = at === null ? undefined : me.folders.get(at);
			if (verb !== 'UID' || !f) return say(`${tag} BAD what?\r\n`);
			const does = rest[1].toUpperCase(), last = f.mails[f.mails.length - 1]?.uid ?? 0, set = rest[2], some = () => f.mails.filter((m) => inSet(set, m.uid, last));
			if (does === 'SEARCH') {
				let hits = f.mails; const w = rest.slice(2);
				for (let i = 0; i < w.length; i++) {
					const k = w[i].toUpperCase();
					if (k === 'UID') { const s = w[++i]; hits = hits.filter((m) => inSet(s, m.uid, last)); }
					else if (k === 'SINCE') { const d = new Date(`${w[++i]} UTC`); hits = hits.filter((m) => m.at >= d); }
					else if (k === 'UNSEEN') hits = hits.filter((m) => !m.flags.has('\\Seen'));
					else if (k === 'FLAGGED') hits = hits.filter((m) => m.flags.has('\\Flagged'));
					else if (k === 'TEXT') { const t = arg(w[++i]).toLowerCase(); hits = hits.filter((m) => m.raw.toString('utf8').toLowerCase().includes(t)); }
					else if (k === 'CHARSET') i++;
				}
				say(`* SEARCH${hits.map((m) => ` ${m.uid}`).join('')}\r\n`); return ok();
			}
			if (does === 'FETCH') {
				for (const m of some()) {
					const out: Buffer[] = [Buffer.from(`* ${f.mails.indexOf(m) + 1} FETCH (UID ${m.uid}`)];
					if (/FLAGS/.test(all)) out.push(Buffer.from(` FLAGS (${[...m.flags].join(' ')})`));
					if (/INTERNALDATE/.test(all)) { const [, wd, d, mo, y, t] = /^(\w+), (\d+) (\w+) (\d+) ([\d:]+)/.exec(m.at.toUTCString())!; void wd; out.push(Buffer.from(` INTERNALDATE "${d}-${mo}-${y} ${t} +0000"`)); }
					if (/RFC822\.SIZE/.test(all)) out.push(Buffer.from(` RFC822.SIZE ${m.raw.length}`));
					if (/BODYSTRUCTURE/.test(all)) out.push(Buffer.from(` BODYSTRUCTURE ${structure(tree(m.raw))}`, 'latin1'));
					for (const b of all.matchAll(/BODY\.PEEK\[([^\]]*)\](?:<(\d+)\.(\d+)>)?/g)) {
						let x: Buffer;
						if (b[1] === '') x = m.raw;
						else if (/^HEADER/i.test(b[1])) { const names = /\(([^)]*)\)/.exec(b[1])?.[1].toLowerCase().split(' ') ?? []; x = Buffer.from(`${head(m.raw).head.split(/\r\n(?![ \t])/).filter((l) => names.includes(l.split(':')[0].toLowerCase())).join('\r\n')}\r\n\r\n`, 'latin1'); }
						else x = piece(m.raw, b[1]);
						if (b[2]) x = x.subarray(Number(b[2]), Number(b[2]) + Number(b[3]));
						out.push(Buffer.from(` BODY[${b[1]}]${b[2] ? `<${b[2]}>` : ''} {${x.length}}\r\n`), x);
					}
					out.push(Buffer.from(')\r\n'));
					say(Buffer.concat(out));
				}
				return ok();
			}
			if (does === 'STORE') { const on = rest[3].startsWith('+'), marks = /\(([^)]*)\)/.exec(all)![1].split(' '); for (const m of some()) for (const k of marks) if (on) m.flags.add(k); else m.flags.delete(k); return ok(); }
			if (does === 'MOVE' || does === 'COPY') {
				const to = me.folders.get(arg(rest[3]));
				if (!to) return no('[TRYCREATE] No such folder');
				for (const m of some()) to.mails.push({ ...m, flags: new Set(m.flags), uid: to.next++ });
				if (does === 'MOVE') f.mails = f.mails.filter((m) => !inSet(set, m.uid, last));
				return ok();
			}
			if (does === 'EXPUNGE') { f.mails = f.mails.filter((m) => !(m.flags.has('\\Deleted') && inSet(set, m.uid, last))); return ok(); }
			say(`${tag} BAD what?\r\n`);
		};
		c.on('data', (d) => {
			buf = Buffer.concat([buf, d as Buffer]);
			for (;;) {
				if (want >= 0) { if (buf.length < want) return; line.push(Buffer.from(buf.subarray(0, want))); buf = buf.subarray(want); want = -1; }
				const e = buf.indexOf('\r\n');
				if (e < 0) return;
				const s = buf.subarray(0, e).toString('latin1'); buf = buf.subarray(e + 2);
				const lit = /\{(\d+)\}$/.exec(s);
				if (lit) { line.push(s.slice(0, lit.index)); want = Number(lit[1]); say('+ go on\r\n'); continue; }
				line.push(s); const whole = line; line = []; run(whole);
			}
		});
	}
	#smtp(c: Socket) {
		let data = false, buf = '', from = '', to: string[] = [], mine: Account | null = null, asks = 0, user = '';
		c.write('220 pretend\r\n');
		const signed = (a: Account | undefined) => { mine = this.refuse ? null : a ?? null; c.write(mine ? '235 ok\r\n' : '535 5.7.8 Wrong password\r\n'); };
		c.on('data', (d) => {
			buf += d.toString('latin1');
			for (;;) {
				if (data) {
					const e = buf.indexOf('\r\n.\r\n');
					if (e < 0) return;
					const raw = buf.slice(0, e + 2).replace(/^\.\./gm, '.'); buf = buf.slice(e + 5); data = false;
					if (this.dropAfterData) { c.destroy(); return; }
					this.sent.push({ from, to, raw: Buffer.from(raw, 'latin1').toString('utf8') });
					for (const a of this.accounts) if (to.includes(a.address)) this.put(a, 'INBOX', Buffer.from(raw, 'latin1'));
					c.write('250 taken\r\n'); continue;
				}
				const e = buf.indexOf('\r\n');
				if (e < 0) return;
				const l = buf.slice(0, e), cmd = l.slice(0, 4).toUpperCase(); buf = buf.slice(e + 2);
				if (asks === 1) { user = Buffer.from(l, 'base64').toString(); asks = 2; c.write('334 UGFzc3dvcmQ6\r\n'); }
				else if (asks === 2) { asks = 0; const p = Buffer.from(l, 'base64').toString(); signed(this.accounts.find((a) => a.address === user && a.pass === p)); }
				else if (cmd === 'EHLO') c.write('250-pretend\r\n250-AUTH PLAIN LOGIN XOAUTH2\r\n250 8BITMIME\r\n');
				else if (/^AUTH PLAIN /i.test(l)) { const [, u, p] = Buffer.from(l.slice(11), 'base64').toString().split('\0'); signed(this.accounts.find((a) => a.address === u && a.pass === p)); }
				else if (/^AUTH LOGIN/i.test(l)) { asks = 1; c.write('334 VXNlcm5hbWU6\r\n'); }
				else if (/^AUTH XOAUTH2 /i.test(l)) { const m = /user=([^\u0001]*)\u0001auth=Bearer ([^\u0001]*)/.exec(Buffer.from(l.slice(13), 'base64').toString()); signed(this.accounts.find((a) => a.address === m?.[1] && a.token === m?.[2])); }
				else if (cmd === 'MAIL') { from = /<([^>]*)>/.exec(l)?.[1] ?? ''; to = []; c.write(mine ? '250 ok\r\n' : '530 Sign in first\r\n'); }
				else if (cmd === 'RCPT') { const t = /<([^>]*)>/.exec(l)?.[1] ?? ''; if (this.bounce && t === this.bounce) c.write('550 No such person\r\n'); else { to.push(t); c.write('250 ok\r\n'); } }
				else if (cmd === 'DATA') { data = true; c.write('354 go\r\n'); }
				else if (cmd === 'QUIT') { c.end('221 bye\r\n'); return; }
				else c.write('250 ok\r\n');
			}
		});
	}
}

/** An email as a mail program writes it. */
export const mail = (o: { from: string; to: string; subject: string; text: string; id?: string; re?: string[]; cc?: string; more?: string; html?: string; file?: { name: string; type: string; body: string }; at?: Date }) => {
	const top = [`From: ${o.from}`, `To: ${o.to}`, ...(o.cc ? [`Cc: ${o.cc}`] : []), `Subject: ${o.subject}`, `Date: ${(o.at ?? new Date()).toUTCString().replace('GMT', '+0000')}`, ...(o.id ? [`Message-ID: <${o.id}>`] : []), ...(o.re?.length ? [`In-Reply-To: <${o.re[o.re.length - 1]}>`, `References: ${o.re.map((r) => `<${r}>`).join(' ')}`] : []), ...(o.more ? [o.more] : []), 'MIME-Version: 1.0'];
	const words = `Content-Type: text/plain; charset=utf-8\n\n${o.text}`;
	const alt = o.html ? `Content-Type: multipart/alternative; boundary=ALT\n\n--ALT\n${words}\n--ALT\nContent-Type: text/html; charset=utf-8\n\n${o.html}\n--ALT--` : words;
	return `${top.join('\n')}\n${o.file ? `Content-Type: multipart/mixed; boundary=MIX\n\n--MIX\n${alt}\n--MIX\nContent-Type: ${o.file.type}; name="${o.file.name}"\nContent-Disposition: attachment; filename="${o.file.name}"\nContent-Transfer-Encoding: base64\n\n${Buffer.from(o.file.body).toString('base64')}\n--MIX--` : alt}\n`;
};
