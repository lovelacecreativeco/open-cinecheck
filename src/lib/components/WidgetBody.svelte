<!-- @component
What a widget on Home shows: its figures, lists, chart or words, drawn from plain data, so a plugin's widget looks like
the app's own.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `body` | `Shown` | required | What there is to show (`WidgetBody` in `src/lib/plugin-api.ts`). |
| `title` | `string` | required | The widget's title: a chart's file is named after it. |
| `preview` | `boolean` | `false` | A look at it before it is added: nothing in it can be pressed. |

It takes no snippets.

```svelte
<WidgetBody title="Out now" body={{ number: { value: 7, hint: 'on 2 rentals' } }} />
```
-->
<script lang="ts">
	import type { WidgetRow } from '$lib/plugin-api';
	import type { Shown } from '$lib/server/widgets';
	import type { More } from '$lib/more';
	import { moreId } from '$lib/more';
	import { tones, withUnit } from '$lib/chart';
	import { written } from '$lib/figures';
	import Chart from './Chart.svelte';
	import PaperLink from './PaperLink.svelte';
	import ShowMore from './ShowMore.svelte';
	import EmptyState from './ui/EmptyState.svelte';
	import Notice from './ui/Notice.svelte';
	import StatusBadge from './ui/StatusBadge.svelte';
	import Icon from './Icon.svelte';
	let { body, title, preview = false }: { body: Shown; title: string; preview?: boolean } = $props();
	const quiet = $derived(!body.number && !body.tiles?.length && !body.rows?.length && !body.parts?.length && !body.chart?.items.length && !body.text);
	const most = $derived(body.chart?.whole ?? Math.max(1, ...(body.chart?.items ?? []).map((x) => x.value ?? 0)));
	/** Money, hours and shares are written as such, on the scale and in the numbers. */
	const write = $derived.by(() => {
		const f = body.chart?.figure;
		return f ? (v: number, short?: boolean) => written(v, { unit: f.unit, ...(f.average ? { average: true as const } : {}) }, f.currency, short) : undefined;
	});
	/** One figure split into parts is one color, the rest of it gray: a color of its own would say each part is another thing. */
	const color = $derived(tones((body.chart?.items ?? []).map((x) => x.label)).map((n) => (body.chart?.figure ? Math.min(n, 1) : n)));
</script>

