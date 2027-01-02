<script lang="ts">
	import { fieldFacts } from '$lib/record-fields';
	import SortHead from '$lib/components/SortHead.svelte';
	import { sortedAs } from '$lib/narrow';
	import { can } from '$lib/permissions';
	import FreeDays from '$lib/components/FreeDays.svelte';
	import { NOTE_MAX } from '$lib/sheets';
	import DeleteRecord from '$lib/components/DeleteRecord.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import AlsoLinks from '$lib/components/AlsoLinks.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import ModelPictures from '$lib/components/ModelPictures.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import FactGrid from '$lib/components/ui/FactGrid.svelte';
	import RecordParts from '$lib/components/RecordParts.svelte';
	import RecordFields from '$lib/components/RecordFields.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	let { data, form } = $props();
	const e = $derived((form?.errors ?? {}) as Record<string, string>);
	const m = $derived(data.model);
	const st = $derived(data.stock);
	const counted = $derived(st.tracking === 'bulk');
	const hasOptions = $derived(st.options.length > 0);
	const group = $derived(st.label.trim() || 'Option');
	const onHand = $derived(st.onHand + st.options.reduce((n, o) => n + o.on_hand, 0));
	const f = $derived(form as { which?: string; done?: string; problem?: string } | null);
	/** The counted buckets: stock with no option (shown when the model has none, or holds some), then each option. */
	const buckets = $derived([
		...(!hasOptions || st.onHand > 0
			? [{ id: null as number | null, name: hasOptions ? `No ${group.toLowerCase()}` : 'On the shelf', on_hand: st.onHand, in_repair: st.inRepair, out: st.out, code: st.code }]
			: []),
		...st.options.map((o) => ({ id: o.id as number | null, name: `${group}: ${o.name}`, on_hand: o.on_hand, in_repair: o.in_repair, out: o.out, code: o.code }))
	]);
</script>

<svelte:head><title>{m.name} • {data.program.name}</title></svelte:head>

