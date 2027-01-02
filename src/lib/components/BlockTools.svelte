<!-- @component
The line over a plugin's long table: a search in it, its filters and order, and its columns, then what it is narrowed to.
The table is made a list on the server (`src/lib/server/blocks-list.ts`); a plugin says nothing about it. Each part is a
plain form in the address, so it works without JavaScript.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `list` | `Listed` | required | What the table can be sorted by, narrowed to and made to show, and what is chosen. |
| `title` | `string` | required | The table's name, for screen readers. |

It takes no snippets.

```svelte
<BlockTools {list} title="Contacts" />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import Icon from './Icon.svelte';
	import ListColumns from './ListColumns.svelte';
	import ListNarrow from './ListNarrow.svelte';
	import NarrowedBy from './NarrowedBy.svelte';
	import { ordersOf } from '$lib/list';
	import { listOf } from '$lib/narrow';
	import type { Listed } from '$lib/server/blocks-list';
	let { list, title }: { list: Listed; title: string } = $props();
	const clear = $derived.by(() => { const p = listOf(page.url); p.delete(list.find); return p.size ? `?${p}` : page.url.pathname; });
	/** Two columns to choose between is the least that is worth a button. */
	const choose = $derived(list.all.filter((c) => !c.always).length > 1);
</script>

<div class="block-tools" role="group" aria-label="{title}: search, filter and columns">
	{#if !list.searched}
		{#key page.url.search}
			<form method="GET" class="list-find" role="search">
				<input type="search" name={list.find} placeholder="Find in this list" aria-label="Find in {title}" defaultValue={list.q} maxlength="100" />
				{#each [...listOf(page.url)].filter(([k]) => k !== list.find) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
				<button class="btn quiet" aria-label="Search in {title}"><Icon name="search" /></button>
			</form>
		{/key}
	{/if}
	<ListNarrow choices={list.narrow} sorts={ordersOf(list.on)} sort={list.sort} by={list.sortBy} />
	{#if choose}<ListColumns list={list.name} columns={list.all} on={list.on} />{/if}
</div>
{#if list.q || list.narrow.some((c) => c.value)}
	<div class="block-said">{#if list.q}<p>For “{list.q}” <a href={clear} data-sveltekit-reset="false">Clear</a></p>{/if}<NarrowedBy choices={list.narrow} /></div>
{/if}

<style>
	.block-tools, .block-said { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: 0 0 var(--space-3); }
	.block-said p { margin: 0; }
	@media print { .block-tools { display: none; } }
</style>
