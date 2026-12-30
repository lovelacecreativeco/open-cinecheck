<script lang="ts">
	// Custom fields, grouped by what they are kept on. Each shows its kind of answer, its spreadsheet column and how
	// many records have a value; an administrator adds, changes and removes them. Plain forms: works without JavaScript.
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { busy } from '$lib/busy';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	let { data, form } = $props();
	type F = { which?: string; id?: number; errors?: Record<string, string>; values?: Record<string, string | boolean>; message?: string; ok?: boolean } | null;
	const f = $derived(form as F);
	const KINDS = $derived([
		{ key: 'item', label: 'Items', one: 'item', example: 'Brand, Location, Purchase date' },
		{ key: 'model', label: 'Models', one: 'model', example: 'Maker’s link, Insurance class' },
		{ key: 'kit_model', label: 'Kit models', one: 'kit model', example: 'Case size' },
		{ key: 'borrower', label: data.terms.borrowers, one: data.terms.borrower.toLowerCase(), example: 'Year, Emergency contact' }
	] as const);
	const editing = $derived(data.editing);
	const formFor = $derived(editing ? 'change' : 'add');
	const errs = $derived(f?.which === formFor ? (f.errors ?? {}) : {});
	const typed = (k: string, d: string) => String(f?.which === formFor ? (f.values?.[k] ?? d) : d);
	const savedId = $derived(Number(page.url.searchParams.get('saved') || page.url.searchParams.get('added')) || 0);
	const labels = { entity: 'Kept on', label: 'Name', type: 'Answer', choices: 'Choices', hint: 'Hint' };
	let type = $derived(editing?.type ?? typed('type', 'text'));
</script>

<svelte:head><title>Custom fields • {data.program.name}</title></svelte:head>

<PageHeader title="Custom fields" crumbs={[{ href: '/admin/settings', label: 'Settings' }]}>
	{#snippet sub()}Details you keep beyond the built-in ones, like a brand or a purchase date. Each shows on the record’s page, in its list’s “Change several at once”, and as a column of its spreadsheet.{data.isAdmin ? '' : ' Only an administrator can change them.'}{/snippet}
</PageHeader>

{#if savedId}<Notice tone="ok" focus><p>Saved.</p></Notice>{/if}
{#if f?.which === 'remove'}<Notice tone={f.ok ? 'ok' : 'error'} focus><p>{f.message}</p></Notice>{/if}

{#if !data.fields.length}
	<EmptyState plain title="No custom fields yet">Add one below, or bring them in with a spreadsheet: a column the sheet doesn’t know can become one.</EmptyState>
{/if}

{#each KINDS as k (k.key)}
	{@const mine = data.fields.filter((x) => x.entity === k.key)}
	{#if mine.length}
		<Card title={k.label} headingId="kind-{k.key}">
			<ul class="plain fields">
				{#each mine as x (x.id)}
					<li id="field-{x.id}">
						<strong>{x.label}</strong>
						<span class="muted">• {data.types[x.type]}{x.type === 'select' ? `: ${x.options.map((o) => o.label).join(', ')}` : ''} • column <code>{x.key}</code> • {data.use[x.id] ?? 0} with a value{x.listColumn ? ' • in the list' : ''}</span>
						{#if x.hint}<p class="hint">{x.hint}</p>{/if}
						{#if data.isAdmin}
							<div class="acts">
								<a class="btn quiet small" href="/admin/settings/fields?edit={x.id}#form-h">Change {x.label}</a>
								<form method="POST" action="?/remove" use:enhance={busy} class="remove">
									<input type="hidden" name="id" value={x.id} />
									<label class="choice" for="sure-{x.id}"><input type="checkbox" id="sure-{x.id}" name="sure" value="yes" required /> Yes, remove it and its values</label>
									<button class="btn quiet danger small">Remove {x.label}</button>
								</form>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</Card>
	{/if}
{/each}

{#if data.isAdmin}
	<Card title={editing ? `Change ${editing.label}` : 'Add a field'} headingId="form-h">
		<ErrorSummary errors={errs} {labels} />
		{#key formFor + (editing?.id ?? '') + (f?.which ?? '')}
			<form method="POST" action={editing ? '?/change' : '?/add'} use:enhance={busy}>
				{#if editing}
					<input type="hidden" name="id" value={editing.id} />
					<p class="hint">Kept on {KINDS.find((k) => k.key === editing.entity)?.label.toLowerCase()} • {data.types[editing.type]} • column <code>{editing.key}</code>. These stay as they are, so its values and spreadsheet column keep working.</p>
				{:else}
					<Field id="entity" label="Kept on" error={errs.entity}>
						{#snippet control(a)}
							<select name="entity" {...a}>
								{#each KINDS as k (k.key)}<option value={k.key} selected={typed('entity', 'item') === k.key}>{k.label} (like {k.example})</option>{/each}
							</select>
						{/snippet}
					</Field>
				{/if}
				<Field id="label" label="Name" hint="As people read it, like “Purchase date”." error={errs.label}>
					{#snippet control(a)}<input type="text" name="label" {...a} defaultValue={typed('label', editing?.label ?? '')} maxlength="60" autocomplete="off" />{/snippet}
				</Field>
				{#if !editing}
					<Field id="type" label="Answer" error={errs.type}>
						{#snippet control(a)}
							<select name="type" {...a} bind:value={type}>
								{#each Object.entries(data.types) as [v, w] (v)}<option value={v}>{w}</option>{/each}
							</select>
						{/snippet}
					</Field>
				{/if}
				<!-- Shown for a pick list; without JavaScript it is always there, and ignored for other answers. -->
				<div class:js-hide={type !== 'select'}>
					<Field id="choices" label="Choices" hint="For “One of a list”: one per line." error={errs.choices}>
						{#snippet control(a)}<textarea name="choices" maxlength="4000" {...a} rows="4">{typed('choices', editing?.options.map((o) => o.label).join('\n') ?? '')}</textarea>{/snippet}
					</Field>
				</div>
				<Field id="hint" label="Hint" hint="Optional: a line under the box saying what to write." error={errs.hint}>
					{#snippet control(a)}<input type="text" name="hint" {...a} defaultValue={typed('hint', editing?.hint ?? '')} maxlength="200" autocomplete="off" />{/snippet}
				</Field>
				<label class="check" for="list_column"><input type="checkbox" id="list_column" name="list_column" value="yes" defaultChecked={f?.which === formFor ? !!f.values?.listColumn : !!editing?.listColumn} /> Show it as a column in the list</label>
				<div class="acts">
					<button class="btn">{editing ? 'Save changes' : 'Add this field'}</button>
					{#if editing}<a class="btn quiet" href="/admin/settings/fields">Cancel</a>{/if}
				</div>
			</form>
		{/key}
	</Card>
{/if}

<style>
	.fields { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
	.fields .hint { margin: var(--space-1) 0 0; }
	.acts { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-2); }
	.remove { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	:global(.js) .js-hide { display: none; }
</style>
