<script lang="ts">
	import type { Snippet } from 'svelte';
	import { lower } from '$lib/terms';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import GearTabs from '$lib/components/GearTabs.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import List from '$lib/components/List.svelte';
	import ListTools from '$lib/components/ListTools.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	let { data, form } = $props();
	const list = $derived(data.list);
	const narrowed = $derived(list.narrow.some((c) => c.value));
	const made = $derived(form && 'errors' in form ? form : null);
	const e = $derived((made?.errors ?? {}) as Record<string, string>);
</script>

<svelte:head><title>Kits • {data.program.name}</title></svelte:head>

<PageHeader title={data.terms.gear} subtitle="A kit is a labeled case of items that go out together. A {lower(data.terms.booking)} asks for kits by kind.">
	{#snippet actions()}<a class="btn" href="/admin/labels?what=kits"><Icon name="print" />Print kit labels</a>{/snippet}
</PageHeader>

<div class="flat">
	<GearTabs here="kits" bar />
	{#snippet around(tools: Snippet)}{#if data.mayEdit}<BulkBar fields={data.bulk} many="kits" labels="kits" form={form && 'bulk' in form ? form : null} bar={tools} />{:else}<div class="list-bar"><div class="list-tools">{@render tools()}</div></div>{/if}{/snippet}
	<ListTools name="kits" {list} views={[]} find="Find a kit" hint="Find a kit" {around} />
	{#if list.rows.length}
		<List on={list.on} rows={list.rows} sort={list.sort} more={data.more} count="{list.total.toLocaleString('en-US')} {list.total === 1 ? 'kit' : 'kits'}" many="kits" ticks={data.mayEdit ? { form: 'bulk', what: 'every kit shown' } : undefined} />
	{:else if list.q || narrowed}
		<EmptyState plain title="No match">{list.q ? `No kit matches “${list.q}”.` : 'No kit is like that.'}{#snippet action()}<a class="btn quiet" href="/admin/kits">Show every kit</a>{/snippet}</EmptyState>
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
