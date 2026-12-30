<script lang="ts">
	// What the gear knows, in groups, with a box to find one. A press puts it in the words.
	import type { LabelField } from '$lib/label-fields';
	let { fields, says, pick }: { fields: readonly LabelField[]; says: (key: string) => string; pick: (key: string) => void } = $props();
	let typed = $state('');
	const fits = (f: LabelField) => { const all = `${f.label} ${f.group}`.toLowerCase(); return typed.toLowerCase().split(/\s+/).every((w) => all.includes(w)); };
	const groups = $derived([...new Set(fields.map((f) => f.group))].map((name) => ({ name, list: fields.filter((f) => f.group === name && fits(f)) })).filter((g) => g.list.length));
</script>

<details>
	<summary>Put something from the gear in the words</summary>
	<label class="visually-hidden" for="field-q">Find a field</label>
	<input id="field-q" type="search" placeholder="Find a field" maxlength="60" bind:value={typed} />
	<div class="all">
		{#each groups as g (g.name)}
			<p class="group">{g.name}</p>
			<ul>{#each g.list as f (f.key)}<li><button type="button" onclick={() => pick(f.key)}>{f.label}{#if says(f.key)}<span class="says">{says(f.key)}</span>{/if}</button></li>{/each}</ul>
		{:else}<p class="hint">No field has those words. You add your own under Settings, Fields.</p>{/each}
	</div>
</details>

<style>
	details { margin-top: var(--space-2); }
	summary { cursor: pointer; min-height: var(--control-h-sm); font-weight: var(--weight-semibold); }
	input { width: 100%; }
	.all { max-height: 16rem; overflow: auto; margin-top: var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-sm); }
	.group { margin: 0; padding: var(--space-2) var(--space-3) var(--space-1); color: var(--muted); font-size: var(--text-sm); }
	ul { list-style: none; margin: 0; padding: 0; }
	button { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 var(--space-3); width: 100%; min-height: var(--control-h-sm); padding: var(--space-1) var(--space-3); border: 0; background: none; color: inherit; font: inherit; text-align: start; align-items: center; cursor: pointer; }
	button:hover { background: var(--hover); }
	.says { color: var(--muted); font-size: var(--text-sm); overflow-wrap: anywhere; }
	.hint { margin: var(--space-2) var(--space-3); }
	@media (pointer: coarse) { button, summary { min-height: var(--target); } }
</style>
