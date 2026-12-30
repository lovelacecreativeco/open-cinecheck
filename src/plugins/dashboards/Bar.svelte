<!-- @component
The bar over a report or a dashboard: which days, what to hold them against, and on a report how to count, draw and narrow
them. It is a form that asks by its address, so what is on screen can be sent to somebody as a link. With JavaScript a choice
is asked at once.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `asking` | `Asking` | required | What is asked now (`asking.ts`). |
| `spans` | `Group[]` | required | The periods to choose from, in groups. |
| `keep` | `Record<string, string>` | `{}` | What else the address says and must go on saying. |
| `report` | `boolean` | `false` | Also: day, week or month, how it is drawn, and the filters. |
| `every` | `string` | `''` | What the days are cut into when nobody chose. |
| `filters` | `Filter[]` | `[]` | What a report can be narrowed to. |
| `usual` | `{ span, was }` | the last 30 days, the days before | What stands when nothing is asked. |

It takes no snippets.

```svelte
<Bar asking={d.asking} spans={d.spans} keep={{ name: 'core.checkouts' }} report />
```
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { navigating } from '$app/state';
	import { WAS } from '$lib/figures';
	import type { Asking } from './asking.ts';
	import { VIEWS } from './asking.ts';
	type Group = { label: string; options: Array<{ value: string; label: string }> };
	type Filter = { by: string; label: string; chosen: string | null; options: Array<{ key: string; label: string }> };
	let { asking, spans, keep = {}, report = false, every = '', filters = [], usual = { span: '30', was: 'before' } }: {
		asking: Asking; spans: Group[]; keep?: Record<string, string>; report?: boolean; every?: string; filters?: Filter[];
		usual?: { span: string; was: string }
	} = $props();
	let form: HTMLFormElement | undefined = $state();
	let span = $derived(asking.span);
	const EVERY = { day: 'By day', week: 'By week', month: 'By month' };
	/** The address without what is usual anyway, so a link stays short. */
	function ask() {
		const q = new URLSearchParams();
		for (const [k, v] of new FormData(form)) if (typeof v === 'string' && v && !(k === 'span' && v === usual.span) && !(k === 'was' && v === usual.was)) q.append(k, v);
		void goto(`?${q}`, { noScroll: true, keepFocus: true });
	}
	function change(e: Event) {
		const el = e.target as HTMLInputElement;
		// Choosing the dates first shows the two boxes; both have to be there before anything is asked.
		if (el.name === 'span' && el.value === 'dates') return;
		if ((el.name === 'from' || el.name === 'to') && (!(form!.elements.namedItem('from') as HTMLInputElement).value || !(form!.elements.namedItem('to') as HTMLInputElement).value)) return;
		ask();
	}
</script>

<form class="bar" method="GET" bind:this={form} onchange={change} onsubmit={(e) => { e.preventDefault(); ask(); }} aria-busy={navigating.to ? true : undefined}>
	{#each Object.entries(keep) as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
	<div><label for="b-span">Days</label><select id="b-span" name="span" bind:value={span}>{#each spans as g (g.label)}<optgroup label={g.label}>{#each g.options as o (o.value)}<option value={o.value} selected={o.value === asking.span}>{o.label}</option>{/each}</optgroup>{/each}</select></div>
	<div class="dates" class:shut={span !== 'dates'}><label for="b-from">From</label><input type="date" id="b-from" name="from" value={asking.span === 'dates' ? asking.from : ''} disabled={span !== 'dates'} /></div>
	<div class="dates" class:shut={span !== 'dates'}><label for="b-to">To</label><input type="date" id="b-to" name="to" value={asking.span === 'dates' ? asking.to : ''} disabled={span !== 'dates'} /></div>
	<div><label for="b-was">Held against</label><select id="b-was" name="was">{#each Object.entries(WAS) as [k, label] (k)}<option value={k} selected={k === asking.was}>{label}</option>{/each}</select></div>
	{#if report}
		<div><label for="b-every">Counted</label><select id="b-every" name="every"><option value="" selected={!asking.every}>{every ? `${EVERY[every as 'day'] ?? 'By itself'} (usual)` : 'By itself'}</option>{#each Object.entries(EVERY) as [k, label] (k)}<option value={k} selected={k === asking.every}>{label}</option>{/each}</select></div>
		<div><label for="b-view">Drawn as</label><select id="b-view" name="view"><option value="" selected={!asking.view}>The usual</option>{#each Object.entries(VIEWS) as [k, label] (k)}<option value={k} selected={k === asking.view}>{label}</option>{/each}</select></div>
		{#each filters as f (f.by)}
			<div><label for="b-{f.by}">{f.label}</label><select id="b-{f.by}" name="only.{f.by}"><option value="" selected={!f.chosen}>All</option>{#each f.options as o (o.key)}<option value={o.key} selected={o.key === f.chosen}>{o.label}</option>{/each}</select></div>
		{/each}
	{/if}
	<noscript><button class="btn quiet">Show</button></noscript>
</form>
{#if asking.wrong}<p class="field-error" role="alert">{asking.wrong}</p>{/if}

<style>
	.bar { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: end; margin: 0 0 var(--space-4); }
	.bar > div { display: grid; gap: var(--space-1); min-width: 0; }
	label { margin: 0; color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	select, input { width: auto; max-width: 14rem; }
	@media (scripting: enabled) { .bar > .shut { display: none; } }
	@media (max-width: 40rem) { .bar { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); } select, input { width: 100%; min-width: 0; max-width: none; } }
	@media (max-width: 26rem) { .bar { grid-template-columns: minmax(0, 1fr); } }
	@media print { .bar { display: none; } }
</style>
