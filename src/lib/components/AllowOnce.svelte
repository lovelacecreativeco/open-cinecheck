<!-- @component
What stands where rules refused a change (Settings → Rules): each refusal by its rule and, for somebody with the
permission, "Allow this once" with a reason. It goes inside the form that was refused.

Only the refusals listed here are allowed. Their keys go back with the form and are compared, so a rule that
starts to refuse in the meantime isn't let through unseen.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `id` | `string` | required | Starts the ids of the fields, so several can be on a page. |
| `refused` | `Array<{ source: string; message: string; key: string }>` | required | Each refusal: the rule's name, what it says, and the key that comes back. |
| `mayAllow` | `boolean` | required | This person may allow it. Without that, they only see why. |
| `error` | `string \| null` | `null` | What is wrong with the reason. |
| `button` | `string` | required | The words on the button that sends it again. |
| `allow` | `boolean` | `false` | The box is ticked, after a post that failed. |
| `reason` | `string` | `''` | The reason, after a post that failed. |

It takes no snippets.

```svelte
<AllowOnce id="set-4" refused={answer.refused} mayAllow={answer.mayAllow} button="Save it anyway" />
```
-->
<script lang="ts">
	import Field from '$lib/components/ui/Field.svelte';
	let { id, refused, mayAllow, error = null, button, allow = false, reason = '' }: {
		id: string; refused: Array<{ source: string; message: string; key: string }>; mayAllow: boolean; error?: string | null; button: string;
		allow?: boolean; reason?: string
	} = $props();
</script>

<div class="allow-once">
	<p class="lead"><strong>Refused by {refused.length === 1 ? 'a rule' : `${refused.length} rules`}</strong></p>
	<ul>{#each refused as r (r.key)}<li><strong>{r.source}:</strong> {r.message}</li>{/each}</ul>
	{#each refused as r (r.key)}<input type="hidden" name="seen" value={r.key} />{/each}
	{#if mayAllow}
		<label class="choice" for="{id}-allow"><input type="checkbox" id="{id}-allow" name="allow" value="yes" checked={allow} /> Allow this once</label>
		<Field id="{id}-reason" label="Why" hint="Kept on the record and listed under Settings → Rules." {error}>
			{#snippet control(a)}<input type="text" name="allow_reason" maxlength="300" {...a} defaultValue={reason} />{/snippet}
		</Field>
		<button class="btn">{button}</button>
	{:else}
		<p class="hint">Someone who may allow a refused change once can make it anyway.</p>
		<button class="btn quiet">Try again</button>
	{/if}
</div>

<style>
	.allow-once { margin: var(--space-3) 0; padding: var(--space-3) var(--space-4); border: 2px solid var(--err); border-radius: var(--radius); background: var(--err-bg); }
	.lead { margin: 0 0 var(--space-2); }
	ul { margin: 0 0 var(--space-3); padding-left: 1.25rem; }
</style>
