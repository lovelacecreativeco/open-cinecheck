<!-- @component
The line over a list made with `List`: its search, its filters, its columns and its views with their counts. Under it,
what it is narrowed to and anything that couldn't be done. Everything in it is a link or a plain form.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | The list's name, for the columns this device keeps. |
| `list` | `ListAnswer` | required | The list, from `src/lib/server/booking-lists.ts`. |
| `views` | `Array<{ k: string; label: string }>` | required | Its views, in the order things move through. The first is the usual one. |
| `find` | `string` | required | What the search is for, for screen readers. |
| `hint` | `string` | required | What can be typed in it, shown while it is empty. |
| `around` | `Snippet<[Snippet]>` | none | For a list whose rows can be ticked: see below. |
| `view` | `string` | `'show'` | The name of the view in the address. |

Snippets: `around`, for a list whose rows can be ticked: it is handed the tools and puts them in `BulkBar`'s own bar.

```svelte
<ListTools name="bookings" list={data.list} views={[{ k: 'live', label: 'Current' }]} find="Find a rental" hint="A name or a number" />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import Icon from './Icon.svelte';
	import ListColumns from './ListColumns.svelte';
	import ListNarrow from './ListNarrow.svelte';
	import NarrowedBy from './NarrowedBy.svelte';
	import Tabs from './ui/Tabs.svelte';
	import type { Snippet } from 'svelte';
	import { listOf } from '$lib/narrow';
	import { ordersOf, type ListColumn } from '$lib/list';
	import type { NarrowChoice } from '$lib/narrow';
	type Answer = { columns: ListColumn[]; on: ListColumn[]; narrow: NarrowChoice[]; q: string; show: string; sort: string; counts: Record<string, number>; problem?: string };
	let { name, list, views, find, hint, around, view = 'show' }: { name: string; list: Answer; views: ReadonlyArray<{ k: string; label: string }>; find: string; hint: string; around?: Snippet<[Snippet]>; view?: string } = $props();
	/** This list in another view: the search, the filters and the order stay. */
	const at = (k: string) => { const p = listOf(page.url); if (k) p.set(view, k); else p.delete(view); return `?${p}`; };
	const tabs = $derived(views.map((v) => ({ href: at(v.k), label: v.label, count: list.counts[v.k], current: list.show === v.k })));
	const sorts = $derived(ordersOf(list.on));
	const clear = $derived.by(() => { const p = listOf(page.url); p.delete('q'); return p.size ? `?${p}` : page.url.pathname; });
	const narrowed = $derived(list.narrow.some((c) => c.value));
</script>

{#snippet tools()}
	{#key page.url.search}
		<form method="GET" class="list-find" role="search">
			<label class="visually-hidden" for="q">{find}</label>
			<input type="search" id="q" name="q" placeholder={hint} defaultValue={list.q} maxlength="100" />
			<!-- A search looks in every view; the filters, the groups and the order stay. -->
			{#each [...listOf(page.url)].filter(([k]) => k !== 'q' && k !== view) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
			<button class="btn quiet" aria-label="Search"><Icon name="search" /></button>
		</form>
	{/key}
	<ListNarrow choices={list.narrow} {sorts} sort={list.sort} />
	<ListColumns list={name} columns={list.columns} on={list.on} />
	{#if tabs.length}<Tabs variant="filter" label="Show" {tabs} />{/if}
{/snippet}
{#if around}{@render around(tools)}{:else}<div class="list-bar"><div class="list-tools">{@render tools()}</div></div>{/if}
{#if list.q || narrowed}
	<div class="list-note said">{#if list.q}<p>For “{list.q}” <a href={clear}>Clear</a></p>{/if}<NarrowedBy choices={list.narrow} /></div>
{/if}
{#if list.problem}<p class="notice warn">{list.problem}</p>{/if}

<style>
	.said { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); }
	.said p { margin: 0; }
</style>
