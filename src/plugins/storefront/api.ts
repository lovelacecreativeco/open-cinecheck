// The shop's own part of the API (opencinecheck.com/docs/developers/api): what a phone app needs to show the shop. The same list, prices and
// "how many are free" as /gear and /packages, worked out by the same functions, and nothing a visitor can't see there.
import type { ApiRoute } from '../../lib/plugin-api.ts';
import { Bad, intParam, listOf, nullable, ok, oneOf, S, shape as named } from '../../lib/api-kit.ts';
import type * as Shop from './index.ts';

type Deps = Pick<typeof Shop, 'shopFor' | 'offers' | 'insideOf' | 'ratesFor' | 'rateOf' | 'roomFor' | 'openDates'>;
const KINDS = ['gear', 'kit', 'package'] as const;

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
			free: nullable({ type: 'integer', description: 'How many are free for `from` to `to`, at most 99. Null without dates.' }),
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
			{ name: 'from', type: 'string', format: 'date', description: 'The pick-up day, like 2027-03-14.' },
			{ name: 'to', type: 'string', format: 'date', description: 'The return day.' }
		],
		ok: { status: 200, schema: 'ShopProduct', list: true },
		async run(ctx, { query }) {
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
			const rows = all.slice(after, after + limit);
			const rates = await d.ratesFor(ctx, rows.map((x) => x.p));
			const room = r ? d.roomFor(ctx, r.dates, shop, every, []) : null;
			const abs = (path: string) => ctx.origin + path;
			const data = [];
			for (const { p, kind } of rows)
				data.push({
					key: p.key, kind,
					model_id: p.target.kind === 'm' ? p.target.id : null, kit_model_id: p.target.kind === 'k' ? p.target.id : null, package_id: p.target.kind === 'p' ? p.target.id : null,
					name: p.name, category: p.box ? '' : p.category, words: p.blurb, includes: d.insideOf(p) ?? [],
					day_cents: d.rateOf(rates, p.target), currency: rates?.currency ?? null,
					free: room ? Math.max(0, Math.min(99, await room(p))) : null,
					pictures: (p.photos ?? (p.photo ? [p.photo] : [])).map((x) => ({ url: abs(x.src), alt: x.alt, width: x.w, height: x.h })),
					url: abs(p.href)
				});
			return ok({ data, next_after: all.length > after + limit ? after + limit : null });
		}
	}
];
