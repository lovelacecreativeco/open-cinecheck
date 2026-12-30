<!-- @component
Numbers over time: a smooth line with a soft fill, or rounded columns for up to 12 of them. The server draws it,
so it is there without JavaScript. With it, the chart is laid out at its real width, and a finger, the mouse or
the arrow keys read out each point. The numbers fold open under it, with a CSV of them.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `title` | `string` | required | What the chart shows. The CSV is named after it. |
| `items` | `Item[]` | required | The points in order. `say` is the label in full, for reading out and the table ("Monday, March 8"). |
| `unit` | `string \| [string, string]` | none | What is counted ("rentals"), or the word for one and for many. |
| `was` | `{ name, now, items }` | none | The days before, point for point, drawn quietly behind: what they and these days are called, and their numbers. |
| `view` | `'line' \| 'bars' \| 'area'` | by itself | Columns up to 12 points and a filled line after that, unless one is asked for: `line` has no fill. |
| `write` | `(v: number, short?: boolean) => string` | none | How a number is written (money, percent), in place of `unit`; `short` for the scale. |
| `straight` | `boolean` | `false` | Straight lines with a dot on each point: for a share, where a curve would show days there never were. |

It takes no snippets.

```svelte
<Chart title="Checkouts by day" items={[{ label: 'Mon', value: 4 }, { label: 'Tue', value: 7 }]} unit={['checkout', 'checkouts']} />
```
-->
<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { column, everyNth, number, runs, scaleOf, smooth, straight as lines, withUnit } from '$lib/chart';
	import { csvCell } from '$lib/sheets';
	import EmptyState from './ui/EmptyState.svelte';
	interface Item { label: string; value: number | null; say?: string }
	interface Before { name: string; now: string; items: Array<{ value: number | null; say?: string } | undefined> }
	let { title, items, unit, was, view, write, straight = false }: {
		title: string; items: Item[]; unit?: string | [string, string]; was?: Before; view?: 'line' | 'bars' | 'area';
		write?: (v: number, short?: boolean) => string; straight?: boolean
	} = $props();
	const uid = $props.id();
	const drawn = $derived(straight ? lines : smooth);
	const T = 22, B = 28, R = 10;
	let W = $state(640);
	let on = $state(false);
	let at = $state<number | null>(null);
	const cols = $derived(view ? view === 'bars' && items.length <= 40 : items.length <= 12);
	const H = $derived(W < 480 ? 200 : 240);
	const floor = $derived(H - B);
	const all = $derived([...items, ...(was?.items ?? [])].flatMap((i) => (i?.value === null || i === undefined ? [] : [i.value])));
	const max = $derived(Math.max(0, ...all));
	const min = $derived(Math.min(0, ...all));
	const scale = $derived(scaleOf(min, max, all.every(Number.isInteger)));
	const top = $derived(scale[scale.length - 1]);
	const low = $derived(scale[0]);
	// Written on every column when there is room for it; otherwise the scale stands at the side.
	const caps = $derived(cols && items.length <= 12 && !was && Math.max(...items.map((i) => told(i.value).length)) * 7 <= (W - 20) / items.length);
	const mark = (v: number) => (write ? write(v, true) : number(v));
	const told = (v: number | null) => (v === null ? 'None' : mark(v));
	const inWords = (v: number | null) => (v === null ? 'None' : write ? write(v) : withUnit(v, unit));
	// Columns say their number on top, so they need no scale down the side.
	const L = $derived(caps ? 10 : Math.max(...scale.map((t) => mark(t).length)) * 8 + 14);
	const step = $derived(cols ? (W - L - R) / items.length : (W - L - R) / Math.max(1, items.length - 1));
	const x = (i: number) => L + (cols ? (i + 0.5) * step : i * step);
	const y = (v: number) => T + (floor - T) * (1 - (v - low) / (top - low));
	const base = $derived(y(0));
	const wide = $derived(Math.min(44, step * (was ? 0.36 : 0.62)));
	const pointsOf = (list: Array<{ value: number | null } | undefined>) => runs(list.map((it, i) => (!it || it.value === null ? null : ([x(i), y(it.value)] as const))));
	const pts = $derived(pointsOf(items));
	const old = $derived(was ? pointsOf(was.items.slice(0, items.length)) : []);
	const nth = $derived(everyNth(items.length, W - L - R, Math.max(...items.map((i) => i.label.length)) * 7 + 18));
	const most = $derived(Math.max(...items.flatMap((i) => i.value ?? [])));
	const peak = $derived(items.findIndex((i) => i.value === most));
	const said = (i: Item, n: number) => `${i.say ?? i.label}: ${inWords(i.value)}${was?.items[n] ? `; ${was.items[n].say ?? was.name}: ${inWords(was.items[n].value)}` : ''}`;
	const summary = $derived(`${title}. Most: ${peak < 0 ? '' : said(items[peak], peak)}.`);

	const fit: Attachment<HTMLElement> = (el) => {
		on = true;
		const ro = new ResizeObserver(() => (W = Math.max(240, Math.round(el.clientWidth))));
		ro.observe(el);
		return () => ro.disconnect();
	};
	// The readout stands on the side with room (set as a property: the page allows no inline styles).
	const beside = (i: number): Attachment<HTMLElement> => (el) => {
		const right = x(i) > W * 0.55;
		el.style.left = right ? '' : `${x(i) + 12}px`;
		el.style.right = right ? `${W - x(i) + 12}px` : '';
	};
	const clamp = (i: number) => Math.max(0, Math.min(items.length - 1, i));
	function move(e: PointerEvent) {
		const box = (e.currentTarget as Element).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		at = clamp(cols ? Math.floor((px - L) / step) : Math.round((px - L) / step));
	}
	function key(e: KeyboardEvent) {
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			at = at === null ? Math.max(0, peak) : clamp(at + (e.key === 'ArrowRight' ? 1 : -1));
		} else if (e.key === 'Escape') at = null;
	}
	function csv() {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(
			new Blob(
				[[
					['When', title, ...(was ? [was.name] : [])],
					...items.map((i, n) => [i.say ?? i.label, i.value, ...(was ? [was.items[n]?.value ?? null] : [])])
				].map((r) => r.map(csvCell).join(',')).join('\r\n')
					+ '\r\n'],
				{ type: 'text/csv;charset=utf-8' }
			)
		);
		a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chart'}.csv`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 2000);
	}
