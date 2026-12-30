<script lang="ts">
	// One rental: its dates, its gear, and what can be done about it.
	import FormName from '$lib/components/FormName.svelte';
	import Answer from './Answer.svelte';
	import Problem from './Problem.svelte';
	import MoreTime from './MoreTime.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import type { PortalAnswer, PortalRental } from '../index.ts';
	let { r, form }: { r: PortalRental; form: PortalAnswer } = $props();
</script>

<li class="card rental">
	<div class="row-head">
		<h3>Rental {r.id}</h3>
		<StatusBadge tone={r.tone}>{r.status}</StatusBadge>
	</div>
	<p class="dates"><span>Pick up: {r.pickup}</span> <span>Back by: {r.ret}</span></p>
	{#if r.bookedBy}<p class="muted">Booked by {r.bookedBy}, at your company.</p>{/if}
	{#if r.gear.length}
		<ul class="gear" aria-label="Gear in rental {r.id}">{#each r.gear.length > 9 ? r.gear.slice(0, 8) : r.gear as g, i (i)}<li>{g.qty} × {g.name}</li>{/each}</ul>
		{#if r.gear.length > 9}<details class="rest"><summary>And {r.gear.length - 8} more</summary><ul class="gear">{#each r.gear.slice(8) as g, i (i)}<li>{g.qty} × {g.name}</li>{/each}</ul></details>{/if}
	{/if}
	<div class="actions">
		{#if r.record}<a class="btn quiet" href={r.record} download>Download the signed agreement (PDF)<span class="visually-hidden">, rental {r.id}</span></a>{/if}
		{#if r.again}
			<form method="POST" action="?/act">
				<FormName action="again" of={`again-${r.id}`} extra={{ booking: r.id }} />
				<button class="btn quiet">Book again<span class="visually-hidden">: the gear of rental {r.id}</span></button>
			</form>
		{/if}
	</div>
	{#if r.problem}<Problem {r} told={r.problem} {form} />{/if}
	{#if r.more}<MoreTime {r} m={r.more} {form} />{/if}
	<Answer {form} of={`again-${r.id}`} />
</li>
