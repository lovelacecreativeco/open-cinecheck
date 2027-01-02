<script lang="ts">
	// All gear, or all packages: the dates, a search with its filters beside it, and a card for each.
	import Photo from './Photo.svelte';
	import Dates from './Dates.svelte';
	import AddToCart from './AddToCart.svelte';
	import Filters from './Filters.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import type { ShopAnswer, ShopData } from '../pages.ts';
	let { d, form }: { d: Extract<ShopData, { view: 'list' }>; form: ShopAnswer } = $props();
	const DATE_LABELS = { from: 'Pick-up date', to: 'Return date' };
</script>

{#snippet card(item: (typeof d.items)[number], id: string | undefined)}
	<li class="product" {id}>
		{#if item.photo}<Photo photo={item.photo} many={item.photos} />{:else if d.items.some((x) => x.photo)}<div class="photo none" aria-hidden="true"><Icon name={item.inside ? 'box' : 'camera'} /></div>{/if}
		<h3 id="item-{item.key}"><a href={item.href}>{item.name}</a></h3>
		{#if item.category}<p class="muted small">{item.category}</p>{/if}
		{#if item.dayText}<p class="price">{item.dayText}</p>{:else if d.priced}<p class="muted">Ask us for the price</p>{/if}
		{#if item.blurb}<p class="blurb">{item.blurb}</p>{/if}
		{#if item.inside}<details class="inside"><summary>What’s in it<span class="visually-hidden">: {item.name}</span></summary><ul>{#each item.inside as x, k (k)}<li>{x}</li>{/each}</ul></details>{/if}
		{#if item.free !== null}
			<p class="free" class:none={item.free === 0}><span aria-hidden="true">{item.free === 0 ? '✕' : '✓'}</span> {item.freeText}{#if item.inCart && d.added !== item.key}{' '}(you have {item.inCart} in your cart){/if}</p>
			{#if d.added === item.key}<Notice tone="ok" focus>Added. You have {item.inCart} in your cart. <a href={d.shop.cart}>See your cart</a></Notice>{/if}
			{#if item.free > 0 && (item.dayText || !d.priced)}<AddToCart {d} {item} max={d.counts ? item.free : undefined} {form} />{/if}
		{/if}
	</li>
{/snippet}

<h1>{d.what === 'packages' ? 'Packages' : 'Gear'}</h1>
{#if d.what === 'packages'}<p class="muted">Everything in a package rents together at one price. Add anything else you need beside it.</p>{/if}
<ErrorSummary errors={d.dateErrors} labels={DATE_LABELS} brief={['from', 'to']} />
{#if d.chosen}<div class="chosen"><Notice tone="info" focus={!(form && !form.ok && form._form?.startsWith('add-')) && !d.added}>Showing what’s free from {d.chosen.from} to {d.chosen.to}.</Notice><Dates {d} action={d.here} id="home-dates" folded /></div>{:else}<Dates {d} action={d.here} id="home-dates" />{/if}
{#if !d.chosen && d.items.length && !d.dateErrors}<p class="muted">Choose your dates to see {d.counts ? 'how many are' : 'what is'} free and add {d.counts ? 'them' : 'it'} to your cart.</p>{/if}
{#snippet results()}
	{#if d.items.length}
		<h2 class="visually-hidden">{d.what === 'packages' ? 'Packages' : 'Gear'}</h2>
		<ul class="grid" aria-label={d.what === 'packages' ? 'Packages' : 'Gear'}>{#each d.items as item, i (item.key)}{@render card(item, moreId(i, d.more))}{/each}</ul>
		<ShowMore more={d.more} many={d.what === 'packages' ? 'packages' : 'gear'} />
	{:else if !d.chips.length}
		<p>Nothing is listed yet. Check back soon.</p>
	{/if}
{/snippet}
{#if !d.priced && d.items.length}<p class="muted">Prices aren’t online yet. Call us for a quote.</p>{/if}
{#if d.total > 6 || d.chips.length}<Filters {d} {results} />{:else}{@render results()}{/if}
{#if d.other}<p>{d.other.text} <a href={d.other.href}>{d.other.label}</a></p>{/if}
