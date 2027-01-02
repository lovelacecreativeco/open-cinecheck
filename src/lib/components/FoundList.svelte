<!-- @component
What "Find" found, under the kind of thing it is. The page and the box over a page draw it the same.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `groups` | `FoundGroup[]` | required | What was found (`find` in src/lib/server/find.ts). |
| `first` | `string` | none | The address that Enter opens: its row is marked. |

It takes no snippets.

```svelte
<FoundList groups={data.groups} />
```
-->
<script lang="ts">
	import Icon, { iconNamed } from '$lib/components/Icon.svelte';
	import type { FoundGroup } from '$lib/server/find';
	let { groups, first }: { groups: FoundGroup[]; first?: string } = $props();
	// The same address can stand under two kinds of thing: only the first is marked.
	const firstIn = $derived(first && groups.find((g) => g.rows.some((r) => r.href === first))?.key);
</script>

{#each groups as g (g.key)}
	<section aria-labelledby="found-{g.key}">
		<h2 class="nav-heading" id="found-{g.key}">{g.label}</h2>
		<ul class="nav-list">{#each g.rows as r (r.href + r.label)}<li class={r.area && `area-${r.area}`}><a href={r.href} class:first={g.key === firstIn && r.href === first}><span class="tile-icon"><Icon name={iconNamed(r.icon)} /></span><span class="what">{r.label}</span>{#if r.note}{' '}<span class="muted">{r.note}</span>{/if}</a></li>{/each}</ul>
	</section>
{/each}

<style>
	a { flex-wrap: wrap; row-gap: 0; }
	.what { overflow-wrap: anywhere; }
	a .muted { font-weight: var(--weight-regular); font-size: var(--text-sm); }
</style>
