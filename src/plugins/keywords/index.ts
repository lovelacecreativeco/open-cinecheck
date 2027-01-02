// Keywords: "Grip", "Rush", "Needs two people" on gear, people, bookings and whatever else has a page, and one list of
// everything that has a word.
import type { Block, BlockLink, FieldBlock, HookContext, PageContext, PartOf, Plugin, RecordPart } from '../../lib/plugin-api.ts';
import { S } from '../../lib/api-kit.ts';
import { textBox, wholeBox, withPageApi } from '../../lib/page-api.ts';
import { cap, inSiteWords, intOf, kept, refuse, str, namedBy } from '../kit.ts';
import { followRecords, namesOf, pagesOf, recordThere } from '../about-records.ts';
import { allWords, deleteWord, HOME, ID, migrations, NAME, NOTE, ON, putWords, saveWord, SET, takeWord, W, wordOf, wordsOn, type Use, type Word } from './store.ts';

const sets = (words: Word[]) => [...new Set(words.map((w) => w.in_set).filter(Boolean))];
const boxes = (words: Word[], w?: Word): FieldBlock[] => [
	{ name: 'name', label: 'Keyword', type: 'text', required: true, max: NAME, value: w?.name },
	{ name: 'in_set', label: 'Set', type: 'text', max: SET, value: w?.in_set, suggest: sets(words), hint: 'Words that belong together, like Season or Department. A new name makes a new set.' },
	{ name: 'note', label: 'What it means', type: 'text', max: NOTE, value: w?.note }
];
const said = (f: FormData) => ({ name: str(f, 'name', NAME), in_set: str(f, 'in_set', SET), note: str(f, 'note', NOTE) });
const KEYS = ['name', 'in_set', 'note'];

/** The words on a record, as the link to change them: for what another plugin's page shows, which has no tray of its own for them. */
async function links(ctx: Pick<HookContext, 'db'>, kind: string, id: number): Promise<BlockLink[]> {
	const on = await wordsOn(ctx.db, kind, id), names = on.map((w) => w.name).join(', ');
	return [{ label: !on.length ? 'Add keywords' : names.length <= 46 ? `Keywords: ${names}` : `Keywords: ${on[0].name} and ${on.length - 1} more`, href: `${HOME}/put?kind=${kind}&id=${id}` }];
}
const about = (q: URLSearchParams | FormData) => ({ about_kind: String(q.get('kind') ?? '').slice(0, 40), about_id: intOf(q as FormData, 'id') });
const plural = (n: number) => (n === 1 ? '1 record' : `${n} records`);
const HIDDEN = (a: { about_kind: string; about_id: number | null }): FieldBlock[] => [
	{ name: 'kind', label: '', type: 'hidden', value: a.about_kind }, { name: 'id', label: '', type: 'hidden', value: a.about_id ?? '' }
];

/** The box to add words, and those that are on it. */
async function wordBlocks(ctx: Pick<HookContext, 'db'>, kind: string, id: number, on: Awaited<ReturnType<typeof wordsOn>>): Promise<{ add: Block; now: Block }> {
	const has = new Set(on.map((w) => w.id)), a = { about_kind: kind, about_id: id };
	return {
		add: {
			type: 'form', action: 'put', submit: 'Add', fields: [
				...HIDDEN(a), {
					name: 'words', label: 'Keywords', type: 'text', required: true, max: 400, suggest: (await allWords(ctx.db)).filter((w) => !has.has(w.id)).map((w) => w.name),
					hint: 'With commas for several. A new one is made as you add it.'
				}
			]
		},
		now: {
			type: 'table', caption: 'On it now', columns: ['Keyword', 'Set'], empty: 'None yet.',
			rows: on.map((w) => ({
				cells: [{ text: w.name, href: `${HOME}/word?id=${w.id}` }, w.in_set],
				actions: [{ label: 'Take off', action: 'take', name: `Take off: ${w.name}`, values: { word: w.name, kind, id } }]
			}))
		}
	};
}
/** The program's own records that have a tray for them. */
const CORE: ReadonlyArray<string> = ['model', 'kit_model', 'item', 'kit', 'borrower', 'booking'];
/** On a record's own page: its words, and a box to add more. */
async function part(ctx: Pick<HookContext, 'db'>, e: PartOf): Promise<RecordPart> {
	const on = await wordsOn(ctx.db, e.kind, e.id), b = await wordBlocks(ctx, e.kind, e.id, on);
	return { title: 'Keywords', page: 'put', link: { label: 'All keywords', href: HOME }, blocks: [...(on.length ? [b.now] : []), { type: 'fold', title: 'Add keywords', blocks: [b.add] }] };
}

