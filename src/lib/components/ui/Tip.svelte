<!-- @component
An ⓘ beside a label that opens a longer hint in a small bubble. It is the browser's own popover, so it opens
without JavaScript and closes on Escape or a press elsewhere. The text keeps the hint's id, so the field reads
it out even while the bubble is closed.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | The field's id. The hint gets `<id>-hint`. |
| `text` | `string` | required | The hint. |

It takes no snippets.

```svelte
<Tip id="deposit" text="Taken when the gear is booked." />
```
-->
<script lang="ts">
	import Icon from '../Icon.svelte';
	let { id, text }: { id: string; text: string } = $props();
</script>

<span class="hint tip"><button type="button" class="tip-btn" popovertarget="{id}-tip" aria-label="More information"><Icon name="info" /></button><span popover="auto" id="{id}-tip" class="tip-box"><span id="{id}-hint">{text}</span></span></span>
