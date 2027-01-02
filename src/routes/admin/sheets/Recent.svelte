<script lang="ts">
	// Earlier imports, each of which can be taken back for a day.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Card from '$lib/components/ui/Card.svelte';
	import { whenText } from '$lib/format';
	import { n } from './words';
	import type { PageProps } from './$types';
	let { data }: Pick<PageProps, 'data'> = $props();
	const titleOf = (k: string) => data.sheets.find((s) => s.key === k)?.title ?? k;
</script>

{#if data.recent.length}
	<Card title="Recent imports" headingId="recent-h">
		<ul class="plain recent">
			{#each data.recent as r (r.id)}
				<li>
					<span><b>{titleOf(r.sheet)}</b> • {whenText(r.created_at)} • {r.pieces ? [r.added > r.pieces ? n(r.added - r.pieces, 'item') : '', n(r.pieces, 'counted piece')].filter(Boolean).join(' and ') : r.added.toLocaleString('en-US')} added, {r.changed.toLocaleString('en-US')} changed{#if r.undone_at}{' '}• undone{/if}</span>
					{#if !r.undone_at && data.isAdmin}
						<form method="POST" action={`?sheet=${data.sheet}&/undo`} use:enhance={busy} class="undo-row">
							<input type="hidden" name="import" value={r.id} />
							<input type="hidden" name="sheet" value={data.sheet} />
							<label class="choice" for="sure-r{r.id}"><input type="checkbox" id="sure-r{r.id}" name="sure" value="yes" required /> Yes, undo it</label>
							<button class="btn quiet" aria-label="Undo the {titleOf(r.sheet)} import of {whenText(r.created_at)}">Undo</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	</Card>
{/if}

<style>
	.recent { list-style: none; margin: 0; padding: 0; }
	.recent li { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.recent li:last-child { border-bottom: 0; }
	.undo-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin: 0; }
	.undo-row :global(.choice) { margin: 0; }
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
</style>
