<!--
@component
Backup codes, shown once: to print, or to copy somewhere safe.

| Prop | Type | Default | What it is |
|---|---|---|---|
| `codes` | `string[]` | required | The codes |

Example:

```svelte
<BackupCodes codes={form.codes} />
```
-->
<script lang="ts">
	import { js } from '$lib/js-on.svelte';
	let { codes }: { codes: string[] } = $props();
	let copied = $state(false);
	const copy = async () => { await navigator.clipboard.writeText(codes.join('\n')).then(() => (copied = true), () => (copied = false)); };
</script>

<p>For a day without your phone: each of these signs you in once in place of your second step. Print them or write them down. <strong>They are shown only now.</strong></p>
<ul class="codes" aria-label="Backup codes">{#each codes as c (c)}<li><code>{c}</code></li>{/each}</ul>
{#if js.on}
	<div class="acts">
		<button type="button" class="btn quiet" onclick={() => window.print()}>Print this page</button>
		<button type="button" class="btn quiet" onclick={copy}>{copied ? 'Copied' : 'Copy the codes'}</button>
	</div>
{/if}

<style>
	.codes { list-style: none; margin: var(--space-3) 0; padding: var(--space-3); display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-2) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); }
	.codes code { font-size: var(--text-lg); letter-spacing: 0.04em; }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-3); }
	@media print { .acts { display: none; } }
</style>
