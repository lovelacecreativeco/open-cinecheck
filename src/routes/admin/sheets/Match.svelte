<script lang="ts">
	// Saying what a column means that this sheet doesn’t know, kept for the next file from the same place.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { anA, n } from './words';
	import type { PageProps } from './$types';
	import type { Plan } from './words';
	let { data, plan, doable }: Pick<PageProps, 'data'> & { plan: Plan; doable: boolean } = $props();
	const spec = $derived(data.spec);
	const guessed = $derived(plan?.columns.guessed ?? []);
</script>

{#if data.isAdmin && plan.check && (plan.columns.ignored.length || guessed.length)}
	{@const readKeys = new Set(plan.columns.read.map((r) => r.split(' as ').pop()))}
	{@const free = [...spec.columns, ...data.onModel].filter((c) => !readKeys.has(c.key))}
	<Fold title={plan.columns.ignored.length ? 'Match what this sheet doesn’t know' : 'Change how a column is read'} note={n(plan.columns.ignored.length || guessed.length, 'column')} level={3} tone="quiet" open={!doable}>
		{#if !plan.columns.read.length}<Notice tone="warn" title="Is the first line headings?"><p>It is read as the names of the columns. If it is {spec.one === 'item' ? 'gear' : anA(spec.one) + ' ' + spec.one}, put a line of headings above it and check again, or that line is left out.</p></Notice>{/if}
		<p class="hint">Say where each goes. It’s kept for this sheet, so the next file from the same place reads the same way.</p>
		<form method="POST" action={`?sheet=${data.sheet}&/match`} use:enhance={busy} class="match">
			<input type="hidden" name="sheet" value={data.sheet} />
			<input type="hidden" name="check" value={plan.check} />
			{#each plan.columns.ignored as h, i (i)}
				<input type="hidden" name="said_{i}" value={h} />
				<label class="pair" for="to-{i}"><span>Column <b>{h}</b></span>
					<select id="to-{i}" name="to_{i}">
						<option value="ask">Leave it out this time</option>
						<option value="skip">Always leave it out</option>
						{#if spec.columns.some((c) => c.key === 'notes')}<option value="notes">Add it to notes</option>{/if}
						{#if data.makesFields}<option value="field">A new custom field, “{h}”</option>{/if}
						{#each free as c (c.key)}<option value="col:{c.key}">Read it as {c.label}</option>{/each}
					</select>
				</label>
			{/each}
			{#each guessed as g, j (j)}
				{@const i = plan.columns.ignored.length + j}
				<input type="hidden" name="said_{i}" value={g.said} />
				<label class="pair" for="to-{i}"><span>Column <b>{g.said}</b></span>
					<select id="to-{i}" name="to_{i}">
						<option value="ask">{g.key === 'skip' ? 'Left out' : g.key === 'notes' ? 'Added to notes' : `Read as ${[...spec.columns, ...data.onModel].find((c) => c.key === g.key)?.label ?? g.key}`}, as now</option>
						{#if g.kept}<option value="forget">Forget what was said about it</option>{/if}
						{#if g.key !== 'skip'}<option value="skip">Always leave it out</option>{/if}
						{#if g.key !== 'notes' && spec.columns.some((c) => c.key === 'notes')}<option value="notes">Add it to notes</option>{/if}
						{#each free as c (c.key)}<option value="col:{c.key}">Read it as {c.label}</option>{/each}
					</select>
				</label>
			{/each}
			<button class="btn quiet" data-busy="Checking again…">Use these and check again</button>
		</form>
	</Fold>
{/if}

<style>
	.match { display: grid; gap: var(--space-3); justify-items: start; }
	.pair { display: grid; gap: var(--space-1); max-width: 100%; }
	.pair select { max-width: 100%; }
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
</style>
