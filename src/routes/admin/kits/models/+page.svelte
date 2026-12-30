<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import TickAll from '$lib/components/TickAll.svelte';
	import Thumb from '$lib/components/ui/Thumb.svelte';
	import CategoryTag from '$lib/components/ui/CategoryTag.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Kit models • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear} subtitle="A kit model is a kind of kit (Camera kit); each kit of it has its own label." />
<GearTabs here="kit_models" />

{#if data.kitModels.length && data.bulk.length}<BulkBar fields={data.bulk} many="kit models" {form} />{/if}
<div class="list-panel">
<form method="GET" class="row list-tools" role="search">
	<div class="field">
		<label for="q">Find a kit model</label>
		{#key data.q}<input type="search" id="q" name="q" defaultValue={data.q} />{/key}
	</div>
	<div class="field"><button class="btn quiet"><Icon name="search" />Search</button></div>
</form>
<p class="list-count">{data.more.total.toLocaleString('en-US')} {data.more.total === 1 ? 'kit model' : 'kit models'}</p>
{#if data.kitModels.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label="Kit models" tabindex="0">
		<table class="stack flow">
			<thead><tr>{#if data.bulk.length}<th class="tick"><TickAll form="bulk" what="every kit model shown" /></th>{/if}<th>Kit model</th><th>Category</th>{#each data.cols as c (c.name)}<th class:num={c.money}>{c.label}</th>{/each}<th class="num">Kits</th><th class="num">In service</th></tr></thead>
			<tbody>
				{#each data.kitModels as k, n (k.id)}
					{@const look = data.looks[k.id]}
					<tr id={moreId(n, data.more)}>
						{#if data.bulk.length}<td class="tick"><label class="tickbox"><input type="checkbox" form="bulk" name="ids" value={k.id} aria-label="Tick {k.name}" /></label></td>{/if}
						<td class="lead"><div class="named"><Thumb dense picture={look?.picture} category={look?.category} kit /><a href="/admin/kits/models/{k.id}">{k.name}</a></div></td>
						<td class:none={!look?.category} data-label="Category">{#if look?.category}<CategoryTag name={look.category} />{:else}—{/if}</td>
						{#each data.cols as c (c.name)}<td class:num={c.money} class:none={!data.cells[k.id]?.[c.name]} data-label={c.label}>{data.cells[k.id]?.[c.name] || '—'}</td>{/each}
						<td class="num" data-label="Kits">{k.kits}</td>
						<td class="num" data-label="In service">{k.in_service}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.more} many="kit models" />
{:else}
	<EmptyState plain title={data.q ? 'No match' : 'No kit models yet'}>
		{data.q ? `No kit model matches “${data.q}”.` : 'A kit model is made with its first kit, on the Kits tab.'}
		{#snippet action()}<a class="btn quiet" href={data.q ? '/admin/kits/models' : '/admin/kits'}>{data.q ? 'Show every kit model' : 'Go to Kits'}</a>{/snippet}
	</EmptyState>
{/if}
</div>
