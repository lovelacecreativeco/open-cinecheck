<!-- @component
The conditions of one branch: a value, how to compare it, and what with. There is always one empty row under the
last, so another one is added by typing in it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `conds` | `CondView` | required | What is there now (`editor.ts`). |
| `compare` | `{ key, label, bare? }[]` | required | The ways to compare. |
| `offers` | `Offers[]` | required | What can be put in. |
| `ways` | `{ key, label }[]` | required | How a value can be written. |
| `legend` | `string` | required | Said over them. |

It takes no snippets.

```svelte
<Conditions {conds} {compare} {offers} {ways} legend="Only when" />
```
-->
<script lang="ts">
	import FillBox from './FillBox.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import type { CondView } from './editor.ts';
	import type { Offers } from './offers.ts';
	let { conds, compare, offers, ways, legend }: {
		conds: CondView; compare: Array<{ key: string; label: string; bare?: true }>; offers: Offers[];
		ways: Array<{ key: string; label: string }>; legend: string
	} = $props();
	const rows = $derived([...conds.list, ...(conds.list.length < 20 ? [{ left: '', op: 'is', right: '' }] : [])]);
	let picked = $state<Record<number, string>>({});
	const bare = (op: string) => !!compare.find((c) => c.key === op)?.bare;
</script>

<fieldset class="conds">
	<legend>{legend}</legend>
	{#if conds.list.length > 1}
		<p class="join"><label for="j-{conds.key}" class="sr-only">How many have to be so</label><select id="j-{conds.key}" name="j.{conds.key}"><option value="all" selected={conds.join === 'all'}>All of these are so</option><option value="any" selected={conds.join === 'any'}>Any one of these is so</option></select></p>
	{:else}<input type="hidden" name="j.{conds.key}" value={conds.join} />{/if}
	{#each rows as c, i (i)}
		{@const op = picked[i] ?? c.op}
		<div class="cond" class:spare={i === conds.list.length}>
			{#if i === conds.list.length && conds.list.length}<p class="also"><Icon name="plus" />{conds.join === 'any' ? 'or also' : 'and also'}</p>{/if}
			<FillBox id="c-{conds.key}-{i}-l" name="c.{conds.key}.{i}.left" label="Condition {i + 1}: what to look at" bare value={c.left} {offers} {ways} />
			<label class="sr-only" for="c-{conds.key}-{i}-o">Condition {i + 1}: how to compare</label>
			<select id="c-{conds.key}-{i}-o" name="c.{conds.key}.{i}.op" onchange={(e) => { picked[i] = e.currentTarget.value; }}>{#each compare as w (w.key)}<option value={w.key} selected={w.key === c.op}>{w.label}</option>{/each}</select>
			{#if !bare(op)}<FillBox id="c-{conds.key}-{i}-r" name="c.{conds.key}.{i}.right" label="Condition {i + 1}: with what" bare value={c.right} {offers} {ways} />{/if}
		</div>
	{/each}
</fieldset>

<style>
	.conds { min-width: 0; margin: 0 0 var(--field-gap); padding: 0; border: 0; }
	legend { padding: 0; margin-bottom: var(--space-2); font-weight: var(--weight-semibold); }
	.join { margin-bottom: var(--space-2); }
	.cond { display: grid; gap: var(--space-1); padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); }
	.cond + .cond { margin-top: var(--space-2); }
	.cond.spare { border-style: dashed; }
	.cond :global(.fill-box) { margin: 0; }
	.also { display: flex; align-items: center; gap: var(--space-1); margin: 0; color: var(--muted); font-size: var(--text-sm); }
</style>
