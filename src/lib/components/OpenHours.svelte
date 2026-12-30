<!-- @component
Opening hours as a visitor reads them: open now or when next, the usual week with today marked, and closed days
coming up. The home page and any plugin's public page use it, so they look the same.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `hours` | `NonNullable<HomePart['hours']>` | required | The hours, as a plugin's `home` hook gives them. |
| `now` | `boolean` | `false` | Say "Open now" here too. Leave it out where the page has said it already. |

It takes no snippets.

```svelte
<OpenHours hours={h.hours} now />
```
-->
<script lang="ts">
	import type { HomePart } from '$lib/plugin-api';
	let { hours, now = false }: { hours: NonNullable<HomePart['hours']>; /** Say "Open now" here too (left out where the page has said it). */ now?: boolean } = $props();
</script>

<div class="hours">
	{#if now && hours.now}<p class="now">{hours.now}</p>{/if}
	<table><caption class="visually-hidden">Opening hours</caption><tbody>{#each hours.rows as r (r.label)}<tr class:today={r.today}><th scope="row">{r.label}{#if r.today}{' '}<span class="visually-hidden">(today)</span>{/if}</th><td>{r.value}</td></tr>{/each}</tbody></table>
	{#if hours.notes?.length}<div class="coming"><h3>Coming up</h3>{#each hours.notes as n, i (i)}<p>{n}</p>{/each}</div>{/if}
</div>

<style>
	.now { margin: 0 0 var(--space-2); font-weight: var(--w-emph); }
	table { border-collapse: collapse; width: 100%; max-width: 26rem; }
	th, td { padding: var(--space-1) 0; text-align: left; font-size: inherit; font-weight: var(--weight-regular); color: var(--text); background: none; border: 0; white-space: normal; }
	td { text-align: right; font-variant-numeric: tabular-nums; }
	.today :is(th, td) { font-weight: var(--w-emph); }
	.coming { margin-top: var(--space-4); }
	.coming h3 { font-size: var(--text-md); margin: 0; }
	.coming p { margin: 0; }
</style>