export const keywords: Plugin = withPageApi({
	id: ID,
	name: 'Keywords',
	description: 'Words of your own on gear, people, bookings and every other record, and one list of everything that has a word.',
	version: 1,
	category: 'Other',
	bestFor: ['everyone'],
	icon: 'star',
	adds: [
		'Keywords on every record’s page, added and taken off there', 'Sets for words that belong together, like Season or Department',
		'Everything that has a word, in one list', 'Find looks for them, and a workflow can start when one is put on'
	],
	migrations,
	gearColumns: [{ table: ON, column: 'about_id', as: 'id', kind: { column: 'about_kind', model: 'model', kit_model: 'kit_model' }, made: 'made' }],
	events: [
		{ type: 'put', label: 'A keyword is put on a record (Keywords plugin)', actions: ['keyword_put'], about: 'keyword' },
		{ type: 'taken', label: 'A keyword is taken off a record (Keywords plugin)', actions: ['keyword_taken'], about: 'keyword' },
		{ type: 'added', label: 'A new keyword is made (Keywords plugin)', actions: ['keyword_added'], about: 'keyword' },
		{ type: 'changed', label: 'A keyword is changed (Keywords plugin)', actions: ['keyword_changed'], about: 'keyword' },
		{ type: 'deleted', label: 'A keyword is deleted (Keywords plugin)', actions: ['keyword_deleted'] }
	],
	menu: [{ label: 'Keywords', href: HOME, group: 'catalog', icon: 'star', words: 'tags labels words collections groups' }],
	hooks: {
		recordParts: part,
		aboutLinks: (ctx, e) => (e.kind === 'keyword' || CORE.includes(e.kind) ? [] : links(ctx, e.kind, e.id)),
		async find(ctx, e) {
			const asked = e.words.toLowerCase(), rows = (await allWords(ctx.db)).filter((w) => w.name.toLowerCase().includes(asked)).slice(0, 6);
			return rows.length ? { label: 'Keywords', rows: rows.map((w) => ({ label: w.name, note: `On ${plural(w.uses)}`, href: `${HOME}/word?id=${w.id}` as const, icon: 'star' as const })) } : null;
		},
		async forgetPerson(ctx, e) { await ctx.db.run(`DELETE FROM ${ON} WHERE about_kind = 'borrower' AND about_id = ?`, e.borrowerId); },
		async tick(ctx) { await followRecords(ctx, ON, 'delete', 'word_id'); }
	},
	pages: inSiteWords({
		'': {
			async load(ctx) {
				const words = await allWords(ctx.db), sets = words.some((w) => w.in_set);
				return {
					title: 'Keywords', intro: 'Words of your own on any record. Add them on a record’s page, or start with one here.',
					blocks: [
						...(ctx.url.searchParams.has('deleted') ? [{ type: 'notice' as const, tone: 'ok' as const, title: 'The keyword is deleted.' }] : []),
						{
							type: 'table', caption: 'Keywords', columns: ['Keyword', ...(sets ? ['Set'] : []), 'On'], empty: 'No keywords yet.',
							rows: words.map((w) =>
								({ cells: [{ text: w.name, href: `${HOME}/word?id=${w.id}`, ...(w.note ? { note: w.note } : {}) }, ...(sets ? [w.in_set] : []), w.uses ? plural(w.uses) : 'Nothing yet'] }))
						},
						{ type: 'fold', id: 'add', title: 'Add a keyword', open: !words.length, blocks: [{ type: 'form', action: 'add', submit: 'Add it', fields: boxes(words) }] }
					]
				};
			},
			actions: {
				async add(ctx) {
					const r = await saveWord(ctx, said(ctx.form));
					return r.ok ? { redirect: `${HOME}/word?id=${r.id}&saved=1` } : refuse(r.message, r.field, kept(ctx.form, KEYS));
				}
			}
		},
		word: {
			record: { kind: 'keyword', name: 'A keyword', named: namedBy('p_keywords_words') },
			adminActions: ['save', 'delete'],
			async load(ctx: PageContext) {
				const w = await wordOf(ctx.db, intOf(ctx.url.searchParams, 'id') ?? 0), up = { label: 'Keywords', href: HOME };
				if (!w) return { title: 'No such keyword', up, blocks: [{ type: 'text', text: 'It was deleted.' }] };
				const on = await ctx.db.all<Use>(`SELECT * FROM ${ON} WHERE word_id = ? ORDER BY about_kind, id DESC`, w.id), name = await namesOf(ctx, on);
				const pages = new Map((await pagesOf(ctx)).map((p) => [p.kind, cap(p.name.replace(/^An? /, ''), '')])), admin = ctx.staffRole === 'admin';
				const rows = on.map((u) => ({ u, n: name(u) })).filter((x) => x.n), hidden = on.length - rows.length;
				return {
					title: w.name, up, ...(w.note ? { intro: w.note } : {}),
					blocks: [
						...(ctx.url.searchParams.has('saved') ? [{ type: 'notice' as const, tone: 'ok' as const, title: 'Saved.' }] : []),
						...(w.in_set ? [{ type: 'facts' as const, items: [{ label: 'Set', value: w.in_set }] }] : []),
						{
							type: 'table', caption: `On ${plural(on.length)}`, columns: ['Record', 'Kind'], tags: [1], empty: 'It isn’t on anything yet. Add it on a record’s page.',
							rows: rows.map(({ u, n }) => ({
								cells: [{ text: n!.text, href: n!.href }, pages.get(u.about_kind) ?? ''],
								actions: [{ label: 'Take off', action: 'take', name: `Take off: ${n!.text}`.slice(0, 80), values: { word: w.name, kind: u.about_kind, id: u.about_id } }]
							}))
						},
						...(hidden ? [{ type: 'text' as const, muted: true, text: `${hidden} more ${hidden === 1 ? 'is' : 'are'} in a plugin that is switched off.` }] : []),
						...(admin ? [
							{
								type: 'fold' as const, id: 'change', title: 'Change it',
								blocks: [{ type: 'form' as const, action: 'save', submit: 'Save', fields: [{ name: 'word_id', label: '', type: 'hidden' as const, value: w.id }, ...boxes(await allWords(ctx.db), w)] }]
							},
							{
								type: 'fold' as const, id: 'delete', title: 'Delete it', blocks: [
									{ type: 'text' as const, text: w.uses ? `It comes off ${plural(w.uses)}. The records themselves stay.` : 'It is on nothing.' },
									{ type: 'form' as const, action: 'delete', submit: 'Delete the keyword', tone: 'danger' as const, fields: [{ name: 'word_id', label: '', type: 'hidden' as const, value: w.id }] }
								]
							}
						] : [])
					]
				};
			},
			actions: {
				async take(ctx) {
					const a = about(ctx.form), r = await takeWord(ctx, a.about_kind, a.about_id ?? 0, str(ctx.form, 'word', NAME));
					return r.ok ? { ok: true, message: r.taken ? 'It is off.' : 'It was off already.' } : refuse(r.message, r.field);
				},
				async save(ctx) {
					const id = intOf(ctx.form, 'word_id') ?? 0, r = await saveWord(ctx, said(ctx.form), id);
					return r.ok ? { redirect: `${HOME}/word?id=${id}&saved=1` } : refuse(r.message, r.field, kept(ctx.form, KEYS));
				},
				async delete(ctx) {
					const r = await deleteWord(ctx, intOf(ctx.form, 'word_id') ?? 0);
					return r.ok ? { redirect: `${HOME}?deleted=1` } : refuse(r.message, r.field);
				}
			}
		},
		put: {
			async load(ctx) {
				const a = about(ctx.url.searchParams), n = (await namesOf(ctx, [a]))(a);
				if (!n || !a.about_id || !(await recordThere(ctx, a.about_kind, a.about_id))) return {
					title: 'Keywords', up: { label: 'Keywords', href: HOME },
					blocks: [{ type: 'text', text: 'Open a record’s page and add them there.' }]
				};
				const b = await wordBlocks(ctx, a.about_kind, a.about_id, await wordsOn(ctx.db, a.about_kind, a.about_id));
				return {
					title: 'Keywords', intro: `On ${n.text}.`, up: { label: n.text, href: n.href },
					blocks: [b.add, b.now]
				};
			},
			actions: {
				async put(ctx) {
					const a = about(ctx.form), r = await putWords(ctx, a.about_kind, a.about_id ?? 0, str(ctx.form, 'words', 400));
					return r.ok
						? { ok: true, message: r.put.length ? `Added ${r.put.join(', ')}.` : 'It had that already.' }
						: refuse(r.message, r.field === 'about_id' ? undefined : r.field, kept(ctx.form, ['words']));
				},
				async take(ctx) {
					const a = about(ctx.form), r = await takeWord(ctx, a.about_kind, a.about_id ?? 0, str(ctx.form, 'word', NAME));
					return r.ok ? { ok: true, message: r.taken ? 'It is off.' : 'It was off already.' } : refuse(r.message);
				}
			}
		}
	})
}, {
	scope: ID,
	scopes: [
		{ key: 'keywords:read', label: 'Read keywords', hint: 'The words, and what each one is on.', permission: `${ID}.use` },
		{ key: 'keywords:write', label: 'Put keywords on records', hint: 'And take them off. A new word is made as it is used.', permission: `${ID}.use` },
		{ key: 'keywords:manage', label: 'Change and delete keywords', hint: 'Everywhere at once.', permission: `${ID}.admin` }
	],
	records: [
		{
			schema: 'Keyword', word: 'keyword', table: W, path: '/keywords',
			fields: {
				name: ['t.name', S.str], set: ['t.in_set', { type: 'string', description: 'The set it belongs to; empty for none.' }], note: ['t.note', S.str],
				uses: [`(SELECT count(*) FROM ${ON} o WHERE o.word_id = t.id)`, { type: 'integer', description: 'On how many records it is.' }], created_at: ['t.created_at', S.time]
			},
			list: { op: 'listKeywords', summary: 'List keywords', only: { set: { sql: 'lower(t.in_set) = lower(?)', param: { type: 'string', description: 'Only this set’s.' } } } },
			get: { op: 'getKeyword', summary: 'One keyword' }
		},
		{
			schema: 'KeywordUse', word: 'keyword on a record', table: ON, path: '/keyword-uses',
			fields: {
				keyword_id: ['t.word_id', S.id], keyword: [`(SELECT w.name FROM ${W} w WHERE w.id = t.word_id)`, S.str],
				about_kind: ['t.about_kind', S.str], about_id: ['t.about_id', S.id], put_at: ['t.put_at', S.time]
			},
			list: {
				op: 'listKeywordUses', summary: 'What has a keyword, or which keywords a record has', only: {
					keyword_id: { sql: 't.word_id = ?', param: { type: 'integer', description: 'Only this keyword’s records.' } },
					about_kind: {
						sql: 't.about_kind = ?',
						param: { type: 'string', description: 'Only this kind of record: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`.' }
					},
					about_id: { sql: 't.about_id = ?', param: { type: 'integer', description: 'Only the record with this id. Use it with `about_kind`.' } }
				}
			}
		}
	],
	acts: [
		{
			op: 'addKeyword', path: '/keywords', page: '', action: 'add', summary: 'Make a keyword', answers: 'Keyword', which: 'made',
			takes: { name: textBox('name', NAME, 'The word.', true), set: textBox('in_set', SET, 'The set it belongs to. A new name makes a new set.'), note: textBox('note', NOTE, 'What it means.') }
		},
		{
			op: 'updateKeyword', path: '/keywords/{id}', method: 'PATCH', page: 'word', action: 'save', id: 'word_id', idOf: 'The keyword.', summary: 'Change a keyword, or put it in a set', description: 'What is left out stays as it is.',
			takes: { name: textBox('name', NAME), set: textBox('in_set', SET, 'Empty takes it out of its set.'), note: textBox('note', NOTE) }, answers: 'Keyword', undoes: true,
			fill: async (ctx, id) => { const w = await wordOf(ctx.db, id ?? 0); return w ? { name: w.name, in_set: w.in_set, note: w.note } : {}; }
		},
		{
			op: 'deleteKeyword', path: '/keywords/{id}', method: 'DELETE', page: 'word', action: 'delete', id: 'word_id', idOf: 'The keyword.',
			summary: 'Delete a keyword', description: 'It comes off everything it is on. The records stay.', undoes: true
		},
		{
			op: 'putKeyword', path: '/keywords/put', page: 'put', action: 'put', summary: 'Put a keyword on a record', description: 'One that isn’t there yet is made. Nothing happens when the record has it already.',
			takes: {
				keyword: textBox('words', 400, 'The word, or several with commas.', true), about_kind: textBox(
					'kind', 40, 'What it goes on: `booking`, `item`, `kit`, `model`, `borrower`, or a kind a plugin adds, like `quote`.', true
				),
				about_id: wholeBox('id', 1, 2_000_000_000, 'The id of what it goes on.', true)
			}
		},
		{
			op: 'takeKeyword', path: '/keywords/take', page: 'put', action: 'take', summary: 'Take a keyword off a record', undoes: true, description: 'Nothing happens when the record doesn’t have it.',
			takes: {
				keyword: textBox('word', NAME, 'The word.', true), about_kind: textBox('kind', 40, 'What it is on.', true),
				about_id: wholeBox('id', 1, 2_000_000_000, 'The id of what it is on.', true)
			}
		}
	]
});
