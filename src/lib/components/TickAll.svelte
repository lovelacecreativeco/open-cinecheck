<!-- @component
The tick in the header of a list with a bulk bar: it ticks every row shown. It is drawn only with JavaScript,
since it does nothing without it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `form` | `string` | required | The id of the bulk bar's form. |
| `what` | `string` | required | What it ticks, for screen readers ("every model shown"). |

It takes no snippets.

```svelte
<TickAll form="bulk" what="every model shown" />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	let { form, what }: { form: string; what: string } = $props();
</script>

{#if js.on}<label class="tickbox"><input type="checkbox" data-bulk-all={form} aria-label="Tick {what}" /></label>{:else}<span class="visually-hidden">Tick</span>{/if}
