<script lang="ts">
	// The label as it prints, on its grid, with rulers along the top and left. `span`: what the rulers mark, the picked thing.
	import LabelInk from '$lib/components/LabelInk.svelte';
	import type { PageProps } from './$types';
	import type { layout } from '$lib/label-template';
	let { data, qr, zoom, snap, edge, span, ops }: Pick<PageProps, 'data'> & { qr: { path: string; n: number }; zoom: number; snap: number; edge: number; span: { x: number; y: number; w: number; h: number } | null; ops: ReturnType<typeof layout> } = $props();
	const stock = $derived(data.stock);
	const ticks = (len: number) => {
		const per = zoom >= 140 ? 16 : 8;
		return Array.from(
			{ length: Math.floor(len * per + 1e-6) + 1 },
			(_, k) => ({ at: k / per, long: k % per === 0 ? 0.7 : k % (per / 2) === 0 ? 0.5 : k % (per / 4) === 0 ? 0.35 : 0.2, n: k % per === 0 ? k / per : null })
		);
	};
	// The grid that's drawn is the snap step, doubled until its lines are far enough apart to see.
	const grid = $derived.by(() => {
		if (!snap) return 0;
		let g = snap;
		while (g * zoom < 8) g *= 2;
		return g;
	});
</script>

<svelte:options namespace="svg" />

<defs>
	{#if grid}
		<pattern id="grid" width={grid} height={grid} patternUnits="userSpaceOnUse"><path class="gridline" d="M {grid} 0 L 0 0 0 {grid}" stroke-width={1 / zoom} /></pattern>
	{/if}
</defs>
<g class="ruler" aria-hidden="true">
	{#if span}
		<rect class="span" x={span.x} y={-edge} width={span.w} height={edge * 0.9} />
		<rect class="span" x={-edge} y={span.y} width={edge * 0.9} height={span.h} />
	{/if}
	{#each ticks(stock.w) as t (t.at)}
		<line x1={t.at} x2={t.at} y1={-edge * t.long} y2="0" stroke-width={1 / zoom} />
		{#if t.n !== null && t.n > 0}<text x={t.at + 2 / zoom} y={-edge * 0.42} font-size={9 / zoom}>{t.n}</text>{/if}
	{/each}
	{#each ticks(stock.h) as t (t.at)}
		<line y1={t.at} y2={t.at} x1={-edge * t.long} x2="0" stroke-width={1 / zoom} />
		{#if t.n !== null && t.n > 0}<text x={-edge * 0.95} y={t.at - 2 / zoom} font-size={9 / zoom}>{t.n}</text>{/if}
	{/each}
</g>
<rect class="paper" x="0" y="0" width={stock.w} height={stock.h} />
{#if grid}<rect class="gridfill" x="0" y="0" width={stock.w} height={stock.h} fill="url(#grid)" />{/if}
<LabelInk {ops} {qr} look={data.look} />

<style>
	/* A label is black on white paper in light and dark alike. */
	.paper {
		fill: var(--photo-bg);
	}
	.ruler line {
		stroke: var(--muted);
	}
	.ruler text {
		fill: var(--muted);
		font-family: inherit;
	}
	.ruler .span {
		fill: var(--info-fill);
	}
	.gridline {
		fill: none;
		stroke: var(--paper-grid);
	}
	.gridfill {
		pointer-events: none;
	}
</style>
