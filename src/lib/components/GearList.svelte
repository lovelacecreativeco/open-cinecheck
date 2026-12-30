<!-- @component
The program's own list of gear for visitors, at `/gear` when no shop is installed: look, search, then ask. It
never says how many there are, where they are or who has them.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `list` | `List` | required | Everything on the page, from the server (`gear-list.ts`): the title, the search, the kinds, the gear and how to ask for it. |

It takes no snippets.

```svelte
<GearList list={data.list} />
```
-->
<script lang="ts">
	import Icon from './Icon.svelte';
	import ShowMore from './ShowMore.svelte';
	import { moreId, type More } from '$lib/more';
	import { mailOf, type Ask } from '$lib/home';
	import { page } from '$app/state';
	type Item = { key: string; name: string; kindName: string; picture: { src: string; w: number; h: number } | null };
	type List = {
		title: string; lead: string; ask: Ask | null; mail: string; tel: string | null; q: string; kind: string;
		kinds: Array<{ value: string; label: string }>; all: number; found: number; items: Item[]; more: More
	};
	let { list }: { list: List } = $props();
	const pictured = $derived(list.items.filter((x) => x.picture).length);
	// Mostly without pictures: rows of names with a small place for one, not a wall of empty tiles.
	const rows = $derived(pictured * 2 < list.items.length);
	const asked = $derived(!!list.q || !!list.kind);
	// An email with the thing as its subject, else a call. "Ask for gear" on top says the address in words too.
	const askFor = (name: string) => (list.mail && mailOf(list.mail, `Request: ${name}`)) || list.tel;
</script>

<svelte:head><title>{list.title} • {page.data.program.name}</title></svelte:head>
<div class="gear-list">
	<h1>{list.title}</h1>
	<p class="lead">{list.lead}{#if list.ask}{' '}<a href={list.ask.href}>{list.ask.label}</a>{/if}</p>
	{#if list.all > 6 || asked}
		<form method="GET" action="/gear" class="find" role="search">
			<div class="field"><label for="q">Search</label><input id="q" name="q" type="search" maxlength="80" value={list.q} /></div>
			{#if list.kinds.length > 1}<div class="field"><label for="kind">Kind</label><select id="kind" name="kind"><option value="">All kinds</option>{#each list.kinds as k (k.value)}<option value={k.value} selected={k.value === list.kind}>{k.label}</option>{/each}</select></div>{/if}
			<button class="btn quiet">Search</button>
		</form>
	{/if}
	{#if asked}<p role="status">{list.found === 0 ? 'Nothing matches' : list.found === 1 ? '1 matches' : `${list.found} match`}. <a href="/gear">Show everything</a></p>{/if}
	{#if list.items.length}
		<ul class:rows>
			{#each list.items as g, i (g.key)}
				<li id={moreId(i, list.more)}>
					{#if g.picture}<img src={g.picture.src} alt="" width={g.picture.w} height={g.picture.h} loading="lazy" decoding="async" />{:else if pictured}<div class="none" aria-hidden="true"><Icon name="camera" /></div>{/if}
					<div class="says"><h2>{g.name}</h2><p>{g.kindName}</p>{#if askFor(g.name)}<a class="one" href={askFor(g.name)}>Ask for this<span class="visually-hidden">{' '}({g.name})</span></a>{/if}</div>
				</li>
			{/each}
		</ul>
		<ShowMore more={list.more} many="gear" />
	{:else if !asked}<p>Nothing is listed yet. Check back soon.</p>{/if}
</div>

<style>
	h1 { margin-top: 0; }
	.lead { max-width: 60ch; }
	.lead a, [role='status'] a { display: inline-flex; align-items: center; min-height: 44px; }
	.find { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; margin-block: var(--space-4); }
	.find .field { margin: 0; flex: 1 1 10rem; max-width: 20rem; min-width: 0; }
	.find :is(input, select) { width: 100%; }
	ul { list-style: none; margin: var(--space-4) 0; padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); }
	li { min-width: 0; display: flex; flex-direction: column; gap: var(--space-2); }
	img, .none { width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: contain; background: var(--pic-bg); filter: var(--pic-dim); border-radius: var(--radius-card); }
	.none { filter: none; display: grid; place-items: center; background: var(--quiet); color: var(--muted); font-size: 2.75rem; }
	h2 { font-size: var(--text-md); margin: 0; overflow-wrap: anywhere; }
	.says p { margin: 0; color: var(--muted); }
	.one { display: inline-flex; align-items: center; min-height: 44px; }
	/* On a phone each is a row, its picture beside its name. */
	.rows { gap: var(--space-3) var(--space-5); grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); }
	.rows li { flex-direction: row; align-items: center; gap: var(--space-3); }
	.rows :is(img, .none) { flex: 0 0 5rem; width: 5rem; height: 3.75rem; object-fit: cover; font-size: 1.5rem; }
	@media (max-width: 39.99rem) {
		ul { gap: var(--space-3); }
		li { flex-direction: row; align-items: center; gap: var(--space-3); }
		ul:not(.rows) :is(img, .none) { flex: 0 0 6rem; width: 6rem; height: 4.5rem; object-fit: cover; }
	}
</style>
