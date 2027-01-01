<!-- @component
The Filter button of a long list: a fold with one box for each thing the list can be narrowed to, and its order. It is a
plain form in the address, so it works without JavaScript. What is chosen is drawn by `NarrowedBy`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `choices` | `NarrowChoice[]` | required | What the list can be narrowed to: lists to choose from, and days (`date`). |
| `sorts` | `Array<{ value: string; label: string }>` | `[]` | The orders to choose from, beside the usual one. |
| `sort` | `string` | `''` | The order now. |
| `by` | `string` | `'sort'` | What the address calls this list's order, where a page has more than one list. |

It takes no snippets.

```svelte
<ListNarrow choices={data.narrow} sorts={[{ value: 'due', label: 'Due back first' }]} sort={data.sort} />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import Icon from './Icon.svelte';
	import { listOf, type NarrowChoice } from '$lib/narrow';
	let { choices, sorts = [], sort = '', by = 'sort' }: { choices: NarrowChoice[]; sorts?: Array<{ value: string; label: string }>; sort?: string; by?: string } = $props();
	let box = $state<HTMLDetailsElement>();
	const shown = $derived(choices.filter((c) => c.date || c.options.length));
	/** What the address says that this form doesn't: a search and a status stay. */
	const kept = $derived([...listOf(page.url)].filter(([k]) => k !== by && !shown.some((c) => c.name === k)));
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && box?.open) { box.open = false; box.querySelector('summary')?.focus(); } }} onclick={(e) => { if (box?.open && !box.contains(e.target as Node)) box.open = false; }} />
<div class="narrow">
	{#key page.url.search}
		<details bind:this={box}>
			<summary class="btn quiet"><Icon name="filter" />Filter</summary>
			<form method="GET" class="narrow-body">
				{#each kept as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
				{#each shown as c (c.name)}
					<div class={['field', c.date && 'day']}>
						<label for="n-{c.name}">{c.label}</label>
						{#if c.date}<input type="date" id="n-{c.name}" name={c.name} defaultValue={c.value} />{:else}<select id="n-{c.name}" name={c.name} value={c.value}><option value="">{c.none ?? 'Any'}</option>{#each c.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}</select>{/if}
					</div>
				{/each}
				{#if sorts.length}
					<div class="field">
						<label for="n-{by}">Order</label>
						<select id="n-{by}" name={by} value={sort}><option value="">As usual</option>{#each sorts as o (o.value)}<option value={o.value}>{o.label}</option>{/each}{#if sort && !sorts.some((o) => o.value === sort)}<option value={sort}>By the column pressed</option>{/if}</select>
					</div>
				{/if}
				<div class="go"><button class="btn">Show these</button></div>
			</form>
		</details>
	{/key}
</div>

<style>
	.narrow { position: relative; flex: none; }
	summary { white-space: nowrap; list-style: none; }
	summary::-webkit-details-marker { display: none; }
	.narrow-body { position: absolute; z-index: 25; top: calc(100% + var(--space-1)); left: 0; width: min(20rem, calc(100vw - 2 * var(--space-4))); max-height: min(32rem, 70vh); overflow-y: auto; margin: 0; padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); box-shadow: var(--shadow-2); }
	.narrow-body { display: grid; grid-template-columns: 1fr 1fr; gap: 0 var(--space-3); }
	.narrow-body > :not(.day) { grid-column: 1 / -1; }
	.narrow-body .field { min-width: 0; margin-bottom: var(--space-3); }
	.day input { width: 100%; min-width: 0; }
	/* On a phone it is a sheet along the foot of the screen, with its button always in sight. */
	@media (max-width: 47.99rem) {
		.narrow-body { position: fixed; z-index: 45; inset: auto 0 0; width: auto; max-height: 85dvh; padding-bottom: 0; border-radius: var(--radius-card) var(--radius-card) 0 0; }
		.go { position: sticky; bottom: 0; margin-inline: calc(var(--space-4) * -1); padding: var(--space-3) var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom)); border-top: 1px solid var(--line); background: var(--panel); }
		.go .btn { width: 100%; }
	}
	@media (min-width: 64rem) { summary { min-height: 32px; padding-block: 0; } }
</style>
