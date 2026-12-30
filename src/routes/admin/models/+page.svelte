<script lang="ts">
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import { lower } from '$lib/terms';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import CategoryTag from '$lib/components/ui/CategoryTag.svelte';
	import Thumb from '$lib/components/ui/Thumb.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { can } from '$lib/permissions';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import ListNarrow from '$lib/components/ListNarrow.svelte';
	import NarrowedBy from '$lib/components/NarrowedBy.svelte';
	import SortHead from '$lib/components/SortHead.svelte';
	import { listOf, sortedAs } from '$lib/narrow';
	import { page } from '$app/state';
	import TickAll from '$lib/components/TickAll.svelte';
	let { data, form } = $props();
	/** Only an administrator can bring a spreadsheet in: nobody else is sent to a page that says no. */
	const mayImport = $derived(can(data.staff, 'settings'));
	const narrowed = $derived(data.narrow.some((c) => c.value));
	const sorts = [{ value: 'name', label: 'By name' }, { value: 'newest', label: 'Newest first' }, { value: '-out', label: 'Most out first' }];
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
</script>

<svelte:head><title>Models • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear} subtitle="A model is what something is. Each physical one is an item with its own label.">
	{#snippet actions()}{#if mayImport}<a class="btn quiet" href="/admin/sheets?sheet=models"><Icon name="import" />Import a spreadsheet</a>{/if}<a class="btn" href="#new-h"><Icon name="plus" />Add a model</a>{/snippet}
</PageHeader>
<GearTabs here="models" />

{#if form && 'samplesAdded' in form}<Notice tone="ok" focus>Added {form.samplesAdded === 1 ? '1 sample picture' : `${form.samplesAdded} sample pictures`}. Replace them with photos of your own gear from each model’s page.</Notice>{/if}
{#if data.samples.length}
	<form method="POST" action="?/samplePictures" use:enhance={busy} class="samples">
		<p>Drawn sample pictures come with the app for {data.samples.length === 1 ? 'a model' : `${data.samples.length} models`} named like the samples’ gear: {data.samples.slice(0, 6).join(', ')}{data.samples.length > 6 ? ` and ${data.samples.length - 6} more` : ''}.</p>
		<button class="btn quiet small">Add the sample pictures</button>
	</form>
{/if}

{#if data.models.length}<BulkBar fields={data.bulk} many="models" matching={{ query: String(listOf(page.url)), total: data.more.total, shown: data.models.length }} {form} />{/if}
<div class="list-panel">
<form method="GET" class="row list-tools" role="search">
	<div class="field">
		<label for="q">Find a model</label>
		{#key data.q}<input type="search" id="q" name="q" defaultValue={data.q} />{/key}
		{#each [...listOf(page.url)].filter(([k]) => k !== 'q') as [k, v] (k)}<input type="hidden" name={k} value={v} />{/each}
	</div>
	<div class="field"><button class="btn quiet"><Icon name="search" />Search</button></div>
</form>
<div class="narrowing"><ListNarrow choices={data.narrow} {sorts} sort={data.sort} /><NarrowedBy choices={data.narrow} /></div>
<p class="list-count">{data.more.total.toLocaleString('en-US')} {data.more.total === 1 ? 'model' : 'models'}{#if data.missing}{' '}with no {lower(data.missing)}. <a href="/admin/models">Show every model</a>{/if}</p>
{#if data.models.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label="Models" tabindex="0">
		<table class="stack flow">
			<thead><tr><th class="tick"><TickAll form="bulk" what="every model shown" /></th><th aria-sort={sortedAs(data.sort, 'name')}><SortHead by="name" sort={data.sort}>Model</SortHead></th><th>Category</th>{#each data.cols as c (c.name)}<th class="extra" class:num={c.money}>{c.label}</th>{/each}<th class="num" aria-sort={sortedAs(data.sort, 'in_service')}><SortHead by="in_service" sort={data.sort}>In service</SortHead></th><th class="num" aria-sort={sortedAs(data.sort, 'in_kits')}><SortHead by="in_kits" sort={data.sort}>In kits</SortHead></th><th class="num" aria-sort={sortedAs(data.sort, 'out')}><SortHead by="out" sort={data.sort}>Out now</SortHead></th></tr></thead>
			<tbody>
				{#each data.models as m, n (m.id)}
					<tr id={moreId(n, data.more)}>
						<td class="tick"><label class="tickbox"><input type="checkbox" form="bulk" name="ids" value={m.id} aria-label="Tick {m.name}" /></label></td>
						<td class="lead"><div class="named"><Thumb dense picture={data.pictures[m.id]} category={m.category} /><div><a href="/admin/models/{m.id}">{m.name}</a>{#if m.tracking === 'bulk'}{' '}<span class="muted">• counted</span>{/if}{#if m.options}<br /><span class="muted">{m.options}</span>{/if}<span class="phone-sum muted">{#if m.category}{m.category}{' • '}{/if}{m.in_service} in service • {m.out} out{#each data.cols.filter((c) => c.money && data.cells[m.id]?.[c.name]) as c (c.name)}{' • '}{data.cells[m.id][c.name]}{' '}{lower(c.label.replace(/ \(.*\)$/, ''))}{/each}</span></div></div></td>
						<td class="wide-only" data-label="Category">{#if m.category}<CategoryTag name={m.category} />{:else}—{/if}</td>
						{#each data.cols as c (c.name)}<td class="wide-only extra" class:num={c.money} data-label={c.label}>{data.cells[m.id]?.[c.name] || '—'}</td>{/each}
						<td class="num wide-only" data-label="In service">{m.in_service}</td>
						<td class="num wide-only" data-label="In kits">{m.in_kits}</td>
						<td class="num wide-only" data-label="Out now">{m.out}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.more} many="models" />
{:else}
	<EmptyState plain title={data.q || data.missing || narrowed ? 'No match' : 'No models yet'}>
		{data.q ? `No model matches “${data.q}”. Check the spelling, or add it below.` : data.missing ? `Every model has its ${lower(data.missing)}.` : narrowed ? 'No model is like that.' : mayImport ? 'Import a spreadsheet, or add one below.' : 'Add the first one below.'}
		{#snippet action()}{#if !data.q && !narrowed}{#if mayImport}<a class="btn" href="/admin/sheets?sheet=models"><Icon name="import" />Import a spreadsheet</a>{/if}{:else}<a class="btn quiet" href="/admin/models">Show every model</a>{/if}{/snippet}
	</EmptyState>
{/if}
</div>

<Card title="Add a model" headingId="new-h">
	<ErrorSummary errors={form?.errors} labels={{ name: 'Name', count: 'How many' }} />
	<form method="POST" action="?/create" use:enhance={busy}>
		<div class="row">
			<Field id="name" label="Name" error={e.name}>
				{#snippet control(a)}<input type="text" name="name" maxlength="120" {...a} defaultValue={form?.values?.name ?? ''} required />{/snippet}
			</Field>
			<Field id="category" label="Category" hint="Pick one or type a new one.">
				{#snippet control(a)}<input type="text" name="category" maxlength="60" list="cats" {...a} defaultValue={form?.values?.category ?? ''} />{/snippet}
			</Field>
			<Field id="tracking" label="Keep it as">
				{#snippet control(a)}<select name="tracking" {...a} value={form?.values?.tracking ?? 'serial'}><option value="serial">A label on each piece</option><option value="bulk">Counted (cables, sandbags)</option></select>{/snippet}
			</Field>
			<Field id="count" label="How many" hint="Labeled: each gets its own label code (up to 200). Counted: how many are on hand." error={e.count}>
				{#snippet control(a)}<input type="number" name="count" min="0" max="100000" {...a} defaultValue={form?.values?.count ?? '1'} />{/snippet}
			</Field>
		</div>
		<datalist id="cats">{#each data.categories as c (c.id)}<option value={c.name}></option>{/each}</datalist>
		<button class="btn quiet"><Icon name="plus" />Add model</button>
	</form>
</Card>

<style>
	.narrowing { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-3) var(--space-4) 0; }
	.samples { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin: 0 0 var(--space-4); }
	.samples p { margin: 0; flex: 1 1 20rem; }
	/* On a phone each model is two short lines: its name, then "Cameras • 8 in service • 0 out". Day rates,
	   kits and the rest are on the model's own page (20 models were 7,000 px of cards). */
	.phone-sum { display: none; }
	/* The name keeps room for whole words; on a middling window the plugins' and custom columns leave first. */
	@media (min-width: 40.01rem) { td.lead { min-width: 15rem; overflow-wrap: break-word; } }
	@media (min-width: 40.01rem) and (max-width: 80rem) { .extra { display: none; } }
	@media (max-width: 40rem) {
		.phone-sum { display: block; font-weight: var(--weight-regular); font-size: var(--text-meta); }
		:global(table.stack.flow) td.wide-only { display: none; }
		:global(table.stack) td.lead { padding-bottom: 0; }
	}
</style>
