// The places this plugin can look for pictures (opencinecheck.com/docs/plugins/picture-search). One is picked in its settings. Each entry says what to
// call it, what to set up, and how to ask it; whatever it is, the answer is the same: where each picture is, or what is
// wrong in words. To add another place, add an entry here and its settings in index.ts.
import type { FoundPicture } from '../../lib/plugin-api.ts';
import { insideProblem, nearHost } from '../net.ts';

export type Settings = Record<string, unknown>;
export type Found = { ok: true; results: FoundPicture[] } | { ok: false; message: string };
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export interface Source {
	id: string; name: string; line: string; steps: string[];
	/** Each search can cost money: the monthly limit holds here. */
	paid: boolean;
	/** What is still to be filled in, or null. Shown with a link to the settings. */
	missing(s: Settings): string | null;
	ask(s: Settings, words: string, fetcher: Fetcher): Promise<Found>;
}

/** Pictures asked for in one search. */
export const ASK_FOR = 24;
const TIMEOUT_MS = 10_000;
/** The longest answer read: far more than a search’s worth of pictures' addresses. */
const ANSWER_MAX = 4_000_000;
/** The most pieces it may come in: cut into single bytes, even a short one keeps the server busy. */
const PIECES_MAX = 50_000;

const text = (v: unknown) => String(v ?? '').trim();
/** Words from another site as plain words: no tags, a few common entities read. Cut first: a very long run of “<” would
 *  keep the server at it. */
const words = (v: unknown) =>
	(typeof v === 'string'
		? v.slice(0, 1000).replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#x?27;|&#39;|&apos;/g, '’').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
		: '');
/** A web address in an answer (“//host/…” too), or ''. */
const web = (v: unknown) => (typeof v !== 'string' ? '' : v.startsWith('//') ? `https:${v}` : /^https?:\/\//i.test(v) ? v : '');
const num = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined);

