<!-- @component
What is printed on a label, drawn inside an `svg` whose units are inches: the same steps the PDF draws. The page that uses
it loads `$lib/styles/label-fonts.css`.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `ops` | `Op[]` | none | What is drawn, from `layout`. |
| `qr` | `{ path, n } \| null` | none | The code's squares and how many across (`qrPath`). Without them the code stays empty. |
| `look` | `string \| number` | none | The version of the program's logo, so a new one is fetched. |

```svelte
<svg viewBox="0 0 2 1"><LabelInk {ops} qr={label.qr} look={data.look} /></svg>
```
-->
<script lang="ts">
	import { qrInDots } from '$lib/label-dots';
	import { LABEL_FONTS } from '$lib/label-fonts';
	import type { Op } from '$lib/label-template';
	let { ops, qr, look }: { ops: Op[]; qr: { path: string; n: number } | null; look: string | number } = $props();
</script>

<svelte:options namespace="svg" />

{#each ops as o, i (i)}
	{#if o.op === 'qr'}
		{#if qr}{@const at = qrInDots(o, qr.n, o.dpi)}<svg x={at.x} y={at.y} width={at.size} height={at.size} viewBox="0 0 {qr.n} {qr.n}"><path class="ink" d={qr.path} /></svg>{/if}
	{:else if o.op === 'bars'}
		<path class="ink" d={o.bars.map((b) => `M${b.x} ${b.y}h${b.w}v${b.h}h${-b.w}z`).join('')} />
	{:else if o.op === 'box'}
		{#if o.fill}<rect class="ink" x={o.x} y={o.y} width={o.w} height={o.h} />{:else}<rect class="line" x={o.x} y={o.y} width={o.w} height={o.h} stroke-width={o.stroke / 72} />{/if}
	{:else if o.op === 'image'}
		<image href="/logo?v={look}" x={o.x} y={o.y} width={o.w} height={o.h} preserveAspectRatio="xMidYMid meet" />
	{:else if o.op === 'arrow'}
		{@const k = o.size / 72}
		<line class="line" x1={o.x - k * 0.9 + k * 0.23} x2={o.x} y1={o.y} y2={o.y} stroke-width={Math.max(0.35, o.size * 0.11) / 72} />
		<polygon class="ink" points="{o.x - k * 0.9},{o.y} {o.x - k * 0.52},{o.y - k * 0.3} {o.x - k * 0.52},{o.y + k * 0.3}" />
	{:else}
		<text class={o.white ? 'white' : 'ink'} x={o.x} y={o.y} font-size={o.size / 72} font-family={LABEL_FONTS[o.font].name} font-weight={o.weight} transform={o.rot ? `rotate(${-o.rot} ${o.x} ${o.y})` : undefined}>{o.text}</text>
	{/if}
{/each}

<style>
	/* A label is black on white paper in light and dark alike. */
	.ink {
		fill: var(--paper-ink);
	}
	.white {
		fill: var(--photo-bg);
	}
	.line {
		fill: none;
		stroke: var(--paper-ink);
	}
</style>
