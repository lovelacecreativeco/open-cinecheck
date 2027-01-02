<script lang="ts">
	// One thing for rent: its pictures and words, what is in it, and what is free on the dates.
	import Photo from './Photo.svelte';
	import Dates from './Dates.svelte';
	import AddToCart from './AddToCart.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import type { ShopAnswer, ShopData } from '../pages.ts';
	let { d, form }: { d: Extract<ShopData, { view: 'product' }>; form: ShopAnswer } = $props();
	const DATE_LABELS = { from: 'Pick-up date', to: 'Return date' };
	const p = $derived(d.product);
</script>

<p class="crumbs"><a href={d.back.href}>{d.back.label}</a></p>
<div class="product-page">
	<Photo photo={p.photo} eager many={p.photos} />
	<div>
		<h1>{p.name}</h1>
		{#if p.category}<p class="muted">{p.category}</p>{/if}
		{#if p.dayText}<p class="price big">{p.dayText}</p>{:else if p.priced}<p class="muted">Ask us for the price</p>{/if}
		{#each p.description as para, i (i)}<p>{para}</p>{/each}
		{#if p.inside}<h2 id="inside-h">What’s in it</h2><ul class="parts" aria-labelledby="inside-h">{#each p.inside as x, k (k)}<li>{x}</li>{/each}</ul><p class="hint">It rents as one. Add anything else you need beside it.</p>{/if}
		<ErrorSummary errors={d.dateErrors} labels={DATE_LABELS} brief={['from', 'to']} />
		{#if !d.chosen}<Dates {d} action={p.href} id="product-dates" />{/if}
{#if d.free !== null && d.chosen}
	<section class="card" aria-labelledby="free-h">
		<h2 id="free-h">From {d.chosen.from} to {d.chosen.to}</h2>
		<p class="free" class:none={d.free === 0}><span aria-hidden="true">{d.free === 0 ? '✕' : '✓'}</span> {d.freeText}{#if d.inCart}{' '}(you have {d.inCart} in your cart){/if}</p>
		{#if d.free > 0 && p.priced && !p.dayText}<p>We set its price with you. Ask us and we’ll book it.</p>{:else if d.free > 0}<AddToCart {d} item={p} max={d.counts ? d.free : undefined} {form} />{:else}<p>Try other dates, or call us.</p>{#if d.waitHref}<p><a class="btn quiet" href={d.waitHref}>Tell me when it is free</a></p>{/if}{/if}
		<Dates {d} action={p.href} id="product-dates" folded />
	</section>
{/if}
	</div>
</div>
