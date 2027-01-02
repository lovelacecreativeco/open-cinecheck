// The pages of a mailbox: the list of a folder, one conversation, writing, and what a person sets for themselves. Every
// one asks for the signed-in person's own mailbox; the only thing somebody else's mail is ever read from is what they shared.
import type { DocumentPart, MailServer, PageContext, PluginFileOut, PluginPage } from '../../lib/plugin-api.ts';
import { whenYearText } from '../../lib/format.ts';
import { bytesWords } from '../../lib/images.ts';
import { moreOf } from '../../lib/more.ts';
import { intOf, refuse } from '../kit.ts';
import { answerOnly, wordsPart } from './mime.ts';
import { dropLabel, fits, hasRule, LABEL_ACTS, labelsOf, saveLabel, tag, tagWhatIsHere, TONES, type LabelAct, type Rule } from './labels.ts';
import { ImapError } from './imap.ts';
import { addresses, begin, discard, dropTemplate, filled, HOLES, saveBox, saveDraft, saveTemplate, send, sendingProblem, templatesOf, type From, type Writing } from './send.ts';
import { aboutFor, share, sharedAbout, sharedOf, unshare, type Shared, type SharedMail } from './share.ts';
import { act, ACT_WORDS, isFile, placeOf, searchThere, syncBox, wordsFor, type Act } from './sync.ts';
import { B, boxesOf, boxOf, BOXES, dropBox, F, guessServers, H, HM, ID, isThread, keepBox, letGo, listed, M, no, piecesOf, serverFor, serviceOf, SERVICES, shownName, Stopped, T, went, why, type Box, type Folder, type Mail } from './store.ts';

const KINDS = ['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash', 'other'];
export const KIND_NAMES: Record<string, string> = { inbox: 'Inbox', sent: 'Sent', drafts: 'Drafts', archive: 'Archive', junk: 'Junk', trash: 'Trash' };
const nameOf = (f: Folder) => KIND_NAMES[f.kind] ?? f.name;
const id = (v: string | null) => (v && /^\d{1,12}$/.test(v) ? Number(v) : null);
const text = (f: FormData, k: string) => { const v = f.get(k); return typeof v === 'string' ? v : ''; };
const said = (r: { ok: true } | { ok: false; message: string; field?: string }, message: string, values?: Record<string, string>) =>
	(r.ok ? { ok: true, message } : { ok: false, message: r.message, ...(r.field ? { errors: { [r.field]: r.message } } : {}), ...(values ? { values } : {}) });