<PageHeader title={m.name} crumbs={[{ href: '/admin/models', label: data.terms.gear }]} subtitle={counted ? `${m.category ?? 'No category'} • ${onHand} on hand, counted` : `${m.category ?? 'No category'} • ${data.tally.all - data.tally.retired} items`}>
	{#snippet actions()}<a class="btn quiet" href="/admin/labels?model={m.id}">{counted ? 'Print its label' : 'Print labels for these'}</a><a class="btn quiet" href="#edit-h">Edit model</a>{/snippet}
</PageHeader>

{#if data.created}<Notice tone="ok" focus>Model added.</Notice>{/if}
{#if data.combined && !form}<Notice tone="ok" focus>Combined. Everything of both is here now.</Notice>{/if}
{#if form?.saved}<Notice tone="ok" focus>Saved.</Notice>{/if}
{#if form?.added}<Notice tone="ok" focus>Added {form.added} {form.added === 1 ? 'item' : 'items'}. Print their labels next.</Notice>{/if}

<div class="model-top" class:has-pic={data.pictures.length > 0}>
{#if data.pictures.length}
	<a class="model-picture" href="#pictures-h"><img src={data.pictures[0].src} alt={data.pictures[0].alt} width={data.pictures[0].w} height={data.pictures[0].h} /></a>
{/if}

<FactGrid facts={[
	{ label: 'Category', value: m.category ?? 'No category' },
	...(data.only.length ? [{ label: 'Lent only to', value: data.only.join(', ') }] : []),
	...(counted
		? [
				{ label: 'Location', value: m.location ?? 'Not set' },
				{ label: 'On hand', value: onHand },
				{ label: 'In repair', value: st.inRepair + st.options.reduce((n, o) => n + o.in_repair, 0) },
				{ label: 'Out now', value: st.out + st.options.reduce((n, o) => n + o.out, 0) }
			]
		: [
				{ label: 'In service', value: data.tally.inService },
				{ label: 'Out now', value: data.tally.out },
				{ label: 'Retired', value: data.tally.retired },
				{ label: 'Lost', value: data.tally.lost }
			]),
	...(hasOptions ? [{ label: group === 'Option' ? 'Options' : group, value: st.options.map((o) => o.name).join(', ') }] : []),
	// Every plugin value is in the top strip, so a price is found without scrolling past the items.
	...fieldFacts(data.fields)
]} />
</div>
{#if m.description.trim()}<p class="about">{m.description}</p>{/if}

{#if counted}
	<Card title="Counted stock" headingId="stock-h">
		{#if f?.which === 'stock' && f.done}<Notice tone="ok" focus>{f.done}</Notice>{/if}
		{#if f?.which === 'stock' && f.problem}<Notice tone="error" focus>{f.problem}</Notice>{/if}
		<p class="muted">Pieces aren’t labeled one by one: the model has one label{hasOptions ? ', and each option its own' : ''}. Scan it at checkout to hand over what is booked, or count pieces out and back on the {data.terms.booking.toLowerCase()}. Missing pieces leave what is on hand; damaged ones go to repair.</p>
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" role="region" aria-labelledby="stock-h" tabindex="0">
			<table class="stack">
				<thead><tr><th>Stock</th><th>Label</th><th>Out now</th><th>On hand and in repair</th></tr></thead>
				<tbody>
					{#each buckets as b (b.id ?? 0)}
						<tr>
							<td class="lead">{b.name}</td>
							<td data-label="Label">{#if b.code}<span class="code">{b.code}</span>{:else}<span class="muted">None</span>{/if}</td>
							<td data-label="Out now">{b.out}</td>
							<td data-label="On hand and in repair">
								<form method="POST" action="?/stock" use:enhance={busy} class="stock-row">
									<input type="hidden" name="option" value={b.id ?? ''} />
									<label>On hand <input type="number" name="on_hand" min="0" max="100000" defaultValue={b.on_hand} aria-label="On hand, {b.id === null && !hasOptions ? m.name : `${m.name}, ${b.name}`}" /></label>
									<label>In repair <input type="number" name="in_repair" min="0" max="100000" defaultValue={b.in_repair} aria-label="In repair, {b.id === null && !hasOptions ? m.name : `${m.name}, ${b.name}`}" /></label>
									<button class="btn quiet">Save the count</button>
								</form>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</Card>
{/if}

<FreeDays free={data.free} name={m.name} options={st.options} book={can(data.staff, 'bookings') ? `/admin/bookings/new?m_${m.id}=1` : null} terms={data.terms} />

{#if !counted || data.items.length}
<section class="list-panel" aria-labelledby="items-h">
<h2 class="list-count" id="items-h">{counted ? 'Items from before it was counted' : 'Items'}</h2>
{#if f?.which === 'itemOption' && f.done}<Notice tone="ok" focus>{f.done}</Notice>{/if}
{#if f?.which === 'itemOption' && f.problem}<Notice tone="error" focus>{f.problem}</Notice>{/if}
{#if data.items.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="region" aria-label="Items of this model" tabindex="0">
		<table class="stack flow">
			<thead><tr>{#if hasOptions && !counted}<th class="tick"><span class="visually-hidden">Choose</span></th>{/if}<th scope="col" aria-sort={sortedAs(data.sort, 'code')}><SortHead by="code" sort={data.sort}>Code</SortHead></th>{#if hasOptions}<th scope="col" aria-sort={sortedAs(data.sort, 'option')}><SortHead by="option" sort={data.sort}>{group}</SortHead></th>{/if}<th scope="col" aria-sort={sortedAs(data.sort, 'serial')}><SortHead by="serial" sort={data.sort}>Serial</SortHead></th><th scope="col" aria-sort={sortedAs(data.sort, 'status')}><SortHead by="status" sort={data.sort}>Status</SortHead></th><th scope="col" aria-sort={sortedAs(data.sort, 'kit')}><SortHead by="kit" sort={data.sort}>Kit</SortHead></th><th scope="col" aria-sort={sortedAs(data.sort, 'where')}><SortHead by="where" sort={data.sort}>Where</SortHead></th></tr></thead>
			<tbody>
				{#each data.items as i, n (i.id)}
					<tr id={moreId(n, data.more)}>
						{#if hasOptions && !counted}<td class="tick"><label class="tickbox"><input type="checkbox" name="item" value={i.id} form="item-option" aria-label="Choose {i.code}" /></label></td>{/if}
						<td class="lead"><a class="code" href="/admin/items/{i.id}">{i.code}</a></td>
						{#if hasOptions}<td class:none={!i.option} data-label={group}>{i.option ?? 'Not set'}</td>{/if}
						<td class:none={!i.serial} data-label="Serial">{i.serial || '—'}</td>
						<td data-label="Status"><StatusBadge status={i.status} /></td>
						<td class:none={!i.kit} data-label="Kit">{i.kit ?? '—'}</td>
						<td class:none={!i.out_to} data-label="Where">{#if i.out_to}Out with <a href="/admin/bookings/{i.booking_id}">{i.out_to}</a>{:else}<span class="muted">In</span>{/if}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.more} many="items" />
{:else}<EmptyState plain title="No items yet">Add them below, then print their labels.</EmptyState>{/if}
{#if hasOptions && !counted && data.items.length}
	<form method="POST" action="?/itemOption" id="item-option" use:enhance={busy} class="inline-form">
		<Field id="item-option-to" label="Set the {group.toLowerCase()} of the ticked items">
			{#snippet control(a)}<select name="option" {...a}><option value="none">Not set</option>{#each st.options as o (o.id)}<option value={o.id}>{o.name}</option>{/each}</select>{/snippet}
		</Field>
		<button class="btn quiet">Set it</button>
	</form>
{/if}
</section>
{/if}

<ModelPictures name={m.name} pictures={data.pictures} max={data.maxPictures} from={data.searchFrom} form={form as never} />

<div class="grid">
	{#if !counted}
	<Card title="Add items" headingId="add-h">
		<form method="POST" action="?/add" use:enhance={busy}>
			{#if hasOptions}
				<Field id="add-option" label={group} error={form?.which === 'add' ? e.option : null}>
					{#snippet control(a)}<select name="option" {...a}><option value="none">Not set</option>{#each st.options as o (o.id)}<option value={o.id}>{o.name}</option>{/each}</select>{/snippet}
				</Field>
			{/if}
			<Field id="count" label="How many" error={form?.which === 'add' ? e.count : null}>
				{#snippet control(a)}<input type="number" name="count" min="1" max="200" {...a} defaultValue="1" />{/snippet}
			</Field>
			<Field id="serials" label="Or serial numbers, one per line" hint="One item is added per line." error={form?.which === 'add' ? e.serials : null}>
				{#snippet control(a)}<textarea name="serials" {...a} defaultValue={form?.which === 'add' ? ((form as { serials?: string }).serials ?? '') : ''}></textarea>{/snippet}
			</Field>
			<Field id="codes" label="Or blank labels that are on them already" hint="Scan one after another. One item is added per label; with serial numbers, one for each in the same order." error={form?.which === 'add' ? e.codes : null}>
				{#snippet control(a)}<textarea name="codes" class="code" autocapitalize="characters" autocomplete="off" spellcheck="false" {...a} defaultValue={form?.which === 'add' ? ((form as { codes?: string }).codes ?? '') : ''}></textarea>{/snippet}
			</Field>
			<button class="btn">Add items</button>
		</form>
	</Card>
	{/if}
	<Card title="Options" headingId="options-h">
		{#if f?.which === 'options' && f.done}<Notice tone="ok" focus>{f.done}</Notice>{/if}
		{#if f?.which === 'options' && f.problem}<Notice tone="error" focus>{f.problem}</Notice>{/if}
		<p class="muted">One choice that matters when booking, such as a lens mount (PL, EF). A {data.terms.booking.toLowerCase()} asks for one option, or any.</p>
		<form method="POST" action="?/optionLabel" use:enhance={busy} class="inline-form">
			<Field id="opt-label" label="What the options are called" hint="For example Mount, Size or Color.">
				{#snippet control(a)}<input type="text" name="label" maxlength="30" {...a} defaultValue={st.label} />{/snippet}
			</Field>
			<button class="btn quiet">Save the name</button>
		</form>
		{#if hasOptions}
			<ul class="options">
				{#each st.options as o (o.id)}
					<li>
						<form method="POST" action="?/renameOption" use:enhance={busy} class="inline-form">
							<input type="hidden" name="option" value={o.id} />
							<Field id="opt-{o.id}" label="{group}: {o.name}" hint={counted ? `${o.on_hand} on hand` : `${o.items} ${o.items === 1 ? 'item' : 'items'}`}>
								{#snippet control(a)}<input type="text" name="name" maxlength="40" {...a} defaultValue={o.name} />{/snippet}
							</Field>
							<button class="btn quiet">Rename</button>
						</form>
						<form method="POST" action="?/removeOption" use:enhance={busy}>
							<input type="hidden" name="option" value={o.id} />
							<button class="btn quiet" aria-label="Remove {o.name}">Remove</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
		<form method="POST" action="?/addOption" use:enhance={busy} class="inline-form">
			<Field id="opt-new" label="Add an option">
				{#snippet control(a)}<input type="text" name="name" maxlength="40" {...a} />{/snippet}
			</Field>
			<button class="btn quiet">Add</button>
		</form>
	</Card>
</div>

<Card title="Edit model" headingId="edit-h">
	{#if form?.which === 'save' && form?.errors && Object.keys(form.errors).some((k) => k !== 'name')}<ErrorSummary errors={form.errors} labels={Object.fromEntries(data.fields.map((f) => [f.name, f.label]))} />{/if}
	<form method="POST" action="?/save" use:enhance={busy} data-keep class="rows">
		<Field id="name" label="Name" error={form?.which === 'save' ? e.name : null}>
			{#snippet control(a)}<input type="text" name="name" maxlength="120" {...a} defaultValue={m.name} required />{/snippet}
		</Field>
		<Field id="category" label="Category">
			{#snippet control(a)}<input type="text" name="category" maxlength="60" list="cats" {...a} defaultValue={m.category ?? ''} />{/snippet}
		</Field>
		{#if counted}
			<Field id="location" label="Location" hint="Where the pieces are kept, for pull lists. A new name makes a new location; empty for none." error={form?.which === 'save' ? (form.errors as Record<string, string> | undefined)?.location : undefined}>
				{#snippet control(a)}<input type="text" name="location" {...a} list="places" maxlength="80" autocomplete="off" defaultValue={m.location ?? ''} />{/snippet}
			</Field>
			<datalist id="places">{#each data.locations as l (l.id)}<option value={l.name}></option>{/each}</datalist>
		{/if}
		<datalist id="cats">{#each data.categories as c (c.id)}<option value={c.name}></option>{/each}</datalist>
		<Field id="description" label="Description">
			{#snippet control(a)}<textarea name="description" {...a} maxlength={NOTE_MAX} defaultValue={m.description}></textarea>{/snippet}
		</Field>
		<RecordFields fields={data.fields} errors={form?.which === 'save' ? (form?.errors as Record<string, string>) : {}} values={form?.which === 'save' ? ((form as { values?: Record<string, string> })?.values ?? {}) : {}} />
		<button class="btn quiet">Save</button>
	</form>
</Card>

<Card title="How it is kept" headingId="convert-h">
	{#if f?.which === 'convert' && f.done}<Notice tone="ok" focus>{f.done}</Notice>{/if}
	{#if f?.which === 'convert' && f.problem}<Notice tone="error" focus>{f.problem}</Notice>{/if}
	{#if counted}
		<p>Counted: one label for the model{hasOptions ? ' and each option' : ''}, and a number on hand. Give each piece its own label instead to know which one went where. Each piece on hand becomes an item with a new label; nothing is deleted.</p>
	{:else}
		<p>Each piece has its own label. Count it instead for things like cables and sandbags: the items in service or in maintenance are counted on hand (by {group.toLowerCase()}) and retired, kept for their history, and the model gets one label. Items in a kit stay items, so take them out of their kit first.</p>
	{/if}
	<p class="muted">Not while it is reserved or out on a {data.terms.booking.toLowerCase()}.</p>
	<form method="POST" action="?/convert" use:enhance={busy}>
		<input type="hidden" name="to" value={counted ? 'serial' : 'bulk'} />
		<label class="check"><input type="checkbox" name="sure" value="yes" /> Yes, {counted ? 'give each piece its own label' : 'count it instead'}</label>
		<button class="btn quiet">{counted ? 'Give each piece a label' : 'Count it instead'}</button>
	</form>
</Card>

<RecordParts parts={data.parts} {form} />

<AlsoLinks links={[...data.links, ...(can(data.staff, 'settings') ? [{ label: 'Is this model here twice? Combine the two', href: `/admin/models/${m.id}/combine` }] : [])]} />

<DeleteRecord what="this model" can={data.items.length === 0 && data.booked === 0} also={[st.options.length ? `its ${st.options.length} ${st.options.length === 1 ? "option" : "options"}` : "", data.pictures.length ? `its ${data.pictures.length} ${data.pictures.length === 1 ? "picture" : "pictures"}` : ""].filter(Boolean)} why={data.booked ? 'It has been booked, so it stays for the history.' : 'It still has items. Delete them first: a model with items stays.'} error={(form as { deleteError?: string } | null)?.deleteError} />

<style>
	.about { max-width: var(--measure, 65ch); white-space: pre-line; overflow-wrap: anywhere; margin: 0 0 var(--stack-gap); }
	.model-picture { display: block; max-width: 22rem; margin-bottom: var(--space-4); }
	/* On a desk screen the picture sits beside the facts, not above them. */
	@media (min-width: 64rem) {
		.model-top.has-pic { display: grid; grid-template-columns: 14rem minmax(0, 1fr); gap: var(--space-4); align-items: start; margin-bottom: var(--space-6); }
		.model-top.has-pic .model-picture { margin: 0; }
		.model-top.has-pic :global(.fact-grid) { margin: 0; }
	}
	.model-picture img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: contain; background: var(--pic-bg); border-radius: var(--radius); border: 1px solid var(--line); }
	.stock-row { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: end; }
	.stock-row input { width: 6rem; min-height: var(--control-h); }
	.stock-row label { display: grid; gap: var(--space-1); }
	.inline-form { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: end; }
	.inline-form :global(.field) { margin-bottom: 0; }
	.options { list-style: none; margin: 0 0 var(--space-3); padding: 0; display: grid; gap: var(--space-2); }
	.options li { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: end; }
</style>
