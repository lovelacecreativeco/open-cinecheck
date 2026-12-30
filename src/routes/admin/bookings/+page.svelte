<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { whenText } from '$lib/format';
	let pick: HTMLFormElement | undefined = $state();
	import { lower } from '$lib/terms';
	let { data } = $props();
	const t = $derived(data.terms);
	const all = $derived([
		{ k: 'live', label: 'Reserved and out' },
		{ k: 'reserved', label: 'Reserved' },
		{ k: 'out', label: 'Out' },
		{ k: 'overdue', label: 'Overdue' },
		{ k: 'short', label: `Short of ${lower(data.terms.gear)}` },
		{ k: 'returned', label: 'Returned' },
		{ k: 'cancelled', label: 'Cancelled' },
		{ k: 'all', label: 'All' }
	] as const);
	/** Being short is rare: its view is there while something is. */
	const views = $derived(all.filter((v) => v.k !== 'short' || data.counts.short || data.show === 'short'));
	const tabs = $derived(views.map((v) => ({ href: `?show=${v.k}${data.q ? `&q=${encodeURIComponent(data.q)}` : ''}`, label: v.label, count: data.counts[v.k], current: data.show === v.k })));
	const current = $derived(views.find((v) => v.k === data.show)?.label ?? '');
</script>

<svelte:head><title>{t.bookings} • {data.program.name}</title></svelte:head>

<PageHeader title={t.bookings} subtitle="Reserved {lower(t.bookings)} wait for pickup; out ones are with someone.">
	{#snippet actions()}<a class="btn" href="/admin/bookings/new"><Icon name="plus" />New {lower(t.booking)}</a>{/snippet}
</PageHeader>

{#key data.q}
	<form method="GET" class="row list-tools" role="search">
		<div class="field"><label for="q">Find a {lower(t.booking)}</label><input type="search" id="q" name="q" defaultValue={data.q} maxlength="100" aria-describedby="q-hint" /><p class="hint" id="q-hint">A name, a number like #12, or gear on it</p></div>
		<div class="field"><button class="btn quiet"><Icon name="search" />Search</button></div>
	</form>
{/key}
<form method="GET" class="view-pick" bind:this={pick}>
	{#if data.q}<input type="hidden" name="q" value={data.q} />{/if}
	<div class="field">
		<label for="show">Show</label>
		<select id="show" name="show" onchange={() => pick?.requestSubmit()}>
			{#each views as v (v.k)}<option value={v.k} selected={data.show === v.k}>{v.label} ({data.counts[v.k]})</option>{/each}
		</select>
	</div>
	<button class="btn quiet go">Show</button>
</form>
<div class="views"><Tabs variant="chips" label="Show" {tabs} /></div>

<div class="list-panel">
	<p class="list-count">{data.more.total.toLocaleString('en-US')} {data.more.total === 1 ? lower(t.booking) : lower(t.bookings)}{#if data.show !== 'all'}{' '}<span class="muted">• {current}</span>{/if}{#if data.q}{' '}for “{data.q}” <a href="/admin/bookings">Clear</a>{/if}</p>
	{#if data.bookings.length}
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" role="region" aria-label={t.bookings} tabindex="0">
			<table class="stack flow">
				<thead><tr><th>{t.booking}</th><th>Pickup</th><th>Return</th><th>Status</th><th class="num">Out</th></tr></thead>
				<tbody>
					{#each data.bookings as b, n (b.id)}
						<tr id={moreId(n, data.more)}>
							<td class="lead"><a href="/admin/bookings/{b.id}"><span class="mono">#{b.id}</span> {b.borrower}</a></td>
							<td data-label="Pickup">{whenText(b.pickup_at)}</td>
							<td data-label="Return">{whenText(b.return_at)}</td>
							<td data-label="Status"><StatusBadge status={b.status} />{#if b.overdue}{' '}<StatusBadge status="overdue" />{/if}</td>
							<!-- On a phone the number out is said only when it is part of it: the status says the rest. -->
							<td class="num" class:none={b.out === 0 || b.out === b.units} data-label="Out">{b.out} of {b.units}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<ShowMore more={data.more} many={lower(t.bookings)} />
	{:else}
		<EmptyState plain title={data.q ? 'No match' : 'Nothing here'}>
			{#if data.q}Nothing {data.show === 'all' ? '' : `under ${current} `}matches “{data.q}”.{:else if data.show === 'overdue'}Nobody is late.{:else if data.show === 'short'}There is enough for every {lower(t.booking)}.{:else}No {lower(t.bookings)} in this view.{/if}
			{#snippet action()}{#if data.q}<a class="btn quiet" href="/admin/bookings">Show every {lower(t.booking)}</a>{:else}<a class="btn" href="/admin/bookings/new"><Icon name="plus" />New {lower(t.booking)}</a>{/if}{/snippet}
		</EmptyState>
	{/if}
</div>

<style>
	@media (max-width: 40rem) { .views { display: none; } }
</style>
