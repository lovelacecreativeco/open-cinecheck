// The shop's own part of the API (opencinecheck.com/docs/developers/api): what a phone app needs to show the shop. The same list, prices and
// "how many are free" as /gear and /packages, worked out by the same functions, and nothing a visitor can't see there.
import type { ApiRoute } from '../../lib/plugin-api.ts';
import { Bad, intParam, listOf, nullable, ok, oneOf, S, shape as named } from '../../lib/api-kit.ts';
import { KIND, narrow } from './filters.ts';
import type { Product } from './carts.ts';
import type * as Shop from './index.ts';

type Deps = Pick<typeof Shop, 'filtersOf' | 'shopFor' | 'offers' | 'insideOf' | 'ratesFor' | 'rateOf' | 'roomFor' | 'openDates'>;
const KINDS = ['gear', 'kit', 'package'] as const, SORTS = ['low', 'high'] as const;

export const apiSchemas = {
	ShopPicture: { type: 'object', properties: { url: S.str, alt: S.str, width: S.int, height: S.int } },
	ShopProduct: {
		type: 'object',
		properties: {
			key: { type: 'string', description: 'Its name in the shop: m, k or p, then the id of the model, kit model or package.' },
			kind: { type: 'string', enum: [...KINDS] },
			model_id: nullable(S.id), kit_model_id: nullable(S.id), package_id: nullable(S.id),
			name: S.str, category: S.str, words: S.str,
			includes: { type: 'array', items: S.str, description: 'What is in a package, like “4 × C-stand”. Empty for anything else.' },
			day_cents: nullable({ type: 'integer', description: 'The price of one a day, in cents before tax. Null when it has none.' }),
			currency: nullable(S.str),
			free: nullable({ type: 'integer', description: 'How many are free for `from` to `to`, at most 99. Null without dates, and for a visitor while the shop keeps its numbers to itself.' }),
			is_free: nullable({ type: 'boolean', description: 'At least one is free for `from` to `to`. Null without dates.' }),
			details: {
				type: 'array', description: 'What it says in the fields customers can filter by (Settings → Plugins → Storefront).',
				items: { type: 'object', properties: { key: { type: 'string', description: 'For `detail`.' }, label: S.str, value: S.str } }
			},
			pictures: listOf(named('ShopPicture')),
			url: { type: 'string', description: 'Its page in the shop.' }
		}
	}
};

