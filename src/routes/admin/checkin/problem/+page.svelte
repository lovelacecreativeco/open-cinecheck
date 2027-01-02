<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { problemHref } from '$lib/stock';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	let { data, form } = $props();
	const u = $derived(data.unit);
	const word = $derived(data.terms.booking.toLowerCase());
	const what = $derived(form?.what || data.what);
	const short = $derived((form as { short?: Array<{ id: number; borrower: string; needs: number; free: number }> } | null)?.short ?? []);
</script>

<svelte:head><title>Damaged or missing: {u?.code ?? 'which one?'} • {data.program.name}</title></svelte:head>

{#if !u}
	<PageHeader title="Which one is missing or damaged?" crumbs={[{ href: '/admin/bookings', label: data.terms.bookings }, { href: `/admin/bookings/${data.bookingId}`, label: `#${data.bookingId}` }]} subtitle="What is still out on this {word}." />
	<ul class="card which">{#each data.which as x (x.itemId)}<li><a href={problemHref(x.itemId, data.bookingId, null)}>{x.model} <span class="code">{x.code}</span></a></li>{/each}</ul>
{:else}
<PageHeader title="{u.model} ({u.code})" crumbs={data.bookingId ? [{ href: '/admin/bookings', label: data.terms.bookings }, { href: `/admin/bookings/${data.bookingId}`, label: `#${data.bookingId}` }] : [{ href: '/admin/checkin', label: 'Check in' }]} subtitle={u.out_on ? `Still out with ${u.borrower}` : undefined} />

{#if form?.ok}
	<Notice tone="ok" focus>{form.message}</Notice>
	{#if short.length}
		<Notice tone="warn" title="Not enough left for {short.length === 1 ? `a ${word}` : `${short.length} ${data.terms.bookings.toLowerCase()}`} ahead">
			<ul class="short">{#each short as s (s.id)}<li><a href="/admin/bookings/{s.id}">#{s.id}, {s.borrower}</a>: needs {s.needs}, {s.free} free</li>{/each}</ul>
		</Notice>
	{/if}
	<p class="next">
		<a class="btn" href={data.bookingId ? `/admin/bookings/${data.bookingId}` : '/admin/checkin'}>{data.bookingId ? `Back to ${word} #${data.bookingId}` : 'Check in the next one'}</a>
		{#if data.link}<a class="btn quiet" href={data.link.href}>{data.link.label}</a>{/if}
		<a href="/admin/items/{u.id}">Open {u.code}</a>
	</p>
{:else}
	{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}
	<form method="POST" use:enhance={busy} class="card">
		{#if data.bookingId}<input type="hidden" name="booking" value={data.bookingId} />{/if}
		<fieldset>
			<legend>What happened?</legend>
			<label class="choice"><input type="radio" name="what" value="damaged" checked={what === 'damaged'} required /> <span>It’s back, damaged<span class="hint">Marked in maintenance{u.out_on ? ' and checked in' : ''}.</span></span></label>
			<label class="choice"><input type="radio" name="what" value="missing" checked={what === 'missing'} required /> <span>It didn’t come back<span class="hint">Marked lost{u.out_on ? `, and taken off the ${word}` : ''}. If it turns up, set it back in service on its page.</span></span></label>
		</fieldset>
		<Field id="note" label="What’s wrong" optional hint="Kept in the item’s notes.">{#snippet control(a)}<input type="text" name="note" maxlength="250" {...a} defaultValue={form?.note ?? ''} />{/snippet}</Field>
		<button class="btn">Save</button>
	</form>
{/if}
{/if}

<style>
	.which { list-style: none; }
	.which li + li { border-top: 1px solid var(--line); }
	.which a { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-2); min-height: var(--target); }
	fieldset { border: 0; margin: 0 0 var(--space-4); padding: 0; }
	legend { font-weight: var(--weight-semibold); padding: 0; margin-bottom: var(--space-2); }
	.choice + .choice { margin-top: var(--space-2); }
	.choice .hint { display: block; margin: 0; }
	.next { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
	.short { margin: 0; padding-left: var(--space-4); }
</style>
