<script lang="ts">
	import { fieldFacts } from '$lib/record-fields';
	import { lower } from '$lib/terms';
	import RecordParts from '$lib/components/RecordParts.svelte';
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { NOTE_MAX } from '$lib/sheets';
	import { STATUS_WORDS, dayText, whenText } from '$lib/format';
	import { dueLong, isLate, shownStatus } from '$lib/item-where';
	import type { FieldView } from '$lib/record-fields';
	import DeleteRecord from '$lib/components/DeleteRecord.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import KitWaits from '$lib/components/KitWaits.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import RecordFields from '$lib/components/RecordFields.svelte';
	import OtherCodes from '$lib/components/OtherCodes.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	let { data, form } = $props();
	const i = $derived(data.item);
	const now = $derived(new Date(data.now));
	const place = $derived({ status: i.status, out_to: data.holder?.out_to, return_at: data.holder?.return_at, dropped_at: data.holder?.dropped_at });
	// The section being edited: a refused save keeps its own open with what was typed; else the address says (?edit=).
	const failed = $derived(
		form as { section?: string; errors?: Record<string, string>; values?: Record<string, string>; optionError?: string; deleteError?: string; replaceError?: string; serialError?: string } | null
	);
	const open = $derived(!data.mayEdit ? '' : failed?.optionError ? 'option' : (failed?.section ?? data.edit));
	const e = $derived(failed?.errors ?? {});
	const typed = (name: string, was: string) => failed?.values?.[name] ?? was;
	const groups = $derived(
		data.fields.reduce<Array<{ id: string; name: string; fields: FieldView[] }>>((out, f) => {
			const g = out.find((x) => x.id === f.plugin);
			if (g) g.fields.push(f);
			else out.push({ id: f.plugin, name: f.pluginName, fields: [f] });
			return out;
		}, [])
	);
	const optionName = $derived(i.option_label || 'Option');
	// Never the id of a box inside it (the Option section holds a box called option).
	const slug = (id: string) => `part-${id.replace(/[^a-z0-9]+/gi, '-')}`;
	const refused = $derived(!!failed?.optionError || (!e.section && Object.keys(e).length > 0));
	// "Saved." is said once: a reload or a bookmark doesn't say it again.
	$effect(() => {
		// `now` is new with every load, so a second save counts too.
		if (data.now && data.saved) setTimeout(() => location.search.includes('saved') && void goto(location.pathname, { shallow: true, replace: true }));
	});

</script>

<svelte:head><title>{i.code} • {data.program.name}</title></svelte:head>

