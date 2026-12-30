<!-- @component
A small menu behind a button, for what is done less often. It is the browser's own fold, so it opens without JavaScript;
with it a press elsewhere or Escape closes it.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `label` | `string` | `'More'` | What the button says. |

| Snippet | What goes in it |
| --- | --- |
| `children` | Links and buttons, each in an `<li>`. |

```svelte
<More><li><a href="/print">Print it</a></li></More>
```
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$lib/components/Icon.svelte';
	let { label = 'More', children }: { label?: string; children: Snippet } = $props();
	let el: HTMLDetailsElement | undefined = $state();
	const away = (e: Event) => { if (el?.open && !el.contains(e.target as Node)) el.open = false; };
	const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && el?.open) { el.open = false; el.querySelector('summary')?.focus(); } };
</script>

<svelte:window onclick={away} onkeydown={key} />
<details class="more" bind:this={el}><summary class="btn quiet">{label}<Icon name="down" /></summary><ul>{@render children()}</ul></details>

<style>
	.more { position: relative; }
	summary { list-style: none; cursor: pointer; }
	summary::-webkit-details-marker { display: none; }
	ul { position: absolute; right: 0; z-index: 20; min-width: 15rem; max-width: min(22rem, calc(100vw - 2rem)); margin: var(--space-1) 0 0; padding: var(--space-1); list-style: none; border: 1px solid var(--line-strong); border-radius: var(--radius-menu); background: var(--panel-raised); box-shadow: var(--shadow-2); }
	ul :global(li > a), ul :global(li > button), ul :global(li > form > button) { display: flex; align-items: center; gap: var(--space-2); width: 100%; min-height: max(2rem, var(--control-h)); padding: var(--space-1) var(--space-3); border: 0; border-radius: var(--radius); background: none; color: var(--text); font: inherit; text-align: left; text-decoration: none; cursor: pointer; }
	ul :global(li > a:hover), ul :global(li button:hover) { background: var(--hover); text-decoration: none; }
	ul :global(form) { margin: 0; }
	@media (pointer: coarse), (max-width: 40rem) { ul :global(li > a), ul :global(li > button), ul :global(li > form > button) { min-height: var(--target); } }
	/* On a phone it is as wide as the page, under the button, wherever in the row the button stands. */
	@media (max-width: 40rem) { .more { position: static; } ul { right: var(--space-4); left: var(--space-4); min-width: 0; max-width: none; } }
</style>
