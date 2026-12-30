<!-- @component
A category's name in its tint. It says which group a thing is in, never its state, so it has square corners and
is no pill. The word always shows; the color only helps the eye find the same group again.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | The category. |

It takes no snippets.

```svelte
<CategoryTag name="Cameras" />
```
-->
<script lang="ts">
	import { tintOf } from '$lib/tints';
	let { name }: { name: string } = $props();
	const t = $derived(tintOf(name));
</script>

<span class="cat-tag tint-{t}">{name}</span>

<style>
	.cat-tag { display: inline-block; padding: 0.05rem 0.45rem; border-radius: var(--radius-xs); background: var(--tf); color: var(--t); font-size: var(--text-meta); font-weight: var(--weight-medium); line-height: 1.5; white-space: nowrap; }
</style>
