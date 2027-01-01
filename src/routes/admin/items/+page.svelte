<script lang="ts">
	import { lower } from '$lib/terms';
	import { dueShort, isLate, shownStatus } from '$lib/item-where';
	import Icon from '$lib/components/Icon.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import { can } from '$lib/permissions';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import ListNarrow from '$lib/components/ListNarrow.svelte';
	import NarrowedBy from '$lib/components/NarrowedBy.svelte';
	import CategoryTag from '$lib/components/ui/CategoryTag.svelte';
	import SortHead from '$lib/components/SortHead.svelte';
	import { listOf, sortedAs } from '$lib/narrow';
	import { page } from '$app/state';
	import TickAll from '$lib/components/TickAll.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import Thumb from '$lib/components/ui/Thumb.svelte';
	let { data, form } = $props();
	/** Only an administrator can bring a spreadsheet in: nobody else is sent to a page that says no. */
	const mayImport = $derived(can(data.staff, 'settings'));
	const now = $derived(new Date(data.now));
	/** This list with some of its address changed: what isn't named stays (the search, the status, the location). */
	const at = (to: { status: string }) => {
		const p = listOf(page.url);
		if (to.status) p.set('status', to.status);
		else p.delete('status');
		return `?${p}`;
	};
	const sorts = [{ value: 'code', label: 'By code' }, { value: 'newest', label: 'Newest first' }, { value: 'due', label: 'Due back first' }, { value: 'where', label: 'By where it is' }];
	const narrowed = $derived(data.narrow.some((c) => c.value));
	// Status chips with their counts, the way every list starts (DESIGN.md, Lists). Overdue shows while something is late.
	const views = [
		{ k: '', label: 'All' }, { k: 'in_service', label: 'In service' }, { k: 'out', label: 'Out now' }, { k: 'overdue', label: 'Overdue' },
		{ k: 'maintenance', label: 'In maintenance' }, { k: 'retired', label: 'Retired' }, { k: 'lost', label: 'Lost' }
	] as const;
	const chips = $derived(
		views.filter((v) => v.k !== 'overdue' || data.counts.overdue || data.status === 'overdue').map((v) =>
			({ href: at({ status: v.k }), label: v.label, count: data.counts[v.k], current: data.status === v.k }))
	);
</script>