export const shopRoutes = (d: Deps): ApiRoute[] => [
	{
		op: 'listShopProducts', method: 'GET', path: '/shop/products', scope: 'catalog:read', visitor: 'too', summary: 'What is on the shop, with prices',
		description: 'From the Storefront plugin (404 while it isn’t installed). Packages first, then gear, in the shop’s order. With `from` and `to`, how many of each are free, for the shop’s pick-up and return times; days the shop can’t rent (closed, past, too long) are refused in words. A website key can read it too (opencinecheck.com/docs/developers/shop-api).',
		query: [
			{ name: 'limit', type: 'integer', description: 'How many to answer, 1 to 100 (25 when left out).' },
			{ name: 'after', type: 'integer', description: 'How many to pass over: the last answer’s `next_after` reads the next page.' },
			{ name: 'kind', type: 'string', values: KINDS, description: 'gear, kit or package.' },
			{ name: 'key', type: 'string', description: 'Only this one, like m12 (what a page about one thing needs).' },
			{ name: 'q', type: 'string', description: 'Only those with these letters in their name, category or words.' },
			{ name: 'category', type: 'string', description: 'Only this kind of gear, as `category` says it, or packages with some in them. Say it again for another: any of them will do.' },
			{ name: 'detail', type: 'string', description: 'Only those that say this in a field customers can filter by: its key and the value, like f_mount:PL. Say it again for another; of one field any will do.' },
			{ name: 'min_cents', type: 'integer', description: 'Only those that cost at least this a day.' },
			{ name: 'max_cents', type: 'integer', description: 'Only those that cost at most this a day.' },
			{ name: 'only_free', type: 'string', values: ['true', 'false'], description: 'With `from` and `to`: only what is free then.' },
			{ name: 'sort', type: 'string', values: SORTS, description: 'By the price of a day, from low or from high. Left out: the shop’s order.' },
			{ name: 'from', type: 'string', format: 'date', description: 'The pick-up day, like 2027-03-14.' },
			{ name: 'to', type: 'string', format: 'date', description: 'The return day.' }
		],
		ok: { status: 200, schema: 'ShopProduct', list: true },
		async run(ctx, { query, site }) {
			const limit = intParam(query, 'limit', 1, 100) ?? 25, after = intParam(query, 'after', 0) ?? 0, kind = oneOf(query, 'kind', KINDS);
			const shop = await d.shopFor(ctx, ctx.program ?? 'Our shop');
			const r = await d.openDates(ctx, shop, query.get('from') ?? '', query.get('to') ?? '');
			if (r && !r.ok) {
				const [field, words] = Object.entries(r.errors)[0];
				throw new Bad(words, field);
			}
			const every = await d.offers(ctx), only = query.get('key'), letters = (query.get('q') ?? '').trim().toLowerCase().slice(0, 80);
			const all = every.map((p) => ({ p, kind: p.box ? 'package' : p.target.kind === 'k' ? 'kit' : 'gear' } as const)).filter((x) =>
				(!kind || x.kind === kind) && (!only || x.p.key === only) && (!letters || `${x.p.name} ${x.p.category} ${x.p.blurb}`.toLowerCase().includes(letters)));
			const rates = await d.ratesFor(ctx, all.map((x) => x.p)), sort = oneOf(query, 'sort', SORTS) ?? '';
			const room = r ? d.roomFor(ctx, r.dates, shop, every, []) : null;
			const pick: Record<string, string[]> = {}, { labels, things } = await d.filtersOf(ctx, shop, all.map((x) => x.p), rates);
			for (const c of query.getAll('category')) if (c) (pick[KIND] ??= []).push(c);
			for (const x of query.getAll('detail')) {
				const at = x.indexOf(':'), name = x.slice(0, Math.max(0, at));
				if (name === KIND || !Object.hasOwn(labels, name)) throw new Bad('`detail` is a field customers can filter by and its value, like f_mount:PL.', 'detail');
				(pick[name] ??= []).push(x.slice(at + 1));
			}
			const low = intParam(query, 'min_cents', 0), high = intParam(query, 'max_cents', 0);
			const left = narrow(things, { q: '', pick, free: false, sort }, labels, rates?.currency ?? 'USD').found
				.filter((t) => (low === null || (t.dayCents !== null && t.dayCents >= low)) && (high === null || (t.dayCents !== null && t.dayCents <= high)));
			const byKey = new Map(all.map((x) => [x.p.key, x])), free = new Map<string, number>();
			const freeOf = async (p: Product) => {
				if (room && !free.has(p.key)) free.set(p.key, Math.max(0, Math.min(99, await room(p))));
				return free.get(p.key) ?? null;
			};
			const some = [];
			for (const t of left) if (oneOf(query, 'only_free', ['true', 'false']) !== 'true' || !room || (await freeOf(byKey.get(t.key)!.p))) some.push(t);
			const rows = some.slice(after, after + limit);
			const abs = (path: string) => ctx.origin + path;
			const data = [];
			for (const t of rows) {
				const { p, kind } = byKey.get(t.key)!, n = await freeOf(p);
				data.push({
					key: p.key, kind,
					model_id: p.target.kind === 'm' ? p.target.id : null, kit_model_id: p.target.kind === 'k' ? p.target.id : null, package_id: p.target.kind === 'p' ? p.target.id : null,
					name: p.name, category: p.box ? '' : p.category, words: p.blurb, includes: d.insideOf(p) ?? [],
					day_cents: d.rateOf(rates, p.target), currency: rates?.currency ?? null,
					free: shop.counts || !site ? n : null, is_free: n === null ? null : n > 0,
					details: Object.keys(labels).flatMap((key) => (key === KIND ? [] : (t.says[key] ?? []).map((value) => ({ key, label: labels[key], value })))),
					pictures: (p.photos ?? (p.photo ? [p.photo] : [])).map((x) => ({ url: abs(x.src), alt: x.alt, width: x.w, height: x.h })),
					url: abs(p.href)
				});
			}
			return ok({ data, next_after: some.length > after + limit ? after + limit : null });
		}
	}
];
