<!-- @component
A column's heading that sorts the list by it: once, once more for the other way round, and a third time to put it back.
It is a plain link. The heading's own cell says which way it is sorted, with `aria-sort={sortedAs(data.sort, 'code')}`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `by` | `string` | required | The column's name in the address (`sort=code`). |
| `sort` | `string` | required | How the list is sorted now. |
| `name` | `string` | `'sort'` | What the address calls this list's order, where a page has more than one list. |
| `people` | `boolean` | `false` | People's names are in it: beside the words is a link to sort by last name, and back to first. |
| `children` | `Snippet` | required | The heading's words. |

Snippets: `children`.

```svelte
<th aria-sort={sortedAs(data.sort, 'code')}><SortHead by="code" sort={data.sort}>Code</SortHead></th>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { listOf, sortedAs, sortHref } from '$lib/narrow';
	import { LAST } from '$lib/list';
	let { by, sort, name = 'sort', people = false, children }: { by: string; sort: string; name?: string; people?: boolean; children: Snippet } = $props();
	/** By last name now. Pressing the heading turns that order round; the words beside it change which name it goes by. */
	const last = $derived(people && sort.replace(/^-/, '') === by + LAST);
	const key = $derived(last ? by + LAST : by), as = $derived(sortedAs(sort, key));
	const other = $derived.by(() => { const p = listOf(page.url); p.set(name, last ? by : by + LAST); return `?${p}`; });
</script>

<a href={sortHref(page.url, key, name)} class:as data-sveltekit-noscroll data-sveltekit-keepfocus title="Sort by this">{@render children()}<span class="arrow" aria-hidden="true">{as === 'ascending' ? '↑' : as === 'descending' ? '↓' : ''}</span></a>{#if people}<a class="which" href={other} data-sveltekit-noscroll data-sveltekit-keepfocus title="Sort by {last ? 'first' : 'last'} name">{last ? 'by first name' : 'by last name'}</a>{/if}

<style>
	a { display: inline-flex; align-items: center; min-height: var(--target); color: inherit; text-decoration: none; white-space: nowrap; }
	a:hover { text-decoration: underline; }
	.as { color: var(--text); font-weight: var(--w-emph); }
	.arrow { width: 1em; text-align: center; }
	.which { color: var(--muted); font-size: var(--text-xs); font-weight: var(--w-body); }
	@media print { .which { display: none; } .arrow:empty { display: none; } }
</style>