<svelte:head><title>Items • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear}>
	{#snippet actions()}<a class="btn quiet" href="/admin/labels"><Icon name="print" />Print labels</a>{/snippet}
</PageHeader>

{#snippet tools()}
	{#key page.url.search}
		<form method="GET" class="list-find" role="search">
			<label class="visually-hidden" for="q">Code, serial, model or kit</label>
			<input type="search" id="q" name="q" placeholder="Find an item" defaultValue={data.q} />
			<!-- A search keeps the status and the filters. -->
			{#each [...listOf(page.url)].filter(([k]) => k !== 'q') as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
			<button class="btn quiet" aria-label="Find"><Icon name="search" /></button>
		</form>
	{/key}
	<ListNarrow choices={data.narrow} {sorts} sort={data.sort} />
	<Tabs variant="filter" label="Show" tabs={chips} />
{/snippet}

<div class="flat">
	<GearTabs here="items" bar />
	{#if data.mayEdit}<BulkBar fields={data.bulk} many="items" labels matching={{ query: String(listOf(page.url)), total: data.more.total, shown: data.items.length }} {form} bar={tools} />{:else}<div class="list-bar"><div class="list-tools">{@render tools()}</div></div>{/if}
	{#if narrowed}<div class="list-note"><NarrowedBy choices={data.narrow} /></div>{/if}
	{#if data.missing}<p class="hint list-note">Only the items with no <b>{lower(data.missing)}</b>. <a href="/admin/items">Show every item</a></p>{/if}

	{#if data.items.length}
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class={['table-wrap', data.cols.length > 1 && 'scrolls']} role="region" aria-labelledby="count" tabindex={data.cols.length > 1 ? 0 : undefined}>
			<table class={[data.cols.length > 1 && 'many', data.cols.length === 1 && 'one-more']}>
				<colgroup>{#if data.mayEdit}<col class="tick" />{/if}<col class="pic" /><col class="name" /><col class="code-cell" /><col class="state" /><col class="kind wide" /><col class="where" /><col class="serial wide" /><col class="kit wide" />{#each data.cols as c (c.name)}<col class="wide" />{/each}</colgroup>
				<thead><tr>
					{#if data.mayEdit}<th class="tick"><TickAll form="bulk" what="every item on this page" /></th>{/if}
					<th colspan="2">Item</th><th aria-sort={sortedAs(data.sort, 'code')}><SortHead by="code" sort={data.sort}>Code</SortHead></th><th aria-sort={sortedAs(data.sort, 'status')}><SortHead by="status" sort={data.sort}>Status</SortHead></th><th class="kind wide">Category</th><th aria-sort={sortedAs(data.sort, 'where')}><SortHead by="where" sort={data.sort}>Where</SortHead></th><th class="serial wide" aria-sort={sortedAs(data.sort, 'serial')}><SortHead by="serial" sort={data.sort}>Serial</SortHead></th><th class="kit wide" aria-sort={sortedAs(data.sort, 'kit')}><SortHead by="kit" sort={data.sort}>Kit</SortHead></th>
					{#each data.cols as c (c.name)}<th class={['wide', c.money && 'num']}>{c.label}</th>{/each}
				</tr></thead>
				<tbody>
					{#each data.items as i, n (i.id)}
						{@const status = shownStatus(i, now)}
						<tr id={moreId(n, data.more)}>
							{#if data.mayEdit}<td class="tick"><label class="tickbox"><input type="checkbox" form="bulk" name="ids" value={i.id} aria-label="Tick {i.code}" /></label></td>{/if}
							<td class="pic"><Thumb dense picture={data.pictures[i.model_id]} category={i.category} /></td>
							<td class="name"><a href="/admin/items/{i.id}">{i.model}<span class="visually-hidden">, {i.code}</span></a></td>
							<td class="code-cell"><a class="code" href="/admin/items/{i.id}" tabindex="-1">{i.code}</a></td>
							<!-- In service is the ordinary case, so it is a plain word; a pill marks what isn't. -->
							<td class="state"><StatusBadge {status} /></td>
							<td class="kind wide" data-phone="hide">{#if i.category}<CategoryTag name={i.category} />{/if}</td>
							<td class="where" title={i.out_to || i.location || undefined}>{#if i.out_to}<div class="has"><a class="who" href="/admin/bookings/{i.booking_id}">{i.out_to}</a>{#if i.dropped_at}{' '}<span class="muted">not scanned in yet</span>{:else if i.return_at}{' '}<span class={isLate(i, now) ? 'late' : 'muted'}>{dueShort(i.return_at, now)}</span>{/if}</div>{:else}{i.location ?? ''}{/if}</td>
							<td class="serial wide" data-phone="hide" title={i.serial || undefined}>{i.serial}</td>
							<td class="kit wide" data-phone="hide" title={i.kit || undefined}>{i.kit ?? ''}</td>
							{#each data.cols as c (c.name)}<td class={['wide', c.money && 'num']} data-phone="hide">{data.cells[i.id]?.[c.name] ?? ''}</td>{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<div class="list-foot">
			<p id="count" class:visually-hidden={data.more.shown < data.more.total}>{data.more.total.toLocaleString('en-US')} {data.more.total === 1 ? 'item' : 'items'}</p>
			<ShowMore more={data.more} many="items" />
		</div>
	{:else if !data.q && !data.status && !narrowed && !data.missing}
		<!-- A new program with nothing in it yet: say how to get gear in, not "no match". -->
		<EmptyState plain title="No items yet">
			Every physical item shows here, each with its own label code. {mayImport ? 'Import a spreadsheet, or add' : 'Add'} a model and its items.
			{#snippet action()}<div class="actions">{#if mayImport}<a class="btn" href="/admin/sheets?sheet=items"><Icon name="import" />Import {lower(data.terms.gear)}</a>{/if}<a class="btn" class:quiet={mayImport} href="/admin/models">Add a model</a></div>{/snippet}
		</EmptyState>
	{:else}
		<EmptyState plain title="No match">
			{data.q ? 'No item matches. Try part of a code, a serial or a model name.' : 'No item is like that right now.'}
			{#snippet action()}<a class="btn quiet" href="/admin/items">Show every item</a>{/snippet}
		</EmptyState>
	{/if}
</div>
