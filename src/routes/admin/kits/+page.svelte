<script lang="ts">
	import { lower } from '$lib/terms';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import TickAll from '$lib/components/TickAll.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Thumb from '$lib/components/ui/Thumb.svelte';
	import KitCheckLine from '$lib/components/KitCheckLine.svelte';
	import CategoryTag from '$lib/components/ui/CategoryTag.svelte';
	let { data, form } = $props();
	const made = $derived(form && 'errors' in form ? form : null);
	const e = $derived((made?.errors ?? {}) as Record<string, string>);
</script>

<svelte:head><title>Kits • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear} subtitle="A kit is a labeled case of items that go out together. A {lower(data.terms.booking)} asks for kits by kind.">
	{#snippet actions()}<a class="btn" href="/admin/labels?what=kits"><Icon name="print" />Print kit labels</a>{/snippet}
</PageHeader>
<GearTabs here="kits" />

{#if data.kits.length && data.mayEdit}<BulkBar fields={data.bulk} many="kits" labels="kits" form={form && 'bulk' in form ? form : null} />{/if}
<div class="list-panel">
<p class="list-count">{data.more.total.toLocaleString('en-US')} {data.more.total === 1 ? 'kit' : 'kits'}</p>
{#if data.kits.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label="Kits" tabindex="0">
		<table class="stack flow">
			<thead><tr>{#if data.mayEdit}<th class="tick"><TickAll form="bulk" what="every kit shown" /></th>{/if}<th>Kit</th><th>Kind</th><th>Category</th><th class="num">Items</th><th>Status</th><th>Kept at</th><th>Where</th></tr></thead>
			<tbody>
				{#each data.kits as k, n (k.id)}
					{@const look = data.looks[k.id]}
					<tr id={moreId(n, data.more)}>
						{#if data.mayEdit}<td class="tick"><label class="tickbox"><input type="checkbox" form="bulk" name="ids" value={k.id} aria-label="Tick {k.name}" /></label></td>{/if}
						<td class="lead"><div class="named"><Thumb dense picture={look?.picture} category={look?.category} kit /><span><a href="/admin/kits/{k.id}">{k.name}</a> <span class="code muted">{k.code}</span></span></div></td>
						<td data-label="Kind"><a href="/admin/kits/models/{k.kit_model_id}">{k.kit_model}</a></td>
						<td class:none={!look?.category} data-label="Category">{#if look?.category}<CategoryTag name={look.category} />{:else}—{/if}</td>
						<td class="num" data-label="Items">{k.items}</td>
						<td data-label="Status"><StatusBadge status={k.status} />{#if data.checks[k.id] && !data.checks[k.id].matches}{' '}<KitCheckLine check={data.checks[k.id]} brief />{/if}</td>
						<td class:none={!data.places[k.id]} data-label="Kept at">{data.places[k.id]?.join(' • ') ?? '—'}</td>
						<td class:none={!k.out_to} data-label="Where">{#if k.out_to}Out with <a href="/admin/bookings/{k.booking_id}">{k.out_to}</a>{:else}<span class="muted">In</span>{/if}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.more} many="kits" />
{:else}<EmptyState plain title="No kits yet">A spreadsheet’s “kit” column makes them, or add one below.</EmptyState>{/if}
</div>

<Card title="Add a kit" headingId="new-h">
	<ErrorSummary errors={made?.errors} labels={{ name: 'Name', code: 'Blank label' }} />
	<form method="POST" action="?/create" use:enhance={busy}>
		<div class="row">
			<Field id="name" label="Name" hint="Like “Camera kit 3”." error={e.name}>
				{#snippet control(a)}<input type="text" name="name" maxlength="80" {...a} defaultValue={made?.values?.name ?? ''} required />{/snippet}
			</Field>
			<Field id="kind" label="Kind" hint="Left blank: the name without its number.">
				{#snippet control(a)}<input type="text" name="kind" maxlength="80" {...a} defaultValue={made?.values?.kind ?? ''} />{/snippet}
			</Field>
			<Field id="code" label="Blank label" hint="Only when one is on it already: scan it." error={e.code}>
				{#snippet control(a)}<input type="text" name="code" maxlength="200" class="code" autocapitalize="characters" autocomplete="off" spellcheck="false" {...a} defaultValue={made?.values?.code ?? ''} />{/snippet}
			</Field>
		</div>
		<button class="btn quiet"><Icon name="plus" />Add kit</button>
	</form>
</Card>
