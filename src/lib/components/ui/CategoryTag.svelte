<!-- @component
A gear category's name in its tint (`Tag`). It says which group a thing is in, never its state, so it has square corners and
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
	import Tag from './Tag.svelte';
	let { name }: { name: string } = $props();
</script>

<Tag {name} />
