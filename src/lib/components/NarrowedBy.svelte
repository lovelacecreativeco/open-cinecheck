<!-- @component
What a list is narrowed to now: a small pill for each filter that is on, with a cross that takes that one off. Nothing
is drawn while no filter is on.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `choices` | `NarrowChoice[]` | required | The list's filters, from `gear-narrow.ts`. |

It takes no snippets.

```svelte
<NarrowedBy choices={data.narrow} />
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import Icon from './Icon.svelte';
	import { listOf, type NarrowChoice } from '$lib/narrow';
	let { choices }: { choices: NarrowChoice[] } = $props();
	const on = $derived(choices.filter((c) => c.value));
	const without = (name: string) => {
		const p = listOf(page.url);
		p.delete(name);
		return p.size ? `?${p}` : page.url.pathname;
	};
	const label = (c: NarrowChoice) => c.options.find((o) => o.value === c.value)?.label ?? '';
</script>

{#if on.length}
	<ul aria-label="Narrowed to">
		{#each on as c (c.name)}<li><a href={without(c.name)} data-sveltekit-noscroll><span class="visually-hidden">Take off: </span>{c.label}: {label(c)}<Icon name="close" /></a></li>{/each}
	</ul>
{/if}

<style>
	ul { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
	li { min-width: 0; margin: 0; }
	a { display: inline-flex; align-items: center; gap: var(--space-1); max-width: 100%; min-height: 28px; padding: 0 var(--space-2) 0 var(--space-3); border-radius: var(--radius-pill); background: var(--quiet); color: var(--text); font-size: var(--text-sm); text-decoration: none; overflow-wrap: anywhere; }
	a:hover { background: var(--hover); }
	@media (pointer: coarse) { a { min-height: var(--target); padding: 0 var(--space-3); } }
</style>
