<script lang="ts">
	// Where to find us, and the opening hours.
	import OpenHours from '$lib/components/OpenHours.svelte';
	import type { ShopData } from '../pages.ts';
	let { d }: { d: Extract<ShopData, { view: 'locations' }> } = $props();
</script>

<h1>Where to find us</h1>
<div class="find-us" class:alone={!d.hours}>
{#if d.places.length}
	<ul class="places">
		{#each d.places as pl (pl.id)}
			<li class="card">
				<h2>{pl.name}</h2>
				<address>{#each pl.lines as l, i (i)}{l}<br />{/each}</address>
				{#if pl.phone}<p>Phone: <a href="tel:{pl.tel}">{pl.phone}</a></p>{/if}
				{#each pl.hours as h, i (i)}<p>{h}</p>{/each}
			</li>
		{/each}
	</ul>
{:else}
	<p>Our address is coming soon.{#if d.shop.contact}{' '}Reach us at {d.shop.contact}.{/if}</p>
{/if}
{#if d.hours}<section class="card" aria-labelledby="hours-h"><h2 id="hours-h">Opening hours</h2><OpenHours hours={d.hours} now /></section>{/if}
</div>
<p class="muted">Rentals are picked up from {d.times.pickup} and brought back by {d.times.ret}.</p>
