<!-- @component
Which group a thing is in (a category, a class, a company, a project), as a small tag in that group's own color. The
same name has the same color on every page. It is never a state: that is `StatusBadge`, a round pill. The word always
shows; the color only helps the eye find the same group again.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | The group's name. |

It takes no snippets.

```svelte
<Tag name="Video Production 1" />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import { tintOf } from '$lib/tints';
	let { name }: { name: string } = $props();
	// A gear category has a color no other category has, while there are enough.
	const t = $derived(tintOf(name, page.data.tints));
</script>

<span class="tag tint-{t}">{name}</span>

<style>
	.tag { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; padding: 1px var(--space-2); border-radius: var(--radius-xs); background: var(--tf); color: var(--t); font-size: var(--text-meta); font-weight: var(--weight-medium); line-height: 1.5; white-space: nowrap; }
</style>
