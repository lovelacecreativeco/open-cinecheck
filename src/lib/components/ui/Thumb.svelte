<!-- @component
A row's small picture on a list, 48 × 36: the gear's main picture or, when it has none, its category's tint with
an icon. It is decoration: the row's name says what it is.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `picture` | `{ src: string } \| null` | none | The picture. |
| `category` | `string \| null` | `null` | The category, for the tint. |
| `kit` | `boolean` | `false` | Draw a box in place of a camera. |
| `dense` | `boolean` | `false` | 40 × 28 on a desk screen, for a flat list's lower rows. |

It takes no snippets.

```svelte
<Thumb picture={data.pictures[m.id]} category={m.category} />
```
-->
<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import { page } from '$app/state';
	import { tintOf } from '$lib/tints';
	let { picture, category = null, kit = false, dense = false }: { picture?: { src: string } | null; category?: string | null; kit?: boolean; dense?: boolean } = $props();
</script>

{#if picture}<img class={['thumb', dense && 'dense']} src={picture.src} alt="" width="48" height="36" loading="lazy" decoding="async" />{:else}<span
		class={['thumb', 'none', dense && 'dense', category && `tint-${tintOf(category, page.data.tints)}`]}
		aria-hidden="true"><Icon name={kit ? 'box' : 'camera'} /></span
	>{/if}

<style>
	.thumb { flex: none; width: 3rem; height: 2.25rem; object-fit: contain; background: var(--pic-bg); border-radius: var(--radius-xs); border: 1px solid var(--line); }
	.thumb.none { display: grid; place-items: center; background: var(--tf, var(--quiet)); color: var(--t, var(--muted)); }
	@media (min-width: 64rem) {
		.thumb.dense { display: block; width: 2.5rem; height: 1.75rem; }
		.thumb.dense.none { display: grid; }
	}
</style>
