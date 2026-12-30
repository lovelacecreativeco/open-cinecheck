<!-- @component
A column's heading that sorts the list by it: once, once more for the other way round, and a third time to put it back.
It is a plain link. The heading's own cell says which way it is sorted, with `aria-sort={sortedAs(data.sort, 'code')}`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `by` | `string` | required | The column's name in the address (`sort=code`). |
| `sort` | `string` | required | How the list is sorted now. |
| `children` | `Snippet` | required | The heading's words. |

Snippets: `children`.

```svelte
<th aria-sort={sortedAs(data.sort, 'code')}><SortHead by="code" sort={data.sort}>Code</SortHead></th>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { sortedAs, sortHref } from '$lib/narrow';
	let { by, sort, children }: { by: string; sort: string; children: Snippet } = $props();
	const as = $derived(sortedAs(sort, by));
</script>

<a href={sortHref(page.url, by)} class:as data-sveltekit-noscroll data-sveltekit-keepfocus title="Sort by this">{@render children()}<span class="arrow" aria-hidden="true">{as === 'ascending' ? '↑' : as === 'descending' ? '↓' : ''}</span></a>

<style>
	a { display: inline-flex; align-items: center; min-height: var(--target); color: inherit; text-decoration: none; white-space: nowrap; }
	a:hover { text-decoration: underline; }
	.as { color: var(--text); font-weight: var(--w-emph); }
	.arrow { width: 1em; text-align: center; }
	@media print { .arrow:empty { display: none; } }
</style>
