// A plugin's long tables and picture lists are sent in chunks (src/lib/more.ts), whatever the plugin returned: the
// page draws the first rows and "Show 25 more". Never cut: a document (an invoice's sheet), a table with sums under it
// (they would be the sums of rows nobody sees), and cards (a lab's rules someone agrees to).
import type { Block, BlocksPage } from '../plugin-api.ts';
import { cut, SIZE, type More } from '../more.ts';

/** What a long block gets when it is cut: how much is shown and how much more there is. */
export type Cut = { more?: More };

/** Names for a page's lists, from their titles, no two alike: what their rows, order and search are called in the address. */
export function slugger(): (name: string) => string {
	const used = new Set<string>();
	return (name) => {
		const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'list';
		let key = slug;
		for (let n = 2; used.has(key); n++) key = `${slug}-${n}`;
		used.add(key);
		return key;
	};
}

/**
 * Cuts a plugin page's long tables and picture lists to the first rows, so no plugin has to think of it.
 * @param page The page as the plugin made it, cleaned.
 * @param url The page's address: it says how many rows of which list were asked for.
 * @param step How many rows a list starts with.
 * @returns The same page. A list that was cut says how many there are and where the next rows are.
 */
export function cutBlocks(page: BlocksPage, url: URL, step: number = SIZE): BlocksPage {
	// How many at a time is offered once, under the first long table.
	let offered = false;
	const name = slugger(), keyFor = (of: string) => `more-${name(of)}`;
	const walk = (blocks: Block[]): Block[] =>
		blocks.map((b) => {
			if (b.type === 'table') {
				const key = keyFor(b.caption);
				if (b.foot?.length) return b;
				const first = b.first && b.first < step ? b.first : undefined;
				const { rows, more } = cut(url, b.rows, key, first, step);
				if (more.total <= (first ?? Math.min(step, SIZE))) return b;
				const pick = !offered;
				offered = true;
				return { ...b, rows, more: { ...more, pick } } as Block;
			}
			if (b.type === 'pictures') {
				const { rows, more } = cut(url, b.items, keyFor(b.label), 12, step);
				return more.shown > more.first || more.total > more.shown ? ({ ...b, items: rows, more } as Block) : b;
			}
			if (b.type === 'section') return b.paper ? b : { ...b, blocks: walk(b.blocks) };
			if (b.type === 'fold') return { ...b, blocks: walk(b.blocks) };
			return b;
		});
	return { ...page, blocks: walk(page.blocks) };
}