/** `status` 0: no answer (`late`: it took too long). */
interface Got { status: number; json: Record<string, unknown> | null; to: string; late: boolean }
/** Ask, and read the answer as JSON when it is some. A redirect is never followed: a key could go along. */
async function get(url: string, headers: Record<string, string>, fetcher: Fetcher): Promise<Got> {
	try {
		const r = await fetcher(url, { headers: { accept: 'application/json', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
		let size = 0, pieces = 0, body = '';
		const read = new TextDecoder();
		for await (const part of (r.body ?? []) as AsyncIterable<Uint8Array>) {
			if ((size += part.length) > ANSWER_MAX || ++pieces > PIECES_MAX) return { status: r.status, json: null, to: '', late: false };
			body += read.decode(part, { stream: true });
		}
		let json: unknown = null;
		try {
			json = JSON.parse(body);
		} catch {
			/* not JSON: said by the source */
		}
		return { status: r.status, json: json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null, to: r.headers.get('location') ?? '', late: false };
	} catch (e) {
		return { status: 0, json: null, to: '', late: (e as Error).name === 'TimeoutError' };
	}
}
const rows = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** Brave's address, or the tests' stand-in for it. */
const BRAVE = () => (process.env.BRAVE_API_URL || 'https://api.search.brave.com').replace(/\/+$/, '');

/** The address of a SearXNG as typed (its search page's address too), without what comes after it. Null: not a web address. */
export function searxngBase(v: unknown): URL | null {
	const t = text(v);
	if (!/^https?:\/\/\S+$/i.test(t) || !URL.canParse(t)) return null;
	const u = new URL(t);
	u.search = u.hash = '';
	u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/search$/, '') + '/';
	return u;
}

export const SOURCES: Source[] = [
	{
		id: 'brave', name: 'Brave', paid: true,
		line: 'Brave’s search, with a key of your own. $5 for 1,000 searches, with $5 of searches free each month (December 2026); Brave asks for a card.',
		steps: ['Sign up at api-dashboard.search.brave.com and choose the Search plan.', 'Make an API key there.', 'Paste the key into this plugin’s settings.'],
		missing: (s) => (text(s.brave_key) ? null : 'Paste your API key for Brave in the settings first.'),
		async ask(s, q, fetcher) {
			const r = await get(`${BRAVE()}/res/v1/images/search?${new URLSearchParams({ q, count: String(ASK_FOR), safesearch: 'strict' })}`, { 'x-subscription-token': text(s.brave_key) }, fetcher);
			const no = (message: string) => ({ ok: false as const, message });
			if (r.status === 0) return no(r.late ? 'Brave took too long to answer. Try again.' : 'Brave couldn’t be reached. Check this server’s connection to the internet, then try again.');
			const code = text(obj(r.json?.error).code);
			if (r.status === 401 || r.status === 403 || /TOKEN/.test(code)) return no('Brave didn’t accept the key. Check it in the settings: it may be mistyped, turned off, or for another plan.');
			if (r.status === 402 || /QUOTA|USAGE_LIMIT/.test(code)) return no('Brave says this key’s searches are used up. Look at the plan on Brave’s dashboard.');
			if (r.status === 429) return no('Brave says that was too many searches: too fast, or all of this month’s. Try again in a minute, or look at the plan on Brave’s dashboard.');
			if (r.status !== 200 || !r.json) return no(`Brave answered with an error (${r.status}). Try again later.`);
			return {
				ok: true,
				results: rows(r.json.results).map((x) =>
					({ title: words(x.title), page: web(x.url), image: web(obj(x.properties).url), thumb: web(obj(x.thumbnail).src), w: num(obj(x.properties).width), h: num(obj(x.properties).height) }))
			};
		}
	},
	{
		id: 'searxng', name: 'SearXNG', paid: false,
		line: 'Your own SearXNG, a free search engine you run yourself. It asks other search engines for you, and there is no key.',
		steps: [
			'In its settings.yml, add “json” to the list “formats” under “search”, and restart it. It is off by default.',
			'If its limiter is on, let this server through (pass_ip in its limiter.toml).',
			'Type its address into this plugin’s settings. An address on your own network is fine.'
		],
		missing: (s) =>
			(!text(s.address)
				? 'Type the address of your SearXNG in the settings first.'
				: /^https?:\/\/[^/?#]*@/i.test(text(s.address))
					? 'Take the user name and password out of the address: they have boxes of their own, where the password is kept encrypted.'
					: searxngBase(s.address) ? null : 'The address of your SearXNG isn’t a web address. It looks like https://search.example.com.'),
		async ask(s, q, fetcher) {
			const no = (message: string) => ({ ok: false as const, message });
			const base = searxngBase(s.address)!, user = text(s.user), password = String(s.password ?? '');
			if ((user || password) && base.protocol === 'http:' && !nearHost(base.hostname)) return no(
				'A user name and password are sent only over https, or on your own network. Use the https address of your SearXNG.'
			);
			if (await insideProblem(base.hostname)) return no('That address leads to the server’s own plumbing, not to a SearXNG.');
			const url = new URL('search', base);
			url.search = String(new URLSearchParams({ q, categories: 'images', format: 'json', safesearch: '2' }));
			const r = await get(url.href, user || password ? { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` } : {}, fetcher);
			if (r.status === 0) return no(
				r.late ? 'Your SearXNG took too long to answer. Try again.' : 'Your SearXNG couldn’t be reached. Check that it is running and that this server can open its address.'
			);
			if (r.status === 401) return no('Your SearXNG asks for a user name and password, and didn’t accept these. Check them in the settings.');
			if (r.status === 403) return no('Your SearXNG doesn’t answer programs yet. Add “json” to the list “formats” under “search” in its settings.yml, then restart it.');
			if (r.status === 429) return no('Your SearXNG took this server for a robot. Let the server through (pass_ip in its limiter.toml), or turn its limiter off.');
			if (r.status >= 300 && r.status < 400) return no(
				`That address sends the search somewhere else${URL.canParse(r.to, url.href) ? ` (${new URL(r.to, url.href).origin})` : ''}. Type the address it ends up at.`
			);
			if (r.status !== 200) return no(`Your SearXNG answered with an error (${r.status}). Its own log says more.`);
			if (!r.json || !Array.isArray(r.json.results)) return no('Something answered at that address, but not a SearXNG. Check the address in the settings.');
			const results = rows(r.json.results).map((x) => {
				const size = /^\s*(\d{2,5})\s*[x×*]\s*(\d{2,5})/.exec(text(x.resolution));
				return { title: words(x.title), page: web(x.url), image: web(x.img_src), thumb: web(x.thumbnail_src), w: num(size?.[1]), h: num(size?.[2]) };
			}).filter((x) => x.image);
			// None of the search engines it asks answered: that is a fault to say, not “nothing found”.
			if (!results.length && Array.isArray(r.json.unresponsive_engines) && r.json.unresponsive_engines.length) return no(
				'None of the search engines your SearXNG asks answered. Its Preferences page, under Engines, shows which ones work.'
			);
			return { ok: true, results };
		}
	}
];
export const sourceOf = (id: unknown): Source => SOURCES.find((x) => x.id === id) ?? SOURCES[0];
