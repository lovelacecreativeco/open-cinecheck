<script lang="ts">
	// Two records of one person: find the other, see what moves, say yes. Plain forms; works without JavaScript.
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import { groupLabel, lower } from '$lib/terms';
	let { data, form } = $props();
	const t = $derived(data.terms);
	const k = $derived(data.keep);
	const o = $derived(data.other);
	const rows = $derived(
		o
			? [
					{ label: 'Name', keep: k.name, other: o.name, after: k.name },
					{ label: 'Email', keep: k.email, other: o.email, after: k.email || o.email },
					{ label: 'Phone', keep: k.phone, other: o.phone, after: k.phone || o.phone },
					{ label: groupLabel(t), keep: k.group, other: o.group, after: k.group || o.group },
					...(k.studentId || o.studentId ? [{ label: 'Student ID', keep: k.studentId, other: o.studentId, after: k.studentId || o.studentId }] : [])
				].filter((r) => r.keep || r.other)
			: []
	);
</script>

<svelte:head><title>Merge {k.name} • {data.program.name}</title></svelte:head>

<PageHeader title="The same person twice" crumbs={[{ href: '/admin/borrowers', label: t.borrowers }, { href: `/admin/borrowers/${k.id}`, label: k.name }]} subtitle="Everything of the other record moves to this one, and the other is deleted." />

{#if form?.message}<Notice tone="error" focus>{form.message}</Notice>{/if}

{#if o}
	<Card title="Make {o.name} (#{o.id}) part of {k.name} (#{k.id})" headingId="m-h" weight="main">
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap" role="group" aria-labelledby="m-h" tabindex="0">
			<table class="stack">
				<thead><tr><th>Detail</th><th>This one, #{k.id}</th><th>The other, #{o.id}</th><th>After</th></tr></thead>
				<tbody>{#each rows as r (r.label)}<tr><th scope="row" class="lead">{r.label}</th><td data-label="This one">{r.keep || 'Blank'}</td><td data-label="The other">{r.other || 'Blank'}</td><td data-label="After"><strong>{r.after || 'Blank'}</strong></td></tr>{/each}</tbody>
			</table>
		</div>
		{#if data.bothIds}<p>Both have a student ID. This one’s stays; the other’s stops working.</p>{/if}
		<p class="moves">{#if data.moves.length}Moves over: {data.moves.map((m) => `${m.what === 'Bookings' ? lower(t.bookings) : m.what} (${m.n})`).join(', ')}.{:else}Nothing else is kept under the other record.{/if} Notes are joined. If they were signed in on the other record, they sign in again.</p>
		<form method="POST" use:enhance={busy}>
			<input type="hidden" name="with" value={o.id} />
			<label class="choice" for="sure"><input type="checkbox" id="sure" name="sure" value="yes" required /> Yes, make them one. It can’t be undone.</label>
			<div class="acts"><button class="btn danger">Merge them</button><a class="btn quiet" href="/admin/borrowers/{k.id}/merge">Choose someone else</a></div>
		</form>
	</Card>
{:else}
	<Card title="Find the other record" headingId="f-h">
		<form method="GET" role="search">
			<Field id="q" label="Name or email">{#snippet control(a)}<input type="search" name="q" required defaultValue={data.q || k.name} {...a} />{/snippet}</Field>
			<button class="btn quiet">Find</button>
		</form>
		{#if data.found.length}
			<ul class="plain found">{#each data.found as p (p.id)}<li><a href="?with={p.id}">{p.name}</a> <span class="muted">#{p.id}{p.email ? ` • ${p.email}` : ''}{p.group_name ? ` • ${p.group_name}` : ''}</span></li>{/each}</ul>
		{:else if data.q}<EmptyState inline>No other {lower(t.borrower)} has that name or email.</EmptyState>{/if}
	</Card>
{/if}

<style>
	/* On a phone each row is a block: its name stands over the three values, in line with them. */
	@media (max-width: 40rem) { th[scope='row'] { display: block; padding: 0 0 var(--space-1); border: 0; } }
	.moves { margin-top: var(--space-3); }
	.found { margin-top: var(--space-4); }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-3); }
</style>
