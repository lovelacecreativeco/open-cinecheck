<script lang="ts">
	// What each row of the file would do.
	import Fold from '$lib/components/ui/Fold.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { label, n } from './words';
	import type { PageProps } from './$types';
	import type { Plan } from './words';
	let { data, plan, up }: Pick<PageProps, 'data'> & { plan: Plan; up: number } = $props();
	const spec = $derived(data.spec);
	const ACTION = { add: { tone: 'ok', word: 'Adds' }, change: { tone: 'info', word: 'Changes' }, same: { tone: 'plain', word: 'No change' } } as const;
</script>

{#if plan.rows.length}
	<Fold title="What each row does" note={n(plan.doing, 'row')} level={3} tone="quiet">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" tabindex="0" role="region" aria-label="What each row does">
			<table class="stack">
				<thead><tr><th class="num">{plan.list ? 'Line' : 'Row'}</th><th>What happens</th><th>{label(spec.one)}</th><th>Changes</th></tr></thead>
				<tbody>
					{#each plan.rows.filter((r) => r.action !== 'same') as r (r.line)}
						<tr>
							<td class="num" data-label={plan.list ? 'Line' : 'Row'}>{r.line - up}</td>
							<td data-label="What happens"><StatusBadge tone={ACTION[r.action].tone}>{ACTION[r.action].word}</StatusBadge></td>
							<td class="lead" data-label={spec.one}>{r.what}</td>
							<td data-label="Changes">{r.changes?.length ? r.changes.join('; ') : '—'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#if plan.doing > plan.rows.length}<p class="hint">The first {plan.rows.length} of {n(plan.doing, 'row')} are listed.</p>{/if}
	</Fold>
{/if}

<style>
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
</style>
