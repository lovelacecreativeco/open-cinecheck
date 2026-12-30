<!-- @component
How a kit compares with what its kind should hold: matches, or what is short and what is extra. In a list, `brief` says
only how many.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `check` | `KitCheck` | required | From `checkKits` on the server. |
| `brief` | `boolean` | `false` | Counts only, for a row of a table. |

```svelte
<KitCheckLine check={data.check} />
```
-->
<script lang="ts">
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import type { KitCheck, KitContent } from '$lib/plugin-api';
	interface Props {
		/** From `checkKits` on the server. */
		check: KitCheck;
		/** Counts only, for a row of a table. */
		brief?: boolean;
	}
	let { check, brief = false }: Props = $props();
	const total = (l: KitContent[]) => l.reduce((n, x) => n + x.qty, 0);
</script>

{#snippet pieces(l: KitContent[])}{#each l as x, i (x.modelId)}{i ? ', ' : ''}{x.qty} × <a href="/admin/models/{x.modelId}">{x.model}</a>{/each}{/snippet}

{#if check.matches}<StatusBadge tone="ok">Matches</StatusBadge>
{:else if brief}
	{#if check.short.length}<StatusBadge tone="warn">Short {total(check.short)}</StatusBadge>{/if}
	{#if check.extra.length}<StatusBadge tone="neutral">Extra {total(check.extra)}</StatusBadge>{/if}
{:else}
	{#if check.short.length}<p class="line"><StatusBadge tone="warn">Short</StatusBadge> {@render pieces(check.short)}</p>{/if}
	{#if check.extra.length}<p class="line"><StatusBadge tone="neutral">Extra</StatusBadge> {@render pieces(check.extra)}</p>{/if}
{/if}

<style>
	.line { margin: 0 0 var(--space-1); }
</style>
