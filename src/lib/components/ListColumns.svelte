<!-- @component
The Columns button of a list: a tick for each column, kept on this device. It is a plain form (posted to
`/admin/columns`), so it works without JavaScript. The first column of a list has no tick: without it nobody knows what
a row is about.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `list` | `string` | required | The list's name, for what is kept: `bookings`. |
| `columns` | `ListColumn[]` | required | Every column there is. |
| `on` | `ListColumn[]` | required | The ones in sight. |

It takes no snippets.

```svelte
<ListColumns list="bookings" columns={data.list.columns} on={data.list.on} />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import Icon from './Icon.svelte';
	import { listOf } from '$lib/narrow';
	import type { ListColumn } from '$lib/list';
	let { list, columns, on }: { list: string; columns: ListColumn[]; on: ListColumn[] } = $props();
	let box = $state<HTMLDetailsElement>();
	const free = $derived(columns.filter((c) => !c.always));
	/** The program's own first, then each plugin's under its name. */
	const from = $derived([...new Set(free.map((c) => c.from ?? ''))].map((name) => ({ name, columns: free.filter((c) => (c.from ?? '') === name) })));
	const shown = $derived(new Set(on.map((c) => c.key)));
	const usual = $derived(free.every((c) => shown.has(c.key) === !c.off));
	const back = $derived(`${page.url.pathname}${listOf(page.url).size ? `?${listOf(page.url)}` : ''}`);
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && box?.open) { box.open = false; box.querySelector('summary')?.focus(); } }} onclick={(e) => { if (box?.open && !box.contains(e.target as Node)) box.open = false; }} />
<div class="columns">
	{#key `${page.url.search} ${[...shown]}`}
		<details bind:this={box}>
			<summary class="btn quiet"><Icon name="columns" />Columns</summary>
			<form method="POST" action="/admin/columns">
				<input type="hidden" name="list" value={list} /><input type="hidden" name="back" value={back} />
				{#each from as g (g.name)}
					<fieldset>
						<legend class:visually-hidden={!g.name}>{g.name || 'Columns to show'}</legend>
						{#each g.columns as c (c.key)}
							<input type="hidden" name={c.off ? 'other' : 'usual'} value={c.key} />
							<label class="check"><input type="checkbox" name="col" value={c.key} checked={shown.has(c.key)} />{c.label}</label>
						{/each}
					</fieldset>
				{/each}
				<div class="go"><button class="btn">Show these</button>{#if !usual}<button class="btn quiet" name="reset" value="1">As usual</button>{/if}</div>
			</form>
		</details>
	{/key}
</div>

<style>
	.columns { position: relative; flex: none; }
	summary { white-space: nowrap; list-style: none; }
	summary::-webkit-details-marker { display: none; }
	form { position: absolute; z-index: 25; top: calc(100% + var(--space-1)); left: 0; width: min(16rem, calc(100vw - 2 * var(--space-4))); max-height: min(32rem, 70vh); overflow-y: auto; margin: 0; padding: var(--space-3) var(--space-4) 0; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); box-shadow: var(--shadow-2); }
	fieldset { margin: 0 0 var(--space-2); padding: 0; border: 0; min-width: 0; }
	legend { padding: 0; color: var(--muted); font-size: var(--text-meta); font-weight: var(--w-emph); }
	.check { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target); margin: 0; font-weight: 400; }
	.go { position: sticky; bottom: 0; display: flex; gap: var(--space-2); margin-inline: calc(var(--space-4) * -1); padding: var(--space-3) var(--space-4); border-top: 1px solid var(--line); background: var(--panel); }
	@media (max-width: 47.99rem) {
		form { position: fixed; z-index: 45; inset: auto 0 0; width: auto; max-height: 85dvh; border-radius: var(--radius-card) var(--radius-card) 0 0; }
		.go { padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom)); }
		.go .btn { flex: 1; }
	}
	@media (min-width: 64rem) { summary { min-height: 32px; padding-block: 0; } .check { min-height: 28px; } }
</style>
