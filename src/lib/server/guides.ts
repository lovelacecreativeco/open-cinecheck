// The guides as the app shows them: docs/guides, built into the app, so they are there without the internet.
import { GUIDES, type Guide } from '../guides.ts';
import { partsOf, readMd, type MdBlock } from '../md.ts';
import { sourceUrl } from './source.ts';

const FILES = import.meta.glob('/docs/guides/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Where a link in a guide goes in the app: another guide, a place on the page, or the page of that file on the source's site. */
function linkFrom(href: string): string | null {
	if (/^(#|https?:\/\/)/.test(href)) return href;
	const [path, hash = ''] = href.split('#'), tail = hash ? `#${hash}` : '';
	const own = GUIDES.find((g) => path === `${g.id}.md`);
	if (own) return `/admin/learn/${own.id}${tail}`;
	const full = new URL(path, 'https://x/docs/guides/').pathname, site = sourceUrl().replace(/\/$/, '');
	return /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(site) ? `${site}/blob/main${full}${tail}` : null;
}

/** One guide, read. */
export function guideOf(id: string): (Guide & { title: string; blocks: MdBlock[] }) | null {
	const g = GUIDES.find((x) => x.id === id), file = g && FILES[`/docs/guides/${g.id}.md`];
	return g && file ? { ...g, ...readMd(file, linkFrom) } : null;
}

/** One place in a guide that has the words. */
export interface GuideHit { guide: string; heading: string; href: string; text: string }

/**
 * Looks for words in every guide.
 * @param typed What was typed. Every word has to be there.
 * @param most How many places to give at most.
 * @returns Places with the words in their heading first, each with the words around the first one.
 */
export function searchGuides(typed: string, most = 20): GuideHit[] {
	const words = typed.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
	if (!words.length) return [];
	const hits: Array<GuideHit & { rank: number }> = [];
	for (const g of GUIDES) {
		for (const p of partsOf(guideOf(g.id)?.blocks ?? [])) {
			const head = p.heading.toLowerCase(), all = `${head} ${p.text.toLowerCase()}`;
			if (!words.every((w) => all.includes(w))) continue;
			const from = Math.max(0, p.text.toLowerCase().indexOf(words[0]) - 40), text = p.text.trim().slice(from, from + 160).trim();
			hits.push({
				guide: g.label, heading: p.heading || g.label, href: `/admin/learn/${g.id}${p.id ? `#${p.id}` : ''}`,
				text: `${from ? '… ' : ''}${text}${from + 160 < p.text.trim().length ? ' …' : ''}`,
				rank: words.every((w) => head.includes(w)) ? 0 : 1
			});
		}
	}
	return hits.sort((a, b) => a.rank - b.rank).slice(0, most).map(({ rank: _rank, ...h }) => h);
}
