<script lang="ts">
	// Locations, in the order to walk them in, with how many items each holds and a link to them on the Items list. Plain forms: works
	// without JavaScript.
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	let { data, form } = $props();
	type F = { which?: string; error?: string; name?: string; ok?: boolean; message?: string } | null;
	const f = $derived(form as F);
	const editing = $derived(data.editing);
	const saved = $derived(Number(page.url.searchParams.get('saved')) || 0);
	const err = $derived(f?.which === (editing ? 'rename' : 'add') ? f.error : undefined);
</script>

<svelte:head><title>Locations • {data.program.name}</title></svelte:head>

<PageHeader title="Locations" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}Where gear lives: a cage, a shelf, a room. Put them in the order you walk them in, with Move up and Move down under Change: pull lists go by it. Set an item’s on its page, on the Items list with “Change several at once”, or with the Items spreadsheet’s location column.{data.isAdmin ? '' : ' Only an administrator can change the list.'}{/snippet}
</PageHeader>

{#if saved}<Notice tone="ok" focus><p>Saved.</p></Notice>{/if}
{#if f?.which === 'remove'}<Notice tone={f.ok ? 'ok' : 'error'} focus><p>{f.ok ? f.message : f.error}</p></Notice>{/if}

{#if data.locations.length}
	<Card title="{data.more.total} {data.more.total === 1 ? 'location' : 'locations'}" headingId="list-h">
		<ul class="plain places">
			{#each data.locations as l, n (l.id)}
				<li id="loc-{l.id}">
					<strong><span class="muted n">{n + 1}.</span> {l.name}</strong>
					<a class="muted" href="/admin/items?location={l.id}">{l.items} {l.items === 1 ? 'item' : 'items'}</a>
					{#if l.counted}<a class="muted" href="/admin/models?location={l.id}">{l.counted} counted {l.counted === 1 ? 'model' : 'models'}</a>{/if}
					{#if data.isAdmin}
						<details>
							<summary>Change<span class="visually-hidden">{' '}{l.name}</span></summary>
							<div class="acts">
							<a class="btn quiet small" href="/admin/settings/locations?edit={l.id}#form-h">Rename {l.name}</a>
							{#if data.more.total > 1}
								<form method="POST" action="?/move" use:enhance={busy} class="move">
									<input type="hidden" name="id" value={l.id} />
									<button class="btn quiet small" name="way" value="up" disabled={n === 0}>Move up<span class="visually-hidden">: {l.name}</span></button>
									<button class="btn quiet small" name="way" value="down" disabled={n === data.more.total - 1}>Move down<span class="visually-hidden">: {l.name}</span></button>
								</form>
							{/if}
							<form method="POST" action="?/remove" use:enhance={busy} class="remove">
								<input type="hidden" name="id" value={l.id} />
								<label class="choice" for="sure-{l.id}"><input type="checkbox" id="sure-{l.id}" name="sure" value="yes" required /> Yes, remove it</label>
								<button class="btn quiet danger small">Remove {l.name}</button>
							</form>
							</div>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
		<ShowMore more={data.more} many="locations" />
	</Card>
{:else}
	<EmptyState plain title="No locations yet">Add one below, or type one on an item’s page: a new name makes a new location.</EmptyState>
{/if}

{#if data.isAdmin}
	<Card title={editing ? `Rename ${editing.name}` : 'Add a location'} headingId="form-h">
		{#key (editing?.id ?? 0) + (f?.which ?? '')}
			<form method="POST" action={editing ? '?/rename' : '?/add'} use:enhance={busy}>
				{#if editing}<input type="hidden" name="id" value={editing.id} />{/if}
				<Field id="name" label="Name" hint="Like “Cage A” or “Room 104, shelf 3”." error={err}>
					{#snippet control(a)}<input type="text" name="name" {...a} maxlength="80" autocomplete="off" defaultValue={err ? (f?.name ?? '') : (editing?.name ?? '')} />{/snippet}
				</Field>
				<div class="acts">
					<button class="btn">{editing ? 'Save the name' : 'Add this location'}</button>
					{#if editing}<a class="btn quiet" href="/admin/settings/locations">Cancel</a>{/if}
				</div>
			</form>
		{/key}
	</Card>
{/if}

<style>
	.places { list-style: none; margin: 0; padding: 0; }
	/* One line to a place; renaming and removing it wait behind Change. */
	.places li { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); align-items: center; min-height: max(2.75rem, var(--target)); border-bottom: 1px solid var(--line); }
	.places li:last-child { border-bottom: 0; }
	.places li > strong { overflow-wrap: anywhere; }
	.n { font-weight: 400; font-variant-numeric: tabular-nums; }
	.places details { margin-left: auto; }
	.places details[open] { flex: 1 1 100%; margin: 0; padding-bottom: var(--space-3); }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.move { display: flex; gap: var(--space-2); }
	.remove { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
</style>
