<script lang="ts">
	import { fieldFacts } from '$lib/record-fields';
	import SortHead from '$lib/components/SortHead.svelte';
	import { sortedAs } from '$lib/narrow';
	import AlsoLinks from '$lib/components/AlsoLinks.svelte';
	import { can } from '$lib/permissions';
	import FreeDays from '$lib/components/FreeDays.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import LongMenu from '$lib/components/LongMenu.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import ModelPictures from '$lib/components/ModelPictures.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import FactGrid from '$lib/components/ui/FactGrid.svelte';
	import RecordParts from '$lib/components/RecordParts.svelte';
	import RecordFields from '$lib/components/RecordFields.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Thumb from '$lib/components/ui/Thumb.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import KitCheckLine from '$lib/components/KitCheckLine.svelte';
	let { data, form } = $props();
	const k = $derived(data.kitModel);
	// The edit form's answer (the Pictures section shows its own).
	const edit = $derived(
		form && !['pictures', 'main', 'contents'].includes((form as { which?: string }).which ?? '') ? (form as { errors?: Record<string, string>; values?: Record<string, string> }) : null
	);
	const main = $derived(form && ['main', 'contents'].includes((form as { which?: string }).which ?? '') ? (form as { ok?: string; message?: string }) : null);
	const e = $derived((edit?.errors ?? {}) as Record<string, string>);
	const live = $derived(data.tally.live);
	const listed = $derived(data.contents.length > 0);
	const onList = $derived(new Set([...data.contents.map((c) => c.modelId), ...data.counted]));
</script>

<svelte:head><title>{k.name} • {data.program.name}</title></svelte:head>

<PageHeader title={k.name} crumbs={[{ href: '/admin/kits/models', label: 'Kit models' }]} subtitle="{live} {live === 1 ? 'kit' : 'kits'}" />