{#snippet list(rows: WidgetRow[], more?: More)}
	<ul class="rows" class:days={rows.some((r) => (r.when?.length ?? 0) > 8)}>
		{#each rows as r, i (i)}
			<li id={more ? moreId(i, more) : undefined} class:split={!!(r.print || r.value)} class:timed={!!r.when}>
				{#if r.when}<span class="when">{r.when}</span>{/if}
				<span class="what">
					{#if r.href}<a href={r.href}>{#if r.ref}<span class="mono">{r.ref}</span>{' '}{/if}{r.text}</a>{:else}<span class="name">{#if r.ref}<span class="mono">{r.ref}</span>{' '}{/if}{r.text}</span>{/if}{#if r.note}{' '}<span class="muted">• {r.note}</span>{/if}{#if r.badge}{' '}<StatusBadge status={r.badge.status} tone={r.badge.status ? undefined : r.badge.tone}>{r.badge.text}</StatusBadge>{/if}
					{#each r.marks ?? [] as m (m)}<span class="mark"><Icon name="clock" />{m}</span>{/each}
				</span>
				{#if r.value}<span class="value">{r.value}</span>{/if}
				{#if r.print}<PaperLink icon class="row-print" href={r.print.href} label={r.print.label} />{/if}
			</li>
		{/each}
	</ul>
	{#if more}<ShowMore {more} many="rows" />{/if}
{/snippet}

<div class="body" inert={preview || undefined}>
	{#if body.number}
		{@const v = body.number}
		<p class="number {v.tone ?? ''}" class:long={String(v.value).length > 7} class:longer={String(v.value).length > 10}>{#if v.href}<a href={v.href}><span class="visually-hidden">{title}:</span>{' '}{v.value}</a>{:else}{v.value}{/if}</p>
		{#if v.hint}<p class="hint-line muted">{v.hint}</p>{/if}
	{/if}
	{#if body.tiles?.length}
		<ul class="figures">
			{#each body.tiles as x (x.label)}<li class={x.tone}><svelte:element this={x.href ? 'a' : 'div'} href={x.href} class="figure"><span class="tile-label">{x.label}</span>{' '}<span class="tile-value">{x.value}</span></svelte:element></li>{/each}
		</ul>
	{/if}
	{#each body.parts ?? [] as p (p.title)}
		<Notice tone={p.tone} title={p.title}>{#if p.text}<p>{p.text}</p>{/if}{@render list(p.rows, p.more)}{#if p.links?.length}<p class="act">{#each p.links as l (l.href + l.label)}{#if l.note}<span class="about">{l.note}</span>{/if}<a class="btn quiet small" href={l.href}>{l.label}</a>{/each}</p>{/if}</Notice>
	{/each}
	{#if body.rows?.length}{@render list(body.rows, body.more)}{/if}
	{#if body.chart?.items.length}
		{#if body.chart.over === 'time'}<Chart {title} items={body.chart.items} unit={body.chart.unit} was={body.chart.was} view={body.chart.view} straight={body.chart.figure?.unit === 'percent'} {write} />
		{:else}
			<ul class="bars">
				{#each body.chart.items as x, i (i)}
					<li><span class="bar-label">{#if x.href}<a href={x.href}>{x.label}</a>{:else}{x.label}{/if}</span><svg class="bar s{color[i]}" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="4" /><rect width="{Math.min(100, (Math.max(0, x.value ?? 0) / most) * 100)}%" height="100%" rx="4" /></svg><span class="bar-value">{x.shown ?? (x.value === null ? 'None' : write ? write(x.value) : withUnit(x.value, body.chart!.unit))}</span></li>
				{/each}
			</ul>
		{/if}
	{/if}
	{#if body.text}<p class="words">{body.text}</p>{/if}
	{#if quiet}<EmptyState inline>{body.empty ?? 'Nothing here yet.'}</EmptyState>{/if}
	{#if body.links?.length}<p class="foot">{#each body.links as l (l.href + l.label)}{#if l.print}<PaperLink href={l.href} label={l.label} class="btn quiet small" />{:else}<a href={l.href}>{l.label}</a>{/if}{/each}</p>{/if}
</div>

<style>
	.body { display: flex; flex-direction: column; flex: 1; gap: var(--space-2); min-width: 0; }
	.body :global(.notice) { margin: 0; }
	.rows, .figures, .bars { list-style: none; margin: 0; padding: 0; }
	.rows li { padding: var(--space-2) 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
	.rows li:last-child { border-bottom: 0; }
	.act { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: var(--space-3) 0 0; }
	.act .about { margin-right: var(--space-2); }
	.split { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
	.what { min-width: 0; }
	/* Times stand under each other, so the next one is found at a glance. */
	.timed { display: flex; align-items: baseline; gap: var(--space-3); }
	.timed .what { flex: 1; }
	.timed :global(.row-print) { align-self: center; }
	.when { flex: none; width: 4.5rem; font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
	.days .when { width: 7.5rem; }
	.value { flex: none; font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
	.split :global(.row-print) { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--target); height: var(--target); margin: calc(var(--space-2) * -1) calc(var(--space-2) * -1) calc(var(--space-2) * -1) 0; color: var(--muted); }
	.split :global(.row-print:is(:hover, :focus-visible)) { color: var(--text); }
	.mark { display: flex; gap: var(--space-1); align-items: baseline; margin-top: var(--space-1); font-weight: var(--weight-semibold); }
	:global(.notice) .rows li { border-color: color-mix(in srgb, currentColor 20%, transparent); }
	.number { margin: 0; font-size: var(--text-display); font-weight: var(--weight-bold); line-height: 1.1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
	.number.long { font-size: var(--text-2xl); line-height: 1.4; }
	.number.longer { font-size: 1.5rem; line-height: 1.6; }
	/* A long amount in a narrow widget: smaller, in one piece, before it breaks in two. */
	.number.long { container-type: normal; font-size: clamp(1.25rem, 13cqi, var(--text-2xl)); white-space: nowrap; }
	.number.longer { font-size: clamp(1.125rem, 10cqi, 1.5rem); }
	.number a { color: inherit; text-decoration: none; }
	.number.error, .error .tile-value, .error .tile-label { color: var(--err); }
	.number.warn, .warn .tile-value { color: var(--warn); }
	.number.ok, .ok .tile-value { color: var(--ok); }
	.hint-line { margin: 0; font-size: var(--text-sm); }
	/* Figures side by side share one line between them, not a box each. */
	.figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(5.5rem, 1fr)); }
	.figures li { display: flex; border-left: 1px solid var(--line); }
	.figures li:first-child { border-left: 0; }
	.figures .figure { flex: 1; margin: 0; display: flex; flex-direction: column; justify-content: space-between; gap: var(--space-1); min-height: var(--target); padding: var(--space-1) var(--space-4); color: var(--text); text-decoration: none; }
	.figures li:first-child > .figure { padding-left: 0; }
	a.figure:hover .tile-label { color: var(--text); text-decoration: underline; }
	.tile-label { color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-semibold); }
	.tile-value { font-size: var(--text-2xl); font-weight: var(--weight-bold); line-height: 1.1; font-variant-numeric: tabular-nums; }
	.bars { display: grid; gap: var(--space-2) var(--space-3); grid-template-columns: minmax(4rem, max-content) minmax(3rem, 1fr) max-content; }
	.bars li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; }
	.bar { width: 100%; height: var(--space-2); }
	.bar rect { fill: var(--muted); }
	.bar.s1 rect { fill: var(--series-1); }
	.bar.s2 rect { fill: var(--series-2); }
	.bar.s3 rect { fill: var(--series-3); }
	.bar.s4 rect { fill: var(--series-4); }
	.bar.s5 rect { fill: var(--series-5); }
	.bar rect.track { fill: var(--quiet); }
	.bar-label { overflow-wrap: anywhere; }
	.bar-value { text-align: right; font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
	.words { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
	.foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin: auto 0 0; padding-top: var(--space-1); }
	/* On a phone a press anywhere on a one-link row opens it, as in every list. */
	@media (max-width: 40rem) {
		.rows li:not(:has(a ~ a, :global(.row-print))) { position: relative; }
		.rows li:not(:has(a ~ a, :global(.row-print))) a::after { content: ''; position: absolute; inset: 0; }
		.rows li { padding: calc((var(--target) - 1.6em) / 2) 0; }
		.figures .figure { padding-inline: var(--space-2); }
	}
	@media (pointer: coarse), (max-width: 40rem) { .foot a:not(:global(.btn)) { display: inline-flex; align-items: center; min-height: var(--target); } }
</style>
