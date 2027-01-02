<script lang="ts">
	// Bringing a table in: choose a file or paste the rows, or start from the template.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import { n } from './words';
	import type { PageProps } from './$types';
	let { data }: Pick<PageProps, 'data'> = $props();
	const spec = $derived(data.spec);
	/** A file of more than a few hundred rows takes seconds to check: the button says how many while it waits
	 * . Lines, less the header; a quoted value over two lines makes it a row high, so it says "about". */
	let fileRows = $state(0);
	async function countRows(e: Event) {
		const file = (e.currentTarget as HTMLInputElement).files?.[0];
		fileRows = 0;
		if (!file || file.size < 20_000) return;
		const text = await file.text();
		let lines = 0;
		for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
		if (text.length && text.charCodeAt(text.length - 1) !== 10) lines++;
		fileRows = Math.max(0, lines - 1);
	}
</script>

{#snippet file(label: string)}
	<div class="field">
		<label for="file">{label}</label>
		<input type="file" id="file" name="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" onchange={countRows} />
	</div>
{/snippet}
{#snippet paste(label: string, hint: string)}
	<div class="field">
		<label for="csv">{label}</label>
		<textarea id="csv" name="csv" rows={data.sheet === 'items' ? 8 : 4} aria-describedby="csv-hint"></textarea>
		<p class="hint" id="csv-hint">{hint}</p>
	</div>
{/snippet}

<section class="card" aria-labelledby="in-h">
	<h2 id="in-h">Bring in {spec.many}</h2>
	<form method="POST" action={`?sheet=${data.sheet}&/check`} enctype="multipart/form-data" use:enhance={busy} class="bring">
		<input type="hidden" name="sheet" value={data.sheet} />
		{#if data.sheet === 'items'}
			{@render paste('Paste your gear list', 'One thing on a line, with how many: “12 C-stands” or “C-stand, 12”. Rows copied from a spreadsheet work too, with their headings.')}
			{@render file('Or choose a CSV file')}
		{:else}
			{@render file('Choose a CSV file')}
			{@render paste('Or paste the rows', 'Copied from a spreadsheet, with the headings on top.')}
		{/if}
		<button class="btn" data-busy={fileRows > 0 ? `Checking about ${n(fileRows, 'row')}…` : 'Checking…'}><Icon name="check" />Check it</button>
		<p class="hint">You see what it would add and change first. Nothing is saved until you press Apply.</p>
	</form>
	<Fold title="Use the template, or export what is here" level={3} tone="quiet">
		<p>It has all the columns, with made-up rows. Fill it in with any spreadsheet app and save it as CSV. <a href="#sheet-h">What each column means</a></p>
		<p class="next">
			<a class="btn quiet" href="/admin/sheets/{spec.key}/template.csv" download><Icon name="import" />Download the template</a>
			<a class="btn quiet" href="/admin/sheets/{spec.key}/export.csv" download>Export all {spec.many}</a>
			<a class="btn quiet" href="/admin/sheets/{spec.key}/export.xlsx" download>As an Excel file</a>
		</p>
		{#if data.sheet !== 'categories'}<p class="hint">{data.movingIn}</p>{/if}
	</Fold>
	{#if data.rows > data.maxRows}<Notice tone="warn"><p>There are {data.rows.toLocaleString('en-US')} {spec.many} here. The export has them all, but one file brings in at most {data.maxRows.toLocaleString('en-US')} rows ({data.maxMb} MB), so split it before bringing it back.</p></Notice>{/if}
</section>

<style>
	.next { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.bring { max-width: 44rem; margin: var(--space-3) 0 var(--space-4); }
	.bring .hint { margin: var(--space-2) 0 0; }
	@media (max-width: 40rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
</style>
