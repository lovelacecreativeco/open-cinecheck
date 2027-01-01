<!-- @component
How many of a model or kit model are free on each of 14 days, and which bookings hold the rest. The number on a day is
the fewest free at any time in it. Links move on two weeks and pick an option, so it works without JavaScript.

| Prop | What it is |
| --- | --- |
| `free` | What `freeView` returns. |
| `name` | What the gear is called. |
| `kit` | It is a kit model: the number in service needs no word about pieces inside kits. |
| `options` | The model's options, or an empty list. |
| `book` | The start of a New booking address with this gear on it, or null when whoever looks can't make one. |
| `terms` | The program's words. |

```svelte
<FreeDays free={data.free} name={m.name} options={[]} book="/admin/bookings/new?m_4=1" terms={data.terms} />
```
-->
<script lang="ts">
	import { dayText, parseLocal, spanText } from '$lib/format';
	import type { FreeView } from '$lib/server/free-days';
	import { lower, type Terms } from '$lib/terms';
	import Card from './ui/Card.svelte';
	import Tabs from './ui/Tabs.svelte';
	import StatusBadge from './ui/StatusBadge.svelte';
	let { free, name, kit = false, options, book, terms }: { free: FreeView; name: string; kit?: boolean; options: Array<{ id: number; name: string }>; book: string | null; terms: Terms } = $props();
	const at = (d: string) => parseLocal(`${d}T00:00`)!;
	const parts = (d: string) => dayText(at(d)).split(', ');
	const fewest = $derived(Math.min(...free.days.map((d) => d.free)));
	const most = $derived(Math.max(...free.days.map((d) => d.free)));
	const tight = $derived(free.days.filter((d) => d.free === fewest));
	const q = (from: string | null, option: number | null) => `?${new URLSearchParams({ ...(from ? { free: from } : {}), ...(option ? { free_option: String(option) } : {}) })}#free-h`;
	const said = $derived(
		fewest === most ? (fewest === 0 ? 'None are free on any of these days.' : `${fewest} free on every one of these days.`)
		: `Fewest: ${fewest === 0 ? 'none' : fewest}, on ${tight.slice(0, 3).map((d) => dayText(at(d.date))).join('; ')}${tight.length > 3 ? ` and ${tight.length - 3} more` : ''}.`
	);
</script>

<Card title="When it is free" headingId="free-h">
	{#if options.length}
		<Tabs label="Which one" variant="chips" tabs={[{ href: q(free.from, null), label: 'Any', current: free.option === null }, ...options.map((o) => ({ href: q(free.from, o.id), label: o.name, current: free.option === o.id }))]} />
	{/if}
	<p>{said} <span class="muted">{free.of} in service{kit ? '' : ', not counting any inside a kit'}.</span></p>
	<ol class="days" aria-label="Free on each day">
		{#each free.days as d (d.date)}
			{@const p = parts(d.date)}
			<li class:none={d.free === 0}><span class="day">{p[0]} <span class="date">{p[1]}</span></span> <strong>{d.free}{' '}<span class="sr-only">free</span></strong></li>
		{/each}
	</ol>
	<div class="move">
		{#if free.earlier}<a href={q(free.earlier, free.option)}>Two weeks before</a>{/if}
		{#if free.later}<a href={q(free.later, free.option)}>Next two weeks</a>{/if}
		{#if book}<a href={free.option === null ? book : book.replace(/m_\d+/, `o_${free.option}`)}>New {lower(terms.booking)} with it</a>{/if}
	</div>
	{#if free.holders.length}
		<h3>Who has it, or booked it</h3>
		<ul class="who">
			{#each free.holders as h (h.id)}
				<li><a href="/admin/bookings/{h.id}">{h.borrower}</a> <span>{h.qty} × {spanText(h.pickup_at, h.return_at)}</span>{#if h.late} <StatusBadge status="overdue" />{/if}</li>
			{/each}
		</ul>
		{#if free.more}<p class="muted">And {free.more} more in these two weeks.</p>{/if}
	{:else}<p class="muted">Nobody has {name} or has booked it in these two weeks.</p>{/if}
</Card>

<style>
	.days { list-style: none; margin: var(--space-3) 0; padding: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--space-1); max-width: 44rem; }
	.days li { display: grid; justify-items: center; gap: var(--space-1); padding: var(--space-2) 0; border: 1px solid var(--line); border-radius: var(--radius); min-width: 0; }
	.days strong { font-size: var(--text-lg); font-variant-numeric: tabular-nums; }
	.days .none { background: var(--err-bg); border-color: transparent; color: var(--err); }
	.day { font-size: var(--text-2xs); text-align: center; color: var(--muted); }
	.none .day { color: inherit; }
	.date { display: block; white-space: nowrap; }
	.move { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
	h3 { margin: var(--space-4) 0 var(--space-2); font-size: var(--text-md); }
	.who { list-style: none; margin: 0; padding: 0; }
	.who li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
	.who li:last-child { border-bottom: 0; }
	.who span { color: var(--muted); }
</style>
