<!-- @component
One label and its value inside a `FactGrid`, for a value that needs a link or other markup.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `label` | `string` | required | What it is. |
| `class` | `ClassValue` | none | Extra classes on the pair. |
| `children` | `Snippet` | required | The value. |

Snippets: `children`.

```svelte
<FactGrid><Fact label="Kind"><a href="/admin/kits/models/3">Camera kit</a></Fact></FactGrid>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	let { label, class: extra, children }: { label: string; class?: ClassValue; children: Snippet } = $props();
</script>

<div>
	<dt>{label}</dt>
	<dd class={extra}>{@render children()}</dd>
</div>
