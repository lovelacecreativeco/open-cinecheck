<script lang="ts">
	// The ready-made looks, drawn with the label that is showing, and the switches of the one that is chosen. Every box is
	// part of the page's form, so all of this works without scripts too.
	import LabelPicture from '$lib/components/LabelPicture.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { buildLook, CODE_SIZES, LOOKS, PART_WORD, PLACES, startOf, SWITCHES, switchesOf, type CodeSize, type LookChoice, type LookId, type Place } from '$lib/label-looks';
	import { layout, type Measure } from '$lib/label-template';
	import type { PageProps } from './$types';
	import type { Canvas } from './canvas.svelte';
	let { data, canvas, measure, sample, form }: Pick<PageProps, 'data'> & { canvas: Canvas; measure: Measure; sample: number; form: string } = $props();
	const from = $derived(canvas.from);
	const kit = $derived(Math.max(0, data.samples.findIndex((s) => s.contents?.length)));
	const drawn = $derived(data.looks.map((l) => {
		const s = data.samples[l === 'case' && !data.samples[sample].contents ? kit : sample];
		return { l, qr: s.qr, ops: layout(buildLook(data.stock, startOf(l)).template, { ...s, url: s.code }, measure) };
	}));
	const change = (part: Partial<LookChoice>) => { if (from) canvas.choose({ ...$state.snapshot(from), ...part }); };
	/** What is switched on and has no room on a label this small. */
	const left = $derived(from && !from.hand ? buildLook(data.stock, from).left.filter((p) => p !== 'contents' || from.look === 'case') : []);
</script>

<Fold title="Looks" id="label-editor-looks" remember open>
	{#if !from}<p class="hint">This one was drawn from nothing. A look takes its place; Undo brings it back.</p>{/if}
	<fieldset class="looks">
		<legend class="visually-hidden">Look</legend>
		{#each drawn as d (d.l)}
			<label class="look" class:wide={d.l === 'case'} class:on={from?.look === d.l}>
				<input type="radio" name="look" value={d.l} {form} checked={from?.look === d.l} onchange={() => canvas.choose(startOf(d.l))} />
				<LabelPicture ops={d.ops} qr={d.qr} w={data.stock.w} h={data.stock.h} look={data.look} title="" most={d.l === 'case' ? [280, 140] : [132, 84]} />
				<span class="name">{LOOKS[d.l].name}</span>
			</label>
		{/each}
	</fieldset>
	{#if from}
		<p class="hint">{LOOKS[from.look as LookId].about}</p>
		<fieldset class="bare minor">
			<legend>What it shows</legend>
			{#each switchesOf(from.look) as k (k)}
				{#if k !== 'logo' || data.hasLogo}<label class="choice" for="on-{k}"><input type="checkbox" id="on-{k}" name="on_{k}" {form} checked={from.on[k]} onchange={(e) => change({ on: { ...$state.snapshot(from.on), [k]: e.currentTarget.checked } })} /><span>{SWITCHES[k]}</span></label>{/if}
			{/each}
		</fieldset>
		{#if left.length}<p class="hint">No room on a label this small for {left.map((p) => PART_WORD[p]).join(', ')}.</p>{/if}
		<div class="pair">
			{#if from.look !== 'case' && from.look !== 'stripes'}
				<div class="field"><label for="look-words">Words</label>
					<select id="look-words" name="words" {form} value={from.words} onchange={(e) => change({ words: e.currentTarget.value as Place })}>{#each Object.entries(PLACES) as [k, v] (k)}<option value={k} selected={from.words === k}>{v}</option>{/each}</select></div>
			{/if}
			<div class="field"><label for="look-size">Size of the code to scan</label>
				<select id="look-size" name="size" {form} value={from.size} onchange={(e) => change({ size: e.currentTarget.value as CodeSize })}>{#each Object.entries(CODE_SIZES) as [k, v] (k)}<option value={k} selected={from.size === k}>{v}</option>{/each}</select></div>
		</div>
		{#if from.hand}<p class="hint">You moved things by hand. A switch changes only its own part; another look, place or size lays the whole label out again.</p>{/if}
	{/if}
	<button class="btn quiet show" {form} formaction="?{new URLSearchParams([['format', data.stock.id], ...(data.open.id ? [['design', String(data.open.id)]] : []), ...(data.chosen?.keep ?? [])])}&/show">Show it</button>
</Fold>

<style>
	.looks { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.5rem), 1fr)); gap: var(--space-2); margin: 0 0 var(--space-2); padding: 0; border: 0; min-width: 0; }
	.look { position: relative; display: flex; flex-direction: column; justify-content: space-between; align-items: center; gap: var(--space-2); margin: 0; padding: var(--space-2); border: 1px solid var(--line-strong); border-radius: var(--radius); cursor: pointer; }
	/* A list of what is in the case needs the whole row to be read. */
	.wide { grid-column: 1 / -1; }
	.look input { position: absolute; opacity: 0; }
	.look:hover { border-color: var(--accent); }
	.look:has(input:checked) { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
	.look:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
	.name { font-size: var(--text-sm); }
	.look:has(input:checked) .name { font-weight: var(--weight-semibold); }
	.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); align-items: end; gap: var(--space-3); margin-top: var(--space-3); }
	.show { margin-top: var(--space-3); }
	@media (scripting: enabled) { .show { display: none; } }
</style>
