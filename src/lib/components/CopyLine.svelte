<!--
@component
One line of text to copy, such as a link shown only once: a box that selects itself, and Copy where the browser can.

| Prop | Type | Default | What it is |
|---|---|---|---|
| `id` | `string` | required | The box's id |
| `label` | `string` | required | What it is, over the box |
| `value` | `string` | required | The text |
| `hint` | `string` | none | Said under the label |

Example:

```svelte
<CopyLine id="link" label="The link" value={link} hint="Shown only now." />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	let { id, label, value, hint = '' }: { id: string; label: string; value: string; hint?: string } = $props();
	let copied = $state(false);
	let box: HTMLInputElement | undefined = $state();
	async function copy() {
		try {
			await navigator.clipboard.writeText(value);
		} catch {
			// No clipboard here (an older browser, or not a secure page): select it, so Ctrl or Cmd + C works.
			box?.select();
			return;
		}
		copied = true;
		setTimeout(() => (copied = false), 3000);
	}
</script>

<div class="field">
	<label for={id}>{label}</label>
	{#if hint}<p class="hint" id="{id}-hint">{hint}</p>{/if}
	<div class="line">
		<input bind:this={box} {id} type="text" readonly {value} aria-describedby={hint ? `${id}-hint` : undefined} onfocus={(e) => e.currentTarget.select()} />
		{#if js.on}<button type="button" class="btn" onclick={copy}>Copy</button>{/if}
	</div>
	<p class="hint" role="status">{copied ? 'Copied.' : ''}</p>
</div>

<style>
	.line { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.line input { flex: 1 1 14rem; min-inline-size: 0; }
</style>