</script>

{#if !max && !min}<EmptyState inline>Nothing to draw yet.</EmptyState>
{:else}
<!-- The arrow keys read each point. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="plot" {@attach fit} tabindex={on ? 0 : undefined} role="group" aria-label={on ? `${title}: the left and right arrow keys read each point` : title} onkeydown={key} onblur={() => (at = null)} onpointermove={move} onpointerdown={move} onpointerleave={() => (at = null)}>
	<svg viewBox="0 0 {W} {H}" role="img" aria-label={summary}>
		<defs><linearGradient id="{uid}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="g0" class:col={cols} /><stop offset="1" class="g1" class:col={cols} /></linearGradient></defs>
		{#if !caps}
			{#each scale as t (t)}
				<line class="grid" class:zero={!t && low < 0} x1={L} x2={W - R} y1={y(t)} y2={y(t)} />
				<text class="axis" x={L - 8} y={y(t) + 4} text-anchor="end">{mark(t)}</text>
			{/each}
		{:else}<line class="grid" x1={L} x2={W - R} y1={base} y2={base} />{/if}
		{#each items as it, i (i)}
			{#if i % nth === 0}<text class="axis" class:strong={at === i} x={x(i)} y={H - 8} text-anchor={cols ? 'middle' : i === 0 ? 'start' : x(i) > W - R - it.label.length * 4 ? 'end' : 'middle'}>{it.label}</text>{/if}
		{/each}
		{#if cols}
			{#each items as it, i (i)}
				{@const v = it.value ?? 0}
				{@const b = was?.items[i]?.value ?? null}
				{#if b !== null}<path class="col before" class:dim={at !== null && at !== i} d={column(x(i) - wide - 1, y(b), wide, base, Math.min(6, wide / 3))} />{/if}
				<path class="col" class:dim={at !== null && at !== i} d={column(was ? x(i) + 1 : x(i) - wide / 2, y(v), wide, base, Math.min(6, wide / 3))} fill="url(#{uid}-g)" />
				{#if caps}<text class="cap" class:nil={!it.value} x={x(i)} y={v < 0 ? y(v) + 15 : y(v) - 7} text-anchor="middle">{told(it.value)}</text>{/if}
			{/each}
		{:else}
			{#each pts as p, i (i)}{#if p.length > 1 && view !== 'line'}<path d={drawn(p, base)} fill="url(#{uid}-g)" />{/if}{/each}
			{#each old as p, i (i)}<path class="line before" d={drawn(p)} />{/each}
			{#each pts as p, i (i)}{#if p.length > 1}<path class="line" d={drawn(p)} />{:else}<circle class="dot" cx={p[0][0]} cy={p[0][1]} r="3.5" />{/if}{/each}
			{#if straight && items.length <= 62}{#each pts as p, i (i)}{#if p.length > 1}{#each p as [px, py], j (j)}<circle class="dot" cx={px} cy={py} r="2.5" />{/each}{/if}{/each}{/if}
			{#if at === null && peak >= 0}
				<circle class="dot" cx={x(peak)} cy={y(most)} r="4.5" />
				<text class="cap" x={Math.min(Math.max(x(peak), L + mark(most).length * 4), W - R - mark(most).length * 4)} y={y(most) - 10} text-anchor="middle">{mark(most)}</text>
			{/if}
			{#if at !== null}
				<line class="cross" x1={x(at)} x2={x(at)} y1={T} y2={floor} />
				{#if (was?.items[at]?.value ?? null) !== null}<circle class="dot before" cx={x(at)} cy={y(was!.items[at]!.value!)} r="4.5" />{/if}
				{#if items[at].value !== null}<circle class="dot" cx={x(at)} cy={y(items[at].value!)} r="6" />{/if}
			{/if}
		{/if}
	</svg>
	{#if at !== null}
		<div class="tip" aria-hidden="true" {@attach beside(at)}><span>{items[at].say ?? items[at].label}</span><strong>{inWords(items[at].value)}</strong>{#if was?.items[at]}<span>{was.items[at]!.say ?? was.name}</span><span>{inWords(was.items[at]!.value)}</span>{/if}</div>
	{/if}
	<p class="visually-hidden" aria-live="polite">{at === null ? '' : said(items[at], at)}</p>
</div>
{#if was}<ul class="legend"><li><span class="key" aria-hidden="true"></span>{was.now}</li><li><span class="key before" aria-hidden="true"></span>{was.name}</li></ul>{/if}
<details class="numbers">
	<summary>The numbers</summary>
	<table>
		<caption class="visually-hidden">{title}</caption>
		{#if was}<thead><tr><th scope="col">When</th><th scope="col" class="num">{was.now}</th><th scope="col" class="num">{was.name}</th></tr></thead>{/if}
		<tbody>{#each items as it, i (i)}<tr><th scope="row">{it.say ?? it.label}</th><td class="num">{inWords(it.value)}</td>{#if was}<td class="num">{was.items[i] ? inWords(was.items[i].value) : ''}</td>{/if}</tr>{/each}</tbody>
	</table>
	{#if on}<button type="button" class="btn quiet small" onclick={csv}>Download (CSV)</button>{/if}
</details>
{/if}

<style>
	.plot { position: relative; border-radius: var(--radius); touch-action: pan-y; }
	.plot:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
	svg { display: block; width: 100%; height: auto; overflow: visible; }
	.grid { stroke: var(--line); }
	.axis { fill: var(--muted); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
	.axis.strong { fill: var(--text); font-weight: var(--weight-semibold); }
	.cap { fill: var(--text); font-size: var(--text-xs); font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
	.cap.nil { fill: var(--muted); font-weight: 400; }
	.g0 { stop-color: var(--series-1); stop-opacity: 0.28; }
	.g1 { stop-color: var(--series-1); stop-opacity: 0; }
	.g0.col { stop-opacity: 1; }
	.g1.col { stop-opacity: 0.62; }
	.line { fill: none; stroke: var(--series-1); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
	/* The days before: gray and dashed, so it is told apart without color. */
	.line.before { stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 5 4; opacity: 0.8; }
	.dot.before { fill: var(--muted); }
	.col.before { fill: var(--line-strong); }
	.zero { stroke: var(--line-strong); }
	.legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: var(--space-2) 0 0; padding: 0; list-style: none; color: var(--muted); font-size: var(--text-sm); }
	.legend li { display: inline-flex; align-items: center; gap: var(--space-2); }
	.key { width: 1rem; border-top: 3px solid var(--series-1); }
	.key.before { border-top: 2px dashed var(--muted); }
	.dot { fill: var(--series-1); stroke: var(--panel); stroke-width: 2; }
	.cross { stroke: var(--muted); stroke-dasharray: 3 3; }
	.col { transform-box: fill-box; transform-origin: bottom; transition: opacity var(--dur-fast) var(--ease); }
	.dim { opacity: 0.45; }
	.tip { position: absolute; top: 0; z-index: 2; display: grid; max-width: 14rem; padding: var(--space-2) var(--space-3); border: 1px solid var(--line-strong); border-radius: var(--radius); background: var(--panel-raised); font-size: var(--text-sm); pointer-events: none; }
	.tip span { color: var(--muted); }
	.numbers { margin-top: var(--space-2); }
	.numbers summary { display: inline-flex; align-items: center; min-height: var(--target); color: var(--accent-ink); font-size: var(--text-sm); cursor: pointer; }
	.numbers table { width: 100%; max-width: 30rem; margin-bottom: var(--space-3); border-collapse: collapse; font-size: var(--text-sm); }
	.numbers :is(th, td) { padding: var(--space-1) 0; border-bottom: 1px solid var(--line); background: none; font-weight: 400; text-align: left; }
	.numbers .num { text-align: right; font-variant-numeric: tabular-nums; }
	@media (prefers-reduced-motion: no-preference) {
		.col { animation: rise 420ms var(--ease) backwards; }
		@keyframes rise { from { transform: scaleY(0); } }
	}
	@media print { .numbers { display: none; } }
</style>