{#if form?.saved}<Notice tone="ok" focus>Saved.</Notice>{/if}
{#if data.combined && !form}<Notice tone="ok" focus>Combined. Everything of both is here now.</Notice>{/if}

{#if main?.ok}<Notice tone="ok" focus>{main.ok}</Notice>{/if}
{#if main?.message}<Notice tone="error" focus>{main.message}</Notice>{/if}

{#if data.pictures.length}
	<a class="model-picture" href="#pictures-h"><img src={data.pictures[0].src} alt={data.pictures[0].alt} width={data.pictures[0].w} height={data.pictures[0].h} /></a>
{:else if data.look.picture}
	<!-- None of its own: its main model's picture. -->
	<a class="model-picture" href="/admin/models/{data.look.mainModelId}"><img src={data.look.picture.src} alt={data.look.picture.alt} width={data.look.picture.w} height={data.look.picture.h} /></a>
{/if}

<FactGrid facts={[
	{ label: 'Main model', value: data.look.mainModel ?? 'Not chosen' },
	{ label: 'Category', value: data.look.category ?? (data.look.mainModel ? 'None on its main model' : 'Choose a main model') },
	{ label: 'Kits', value: live },
	{ label: 'In service', value: data.tally.inService },
	...fieldFacts(data.fields)
]} />

<section class="list-panel" aria-labelledby="kits-h">
<h2 class="list-count" id="kits-h">Kits</h2>
{#if data.kits.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label="Kits of this kit model" tabindex="0">
		<table class="stack flow">
			<thead><tr><th scope="col" aria-sort={sortedAs(data.sort, 'name')}><SortHead by="name" sort={data.sort}>Kit</SortHead></th><th scope="col" aria-sort={sortedAs(data.sort, 'code')}><SortHead by="code" sort={data.sort}>Code</SortHead></th><th scope="col" aria-sort={sortedAs(data.sort, 'status')}><SortHead by="status" sort={data.sort}>Status</SortHead></th><th scope="col" class="num" aria-sort={sortedAs(data.sort, 'items')}><SortHead by="items" sort={data.sort}>Items</SortHead></th>{#if listed}<th>Contents</th>{/if}</tr></thead>
			<tbody>
				{#each data.kits as x, n (x.id)}
					{@const look = data.kitLooks[x.id]}
					<tr id={moreId(n, data.more)}>
						<td class="lead"><div class="named"><Thumb dense picture={look?.picture} category={look?.category} kit /><a href="/admin/kits/{x.id}">{x.name}</a></div></td>
						<td data-label="Code"><span class="code">{x.code}</span></td>
						<td data-label="Status"><StatusBadge status={x.status} /></td>
						<td class="num" data-label="Items">{x.items}</td>
						{#if listed}<td class:none={!data.checks[x.id]} data-label="Contents">{#if data.checks[x.id]}<KitCheckLine check={data.checks[x.id]} brief />{/if}</td>{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.more} many="kits" />
{:else}<EmptyState plain title="No kits yet">Make one on the Kits tab.</EmptyState>{/if}
</section>

<Card title="What each kit should hold" headingId="contents-h">
	<p class="muted">Each kit is compared with this list, and the counter says so when a short one goes out. Changing it moves no gear.</p>
	{#if data.usual}
		<form method="POST" action="?/usual" use:enhance={busy} class="usual">
			<p>{data.usual.kits === 1 ? 'Its one kit holds' : `Most of its ${data.usual.kits} kits hold`} {data.usual.words}.</p>
			<button class="btn quiet">{listed ? 'Use that instead' : 'Use that as the list'}</button>
		</form>
	{/if}
	<form method="POST" action="?/contents" use:enhance={busy}>
		{#if listed}
			<ul class="contents">
				{#each data.contents as c (c.modelId)}
					<li>
						<label for="qty-{c.modelId}">{c.model}</label>
						<input type="hidden" name="model" value={c.modelId} />
						<input id="qty-{c.modelId}" type="number" name="qty" min="0" max="999" inputmode="numeric" defaultValue={c.qty} aria-describedby="zero" />
					</li>
				{/each}
			</ul>
			<p class="hint" id="zero">0 takes it off the list.</p>
		{/if}
		<div class="row">
			<Field id="add-model" label={listed ? 'Add another model' : 'Add a model'}>
				{#snippet control(a)}
					<LongMenu id="add-model" name="add_model" what="models" empty="Choose a model" value={null} attrs={a} groups={[
						{ label: 'In its kits', options: data.choices.inKits.filter((m) => !onList.has(m.id)).map((m) => ({ value: m.id, label: m.name })) },
						{ label: data.choices.inKits.length ? 'Every other model' : 'Models', options: data.choices.others.filter((m) => !onList.has(m.id)).map((m) => ({ value: m.id, label: m.name })) }
					].filter((g) => g.options.length)} />
				{/snippet}
			</Field>
			<Field id="add-qty" label="How many">{#snippet control(a)}<input type="number" name="add_qty" min="1" max="999" inputmode="numeric" defaultValue={1} {...a} />{/snippet}</Field>
		</div>
		<button class="btn quiet">Save the list</button>
	</form>
</Card>

<Card title="Main model" headingId="main-h">
	<form method="POST" action="?/main" use:enhance={busy} class="row">
		<Field id="main-model" label="The model that stands for this kind of kit" hint="Like the lamp head of a light kit. The kit model and its kits show its category, and its picture when they have none of their own. A kit with a main item of its own shows that instead.">
			{#snippet control(a)}
				<LongMenu id="main-model" name="model" what="models" empty="No main model" value={data.look.mainModelId} attrs={a} groups={[
					{ label: 'In its kits', options: data.choices.inKits.map((m) => ({ value: m.id, label: m.name })) },
					{ label: data.choices.inKits.length ? 'Every other model' : 'Models', options: data.choices.others.map((m) => ({ value: m.id, label: m.name })) }
				].filter((g) => g.options.length)} />
			{/snippet}
		</Field>
		<div class="field"><button class="btn quiet">Save main model</button></div>
	</form>
</Card>

<FreeDays free={data.free} name={k.name} kit options={[]} book={can(data.staff, 'bookings') ? `/admin/bookings/new?k_${k.id}=1` : null} terms={data.terms} />

<ModelPictures name={k.name} pictures={data.pictures} max={data.maxPictures} from={data.searchFrom} form={form as never} />
<Card title="Edit kit model" headingId="edit-h">
	{#if edit?.errors}<ErrorSummary errors={edit.errors} labels={{ name: 'Name', ...Object.fromEntries(data.fields.map((f) => [f.name, f.label])) }} />{/if}
	<form method="POST" action="?/save" use:enhance={busy} data-keep class="rows">
		<Field id="name" label="Name" error={e.name}>
			{#snippet control(a)}<input type="text" name="name" maxlength="120" {...a} defaultValue={edit?.values?.name ?? k.name} required />{/snippet}
		</Field>
		<RecordFields fields={data.fields} errors={e} values={edit?.values ?? {}} />
		<button class="btn quiet">Save</button>
	</form>
</Card>

<RecordParts parts={data.parts} {form} />

<AlsoLinks links={[...data.links, ...(can(data.staff, 'settings') ? [{ label: 'Is this kit model here twice? Combine the two', href: `/admin/kits/models/${k.id}/combine` }] : [])]} />

<style>
	.usual { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin-bottom: var(--space-3); }
	.usual p { margin: 0; flex: 1 1 16rem; }
	.contents { list-style: none; margin: 0 0 var(--space-1); padding: 0; max-width: 32rem; }
	.contents li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-1) 0; border-bottom: 1px solid var(--line); }
	.contents label { margin: 0; min-width: 0; overflow-wrap: anywhere; font-weight: 400; }
	.contents input { width: 5rem; flex: none; }
	.model-picture { display: block; max-width: 22rem; margin-bottom: var(--space-4); }
	.model-picture img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: contain; background: var(--pic-bg); border-radius: var(--radius); border: 1px solid var(--line); }
</style>