<PageHeader crumbs={[{ href: '/admin/items', label: 'Items' }]}>
	{#snippet heading()}{i.model} <span class="code">{i.code}</span>{/snippet}
	{#snippet status()}<StatusBadge status={shownStatus(place, now)} />{/snippet}
	{#snippet actions()}<a class="btn quiet" href="/admin/labels?item={i.id}"><Icon name="print" />Print its label</a>{#each data.links as l, n (l.href + n)}<a class="btn quiet" href={l.href}>{l.label}</a>{/each}{#if data.holder}<a class={['btn', open && 'quiet']} href="/admin/bookings/{data.holder.booking_id}">Open {lower(data.terms.booking)}</a>{/if}{/snippet}
</PageHeader>

{#if data.saved && !form}<Notice tone="ok" focus>Saved.</Notice>{/if}
{#if data.replaced}<Notice tone="ok" focus title="This one is in place of {data.replaced}">{i.kit ? 'It has its model, location and kit' : 'It has its model and location'}. Its label is new: <a href="/admin/labels?item={i.id}">print it</a> before it goes on the shelf.</Notice>{/if}
<KitWaits waits={data.waits} />
{#if e.section}<Notice tone="error" focus>{e.section}</Notice>{/if}

{#snippet section(id: string, title: string, facts: Snippet, editor: Snippet, add = false)}
	<section class="part" id={slug(id)} aria-labelledby="{slug(id)}-h">
		<div class="part-head">
			<h2 id="{slug(id)}-h">{title}</h2>
			{#if data.mayEdit && open !== id}<a class="part-edit" href="?edit={encodeURIComponent(id)}#{slug(id)}" data-sveltekit-reset="false">{add ? 'Add' : 'Edit'}{' '}<span class="visually-hidden">{title.toLowerCase()}</span></a>{/if}
		</div>
		{#if open === id}{#if refused}<Notice tone="error" focus>Not saved. Check the marked {Object.keys(e).length > 1 ? 'boxes' : 'box'} below.</Notice>{/if}{@render editor()}{:else}{@render facts()}{/if}
	</section>
{/snippet}

{#snippet buttons()}
	<div class="actions"><button class="btn">Save</button><a class="btn quiet" href="/admin/items/{i.id}" data-sveltekit-reset="false">Cancel</a></div>
{/snippet}

{#snippet fact(label: string, value: string | null | undefined, mono = false)}
	<div><dt>{label}</dt><dd class={[mono && value && 'mono', !value && 'unset']}>{value || 'Not set'}</dd></div>
{/snippet}

<div class="record">
	<div class="record-main">
		<!-- Where it is, first: the question an item's page is opened for. -->
		<p class="card whereabouts">
			{#if data.holder}
				<span class="lead">Out with <a href="/admin/bookings/{data.holder.booking_id}">{data.holder.out_to}</a></span>
				<span class={isLate(place, now) ? 'late' : 'muted'}>{data.holder.dropped_at ? `Dropped off ${whenText(data.holder.dropped_at)}, not scanned in yet` : dueLong(data.holder.return_at, now)}</span>
			{:else if i.status === 'in_service'}
				<span class="lead">{i.location ? `In, at ${i.location}` : 'In'}</span>
				{#if data.aside}<span class="muted">Set aside for <a href="/admin/bookings/{data.aside.booking_id}">{data.aside.borrower}</a>, {whenText(data.aside.pickup_at)}</span>
				{:else}<span class="muted">{data.times ? 'Ready to go out' : 'Never been out'}</span>{/if}
			{:else}
				<span class="lead">{STATUS_WORDS[i.status]}</span>
				<span class="muted">It can’t go out until it is back in service.</span>
			{/if}
		</p>

		{#snippet detailFacts()}
			<dl class="facts">
				<div><dt>Model</dt><dd><a href="/admin/models/{i.model_id}">{i.model}</a>{#if !i.kit}<span class="muted" aria-hidden="true">{' • '}</span><a href="/admin/models/{i.model_id}#free-h">When one is free</a>{/if}</dd></div>
				<!-- While it is out, the line above says so; its stored status would only read as a contradiction. -->
				{#if !data.holder}{@render fact('Status', STATUS_WORDS[i.status])}{/if}
				{@render fact('Serial number', i.serial, true)}
				{@render fact('Location', i.location)}
				<div><dt>Other codes</dt><dd class={[!data.others.length && 'unset']}><OtherCodes codes={data.others} /></dd></div>
				<div><dt>Kit</dt><dd class={[!i.kit && 'unset']}>{#if i.kit}<a href="/admin/kits/{i.kit_id}">{i.kit}</a>{:else}Not in a kit{/if}</dd></div>
			</dl>
		{/snippet}
		{#snippet detailForm()}
			<form method="POST" action="?/save#{slug('details')}" use:enhance={busy} data-keep>
				<input type="hidden" name="section" value="details" />
				<div class="fields-grid">
					<Field id="status" label="Status" error={e.status}>
						{#snippet control(a)}
							<!-- svelte-ignore a11y_autofocus -->
							<select name="status" {...a} autofocus={!failed}>
								{#each ['in_service', 'maintenance', 'retired', 'lost'] as st (st)}<option value={st} selected={typed('status', i.status) === st}>{STATUS_WORDS[st]}</option>{/each}
							</select>
						{/snippet}
					</Field>
					<Field id="serial" label="Serial number" error={e.serial}>{#snippet control(a)}<input type="text" name="serial" {...a} maxlength="80" autocomplete="off" defaultValue={typed('serial', i.serial)} />{/snippet}</Field>
					<Field id="location" label="Location" hint="Where it lives, like a cage or a shelf. A new name makes a new location; empty for none." error={e.location}>
						{#snippet control(a)}<input type="text" name="location" {...a} list="locations" maxlength="80" autocomplete="off" defaultValue={typed('location', i.location ?? '')} />{/snippet}
					</Field>
					<Field id="codes" label="Other codes" hint="Codes it also scans as, like a maker’s barcode or an old label. Separate them with commas." error={e.codes}>
						{#snippet control(a)}<input type="text" name="codes" {...a} maxlength="1000" autocomplete="off" spellcheck="false" defaultValue={typed('codes', data.codes)} />{/snippet}
					</Field>
				</div>
				<datalist id="locations">{#each data.locations as l (l.id)}<option value={l.name}></option>{/each}</datalist>
				{@render buttons()}
			</form>
		{/snippet}
		{@render section('details', 'Details', detailFacts, detailForm)}

		{#if data.options.length}
			{#snippet optionFacts()}<dl class="facts">{@render fact(optionName, i.option)}</dl>{/snippet}
			{#snippet optionForm()}
				<form method="POST" action="?/option#{slug('option')}" use:enhance={busy} data-keep>
					<Field id="option-box" label={optionName} hint="A booking that asks for one only takes items of it." error={failed?.optionError}>
						{#snippet control(a)}
							<select name="option" {...a}>
								<option value="" selected={i.option_id === null}>Not set</option>
								{#each data.options as o (o.id)}<option value={o.id} selected={i.option_id === o.id}>{o.name}</option>{/each}
							</select>
						{/snippet}
					</Field>
					{@render buttons()}
				</form>
			{/snippet}
			{@render section('option', optionName, optionFacts, optionForm)}
		{/if}

		{#each groups as g (g.id)}
			{#snippet groupFacts()}<dl class="facts">{#each fieldFacts(g.fields) as f, i (i)}<div><dt>{f.label}</dt><dd class:unset={f.row}>{f.value}</dd></div>{/each}</dl>{/snippet}
			{#snippet groupForm()}
				<form method="POST" action="?/save#{slug(`fields:${g.id}`)}" use:enhance={busy} data-keep class="own-fields">
					<input type="hidden" name="section" value="fields:{g.id}" />
					<RecordFields fields={g.fields} errors={e} values={failed?.values ?? {}} />
					{@render buttons()}
				</form>
			{/snippet}
			{@render section(`fields:${g.id}`, g.name, groupFacts, groupForm)}
		{/each}
	</div>

	<div class="record-side">
		{#if data.picture}<img class="picture" src={data.picture.src} alt="" decoding="async" />{/if}

		{#snippet noteText()}{#if i.notes}<p class="notes">{i.notes}</p>{:else}<p class="muted">No notes.</p>{/if}{/snippet}
		{#snippet noteForm()}
			<form method="POST" action="?/save#{slug('notes')}" use:enhance={busy} data-keep>
				<input type="hidden" name="section" value="notes" />
				<!-- svelte-ignore a11y_autofocus -->
				<div class="field"><textarea name="notes" id="notes-box" aria-labelledby="{slug('notes')}-h" maxlength={NOTE_MAX} autofocus defaultValue={typed('notes', i.notes)}></textarea></div>
				{@render buttons()}
			</form>
		{/snippet}
		{@render section('notes', 'Notes', noteText, noteForm, !i.notes)}

		<section class="part" aria-labelledby="hist-h">
			<div class="part-head"><h2 id="hist-h">History</h2>{#if data.times}<span class="muted">{data.times === 1 ? 'Out once' : `Out ${data.times} times`}</span>{/if}</div>
			{#if data.history.length}
				<ol class="history">
					{#each data.history as h, n (h.booking_id + h.out_at)}
						<li id={moreId(n, data.more)}>
							<a href="/admin/bookings/{h.booking_id}">{h.borrower}<span class="visually-hidden">, {lower(data.terms.booking)} {h.booking_id}</span></a>
							<span class="muted">{dayText(h.out_at)} {h.in_at ? `to ${dayText(h.in_at)}` : 'to now'}</span>
							{#if h.in_how === 'by_hand'}<span class="muted by-hand">Marked back by hand: {h.in_note}</span>{/if}
						</li>
					{/each}
				</ol>
				<ShowMore more={data.more} many="times out" />
			{:else}<EmptyState inline>Never been out.</EmptyState>{/if}
		</section>
	</div>
</div>

<RecordParts parts={data.parts} {form} />

{#if data.mayEdit && !data.holder && (i.status === 'in_service' || i.status === 'maintenance')}
	<Fold title="Replace this item" id="replace" note="A new one in its place" open={!!(failed?.replaceError || failed?.serialError)}>
		{#if failed?.replaceError}<Notice tone="error" focus>{failed.replaceError}</Notice>{/if}
		<p>For one that is worn out, broken for good or lost. The new one gets its model, location{i.kit ? ', kit' : ''} and option, with a label of its own. This one is kept for its history.</p>
		<form method="POST" action="?/replace" use:enhance={busy} class="replace">
			<Field id="replace-why" label="Why it goes">
				{#snippet control(a)}<select name="why" {...a}>{#each Object.entries(data.replaceWhy) as [v, words] (v)}<option value={v} selected={failed?.values?.why === v}>{words}</option>{/each}</select>{/snippet}
			</Field>
			<Field id="replace-serial" label="The new one’s serial number" hint="Leave it empty if it has none." error={failed?.serialError}>
				{#snippet control(a)}<input type="text" name="serial" maxlength="80" autocomplete="off" spellcheck="false" defaultValue={failed?.values?.serial ?? ''} {...a} />{/snippet}
			</Field>
			<button class="btn quiet">Add the new one</button>
		</form>
	</Fold>
{/if}

{#if data.mayEdit}<DeleteRecord what="this item" can={data.times === 0} why="It has been out before, so it stays for the history. Set it to Retired instead." error={failed?.deleteError} />{/if}
