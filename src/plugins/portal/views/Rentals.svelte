<script lang="ts">
	// The first page of the account: what stands in the way of booking, rentals out, ahead and past, and strikes.
	import FormName from '$lib/components/FormName.svelte';
	import Answer from './Answer.svelte';
	import Rental from './Rental.svelte';
	import Strike from './Strike.svelte';
	import Steps from './Steps.svelte';
	import type { PortalAnswer, PortalHome } from '../index.ts';
	let { d, form }: { d: PortalHome; form: PortalAnswer } = $props();
</script>

<Steps list={d.steps} />
{#if d.shop}
	<form method="POST" action="?/act" class="shop-link">
		<FormName action="shop" of="shop" />
		<button class="btn primary">Book gear</button>
	</form>
{/if}
<Answer {form} of="shop" />
{#each [{ key: 'out', title: 'Out now', list: d.out, empty: 'Nothing is out with you right now.' }, { key: 'upcoming', title: 'Coming up', list: d.upcoming, empty: 'No rentals booked ahead.' }, { key: 'past', title: 'Past rentals', list: d.past, empty: 'No past rentals yet.' }] as g (g.key)}
	<section aria-labelledby="{g.key}-h">
		<h2 id="{g.key}-h">{g.title} <span class="count">({g.list.length})</span></h2>
		{#if g.list.length}<ul class="list">{#each g.list as r (r.id)}<Rental {r} {form} />{/each}</ul>{:else}<p class="muted">{g.empty}</p>{/if}
	</section>
{/each}
{#if d.strikes?.strikes.length}
	<section aria-labelledby="strikes-h">
		<h2 id="strikes-h">Strikes <span class="count">({d.strikes.strikes.length})</span></h2>
		<p class="muted">You have {d.strikes.points} {d.strikes.points === 1 ? 'point' : 'points'}.{#if d.strikes.limit}{' '}At {d.strikes.limit}, booking stops for a while.{/if}</p>
		<ul class="list">{#each d.strikes.strikes as x (x.id)}<Strike {x} {form} />{/each}</ul>
	</section>
{/if}
