<script lang="ts">
	import type { Snippet } from 'svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import List from '$lib/components/List.svelte';
	import ListTools from '$lib/components/ListTools.svelte';
	let { data, form } = $props();
	const list = $derived(data.list);
	const narrowed = $derived(list.narrow.some((c) => c.value));
</script>

<svelte:head><title>Kit models • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear} subtitle="A kit model is a kind of kit (Camera kit); each kit of it has its own label." />

<div class="flat">
	<GearTabs here="kit_models" bar />
	{#snippet around(tools: Snippet)}{#if data.bulk.length}<BulkBar fields={data.bulk} many="kit models" {form} bar={tools} />{:else}<div class="list-bar"><div class="list-tools">{@render tools()}</div></div>{/if}{/snippet}
	<ListTools name="kitmodels" {list} views={[]} find="Find a kit model" hint="Find a kit model" {around} />
	{#if list.rows.length}
		<List on={list.on} rows={list.rows} sort={list.sort} more={data.more} count="{list.total.toLocaleString('en-US')} {list.total === 1 ? 'kit model' : 'kit models'}" many="kit models" ticks={data.bulk.length ? { form: 'bulk', what: 'every kit model shown' } : undefined} />
	{:else}
		{@const some = !!list.q || narrowed}
		<EmptyState plain title={some ? 'No match' : 'No kit models yet'}>
			{list.q ? `No kit model matches “${list.q}”.` : narrowed ? 'No kit model is like that.' : 'A kit model is made with its first kit, on the Kits tab.'}
			{#snippet action()}<a class="btn quiet" href={some ? '/admin/kits/models' : '/admin/kits'}>{some ? 'Show every kit model' : 'Go to Kits'}</a>{/snippet}
		</EmptyState>
	{/if}
</div>
