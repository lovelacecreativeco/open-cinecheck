// Picture search (opencinecheck.com/docs/plugins/picture-search): find a picture of a piece of gear without leaving its page. The core's Pictures
// section asks every plugin who can look (`pictureSearch`); this one asks the search picked in its settings (sources.ts)
// and says where the pictures are. The core fetches them, and keeps only the one somebody picks. Nothing found is kept
// here: only how many searches were made each month, so a limit on a paid search holds.
import type { Block, PageContext, PictureAnswer, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { mig, notice, toDay } from '../kit.ts';
import { ASK_FOR, SOURCES, sourceOf, type Fetcher, type Found, type Settings } from './sources.ts';

const ID = 'picture-search';
const T = 'p_picture_search_months';
const SET = `/settings/plugins/${ID}`;

interface Ctx { db: PluginDb; settings: Settings; now: Date; zone: string }
const monthOf = (ctx: Ctx) => toDay(ctx.now, ctx.zone).slice(0, 7);
const limitOf = (ctx: Ctx) => (sourceOf(ctx.settings.source).paid ? Math.max(0, Number(ctx.settings.monthly_limit) || 0) : 0);
const madeIn = async (ctx: Ctx, month: string) => Number((await ctx.db.get<{ n: number }>(`SELECT n FROM ${T} WHERE month = ? AND source = ?`, month, sourceOf(ctx.settings.source).id))?.n ?? 0);

/** How long a search took, said only once it is long enough to notice. */
const late = (ms: number) => (ms < 1000 ? '' : ` in ${(ms / 1000).toFixed(1)} seconds`);

/** Ask the chosen search, counted first, so two people at once can't go past the limit. */
export async function look(ctx: Ctx, words: string, fetcher: Fetcher = fetch): Promise<Found> {
	const from = sourceOf(ctx.settings.source), missing = from.missing(ctx.settings);
	if (missing) return { ok: false, message: missing };
	const month = monthOf(ctx), limit = limitOf(ctx);
	await ctx.db.run(`INSERT INTO ${T} (month, source, n) VALUES (?, ?, 0) ON CONFLICT (month, source) DO NOTHING`, month, from.id);
	const counted = await ctx.db.run(`UPDATE ${T} SET n = n + 1 WHERE month = ? AND source = ?${limit ? ' AND n < ?' : ''}`, month, from.id, ...(limit ? [limit] : []));
	if (!counted.changes) return {
		ok: false,
		message: `This month’s ${limit} searches are used up. An administrator can raise the limit in Picture search’s settings. Until then, search the web in a new tab and paste the picture.`
	};
	return await from.ask(ctx.settings, words, fetcher);
}

async function page(ctx: PageContext) {
	const from = sourceOf(ctx.settings.source), missing = from.missing(ctx.settings), limit = limitOf(ctx), made = await madeIn(ctx, monthOf(ctx));
	const blocks: Block[] = [];
	if (missing) blocks.push({ type: 'notice', tone: 'warn', title: 'Not set up yet', text: missing, action: { label: 'Open the settings', href: SET } });
	blocks.push({ type: 'facts', items: [{ label: 'Looks in', value: from.name }, { label: 'Searches this month', value: limit ? `${made} of ${limit}` : made }] });
	if (limit && made >= limit) blocks.push(
		notice('warn', 'This month’s searches are used up', 'Raise the limit in the settings, or wait for next month. Everyone can still search the web in a new tab and paste a picture.')
	);
	if (!missing) blocks.push({
		type: 'form', id: 'test', action: 'test', submit: 'Test it', tone: 'quiet', inline: true,
		fields: [{ name: 'words', label: 'Look for', type: 'text', value: 'tripod', required: true }]
	});
	blocks.push({ type: 'section', title: `Setting up ${from.name}`, blocks: [{ type: 'text', text: from.line }, ...from.steps.map((t, i): Block => ({ type: 'text', text: `${i + 1}. ${t}` }))] });
	blocks.push({
		type: 'text', muted: true,
		text: 'A store’s or maker’s photo still belongs to them. Your own photo, or one the maker gives out for the purpose, is the safe choice for a page the public sees.'
	});
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Settings', href: SET }, { label: 'Models', href: '/models' }] });
	return { title: 'Picture search', intro: 'Finds pictures of gear on the web, on each model’s own page.', blocks };
}

export const pictureSearch: Plugin = {
	id: ID,
	name: 'Picture search',
	description: 'Find a picture of a piece of gear on the web without leaving its page, with Brave (a key of your own) or your own SearXNG.',
	version: 1,
	category: 'Connections',
	bestFor: ['everyone'],
	icon: 'camera',
	adds: [
		'A picture search on every model’s and kit model’s page: pick one and it is added, with a link to where it came from',
		'A choice of where to look: Brave, or a SearXNG you run', 'A page that tests the search and counts this month’s'
	],
	settings: [
		{
			key: 'source', label: 'Look in', type: 'text', default: 'brave', options: SOURCES.map((x) => ({ value: x.id, label: x.name })),
			hint: 'Brave needs a key and can cost money. SearXNG is free, and you run it yourself.'
		},
		{
			key: 'brave_key', label: 'API key for Brave', type: 'secret', default: '', required: true,
			hint: 'From api-dashboard.search.brave.com. Kept encrypted, and never sent to a browser.',
			showWhen: { field: 'source', value: 'brave' }
		},
		{
			key: 'monthly_limit', label: 'Most searches in a month', type: 'number', default: 1000, min: 0, max: 1_000_000,
			hint: 'The search stops there until next month. 1,000 is what Brave’s free $5 pays for (December 2026). 0 means no limit.',
			showWhen: { field: 'source', value: 'brave' }
		},
		{
			key: 'address', label: 'Address of your SearXNG', type: 'text', default: '', required: true,
			hint: 'Like https://search.example.com, or http://searxng:8080 on your own network.', showWhen: { field: 'source', value: 'searxng' }
		},
		{ key: 'user', label: 'User name, if it asks for one', type: 'text', default: '', hint: 'Only when your SearXNG sits behind a sign-in.', showWhen: { field: 'source', value: 'searxng' } },
		{ key: 'password', label: 'Password, if it asks for one', type: 'secret', default: '', showWhen: { field: 'source', value: 'searxng' } }
	],
	migrations: [mig('001_months', `CREATE TABLE ${T} (month TEXT NOT NULL, source TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (month, source))`)],
	hooks: {
		async pictureSearch(ctx, e): Promise<PictureAnswer | null> {
			const from = sourceOf(ctx.settings.source);
			if (from.missing(ctx.settings)) return null;
			if (!e.words) return { from: from.name };
			const r = await look(ctx, e.words);
			return r.ok ? { from: from.name, results: r.results.slice(0, ASK_FOR) } : { from: from.name, problem: r.message };
		}
	},
	menu: [{ label: 'Picture search', href: `/p/${ID}`, group: 'program', place: 'last', admin: true, icon: 'camera' }],
	pages: {
		'': {
			admin: true,
			load: page,
			actions: {
				async test(ctx) {
					const words = String(ctx.form.get('words') ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
					if (words.length < 2) return { ok: false, message: 'Type at least two letters.', errors: { words: 'Type at least two letters.' } };
					const from = sourceOf(ctx.settings.source), t = Date.now(), r = await look(ctx, words);
					if (!r.ok) return { ok: false, message: r.message, values: { words } };
					const n = r.results.filter((x) => x.image && x.page).length;
					return {
						ok: true,
						message: n
							? `It works: ${from.name} found ${n} ${n === 1 ? 'picture' : 'pictures'} of “${words}”${late(Date.now() - t)}. The search is on every model’s page now.`
							: `${from.name} answered, but found nothing for “${words}”. Try another word.`,
						values: { words }
					};
				}
			}
		}
	}
};
