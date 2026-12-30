<script lang="ts">
	// The two dates. Choosing them reloads this page with them in the address (no personal data): what is free shows for them.
	// `folded`: once chosen they are said in a line and the boxes fold away, so the gear is what a phone shows first.
	import { described } from '$lib/text';
	import type { ShopData } from '../pages.ts';
	let { d, action, id, folded = false }: { d: Extract<ShopData, { view: 'list' | 'product' }>; action: string; id: string; folded?: boolean } = $props();
	// A return before the pick-up can't be picked: the box starts at the pick-up date as soon as one is chosen.
	let from = $state('');
</script>

{#snippet boxes()}
	<form method="GET" action={action} class="dates" aria-labelledby="{id}-h">
		{#if d.view === 'list'}{#if d.q}<input type="hidden" name="q" value={d.q} />{/if}{#if d.kind}<input type="hidden" name="kind" value={d.kind} />{/if}{/if}
		<h2 id="{id}-h">When do you need it?</h2>
		<p class="hint" id="{id}-times">Pick up from {d.times.pickup} on the first day and bring it back by {d.times.ret} on the last. Up to {d.maxDays} days.</p>
		<div class="date-row">
			<div class="field">
				<label for="from">Pick-up date</label>
				<input id="from" name="from" type="date" required min={d.today} defaultValue={d.dates.from} onchange={(e) => (from = e.currentTarget.value)} aria-invalid={d.dateErrors?.from ? 'true' : undefined} aria-describedby={described(`${id}-times`, d.dateErrors?.from && 'from-error')} />
				{#if d.dateErrors?.from}<p class="error-text" id="from-error">{d.dateErrors.from}</p>{/if}
			</div>
			<div class="field">
				<label for="to">Return date</label>
				<input id="to" name="to" type="date" required min={from || d.dates.from || d.today} defaultValue={d.dates.to} aria-invalid={d.dateErrors?.to ? 'true' : undefined} aria-describedby={described(`${id}-times`, d.dateErrors?.to && 'to-error')} />
				{#if d.dateErrors?.to}<p class="error-text" id="to-error">{d.dateErrors.to}</p>{/if}
			</div>
			<button class="btn {d.chosen ? 'quiet' : 'primary'}">Show what’s free</button>
		</div>
	</form>
{/snippet}

{#if folded}<details class="again"><summary>Change dates</summary>{@render boxes()}</details>{:else}{@render boxes()}{/if}
