<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import { lower } from '$lib/terms';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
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
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
</script>

<svelte:head><title>Models • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear} subtitle="A model is what something is. Each physical one is an item with its own label.">
	{#snippet actions()}{#if mayImport}<a class="btn quiet" href="/admin/sheets?sheet=models"><Icon name="import" />Import a spreadsheet</a>{/if}<a class="btn" href="#new-h"><Icon name="plus" />Add a model</a>{/snippet}
</PageHeader>

{#if form && 'samplesAdded' in form}<Notice tone="ok" focus>Added {form.samplesAdded === 1 ? '1 sample picture' : `${form.samplesAdded} sample pictures`}. Replace them with photos of your own gear from each model’s page.</Notice>{/if}
{#if data.samples.length}
	<form method="POST" action="?/samplePictures" use:enhance={busy} class="samples">
		<p>Drawn sample pictures come with the app for {data.samples.length === 1 ? 'a model' : `${data.samples.length} models`} named like the samples’ gear: {data.samples.slice(0, 6).join(', ')}{data.samples.length > 6 ? ` and ${data.samples.length - 6} more` : ''}.</p>
		<button class="btn quiet small">Add the sample pictures</button>
	</form>
{/if}

<div class="flat">
	<GearTabs here="models" bar />
	<ListTools name="models" {list} views={[]} find="Find a model" hint="Find a model">
		{#snippet around(tools)}<BulkBar fields={data.bulk} many="models" matching={{ query: String(listOf(page.url)), total: data.more.total, shown: list.rows.length }} {form} bar={tools} />{/snippet}
	</ListTools>
	{#if list.missing}<p class="hint list-note">Only the models with no <b>{lower(list.missing)}</b>. <a href="/admin/models">Show every model</a></p>{/if}
	{#if list.rows.length}
		<List on={list.on} rows={list.rows} sort={list.sort} more={data.more} count="{list.total.toLocaleString('en-US')} {list.total === 1 ? 'model' : 'models'}" many="models" ticks={{ form: 'bulk', what: 'every model shown' }} />
	{:else}
		<EmptyState plain title={list.q || list.missing || narrowed ? 'No match' : 'No models yet'}>
			{list.q ? `No model matches “${list.q}”. Check the spelling, or add it below.` : list.missing ? `Every model has its ${lower(list.missing)}.` : narrowed ? 'No model is like that.' : mayImport ? 'Import a spreadsheet, or add one below.' : 'Add the first one below.'}
			{#snippet action()}{#if !list.q && !narrowed}{#if mayImport}<a class="btn" href="/admin/sheets?sheet=models"><Icon name="import" />Import a spreadsheet</a>{/if}{:else}<a class="btn quiet" href="/admin/models">Show every model</a>{/if}{/snippet}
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
	.samples { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin: 0 0 var(--space-4); }
	.samples p { margin: 0; flex: 1 1 20rem; }
</style>
