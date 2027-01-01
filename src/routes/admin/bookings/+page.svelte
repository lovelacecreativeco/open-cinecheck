<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import List from '$lib/components/List.svelte';
	import ListTools from '$lib/components/ListTools.svelte';
	import { lower } from '$lib/terms';
	let { data } = $props();
	const t = $derived(data.terms), list = $derived(data.list);
	const all = $derived([
		// Reserved and out: what still has to happen.
		{ k: 'live', label: 'Current' },
		{ k: 'reserved', label: 'Reserved' },
		{ k: 'out', label: 'Out' },
		{ k: 'overdue', label: 'Overdue' },
		{ k: 'short', label: `Short of ${lower(data.terms.gear)}` },
		{ k: 'returned', label: 'Returned' },
		{ k: 'cancelled', label: 'Cancelled' },
		{ k: 'all', label: 'All' }
	] as const);
	/** Being short and calling off are rare: each view is there while something is in it. */
	const views = $derived(all.filter((v) => (v.k !== 'short' && v.k !== 'cancelled') || list.counts[v.k] || list.show === v.k));
	const current = $derived(views.find((v) => v.k === list.show)?.label ?? '');
	const narrowed = $derived(list.narrow.some((c) => c.value));
</script>

<svelte:head><title>{t.bookings} • {data.program.name}</title></svelte:head>

<PageHeader title={t.bookings}>
	{#snippet actions()}<a class="btn" href="/admin/bookings/new"><Icon name="plus" />New {lower(t.booking)}</a>{/snippet}
</PageHeader>

<div class="flat">
	<ListTools name="bookings" {list} {views} find="Find a {lower(t.booking)}" hint="Name, #12 or gear" />
	{#if list.rows.length}
		<List on={list.on} rows={list.rows} sort={list.sort} more={data.more} count="{list.total.toLocaleString('en-US')} {lower(list.total === 1 ? t.booking : t.bookings)}" many={lower(t.bookings)} csv={data.file ? '/admin/bookings.csv' : undefined} />
	{:else}
		<EmptyState plain title={list.q || narrowed ? 'No match' : 'Nothing here'}>
			{#if list.q}Nothing {list.show === 'all' ? '' : `under ${current} `}matches “{list.q}”.{:else if narrowed}No {lower(t.booking)} is like that{list.show === 'all' ? '' : ` under ${current}`}.{:else if list.show === 'overdue'}Nobody is late.{:else if list.show === 'short'}There is enough for every {lower(t.booking)}.{:else}No {lower(t.bookings)} in this view.{/if}
			{#snippet action()}{#if list.q || narrowed}<a class="btn quiet" href="/admin/bookings">Show every {lower(t.booking)}</a>{:else}<a class="btn" href="/admin/bookings/new"><Icon name="plus" />New {lower(t.booking)}</a>{/if}{/snippet}
		</EmptyState>
	{/if}
</div>