/** Name marks are the same for LIKE on both databases: a % or _ somebody typed is only that letter. */
const like = (w: string) => `%${w.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
/** Whole names for one or two people, first names in a longer row. */
const shorten = (l: Array<[name: string, email: string]>): string[] => {
	const all = [...new Set(l.map(([n, e]) => n.replace(/^"|"$/g, '').trim() || e))];
	return all.length < 3 ? all : all.map((n) => (n.includes('@') ? n : n.split(/\s+/)[0]));
};

/** What every page of a mailbox shows: whose it is, its folders with how many are unread, and how it stands. */
async function around(ctx: PageContext, box: Box, folders: Folder[]) {
	const unread = new Map((await ctx.db.all<{ folder_id: number; n: number }>(
		`SELECT folder_id, count(DISTINCT thread) AS n FROM ${M} WHERE box_id = ? AND seen = 0 GROUP BY folder_id`, box.id
	)).map((r) => [Number(r.folder_id), Number(r.n)]));
	return {
		box: { id: Number(box.id), address: box.address, state: box.state, problem: box.problem, checked: box.checked_at, provider: box.provider },
		folders: folders.filter((f) => f.kind !== 'other' || f.name).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name)).map((f) =>
			({ id: Number(f.id), kind: f.kind, name: nameOf(f), unread: ['inbox', 'other', 'junk'].includes(f.kind) ? (unread.get(Number(f.id)) ?? 0) : 0, left: Number(f.left_over) }))
	};
}
const SENT: Record<string, string> = { 1: 'Sent.', 2: 'Sent. A copy couldn’t be put with your sent mail.' };
const label = (l: { id: number; name: string; tone: string }) => ({ id: l.id, name: l.name, tone: l.tone });

// ---------- a folder ----------

const SHOWS = ['', 'unread', 'starred', 'files', 'waiting'] as const;
const WAITS = `m.bulk = 0 AND NOT EXISTS (SELECT 1 FROM ${M} s JOIN ${F} sf ON sf.id = s.folder_id AND sf.kind = 'sent' WHERE s.box_id = m.box_id AND s.thread = m.thread AND s.at > m.at)`;
/** Conversations of a folder that fit, newest first: only their keys. */
async function threadsIn(ctx: PageContext, folder: Folder, o: { show: string; q: string; label: number | null }, most: number) {
	const where = ['m.folder_id = ?'], args: Array<string | number> = [Number(folder.id)];
	if (o.show === 'unread') where.push('m.seen = 0');
	if (o.show === 'starred') where.push('m.starred = 1');
	if (o.show === 'files') where.push('m.files > 0');
	if (o.show === 'waiting') where.push(WAITS);
	for (const w of o.q.split(/\s+/).filter(Boolean).slice(0, 8)) {
		where.push(
			`(lower(m.subject) LIKE ? ESCAPE '\\' OR lower(m.from_name) LIKE ? ESCAPE '\\' OR m.from_email LIKE ? ESCAPE '\\' OR lower(m.first_words) LIKE ? ESCAPE '\\' OR lower(m.people) LIKE ? ESCAPE '\\')`
		);
		args.push(...Array.from({ length: 5 }, () => like(w)));
	}
	if (o.label) { where.push(`EXISTS (SELECT 1 FROM ${T} t WHERE t.box_id = m.box_id AND t.thread = m.thread AND t.label_id = ?)`); args.push(o.label); }
	const from = `FROM ${M} m WHERE ${where.join(' AND ')}`, total = Number((await ctx.db.get<{ n: number }>(`SELECT count(DISTINCT m.thread) AS n ${from}`, ...args))?.n ?? 0);
	return {
		total,
		keys: (await ctx.db.all<{ thread: string }>(`SELECT m.thread, max(m.at) AS last ${from} GROUP BY m.thread ORDER BY last DESC, m.thread LIMIT ?`, ...args, most)).map((r) => r.thread)
	};
}
export const listPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams, place = await placeOf(ctx, id(p.get('box')), id(p.get('folder'))), ways = (await ctx.core.ownMail?.()) ?? [];
		if (!place.boxes.length) return { title: 'Mailboxes', none: true, ways: ways.map((w) => ({ id: w.id, label: w.label, problem: w.problem })), said: p.get('sso') };
		const kind = KIND_NAMES[p.get('is') ?? ''] ? p.get('is') : null;
		if (kind && place.box) place.folder = place.folders.find((f) => f.kind === kind) ?? place.folder;
		if (!place.box) return { redirect: `/p/${ID}` };
		let { folder } = place; const { box } = place;
		// The first look, and a folder that isn't read by itself, are fetched now; the rest comes every few minutes.
		if (box.state === 'on' && (!folder || !folder.checked_at || (folder.kind !== 'inbox' && folder.kind !== 'sent' && ctx.now.getTime() - new Date(folder.checked_at).getTime() > 120_000))) {
			await syncBox(ctx, box, { also: folder ? Number(folder.id) : undefined, seconds: 4 });
			const now = await placeOf(ctx, Number(box.id), folder ? Number(folder.id) : null);
			folder = now.folder; place.folders = now.folders; Object.assign(box, now.box ?? {});
		}
		const base = await around(ctx, box, place.folders), labels = await labelsOf(ctx.db, ctx.staffId);
		const show = SHOWS.find((s) => s === p.get('show')) ?? '', q = (p.get('q') ?? '').trim().slice(0, 100), on = labels.find((l) => l.id === id(p.get('label')))?.id ?? null;
		const all = {
			title: folder ? nameOf(folder) : 'Mailboxes', none: false, ...base,
			boxes: place.boxes.map((b) => ({ id: Number(b.id), address: b.address, stopped: b.state === 'stopped' })), labels: labels.map(label),
			show, q, label: on, connected: p.get('connected') === '1', said: p.get('sso'), sent: SENT[p.get('sent') ?? ''] ?? '',
			up: undefined as { label: string; href: string } | undefined
		};
		if (!folder) return { ...all, folder: null, rows: [], more: moreOf(ctx.url, 0, 'more', undefined, ctx.rowsAtATime) };
		const { total } = await threadsIn(ctx, folder, { show, q, label: on }, 1),
			more = moreOf(ctx.url, total, 'more', undefined, ctx.rowsAtATime),
			{ keys } = await threadsIn(ctx, folder, { show, q, label: on }, more.shown);
		const marks = keys.map(() => '?').join(', '), sent = folder.kind === 'sent' || folder.kind === 'drafts';
		const mails = keys.length ? await ctx.db.all<Mail>(`SELECT * FROM ${M} WHERE folder_id = ? AND thread IN (${marks}) ORDER BY at, id`, folder.id, ...keys) : [],
			by = Map.groupBy(mails, (m) => m.thread);
		const count = new Map(
			keys.length
				? (await ctx.db.all<{ thread: string; n: number }>(
					`SELECT m.thread, count(DISTINCT m.message_id) AS n FROM ${M} m JOIN ${F} f ON f.id = m.folder_id WHERE m.box_id = ? AND f.kind NOT IN ('trash', 'junk', 'drafts') AND m.thread IN (${marks}) GROUP BY m.thread`,
					box.id, ...keys
				)).map((r) => [r.thread, Number(r.n)])
				: []
		);
		const tags = keys.length ? await ctx.db.all<{ thread: string; label_id: number }>(`SELECT thread, label_id FROM ${T} WHERE box_id = ? AND thread IN (${marks})`, box.id, ...keys) : [],
			shared = new Set(keys.length ? (await ctx.db.all<{ thread: string }>(`SELECT DISTINCT thread FROM ${H} WHERE box_id = ? AND thread IN (${marks})`, box.id, ...keys)).map((r) => r.thread) : []);
		return {
			...all, folder: { id: Number(folder.id), kind: folder.kind, name: nameOf(folder), left: Number(folder.left_over) }, more,
			rows: keys.map((k) => {
				const l = by.get(k)!,
					last = l[l.length - 1],
					who = shorten(sent ? went(last).to.map((x) => [x.name, x.email]) : l.map((m) => (m.from_email === box.address ? ['You', ''] : [shownName(m), m.from_email])));
				return {
					thread: k, id: Number(last.id), who: (sent ? 'To ' : '') + (who.slice(-3).join(', ') || 'nobody yet'),
					subject: l[0].subject || 'No subject', words: last.first_words, at: last.at, count: count.get(k) ?? l.length,
					unread: l.some((m) => !Number(m.seen)), star: l.some((m) => Number(m.starred)), files: l.some((m) => Number(m.files)),
					shared: shared.has(k),
					labels: tags.filter((t) => t.thread === k).flatMap((t) => labels.filter((x) => x.id === Number(t.label_id)).map(label))
				};
			})
		};
	},
	actions: {
		async check(ctx) {
			const place = await placeOf(ctx, id(ctx.url.searchParams.get('box')), id(ctx.url.searchParams.get('folder')));
			if (!place.box) return refuse('That mailbox isn’t connected any more.');
			if (place.box.state === 'stopped') return refuse(place.box.problem);
			const r = await syncBox(ctx, place.box, { also: place.folder ? Number(place.folder.id) : undefined, seconds: 15 });
			return r.ok ? { ok: true, message: r.came ? `${r.came} new ${r.came === 1 ? 'email' : 'emails'}.` : 'Nothing new.' } : refuse(r.message);
		},
		async do(ctx) {
			const place = await placeOf(ctx, id(ctx.url.searchParams.get('box')), id(ctx.url.searchParams.get('folder')));
			if (!place.box || !place.folder) return refuse('That mailbox isn’t connected any more.');
			return doTo(ctx, place.box, Number(place.folder.id), ctx.form.getAll('thread').filter((t): t is string => typeof t === 'string' && isThread(t)));
		},
		async deeper(ctx) {
			const place = await placeOf(ctx, null, id(ctx.url.searchParams.get('folder'))), q = text(ctx.form, 'q').trim().slice(0, 100);
			if (!place.box || !place.folder) return refuse('That mailbox isn’t connected any more.');
			if (q.length < 2) return refuse('Write what to look for first.');
			const r = await searchThere(ctx, place.box, place.folder, q);
			return r.ok
				? {
					ok: true,
					message: r.found
						? `${r.found} older ${r.found === 1 ? 'email' : 'emails'} found and put in the list. Those that hold the words only further down don’t show while the search is on: clear it to see them by date.`
						: 'Nothing older holds those words.'
				}
				: refuse(r.message);
		}
	}
};
/** One press on ticked conversations, or on the one that is open: `do` says what. */
async function doTo(ctx: PageContext & { form: FormData }, box: Box, folder: number | null, threads: string[]) {
	const what = text(ctx.form, 'do'), n = (c: number) => `${c} ${c === 1 ? 'conversation' : 'conversations'}`;
	if (!threads.length) return refuse('Tick a conversation first.');
	if (what === 'label' || what === 'unlabel') {
		const one = intOf(ctx.form, 'label') ?? id(ctx.url.searchParams.get('l')), r = await tag(ctx, box, threads, one ?? 0, what === 'label');
		return r.ok ? { ok: true, message: what === 'label' ? 'The label is on.' : 'The label is off.' } : refuse(one ? r.message : 'Choose a label first.');
	}
	if (!(what in ACT_WORDS)) return refuse('Choose what to do.');
	const r = await act(ctx, box, folder, threads, what as Act, intOf(ctx.form, 'to') ?? undefined);
	return r.ok ? { ok: true, message: r.count ? `${ACT_WORDS[what as Act][0]}${threads.length > 1 ? `: ${n(r.count)}` : ''}.` : 'Nothing to change.', done: what } : refuse(r.message);
}

// ---------- one conversation ----------

/** The emails of a conversation, one each, oldest first; the trash and junk only when somebody is there. */
async function conversation(ctx: PageContext, box: Box, thread: string, folder: Folder | null): Promise<Array<Mail & { kind: string }>> {
	const out = folder && ['trash', 'junk'].includes(folder.kind) ? [] : ['trash', 'junk'];
	const l = await ctx.db.all<Mail & { kind: string }>(
		`SELECT m.*, f.kind FROM ${M} m JOIN ${F} f ON f.id = m.folder_id WHERE m.box_id = ? AND m.thread = ?${out.length ? ` AND f.kind NOT IN ('trash', 'junk')` : ''} ORDER BY m.at, m.id`,
		box.id, thread
	);
	return [...Map.groupBy(l, (m) => m.message_id).values()].map((x) => x.find((m) => Number(m.folder_id) === Number(folder?.id)) ?? x[0]);
}
const READ_AT_ONCE = 20;
/** One email as somebody reads it: who, when, its words without what it answers, and its files. */
function shown(m: Mail & { kind: string }, box: Box, w: string | undefined) {
	const s = answerOnly(w ?? m.first_words), pieces = piecesOf(m), own = wordsPart(pieces), g = went(m);
	return {
		id: Number(m.id), from: shownName(m), email: m.from_email, mine: m.from_email === box.address, draft: m.kind === 'drafts',
		to: [...g.to, ...g.cc].map((x) => (x.email === box.address ? 'you' : x.name || x.email)).join(', '),
		full: { to: g.to, cc: g.cc, bcc: g.bcc ?? [] }, at: m.at, words: s.said, before: s.before, part: w === undefined,
		files: pieces.filter((x) => isFile(x, own)).map((x) => ({ part: x.part, name: x.filename || x.type, size: Math.round(x.encoding.toLowerCase() === 'base64' ? x.size * 0.74 : x.size) }))
	};
}
/** The most emails in one file: the newest of a longer conversation. */
const ON_PAPER = 100;
/**
 * A conversation to print: every email in order, as words. What an email answers is on it once, where that email stands;
 * only the first brings what came before it along. Only the person's own mailbox, as on the page.
 */
export async function conversationPdf(ctx: PageContext): Promise<PluginFileOut> {
	const p = ctx.url.searchParams, place = await placeOf(ctx, id(p.get('box')), id(p.get('folder'))), thread = p.get('thread');
	const all = place.box && isThread(thread) ? await conversation(ctx, place.box, thread, p.get('folder') ? place.folder : null) : [];
	if (!place.box || !all.length) return { filename: 'no-conversation.txt', type: 'text/plain', body: '', missing: 'That conversation isn’t here any more.' };
	const { box } = place, mails = all.slice(-ON_PAPER);
	let words = new Map<number, string>(), problem = box.state === 'stopped' ? box.problem : '';
	if (!problem) try { words = await wordsFor(ctx, box, mails); } catch (e) { problem = why(e); }
	const people = (l: Array<{ name: string; email: string }>) => l.map((x) => (x.name ? `${x.name} <${x.email}>` : x.email)).join(', ');
	const parts = mails.map((m, i): DocumentPart => {
		const s = shown(m, box, words.get(Number(m.id)));
		return {
			heading: `${s.from}, ${whenYearText(s.at)}${s.draft ? ' (draft, not sent)' : ''}`,
			text: [
				...(s.email && s.email !== s.from ? [`From ${s.email}`] : []), ...([['To', s.full.to], ['Cc', s.full.cc], ['Bcc', s.full.bcc]] as const).filter(([, l]) => l.length).map(([k, l]) => `${k} ${people(l)}`),
				...(s.files.length ? [`Files: ${s.files.map((f) => `${f.name} (${bytesWords(f.size)})`).join(', ')}`] : [])
			].join('\n'),
			body: [s.words || (s.part ? '' : 'There are no words in it.'), ...(i === 0 && s.before ? ['', 'What came before:', s.before] : [])].join('\n').trim()
		};
	});
	const r = await ctx.core.document({
		kind: 'conversation', title: 'Conversation', parties: [{ label: 'About', lines: [all[0].subject || 'No subject'] }],
		facts: [{ label: 'Mailbox', value: box.address }, { label: 'Emails', value: String(mails.length) }, { label: 'Printed', value: whenYearText(ctx.now) }],
		...(problem || all.length > mails.length
			? { intro: [problem ? `Only the first words of each email are here: ${problem}` : '', all.length > mails.length ? `The newest ${mails.length} of ${all.length} emails.` : ''].filter(Boolean).join(' ') }
			: {}), parts
	});
	return r.ok ? { filename: 'conversation.pdf', type: 'application/pdf', body: r.pdf } : { filename: 'conversation-not-made.txt', type: 'text/plain', body: r.message };
}
export const readPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams, place = await placeOf(ctx, id(p.get('box')), id(p.get('folder'))), thread = p.get('thread');
		if (!place.box || !isThread(thread)) return { redirect: `/p/${ID}` };
		const { box } = place, folder = p.get('folder') ? place.folder : null, mails = await conversation(ctx, box, thread, folder);
		if (!mails.length) return { redirect: `/p/${ID}?box=${box.id}` };
		const full = p.get('all') === '1' ? mails : mails.slice(-READ_AT_ONCE);
		let words = new Map<number, string>(), problem = box.state === 'stopped' ? box.problem : '';
		if (!problem) try {
			words = await wordsFor(ctx, box, full);
			if (mails.some((m) => !Number(m.seen))) await act(ctx, box, null, [thread], 'read');
		} catch (e) { problem = why(e); }
		const labels = await labelsOf(ctx.db, ctx.staffId),
			on = new Set((await ctx.db.all<{ label_id: number }>(`SELECT label_id FROM ${T} WHERE box_id = ? AND thread = ?`, box.id, thread)).map((r) => Number(r.label_id))),
			others = [...new Set(mails.flatMap((m) => [m.from_email, ...went(m).to.map((x) => x.email), ...went(m).cc.map((x) => x.email)]))].filter((e) => e && e !== box.address);
		const q = (p.get('about') ?? '').trim().slice(0, 80),
			base = await around(ctx, box, place.folders),
			at = folder ?? place.folders.find((f) => Number(f.id) === Number(mails[mails.length - 1].folder_id))!;
		const makes = (await makers(ctx)).map((m) => ({ plugin: m.plugin, key: m.key, label: m.label }));
		return {
			title: mails[0].subject || 'No subject', ...base, thread, folder: {
				id: Number(at.id), kind: at.kind, name: nameOf(at)
			}, here: Number(folder?.id ?? 0), problem, sent: SENT[p.get('sent') ?? ''] ?? '', before: mails.length - full.length,
			star: mails.some((m) => Number(m.starred)), labels: labels.map((l) => ({ ...label(l), on: on.has(l.id) })), up: { label: nameOf(at), href: `/p/${ID}?folder=${at.id}` }, makes,
			shared: (await sharedOf(ctx.db, Number(box.id), thread)).map((h) => ({ id: Number(h.id), label: h.about_label })), about: (await aboutFor(ctx, others.slice(0, 20), q)).map((a) =>
				({ key: `${a.kind}:${a.id}`, label: a.label })), aboutQ: q,
			mails: full.map((m, i) => ({ ...shown(m, box, words.get(Number(m.id))), open: i === full.length - 1 || !Number(m.seen) }))
		};
	},
	actions: {
		async do(ctx) {
			const p = ctx.url.searchParams, place = await placeOf(ctx, id(p.get('box')), id(p.get('folder'))), thread = p.get('thread');
			if (!place.box || !isThread(thread)) return refuse('That conversation isn’t here any more.');
			const r = await doTo(ctx, place.box, p.get('folder') ? Number(place.folder?.id) : null, [thread]);
			// Moved away or marked unread: back to the list, or opening it again would mark it as read.
			return r.ok && 'done' in r && ['archive', 'trash', 'junk', 'move', 'unread'].includes(String(r.done))
				? { redirect: `/p/${ID}?${place.folder ? `folder=${place.folder.id}` : `box=${place.box.id}`}` }
				: r;
		},
		async share(ctx) {
			const p = ctx.url.searchParams, box = await boxOf(ctx.db, ctx.staffId, id(p.get('box')) ?? 0), thread = p.get('thread'), key = text(ctx.form, 'about');
			if (!box || !isThread(thread)) return refuse('That conversation isn’t here any more.');
			const mails = await conversation(ctx, box, thread, null),
				others = mails.flatMap((m) => [m.from_email, ...went(m).to.map((x) => x.email), ...went(m).cc.map((x) => x.email)]).filter((e) => e !== box.address);
			const a = (await aboutFor(ctx, others.slice(0, 60), text(ctx.form, 'q').trim().slice(0, 80))).find((x) => `${x.kind}:${x.id}` === key);
			if (!a) return refuse('Choose what it is about first.');
			return said(await share(ctx, box, thread, a), `Shared: it is on the page of ${a.label} now. What comes later in this conversation is shared too, until you stop.`);
		},
		async unshare(ctx) { return said(await unshare(ctx, intOf(ctx.form, 'id') ?? 0, false), 'Not shared any more.'); },
		async make(ctx) {
			const p = ctx.url.searchParams, box = await boxOf(ctx.db, ctx.staffId, id(p.get('box')) ?? 0), thread = p.get('thread'), [plugin, key] = text(ctx.form, 'what').split(':');
			if (!box || !isThread(thread)) return refuse('That conversation isn’t here any more.');
			const m = (await makers(ctx)).find((x) => x.plugin === plugin && x.key === key),
				mails = await conversation(ctx, box, thread, null),
				other = [...mails].reverse().find((x) => x.from_email !== box.address);
			if (!m || !mails.length) return refuse('That can’t be made from here any more.');
			const to = went(mails[0]).to[0], who = other ? { name: shownName(other), email: other.from_email } : { name: to?.name ?? '', email: to?.email ?? '' };
			const r = (await ctx.core.use(plugin, 'mailMake', { key, name: who.name || who.email.split('@')[0], email: who.email, subject: mails[0].subject })) as {
				ok?: boolean; message?: string; href?: string; about?: { kind: string; id: number; label: string; href: string }
			} | null;
			if (!r?.ok || typeof r.href !== 'string') return refuse(r?.message ?? 'That didn’t work. Try again.');
			if (r.about && ctx.form.get('share') === 'yes') await share(ctx, box, thread, r.about);
			return { redirect: r.href };
		}
	}
};
/** What other plugins can make from an email (a contact, a deal): asked of every one that is installed. */
async function makers(ctx: PageContext): Promise<Array<{ plugin: string; key: string; label: string }>> {
	const out: Array<{ plugin: string; key: string; label: string }> = [];
	for (const plugin of await ctx.core.installed()) {
		if (plugin === ID) continue;
		const got = await ctx.core.use(plugin, 'mailMakes', {}).catch(() => null);
		if (Array.isArray(got)) for (const g of got as Array<{ key?: unknown; label?: unknown }>) if (typeof g?.key === 'string'
			&& typeof g.label === 'string') out.push({ plugin, key: g.key, label: g.label });
	}
	return out;
}

// ---------- writing ----------

const word = () => crypto.randomUUID();
/** What the form holds, with the files that were added. */
async function writing(f: FormData): Promise<Writing> {
	const files = [];
	for (const x of f.getAll('files')) if (typeof x !== 'string' && x.size) files.push({
		filename: x.name.replace(/[\\/:*?"<>|\r\n]+/g, '-').slice(-120) || 'file',
		type: /^[\w.+-]+\/[\w.+-]+$/.test(x.type) ? x.type : 'application/octet-stream', content: new Uint8Array(await x.arrayBuffer())
	});
	return {
		to: text(f, 'to'), cc: text(f, 'cc'), bcc: text(f, 'bcc'), subject: text(f, 'subject'), body: text(f, 'body'), files,
		carry: f.getAll('carry').filter((x): x is string => typeof x === 'string'), answers: intOf(f, 'answers'), draft: intOf(f, 'draft')
	};
}
const kept = (w: Writing, once: string) => ({ to: w.to, cc: w.cc, bcc: w.bcc, subject: w.subject, body: w.body, once, carry: w.carry.join(' ') });
export const writePage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams, boxes = (await boxesOf(ctx.db, ctx.staffId)).filter((b) => b.state === 'on');
		if (!boxes.length) return { redirect: `/p/${ID}` };
		const how = (['reply', 'all', 'forward', 'draft'] as const).find((k) => p.get(k)),
			mail = how ? await ctx.db.get<Mail>(`SELECT m.* FROM ${M} m JOIN ${B} b ON b.id = m.box_id WHERE m.id = ? AND b.staff_id = ?`, id(p.get(how)) ?? 0, ctx.staffId) : undefined;
		const box = boxes.find((b) => Number(b.id) === (mail ? Number(mail.box_id) : id(p.get('box')))) ?? boxes[0],
			me = box.name || ((await ctx.core.staff()).find((s) => s.id === ctx.staffId)?.name ?? ''),
			templates = await templatesOf(ctx.db, ctx.staffId);
		let values: Omit<Writing, 'files'> = {
			to: p.get('to')?.slice(0, 2000) ?? '', cc: '', bcc: '', subject: p.get('subject')?.slice(0, 300) ?? '',
			body: box.signature ? `\n\n${box.signature}` : '', answers: null, draft: null, carry: []
		},
			carried: Array<{ key: string; name: string; size: number }> = [],
			problem = '',
			lost = false;
		if (mail) try { ({ values, carried, lost } = await begin(ctx, box, { how: how!, mail } as From)); } catch (e) { problem = why(e); }
		const t = templates.find((x) => Number(x.id) === id(p.get('template')));
		if (t) values = { ...values, subject: values.subject || filled(t.subject, values.to, me), body: `${filled(t.body, values.to, me).trimEnd()}${values.body}` };
		const keep = new URLSearchParams([...p].filter(([k]) => k !== 'template' && k !== 'saved'));
		return {
			title: how === 'draft' ? 'Draft' : how === 'forward' ? 'Forward' : how ? 'Reply' : 'New email', up: mail && how !== 'draft'
				? { label: 'Conversation', href: `/p/${ID}/read?box=${box.id}&thread=${mail.thread}` }
				: { label: 'Mailboxes', href: `/p/${ID}?box=${box.id}` },
			box: {
				id: Number(box.id), address: box.address
			}, boxes: boxes.map((b) => ({ id: Number(b.id), address: b.address })), fixed: !!mail, values, carried, problem, lost, once: word(), templates: templates.map((x) =>
				({ id: Number(x.id), name: x.name, shared: !!Number(x.shared) })), template: t ? Number(t.id) : null, keep: [...keep], saved: p.get('saved') === '1'
		};
	},
	actions: {
		async send(ctx) {
			const w = await writing(ctx.form), once = text(ctx.form, 'once') || word(), box = intOf(ctx.form, 'box') ?? 0;
			if (!w.body.trim() && !w.subject.trim() && !w.files.length && !w.carry.length) return { ok: false, message: 'There is nothing in it yet.', values: kept(w, once) };
			const r = await send(ctx, box, w, once);
			if (!r.ok) return {
				ok: false, message: `Not sent. ${r.message}${w.files.length ? ' Add the files again.' : ''}`,
				...(r.field ? { errors: { [r.field]: r.message } } : {}), values: kept(w, once)
			};
			const m = w.answers ? await ctx.db.get<Mail>(`SELECT * FROM ${M} WHERE id = ? AND box_id = ?`, w.answers, box) : undefined;
			return { redirect: `/p/${ID}${m ? `/read?box=${box}&thread=${m.thread}` : `?box=${box}`}&sent=${r.kept ? 1 : 2}` };
		},
		async draft(ctx) {
			const w = await writing(ctx.form), once = text(ctx.form, 'once') || word(), box = intOf(ctx.form, 'box') ?? 0, r = await saveDraft(ctx, box, w);
			return r.ok
				? { redirect: r.draft ? `/p/${ID}/write?draft=${r.draft}&saved=1` : `/p/${ID}?box=${box}&is=drafts` }
				: { ok: false, message: `Not saved. ${r.message}`, ...(r.field ? { errors: { [r.field]: r.message } } : {}), values: kept(w, once) };
		},
		async discard(ctx) {
			const box = intOf(ctx.form, 'box') ?? 0, d = intOf(ctx.form, 'draft'), r = d ? await discard(ctx, box, d) : { ok: true as const };
			return r.ok ? { redirect: `/p/${ID}?box=${box}` } : refuse(r.message);
		}
	}
};

// ---------- what a person sets for themselves ----------

export const settingsPage: PluginPage = {
	async load(ctx) {
		const boxes = await boxesOf(ctx.db, ctx.staffId),
			ways = (await ctx.core.ownMail?.()) ?? [],
			p = ctx.url.searchParams,
			hosts = (b: Box) => { const i = JSON.parse(b.imap) as MailServer, s = JSON.parse(b.smtp) as MailServer; return `${i.host}:${i.port}, ${s.host}:${s.port}`; };
		return {
			title: 'Your mailboxes', up: { label: 'Mailboxes', href: `/p/${ID}` }, connected: p.get('connected') === '1', said: p.get('sso'), problem: ctx.core.secretsProblem(), full: boxes.length >= BOXES, most: BOXES, every: Number(ctx.settings.every) || 2,
			boxes: boxes.map((b) =>
				({
					id: Number(b.id), address: b.address, name: b.name, signature: b.signature, papers: !!Number(b.papers), state: b.state,
					problem: b.problem, checked: b.checked_at, way: ways.find((w) => w.id === b.provider)?.label ?? (b.provider || 'Password'),
					provider: b.provider, hosts: hosts(b)
				})),
			ways: ways.map((w) => ({ id: w.id, label: w.label, problem: w.problem })), services: SERVICES.filter((s) => s.id !== 'outlook').map((s) =>
				({ label: s.label, hint: s.hint, link: s.link ?? '' })), admin: ctx.staffRole === 'admin', own: listed(ctx.settings).map((x) => `${x.host}:${x.port}`)
		};
	},
	actions: {
		async connect(ctx) {
			const f = ctx.form,
				address = text(f, 'address').trim().toLowerCase(),
				pass = text(f, 'password'),
				login = text(f, 'login').trim() || address,
				values = { address, name: text(f, 'name'), login: text(f, 'login'), imap: text(f, 'imap'), smtp: text(f, 'smtp') };
			const bad = (message: string, field: string) => ({ ok: false, message, errors: { [field]: message }, values });
			if (!addresses(address).ok || !address.includes('@')) return bad('Write your whole email address.', 'address');
			if (!pass) return bad('Write the password for this mailbox.', 'password');
			if (serviceOf(address)?.id === 'outlook' && !values.imap) return bad(serviceOf(address)!.hint, 'address');
			const guess = guessServers(address),
				pick = (v: string, d: MailServer) => { const m = /^\s*([^\s:]+)(?::(\d+))?\s*$/.exec(v); return m ? { host: m[1], port: Number(m[2] ?? d.port) } : v.trim() ? null : d; };
			const i = pick(values.imap, guess.imap), s = pick(values.smtp, guess.smtp);
			if (!i) return bad('Write it like imap.example.org or imap.example.org:993.', 'imap');
			if (!s) return bad('Write it like smtp.example.org or smtp.example.org:465.', 'smtp');
			const imap = await serverFor(ctx.settings, i.host, i.port, 'imap'), smtp = await serverFor(ctx.settings, s.host, s.port, 'smtp');
			if (!imap.ok) return bad(imap.message, 'imap');
			if (!smtp.ok) return bad(smtp.message, 'smtp');
			// Tried first, both ways, and kept only when both work.
			const trial = { id: 0, staff_id: ctx.staffId, address, name: '', provider: '', login, imap: JSON.stringify(imap.server), smtp: JSON.stringify(smtp.server) } as Box,
				sealed = ctx.core.secretsProblem();
			if (sealed) return refuse(sealed);
			trial.secret = ctx.core.seal(pass);
			try {
				const { Imap } = await import('./imap.ts'), { guarded } = await import('../net.ts');
				await (await Imap.open({ ...imap.server, login, pass, lookup: guarded })).close();
			} catch (e) {
				const auth = e instanceof ImapError && e.kind === 'auth';
				return bad(
					auth
						? `The mail server refused that password. ${serviceOf(address)?.hint ?? 'Some mail services want an app password, made in your account there.'}`
						: e instanceof ImapError || e instanceof Stopped ? `${imap.server.host}: ${e.message}` : 'The mail server couldn’t be reached.',
					auth ? 'password' : 'imap'
				);
			}
			const out = await sendingProblem(ctx, trial);
			if (out) return bad(`Reading works, sending doesn’t. ${out}`, 'smtp');
			const r = await keepBox(ctx, {
				address, name: values.name.trim() || ((await ctx.core.staff()).find((x) => x.id === ctx.staffId)?.name ?? ''), provider: '',
				secret: pass, login, imap: imap.server, smtp: smtp.server, keepsSent: guess.keepsSent && i.host === guess.imap.host
			});
			if (!r.ok) return said(r, '', values);
			await syncBox(ctx, (await boxOf(ctx.db, ctx.staffId, r.id))!, { seconds: 4 });
			return { redirect: `/p/${ID}?box=${r.id}&connected=1` };
		},
		async save(ctx) {
			return said(await saveBox(ctx, intOf(ctx.form, 'id') ?? 0, { name: text(ctx.form, 'name'), signature: text(ctx.form, 'signature'), papers: ctx.form.get('papers') === 'yes' }), 'Saved.');
		},
		async disconnect(ctx) {
			return said(await dropBox(ctx, intOf(ctx.form, 'id') ?? 0), 'Disconnected. The list and the password are gone from here; nothing changed at your mail service. What you shared stays shared.');
		}
	}
};
const rule = (f: FormData): Rule =>
	({
		...Object.fromEntries((['from', 'subject', 'words'] as const).map((k) => [k, text(f, k).trim().slice(0, 300)]).filter(([, v]) => v)),
		...(f.get('files') === 'yes' ? { files: true } : {}), ...(f.get('bulk') === 'yes' ? { bulk: true } : {})
	});
export const labelsPage: PluginPage = {
	async load(ctx) {
		const labels = await labelsOf(ctx.db, ctx.staffId),
			boxes = await boxesOf(ctx.db, ctx.staffId),
			on = new Map((await ctx.db.all<{ label_id: number; n: number }>(`SELECT label_id, count(*) AS n FROM ${T} GROUP BY label_id`)).map((r) => [Number(r.label_id), Number(r.n)]));
		const recent = boxes.length
			? await ctx.db.all<Mail>(
				`SELECT m.* FROM ${M} m JOIN ${F} f ON f.id = m.folder_id AND f.kind = 'inbox' WHERE m.box_id IN (${boxes.map(() => '?').join(', ')}) ORDER BY m.at DESC LIMIT 1000`,
				...boxes.map((b) => Number(b.id))
			)
			: [];
		return {
			title: 'Labels', up: { label: 'Mailboxes', href: `/p/${ID}` }, tones: TONES,
			acts: Object.entries(LABEL_ACTS).map(([key, l]) => ({ key, label: l })), looked: recent.length, any: boxes.length > 0,
			labels: labels.map((l) =>
				({ ...label(l), rule: l.rule, acts: l.acts, count: on.get(l.id) ?? 0, ruled: hasRule(l.rule), fits: hasRule(l.rule) ? recent.filter((m) => fits(l.rule, m)).length : 0 }))
		};
	},
	actions: {
		async save(ctx) {
			const f = ctx.form,
				at = intOf(f, 'id'),
				r = await saveLabel(ctx, at, { name: text(f, 'name'), tone: text(f, 'tone'), rule: rule(f), acts: f.getAll('acts').filter((x): x is LabelAct => typeof x === 'string' && x in LABEL_ACTS) });
			if (!r.ok) return { ...said(r, ''), values: { id: String(at ?? ''), name: text(f, 'name'), from: text(f, 'from'), subject: text(f, 'subject'), words: text(f, 'words') } };
			const l = (await labelsOf(ctx.db, ctx.staffId)).find((x) => x.id === r.id)!, n = f.get('here') === 'yes' && hasRule(l.rule) ? await tagWhatIsHere(ctx, await boxesOf(ctx.db, ctx.staffId), l) : 0;
			return { ok: true, message: n ? `Saved, and put on ${n} ${n === 1 ? 'conversation' : 'conversations'}.` : 'Saved.' };
		},
		async drop(ctx) { return said(await dropLabel(ctx, intOf(ctx.form, 'id') ?? 0), 'The label is gone. The emails are as they were.'); }
	}
};
export const templatesPage: PluginPage = {
	async load(ctx) {
		const people = new Map((await ctx.core.staff()).map((s) => [s.id, s.name]));
		return {
			title: 'Templates', up: { label: 'Mailboxes', href: `/p/${ID}` }, holes: HOLES, admin: ctx.staffRole === 'admin',
			templates: (await templatesOf(ctx.db, ctx.staffId)).map((t) =>
				({
					id: Number(t.id), name: t.name, subject: t.subject, body: t.body, shared: !!Number(t.shared),
					mine: Number(t.staff_id) === ctx.staffId, by: people.get(Number(t.staff_id)) ?? 'somebody who left'
				}))
		};
	},
	actions: {
		async save(ctx) {
			const f = ctx.form, v = { name: text(f, 'name'), subject: text(f, 'subject'), body: text(f, 'body') }, at = intOf(f, 'id');
			return said(await saveTemplate(ctx, at, { ...v, shared: f.get('shared') === 'yes' }), 'Saved.', { id: String(at ?? ''), ...v });
		},
		async drop(ctx) { return said(await dropTemplate(ctx, intOf(ctx.form, 'id') ?? 0, ctx.staffRole === 'admin'), 'The template is gone.'); }
	}
};

// ---------- what was shared ----------

export const sharedPage: PluginPage = {
	async load(ctx) {
		const p = ctx.url.searchParams,
			one = id(p.get('id')),
			people = new Map((await ctx.core.staff()).map((s) => [s.id, s.name])),
			by = (h: Shared) => people.get(Number(h.shared_by)) ?? 'somebody who left';
		if (one) {
			const h = await ctx.db.get<Shared>(`SELECT * FROM ${H} WHERE id = ?`, one);
			if (!h) return { redirect: `/p/${ID}/shared` };
			const mails = await ctx.db.all<SharedMail>(`SELECT * FROM ${HM} WHERE shared_id = ? ORDER BY at, id`, one), mine = Number(h.shared_by) === ctx.staffId, about = await hrefOf(ctx, h);
			return {
				title: h.subject, up: { label: 'Shared conversations', href: `/p/${ID}/shared` },
				one: {
					id: one, subject: h.subject, by: by(h), about: h.about_label, href: about, mine, may: mine || ctx.staffRole === 'admin',
					open: mine && h.box_id !== null ? `/p/${ID}/read?box=${h.box_id}&thread=${h.thread}` : null, follows: h.box_id !== null
				},
				mails: mails.map((m) => ({ id: Number(m.id), from: m.from_name || m.from_email, email: m.from_email, to: m.to_words, at: m.at, words: m.words, files: m.file_names }))
			};
		}
		const total = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${H}`))?.n ?? 0), more = moreOf(ctx.url, total, 'more', undefined, ctx.rowsAtATime);
		const rows = await ctx.db.all<Shared & { mails: number }>(
			`SELECT h.*, (SELECT count(*) FROM ${HM} m WHERE m.shared_id = h.id) AS mails FROM ${H} h ORDER BY h.last_at DESC, h.id DESC LIMIT ?`,
			more.shown
		);
		return {
			title: 'Shared conversations', up: { label: 'Mailboxes', href: `/p/${ID}` }, one: null, more,
			rows: rows.map((h) => ({ id: Number(h.id), subject: h.subject, about: h.about_label, by: by(h), at: h.last_at, count: Number(h.mails) }))
		};
	},
	actions: { async stop(ctx) { const r = await unshare(ctx, intOf(ctx.form, 'id') ?? 0, ctx.staffRole === 'admin'); return r.ok ? { redirect: `/p/${ID}/shared` } : refuse(r.message); } }
};
/** The page of what a shared conversation is about, asked of whoever keeps it. */
async function hrefOf(ctx: PageContext, h: Shared): Promise<string | null> {
	if (h.about_kind === 'booking') return `/bookings/${h.about_id}`;
	for (const p of await ctx.core.installed()) {
		if (p === ID) continue;
		const r = await ctx.core.use(p, 'mailAboutPage', { kind: h.about_kind, id: Number(h.about_id) }).catch(() => null);
		if (typeof r === 'string' && r.startsWith('/p/')) return r;
	}
	return null;
}
export { letGo, no, sharedAbout };
