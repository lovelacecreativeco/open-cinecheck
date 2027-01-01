<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import List from '$lib/components/List.svelte';
	import ListTools from '$lib/components/ListTools.svelte';
	import { lower } from '$lib/terms';
	let { data } = $props();
	const t = $derived(data.terms), list = $derived(data.list);
	const all = [{ k: 'all', label: 'Everything out' }, { k: 'overdue', label: 'Overdue' }, { k: 'today', label: 'Due today' }, { k: 'dropped', label: 'Dropped off' }, { k: 'open', label: 'No end date' }] as const;
	/** Most programs have none of the last two: each view is there while something is in it. */
	const views = $derived(all.filter((v) => (v.k !== 'dropped' && v.k !== 'open') || list.counts[v.k] || list.show === v.k));
	/** What it is grouped by is each group's heading, so it isn't a column too. */
	const by = $derived(list.narrow.find((c) => c.name === 'by')?.value);
	const narrowed = $derived(list.show !== 'all' || list.narrow.some((c) => c.value && c.name !== 'by'));
	const words = $derived(`${list.things.toLocaleString('en-US')} ${list.things === 1 ? 'item' : 'items'} out with ${list.people.toLocaleString('en-US')} ${lower(list.people === 1 ? t.borrower : t.borrowers)}${list.late ? `, ${list.late.toLocaleString('en-US')} overdue` : ''}`);
	/** Nothing at all is out: no search and no view would find a thing. */
	const nothing = $derived(!list.q && !narrowed && !list.total);
</script>

<svelte:head><title>Who has what • {data.program.name}</title></svelte:head>

<PageHeader title="Who has what">
	{#snippet actions()}{#if !nothing}<a class="btn" href="/admin/scan"><Icon name="scan" />Scan</a>{/if}{/snippet}
</PageHeader>

{#if nothing}
	<EmptyState title="Everything is on the shelf">
		When anything goes out, it shows here with who has it and when it is due.
		{#snippet action()}<a class="btn quiet" href="/admin/bookings">See {lower(t.bookings)}</a>{/snippet}
	</EmptyState>
{:else}
	<div class="flat">
		<ListTools name="out" {list} {views} find="Who has this one?" hint="Code, item or name" />
		{#if list.rows.length}
			<List on={list.on.filter((c) => c.key !== by)} rows={list.rows} sort={list.sort} more={data.more} count={words} many="items" csv="/admin/who.csv" />
		{:else}
			<EmptyState plain title={list.q || list.narrow.some((c) => c.value) ? 'No match' : 'Nothing here'}>
				{#if list.q}Nothing that is out matches “{list.q}”. It may be on the shelf.{:else if list.show === 'overdue'}Nobody is late.{:else if list.show === 'today'}Nothing is due back later today.{:else}Nothing that is out is like that.{/if}
				{#snippet action()}<div class="actions">{#if list.q}<a class="btn" href="/admin/items?q={encodeURIComponent(list.q)}">Look in {lower(t.gear)}</a>{/if}<a class="btn quiet" href="/admin/who">Show everything out</a></div>{/snippet}
			</EmptyState>
		{/if}
	</div>
{/if}
