<!-- @component
The top row of a kiosk page: the logo or initials with the name on the left, the page's way back on the right.
Every kiosk page draws this row, so the start screen, renting and a check-in look like one screen. On a locked
screen it takes the place of the usual header.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `name` | `string` | required | The name to show. |
| `action` | `Snippet` | none | The way back, such as "Start over". |

Snippets: `action`.

```svelte
<KioskTop name={data.program.name}>
  {#snippet action()}<a class="btn quiet" href={data.kioskHome}>Start over</a>{/snippet}
</KioskTop>
```
-->
<script lang="ts">
	import { page } from '$app/state';
	import type { Snippet } from 'svelte';
	let { name, action }: { name: string; action?: Snippet } = $props();
	const program = $derived((page.data as { program?: { hasLogo?: boolean; logoClear?: boolean; logoAlt?: string; look?: string; name?: string } }).program ?? {});
	const initials = $derived(name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
</script>

<header class="kiosk-top">
	<p class="kiosk-name">
		{#if program.hasLogo && program.name === name}<img src="/logo?v={program.look}" alt="" class="kiosk-logo" class:on-paper={program.logoClear} />{:else}<span class="brand-mark" aria-hidden="true">{initials}</span>{/if}
		<span class="kiosk-name-text">{name}</span>
	</p>
	{#if action}<div class="kiosk-top-action">{@render action()}</div>{/if}
</header>

<style>
	.kiosk-top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: calc(var(--target) * 1.25); margin: 0 0 var(--space-4); }
	.kiosk-name { display: flex; align-items: center; gap: var(--space-3); margin: 0; min-width: 0; font-weight: var(--weight-bold); font-size: var(--text-lg); line-height: var(--leading-tight); }
	.kiosk-name-text { min-width: 0; overflow-wrap: break-word; }
	.kiosk-logo { flex: none; height: 2.25rem; width: auto; max-width: 9rem; object-fit: contain; }
	.kiosk-top-action { flex: none; margin-inline-start: auto; }
	.kiosk-top-action :global(form) { margin: 0; }
	/* Locked, this row is the page's only top: no centered logo row above it. A screen read from across the room
	   (the counter screen) keeps the layout's own row and draws none of this. */
	:global(.shell.out:has(.kiosk-top):not(:has(.wide-kiosk)) > .side) { display: none; }
	:global(.shell.out:has(.kiosk-top) main) { padding-top: var(--space-4); }
	:global(.shell:has(.wide-kiosk)) .kiosk-top { display: none; }
</style>
