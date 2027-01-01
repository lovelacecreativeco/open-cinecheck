<!-- @component
A list as a spreadsheet has it (DESIGN.md, Lists): one line to a row, headings that sort, the columns this device
chose, and under it how many there are, the same rows as a CSV file, and more rows. On a phone a row is two lines. Its
rows are plain data (`src/lib/server/booking-lists.ts`), so a plugin's column is drawn like one of the program's own.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `on` | `ListColumn[]` | required | The columns to draw. |
| `rows` | `ListRow[]` | required | The rows to draw. |
| `sort` | `string` | required | How the list is sorted now. |
| `more` | `More` | required | How much of it is shown. |
| `count` | `string` | required | How many there are, in words: "41 rentals". |
| `many` | `string` | required | What the list holds, in the plural. |
| `ticks` | `{ form: string; what: string }` | none | Rows can be ticked: the form the boxes belong to (`BulkBar`'s), and what the box over them ticks. |
| `csv` | `string` | none | Where the CSV file is, for whoever may have it. |

It takes no snippets.

```svelte
<List on={data.list.on} rows={data.list.rows} sort={data.list.sort} more={data.more} count="41 rentals" many="rentals" />
```
-->
<script lang="ts">
	import SortHead from './SortHead.svelte';
	import ShowMore from './ShowMore.svelte';
	import StatusBadge from './ui/StatusBadge.svelte';
	import Tag from './ui/Tag.svelte';
	import Thumb from './ui/Thumb.svelte';
	import TickAll from './TickAll.svelte';
	import { page } from '$app/state';
	import { listOf, sortedAs } from '$lib/narrow';
	import { moreId, type More } from '$lib/more';
	import { LAST, type ListCell, type ListColumn, type ListRow } from '$lib/list';
	let { on, rows, sort, more, count, many, csv, ticks }: { on: ListColumn[]; rows: ListRow[]; sort: string; more: More; count: string; many: string; csv?: string; ticks?: { form: string; what: string } } = $props();
	const right = (c: ListColumn) => c.kind === 'number' || c.kind === 'money';
	/** Wider than its room: it scrolls sideways, with the first column held. Where it fits, the headings stay in view instead. Without
	 *  JavaScript it always may scroll. */
	let wide = $state(true), wrap = $state<HTMLElement>();
	$effect(() => {
		void on; void rows;
		if (!wrap) return;
		const look = () => { const t = wrap!.querySelector('table')!; wide = t.offsetWidth > wrap!.clientWidth + 1; };
		const o = new ResizeObserver(look);
		o.observe(wrap);
		look();
		return () => o.disconnect();
	});
	const file = $derived(csv && `${csv}${listOf(page.url).size ? `?${listOf(page.url)}` : ''}`);
</script>

{#snippet cell(c: ListColumn, x: ListCell)}
	{#if x.thumb}<Thumb dense {...x.thumb} />{/if}{#if x.note && right(c)}<span class="muted note">{x.note}</span>{' '}{/if}{#if x.pre}<span class="muted">{x.pre}</span>{' '}{/if}{#if x.status}{#each x.status as s, n (s)}{#if n}{' '}{/if}<StatusBadge status={s} />{/each}{:else if x.tags}{#each x.tags as t, n (t)}{#if n}{' '}{/if}{#if x.href}<a class="tagged" href={x.href}><Tag name={t} /></a>{:else}<Tag name={t} />{/if}{/each}{:else if x.href}<a href={x.href} class={[x.tone, c.kind === 'code' && 'code']} tabindex={c.phone === 'end' ? -1 : undefined}>{x.text}{#if x.aside}<span class="visually-hidden">{x.aside}</span>{/if}</a>{:else}<span class={[x.tone, c.kind === 'code' && 'code']}>{x.text}</span>{/if}{#if x.note && !right(c)}{' '}<span class={[x.noteTone ?? 'muted', 'note']}>{x.note}</span>{/if}{#if x.flag}{' '}<StatusBadge tone={x.flag.tone}>{x.flag.text}</StatusBadge>{/if}{#if x.line}<span class="muted line">{x.line}</span>{/if}
{/snippet}

<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class={['table-wrap', wide && 'scrolls']} role="region" aria-labelledby="list-count" tabindex={wide ? 0 : undefined} bind:this={wrap}>
	<table>
		<thead><tr>{#if ticks}<th class="tick"><TickAll form={ticks.form} what={ticks.what} /></th>{/if}{#each on as c (c.key)}<th class={[right(c) && 'num']} aria-sort={c.sort ? (sortedAs(sort, c.key) ?? sortedAs(sort, c.key + LAST)) : undefined}>{#if c.sort}<SortHead by={c.key} {sort} people={c.people}>{c.label}</SortHead>{:else}{c.label}{/if}</th>{/each}</tr></thead>
		<tbody>
			{#each rows as r, n (r.id)}
				{#if r.under && r.under.label + r.under.href !== (rows[n - 1]?.under ? rows[n - 1].under!.label + rows[n - 1].under!.href : null)}
					<tr class="under"><th colspan={on.length + (ticks ? 1 : 0)} scope="rowgroup">{#if r.under.href}<a href={r.under.href}>{r.under.label}</a>{:else}{r.under.label}{/if} <span class="muted">{r.under.note}</span></th></tr>
				{/if}
				<tr id={moreId(n, more)}>
					{#if ticks}<td class="tick">{#if r.tick}<label class="tickbox"><input type="checkbox" form={ticks.form} name="ids" value={r.id} aria-label="Tick {r.tick}" /></label>{/if}</td>{/if}
					{#each on as c (c.key)}
						{@const x = r.cells[c.key]}
						<td class={[c.phone ?? 'info', right(c) && 'num', !x && 'none', x?.thumb && 'pic', x?.line && 'two']} data-label={c.kind === 'tags' || c.kind === 'category' || c.kind === 'status' || c.phone || c.key === 'person' ? undefined : c.label} title={x?.text && x.text.length > 24 ? x.text : undefined}>{#if x}{@render cell(c, x)}{/if}</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
</div>
<div class="list-foot">
	<p><span id="list-count">{count}</span>{#if file}{' '}<a href={file} data-sveltekit-reload>Download as CSV</a>{/if}</p>
	<ShowMore {more} {many} />
</div>

<style>
	/* The columns take the room their words need, and the last of it goes to all of them alike; one long name is cut with dots. */
	table { table-layout: auto; width: 100%; }
	td, th { white-space: nowrap; }
	td { max-width: 17rem; overflow: hidden; text-overflow: ellipsis; }
	td.lead, td:first-child { font-weight: var(--w-ui); }
	td.lead, .tick + td { font-weight: var(--w-ui); }
	.tick { width: 1%; max-width: none; overflow: visible; }
	/* A picture stands before the name, both on one middle line. */
	.pic.pic > :global(.thumb.thumb.dense) { display: inline-grid; margin-right: var(--space-3); vertical-align: middle; }
	.line { display: block; overflow: hidden; font-size: var(--text-sm); font-weight: 400; text-overflow: ellipsis; }
	.pic .line { padding-left: calc(2.5rem + var(--space-3)); }
	.note { font-size: var(--text-sm); font-weight: 400; }
	.danger { color: var(--err); font-weight: var(--w-emph); }
	.warn { color: var(--warn); font-weight: var(--w-emph); }
	.ok { color: var(--ok); }
	.tagged { text-decoration: none; }
	.scrolls { overflow-x: auto; }
	.under th { position: static; height: auto; padding-block: var(--space-3) var(--space-1); background: none; border-bottom: 1px solid var(--line-strong); color: var(--text); font-size: var(--text-md); font-weight: var(--w-emph); text-align: left; }
	.under th .muted { font-weight: 400; }
	@media (min-width: 48rem) {
		:is(td, th) { padding-inline: var(--space-2); }
		:is(td, th):first-child { padding-left: var(--edge); }
		:is(td, th):last-child { padding-right: var(--edge); }
		.scrolls :is(td, thead th):first-child { position: sticky; left: 0; z-index: 2; background: var(--panel); box-shadow: 1px 0 0 var(--line); }
		.scrolls thead th:first-child { background: var(--quiet); }
		.scrolls tr:hover td:first-child { background: var(--hover); }
	}
	/* A phone: what it is and its code, then the rest in one quieter line that may wrap. */
	@media (max-width: 47.99rem) {
		tbody tr:not(.under) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); padding: var(--space-2) var(--edge); }
		tbody tr:not(.under)::after { content: ''; order: 3; flex: 0 0 100%; height: 0; }
		tbody td { order: 4; max-width: 100%; white-space: normal; font-size: var(--text-sm); }
		tbody :is(td.none, td.hide) { display: none; }
		tbody td.lead { order: 1; flex: 1 1 0; min-width: 0; font-size: var(--text-md); font-weight: var(--w-emph); overflow-wrap: anywhere; }
		tbody td.pic { padding-bottom: var(--space-1); }
		tbody td.end { order: 2; flex: none; }
		/* The tick keeps a column of its own, so every line of the row starts on the name's. */
		tbody tr:has(> .tick) { padding-left: calc(var(--edge) + var(--target) - var(--space-1)); }
		tbody td.tick { position: absolute; top: var(--space-1); left: calc(var(--edge) - var(--space-3)); z-index: 1; width: auto; padding: 0; }
		.line { white-space: normal; }
		td.num { text-align: left; }
		td[data-label]::before { content: attr(data-label) ' '; color: var(--muted); }
		td a { padding-block: 2px; margin-block: 0; }
		/* The whole row opens it; the other links in it stand above that. */
		td.lead a::after { content: ''; position: absolute; inset: 0; }
		td:not(.lead) :global(a) { position: relative; z-index: 1; }
		tr.under { display: block; padding: 0 var(--edge); }
		tr.under th { display: block; padding-inline: 0; }
	}
</style>
