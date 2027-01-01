<script lang="ts">
	import type { Snippet } from 'svelte';
	import { lower } from '$lib/terms';
	import Icon from '$lib/components/Icon.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import { can } from '$lib/permissions';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import List from '$lib/components/List.svelte';
	import ListTools from '$lib/components/ListTools.svelte';
	import { listOf } from '$lib/narrow';
	import { page } from '$app/state';
	let { data, form } = $props();
	/** Only an administrator can bring a spreadsheet in: nobody else is sent to a page that says no. */
	const mayImport = $derived(can(data.staff, 'settings'));
	const list = $derived(data.list);
	const narrowed = $derived(list.narrow.some((c) => c.value));
	// Status chips with their counts, the way every list starts (DESIGN.md, Lists). Overdue shows while something is late.
	const all = [
		{ k: '', label: 'All' }, { k: 'in_service', label: 'In service' }, { k: 'out', label: 'Out now' }, { k: 'overdue', label: 'Overdue' },
		{ k: 'maintenance', label: 'In maintenance' }, { k: 'retired', label: 'Retired' }, { k: 'lost', label: 'Lost' }
	] as const;
	const views = $derived(all.filter((v) => v.k !== 'overdue' || list.counts.overdue || list.show === 'overdue'));
</script>

<svelte:head><title>Items • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear}>
	{#snippet actions()}<a class="btn quiet" href="/admin/labels"><Icon name="print" />Print labels</a>{/snippet}
</PageHeader>

<div class="flat">
	<GearTabs here="items" bar />
	{#snippet around(tools: Snippet)}{#if data.mayEdit}<BulkBar fields={data.bulk} many="items" labels matching={{ query: String(listOf(page.url)), total: data.more.total, shown: list.rows.length }} {form} bar={tools} />{:else}<div class="list-bar"><div class="list-tools">{@render tools()}</div></div>{/if}{/snippet}
	<ListTools name="items" {list} {views} view="status" find="Code, serial, model or kit" hint="Find an item" {around} />
	{#if list.missing}<p class="hint list-note">Only the items with no <b>{lower(list.missing)}</b>. <a href="/admin/items">Show every item</a></p>{/if}

	{#if list.rows.length}
		<List on={list.on} rows={list.rows} sort={list.sort} more={data.more} count="{list.total.toLocaleString('en-US')} {list.total === 1 ? 'item' : 'items'}" many="items" ticks={data.mayEdit ? { form: 'bulk', what: 'every item on this page' } : undefined} />
	{:else if !list.q && !list.show && !narrowed && !list.missing}
		<!-- A new program with nothing in it yet: say how to get gear in, not "no match". -->
		<EmptyState plain title="No items yet">
			Every physical item shows here, each with its own label code. {mayImport ? 'Import a spreadsheet, or add' : 'Add'} a model and its items.
			{#snippet action()}<div class="actions">{#if mayImport}<a class="btn" href="/admin/sheets?sheet=items"><Icon name="import" />Import {lower(data.terms.gear)}</a>{/if}<a class="btn" class:quiet={mayImport} href="/admin/models">Add a model</a></div>{/snippet}
		</EmptyState>
	{:else}
		<EmptyState plain title="No match">
			{list.q ? 'No item matches. Try part of a code, a serial or a model name.' : 'No item is like that right now.'}
			{#snippet action()}<a class="btn quiet" href="/admin/items">Show every item</a>{/snippet}
		</EmptyState>
	{/if}
</div>
