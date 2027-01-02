<script lang="ts">
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import { lower, siteWords } from '$lib/terms';
	import { whenText, plural as n } from '$lib/format';
	let { data, form } = $props();
	const p = $derived(form && 'preview' in form ? form.preview : null);
	const errProblems = $derived(((form as { problems?: Array<{ line: number; message: string }> } | null)?.problems ?? []));
</script>

<svelte:head><title>Import {lower(data.terms.gear)} • {data.program.name}</title></svelte:head>

<PageHeader title="Short {lower(data.terms.gear)} list">
	{#snippet sub()}Save your spreadsheet as CSV. Columns: <b>name</b> (required), <b>category</b>, <b>serial</b>, <b>quantity</b>, <b>kit</b>. You see a preview first, and nothing is saved until you press Import. Rows pasted straight from Excel or Google Sheets work too. {siteWords('To export, or to bring in kits, borrowers or bookings, use', data.terms)} <a href="/admin/sheets">Spreadsheets</a>.{/snippet}
</PageHeader>

{#if !data.done && !p}
	<Notice tone="info" title="There is a newer way to do this">
		<p>The Items spreadsheet reads the same file, asks what it isn’t sure of, and can change items too. This page stays so an earlier import can be undone. <a href="/admin/sheets?sheet=items">Open the Items spreadsheet</a></p>
	</Notice>
{/if}
{#if data.done}
	<Notice tone={data.undone ? 'info' : 'ok'} focus>
		{#if data.done.undone_at}
			<h2>Import undone.</h2>
			<p>{data.done.items - data.done.left} of {data.done.items} items were taken off again.{#if data.done.left}{' '}{data.done.left} stayed because they have already been out on a {lower(data.terms.booking)}.{/if}</p>
			<p class="actions"><a class="btn" href="/admin/import">Import a file</a></p>
		{:else}
			<h2>Imported.</h2>
			<p>{n(data.done.items, 'item', 'items')}, {n(data.done.models, 'new model', 'new models')} and {n(data.done.kits, 'new kit', 'new kits')}.{#if data.done.skipped}{' '}{data.done.skipped} rows were skipped.{/if}</p>
			<p class="actions"><a class="btn" href="/admin/labels"><Icon name="print" />Print their labels</a> <a href="/admin/models">See the {lower(data.terms.gear)}</a></p>
			<form method="POST" action="?/undo" use:enhance={busy} class="undo">
				<input type="hidden" name="import" value={data.done.id} />
				<label class="choice" for="sure-undo-{data.done.id}"><input type="checkbox" id="sure-undo-{data.done.id}" name="sure" value="yes" required /> Yes, take these items off</label>
				<button class="btn quiet">Undo this import</button>
				<span class="hint">{data.done.stuck ? `Takes off the items that haven’t been out yet; ${data.done.stuck} have, so they stay.` : 'Takes off everything it added.'}</span>
			</form>
		{/if}
	</Notice>
{/if}
{#if form && 'error' in form && form.error}
	<Notice tone="error" focus>
		<p>{form.error}</p>
		{#if errProblems.length}
			<ul>{#each errProblems.slice(0, 20) as pr, i (i)}<li>Row {pr.line}: {pr.message}</li>{/each}</ul>
		{/if}
	</Notice>
{/if}

{#if p}
	<!-- svelte-ignore a11y_autofocus -->
	<section class="card" aria-labelledby="prev-h" tabindex="-1" autofocus>
		<h2 id="prev-h">Check this before importing</h2>
		<p>This will add <b>{n(p.items, 'item', 'items')}</b> of <b>{n(p.models.length, 'model', 'models')}</b>{#if p.kits.length}{' '}in <b>{n(p.kits.length, 'kit', 'kits')}</b>{/if}{#if p.categories.length}, and {n(p.categories.length, 'new category', 'new categories')} ({p.categories.join(', ')}){/if}. Nothing is saved until you press Import.</p>
		{#if form && 'columns' in form && form.columns}
			<p class="hint">Read: {form.columns.read.join(', ')}.{#if form.columns.ignored.length}{' '}Left out: {form.columns.ignored.join(', ')}.{/if}</p>
		{/if}
		{#if form?.problems?.length}
			<Notice tone="warn" title="{form.problems.length} {form.problems.length === 1 ? 'row' : 'rows'} will be skipped">
				<ul>{#each form.problems.slice(0, 20) as pr, i (i)}<li>Row {pr.line}: {pr.message}</li>{/each}</ul>
			</Notice>
		{/if}
		<div class="table-wrap">
			<table class="stack">
				<thead><tr><th>Model</th><th>Category</th><th class="num">Items to add</th><th>What happens</th></tr></thead>
				<tbody>
					{#each p.models as m (m.name)}
						<tr><td class="lead">{m.name}</td><td data-label="Category">{m.category || '—'}</td><td class="num" data-label="Items to add">{m.items}</td><td data-label="What happens">{m.isNew ? 'New model' : 'Adds to an existing model'}</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#if p.kits.length}
			<h3 class="kits-h">Kits</h3>
			<ul>{#each p.kits as k (k.name)}<li>{k.name} <span class="muted">({k.kitModel}, {k.items} items{k.isNew ? '' : ', adds to an existing kit'})</span></li>{/each}</ul>
		{/if}
		<form method="POST" action="?/apply" use:enhance={busy} class="actions">
			<textarea name="csv" hidden>{form?.csv}</textarea>
			<button class="btn"><Icon name="import" />Import {n(p.items, 'item', 'items')}</button>
			<a class="btn quiet" href="/admin/import">Start over</a>
		</form>
	</section>
{:else}
	<form method="POST" action="?/check" enctype="multipart/form-data" use:enhance={busy} class="card">
		<div class="field">
			<label for="file">CSV file</label>
			<input type="file" id="file" name="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" />
		</div>
		<div class="field">
			<label for="csv">Or paste the rows, with the headings on top</label>
			<textarea id="csv" name="csv" rows="4"></textarea>
		</div>
		<div class="actions">
			<button class="btn"><Icon name="check" />Check it</button>
			<a href="/admin/import/template.csv">Download a sample CSV</a>
		</div>
	</form>
{/if}

{#if data.recent.length}
	<Card title="Recent imports" headingId="recent-h">
		<p class="hint">An import can be undone until its items have been out on a {lower(data.terms.booking)}; items that have been out always stay.</p>
		<ul class="plain recent">
			{#each data.recent as r (r.id)}
				<li>
					<span><b>{whenText(r.created_at)}</b> • {n(r.left, 'item', 'items')} still here{#if r.stuck}{' '}({r.stuck} have been out and stay){/if}</span>
					<form method="POST" action="?/undo" use:enhance={busy}>
						<input type="hidden" name="import" value={r.id} />
						<label class="choice" for="sure-undo-{r.id}"><input type="checkbox" id="sure-undo-{r.id}" name="sure" value="yes" required /> Yes, take them off</label>
						<button class="btn quiet small" aria-label="Undo the import of {whenText(r.created_at)}">Undo</button>
					</form>
				</li>
			{/each}
		</ul>
	</Card>
{/if}

<style>
	.recent { list-style: none; margin: 0; padding: 0; }
	.recent li { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.recent li:last-child { border-bottom: 0; }
	.recent form { display: flex; align-items: center; gap: var(--space-2); }
	.kits-h { margin-top: var(--space-4); }
	.recent .choice, .undo .choice { margin: 0; }
	.undo { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-3); }
</style>
