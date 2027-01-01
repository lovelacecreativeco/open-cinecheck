<script lang="ts">
	// What this sheet is for and what each column means.
	import Card from '$lib/components/ui/Card.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { n } from './words';
	import type { PageProps } from './$types';
	let { data }: Pick<PageProps, 'data'> = $props();
	const spec = $derived(data.spec);
</script>

<Card title="{spec.title}: the columns" headingId="sheet-h">
	<p>{spec.about}</p>
	<p><b>How rows match:</b> {spec.match}</p>
	{#if spec.never}<p><b>Never:</b> {spec.never}</p>{/if}
	<Fold title="Every column" headingId="cols-h" note={n(spec.columns.length, 'column')} level={3} tone="quiet">
		<ul class="cols">
			{#each spec.columns as c (c.key)}
				<li>
					<p class="col-name"><code>{c.key}</code>{#if c.required}{' '}<StatusBadge tone="info">Needed to add</StatusBadge>{/if}</p>
					<p>{c.about}</p>
					<p class="hint">{c.format}.{#if c.aliases?.length}{' '}Also read from: {c.aliases.join(', ')}.{/if}</p>
				</li>
			{/each}
		</ul>
		<p class="hint">An empty cell leaves a value as it is.{#if spec.columns.some((c) => c.clearable)}{' '}A dash (-) empties one, in these columns: {spec.columns.filter((c) => c.clearable).map((c) => c.key).join(', ')}.{/if} A sheet never deletes anything. An export brings back no changes, so you can export, edit and bring it back.</p>
	</Fold>
</Card>

<style>
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	.cols { list-style: none; margin: 0; padding: 0; }
	.cols li { padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.cols li p { margin: 0 0 var(--space-1); }
	.col-name { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
	.col-name code { white-space: nowrap; font-weight: var(--weight-strong); }
</style>
