<!-- @component
Deletes a record that has no history. A box has to be ticked first, so a stray click deletes nothing, with or
without JavaScript. Posts to `?/delete`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `what` | `string` | required | The record in words ("this item"). |
| `can` | `boolean` | required | It can be deleted. If not, only the reason is shown. |
| `why` | `string` | none | Why it can't be. |
| `error` | `string \| null` | none | What went wrong with the last try. |
| `also` | `string[]` | `[]` | What goes with it, a line for each. |

It takes no snippets.

```svelte
<DeleteRecord what="this item" can={data.times === 0} why="It has been out before, so it stays for the history." />
```
-->
<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Fold from './ui/Fold.svelte';
	import Notice from './ui/Notice.svelte';
	let { what, can, why, error, also = [] }: { what: string; can: boolean; why?: string; error?: string | null; also?: string[] } = $props();
</script>

<Fold title="Delete {what}" id="delete" tone="danger" note={can ? 'Can’t be undone' : 'Kept for the history'} open={!!error}>
	{#if error}<Notice tone="error" focus>{error}</Notice>{/if}
	{#if can}
		<!-- Say what goes with it before the tick, not after. -->
		{#if also.length}<p>Deleting it also removes {also.join(' and ')}.</p>{/if}
		<form method="POST" action="?/delete" use:enhance={busy}>
			<label class="choice" for="sure-delete"><input type="checkbox" id="sure-delete" name="sure" value="yes" required /> Yes, delete {what}. This can’t be undone.</label>
			<button class="btn quiet danger">Delete</button>
		</form>
	{:else}<p class="muted">{why}</p>{/if}
</Fold>
