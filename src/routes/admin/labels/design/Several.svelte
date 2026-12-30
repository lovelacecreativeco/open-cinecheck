<script lang="ts">
	// Lining up what is picked: one thing with the label, several with each other.
	import Fold from '$lib/components/ui/Fold.svelte';
	import type { Canvas, Edge } from './canvas.svelte';
	let { canvas }: { canvas: Canvas } = $props();
	const n = $derived(canvas.picked.length);
	const EDGES: Array<[Edge, string]> = [['left', 'Left'], ['center', 'Middle, across'], ['right', 'Right'], ['top', 'Top'], ['middle', 'Middle, down'], ['bottom', 'Bottom']];
</script>

<Fold title={n > 1 ? `${n} things picked` : 'Line it up'} id="label-editor-several" remember open={n > 1} force={n > 1}>
	<p class="hint">{n > 1 ? 'With each other:' : 'With the label:'}</p>
	<p class="row">{#each EDGES as [e, words] (e)}<button type="button" class="btn quiet small" onclick={() => canvas.align(e)}>{words}</button>{/each}</p>
	{#if n > 2}<p class="row"><button type="button" class="btn quiet small" onclick={() => canvas.spread('x')}>Spread across</button><button type="button" class="btn quiet small" onclick={() => canvas.spread('y')}>Spread down</button></p>{/if}
	{#if n > 1}<p class="row"><button type="button" class="btn quiet small" onclick={() => canvas.same('w')}>Same width as the last one</button><button type="button" class="btn quiet small" onclick={() => canvas.same('h')}>Same height</button></p>{/if}
</Fold>

<style>
	.row { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: var(--space-2) 0 0; }
	.hint { margin: 0; }
</style>
