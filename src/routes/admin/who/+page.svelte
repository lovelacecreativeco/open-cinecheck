<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { whenText } from '$lib/format';
	import { lower } from '$lib/terms';
	let { data } = $props();
	const t = $derived(data.terms);
	const overdue = $derived(data.overdue);
</script>

<svelte:head><title>Who has what • {data.program.name}</title></svelte:head>

<PageHeader title="Who has what" subtitle={data.total === 0 ? 'Everything is in.' : `${data.total} ${data.total === 1 ? 'item' : 'items'} out with ${data.more.total} ${data.more.total === 1 ? lower(t.borrower) : lower(t.borrowers)}${overdue ? `, ${overdue} overdue` : ''}.`}>
	{#snippet actions()}{#if data.total > 0}<a class="btn" href="/admin/scan"><Icon name="scan" />Scan</a>{/if}{/snippet}
</PageHeader>

{#if data.total > 0}
	<form method="GET" action="/admin/items" class="find" role="search">
		<label for="find">Who has this one?</label>
		<div class="find-row"><input type="search" id="find" name="q" required placeholder="Code, serial number or name" /><button class="btn quiet">Find it</button></div>
		<p class="hint">Only looks it up. Scan checks gear in.</p>
	</form>
{/if}

{#each data.people as p, n (p.id)}
	<section class="list-panel" id={moreId(n, data.more)} aria-labelledby="p-{p.id}">
		<h2 class="list-count" id="p-{p.id}"><a href="/admin/borrowers/{p.id}">{p.name}</a> <span class="muted">• {p.items.reduce((n, i) => n + i.qty, 0)} {p.items.reduce((n, i) => n + i.qty, 0) === 1 ? 'item' : 'items'}</span></h2>
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" role="group" aria-labelledby="p-{p.id}" tabindex="0">
			<table class="stack flow">
				<thead><tr><th>Item</th><th>{t.booking}</th><th>Due back</th></tr></thead>
				<tbody>
					{#each p.items as i (i.key)}
						<tr>
							<td class="lead">{#if i.counted}<span class="qty">{i.qty} ×</span> {i.model} <span class="muted">counted</span>{:else}<span class="code">{i.item_code}</span> {i.model}{/if}{#if i.kit_name}{' '}<span class="muted">in {i.kit_name}</span>{/if}</td>
							<td data-label={t.booking}><a href="/admin/bookings/{i.booking_id}" class="mono">#{i.booking_id}</a></td>
							<td data-label="Due back">{whenText(i.return_at)}{#if i.overdue}{' '}<StatusBadge status="overdue" />{:else if i.dropped_at}{' '}<StatusBadge status="dropped" />{/if}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
{:else}
	<EmptyState title="Everything is on the shelf">
		When anything goes out, it shows here by person.
		{#snippet action()}<a class="btn quiet" href="/admin/bookings">See {lower(t.bookings)}</a>{/snippet}
	</EmptyState>
{/each}
<ShowMore more={data.more} many={lower(t.borrowers)} />

<style>
	.find { margin-bottom: var(--stack-gap); max-width: 32rem; }
	.find-row { display: flex; gap: var(--space-2); }
	.find-row .btn { white-space: nowrap; }
	.find-row input { flex: 1 1 auto; min-width: 0; }
	.find .hint { margin: var(--space-1) 0 0; }
	h2.list-count { font-size: var(--text-md); }
</style>
