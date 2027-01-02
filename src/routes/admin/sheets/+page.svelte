<script lang="ts">
	// Spreadsheets, one box: paste or choose a file, then check it. After a check the answer
	// leads with what it will do and the Apply button (kept on screen while the rows below are read); the row list,
	// the problems past the first few and the column spec are folded.
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Fold from '$lib/components/ui/Fold.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import type { SheetPlan } from '$lib/server/sheets';
	import { anA, n, rowsText } from './words';
	import type { SheetAnswer } from './words';
	import Questions from './Questions.svelte';
	import Done from './Done.svelte';
	import Match from './Match.svelte';
	import Pictures from './Pictures.svelte';
	import Rows from './Rows.svelte';
	import Bring from './Bring.svelte';
	import Columns from './Columns.svelte';
	import Recent from './Recent.svelte';
	let { data, form } = $props();
	/** Names said to be a model of their own, or no heading: they stay unticked after the numbers are worked out again. */
	const apart = $derived((form as { apart?: string[] } | null)?.apart ?? (form as { plan?: SheetPlan } | null)?.plan?.maybe ?? []);
	const f = $derived(form as SheetAnswer);
	const plan = $derived(f?.plan && f.sheet === data.sheet ? f.plan : null);
	const spec = $derived(data.spec);
	const titleOf = (k: string) => data.sheets.find((s) => s.key === k)?.title ?? k;
	const FIRST = 8;
	const total = $derived(plan ? (plan.problemTotal ?? plan.problems.length) : 0);
	/** A plain list was given a heading row, so its lines are one row lower there. */
	const up = $derived(plan?.list ? 1 : 0);
	const where = (line: number) => (line > 1 ? `${plan?.list ? 'Line' : 'Row'} ${line - up}` : 'The file');
	/** A count column (quantity, qty, count) on a sheet of one row per thing. */
	const countCol = $derived(plan && data.sheet === 'kits' ? (plan.columns.ignored.find((c) => /^(quantity|qty|count|how many|amount|number of)/i.test(c.trim())) ?? null) : null);
	/** The page asks something Apply has to hear (the form "ticks"). */
	const asks = $derived(!!(plan?.titles?.length || plan?.alike?.length || plan?.countable?.length) && data.isAdmin);
	const adds = $derived(plan?.also ?? []);
	const doable = $derived(!!plan && !f?.looksLike && plan.added + plan.changed > 0);
	/** The answer's heading takes focus as it appears (the page lands on it, and a screen reader starts there). */
	function land(el: HTMLElement) {
		if (!f?.error) requestAnimationFrame(() => el.focus());
	}
	/** Headings read as a column by another name (“Asset Tag” as code): shown so a wrong guess can be put right. */
	/** A column read, by its name on the page: "Qty as Quantity", or "Day rate". */
	const readAs = (r: string) => {
		const at = r.split(' as '), key = at.pop()!;
		const label = [...spec.columns, ...data.onModel].find((c) => c.key === key)?.label ?? key;
		return at.length && at.join(' as ').toLowerCase() !== label.toLowerCase() ? `${at.join(' as ')} as ${label}` : label;
	};
	/** A tick changed since the numbers beside Apply were worked out. */
	let stale = $derived.by(() => { void plan; return false; });
	/** More rows with a problem than rows that do something: no "Ready to apply" over a file that mostly stays out. */
	const mostlyOut = $derived(!!plan && total > plan.doing);
	/** Status words the file used that the sheet doesn't, one per column and word (the matching step). */
	const unknownWords = $derived(plan ? Object.entries(plan.unknown ?? {}).flatMap(([col, ws]) => ws.map((said) => ({ col, said }))) : []);
</script>

<svelte:head><title>Spreadsheets • {data.program.name}</title></svelte:head>

<PageHeader title="Spreadsheets" class="sheets-head">
	{#snippet sub()}Bring a table in from a CSV file, or take one out.{/snippet}
</PageHeader>

<Tabs label="Sheets" tabs={data.sheets.map((s) => ({ href: `/admin/sheets?sheet=${s.key}`, label: s.title, current: s.key === data.sheet }))} />

<Done {data} />
{#if f?.undid}
	<Notice tone="info" focus>
		<h2>Import undone, with some things kept.</h2>
		<p>{n(f.undid.removed, 'record')} taken off and {n(f.undid.restored, 'value')} put back. {n(f.undid.kept, 'record or value', 'records or values')} stayed as {f.undid.kept === 1 ? 'it is' : 'they are'}:</p>
		<ul class="problems">{#each f.undid.notes as why, i (i)}<li>{why}</li>{/each}</ul>
		<p class="hint">Change those by hand if they still need to go back.</p>
	</Notice>
{/if}

{#if f?.error}
	<Notice tone="error" focus><p>{f.error}</p></Notice>
{/if}

{#if plan}
	<section class="card result" aria-labelledby="prev-h">
		{#if f?.looksLike}
			<!-- svelte-ignore a11y_autofocus -->
			<h2 id="prev-h" tabindex="-1" autofocus={!f?.error} use:land>This doesn’t look like {anA(spec.title)} {spec.title} sheet</h2>
			<p>Its columns match the <b>{titleOf(f.looksLike)}</b> sheet. Nothing was saved.</p>
			<p class="next">
				<a class="btn" href="/admin/sheets?sheet={f.looksLike}#in-h">Open the {titleOf(f.looksLike)} sheet</a>
				<a class="btn quiet" href="/admin/sheets?sheet={data.sheet}">Start over</a>
			</p>
			<p class="hint">Choose the same file again there.</p>
			{#if plan.check}
				<form method="POST" action={`?sheet=${data.sheet}&/anyway`} use:enhance={busy} class="anyway">
					<input type="hidden" name="check" value={plan.check} />
					<button class="btn quiet" data-busy="Checking…">Check it as {anA(spec.title)} {spec.title} sheet anyway</button>
				</form>
			{/if}
		{:else if !doable && !total}
			<!-- svelte-ignore a11y_autofocus -->
			<h2 id="prev-h" tabindex="-1" autofocus={!f?.error} use:land>No changes: this file matches what is here</h2>
			<p>{plan.same === 0 ? 'The file has a header and no rows under it. There is nothing to apply.' : plan.same === 1 ? 'Its one row is here already as it is. There is nothing to apply.' : `All ${n(plan.same, 'row')} are here already as they are. There is nothing to apply.`}</p>
			<p class="next"><a class="btn quiet" href="/admin/sheets?sheet={data.sheet}">Start over</a></p>
		{:else if !doable}
			<!-- svelte-ignore a11y_autofocus -->
			<h2 id="prev-h" tabindex="-1" autofocus={!f?.error} use:land>Nothing to bring in yet</h2>
			<p>{n(total, 'problem')} on {rowsText(plan.problems.map((p) => p.line), !!plan.list) || 'the file'}{plan.same ? `, and ${n(plan.same, 'row')} ${plan.same === 1 ? 'is' : 'are'} here already` : ''}. Fix {total === 1 ? 'it' : 'them'} in the spreadsheet and check it again.</p>
			<Questions {data} {form} {plan} {doable} bind:stale {apart} {unknownWords} />
			<p class="next"><a class="btn quiet" href="/admin/sheets?sheet={data.sheet}">Start over</a></p>
		{:else}
			<!-- svelte-ignore a11y_autofocus -->
			<h2 id="prev-h" tabindex="-1" autofocus={!f?.error} use:land>{mostlyOut ? 'Most of this file would stay out' : 'Ready to apply'}</h2>
			<Questions {data} {form} {plan} {doable} bind:stale {apart} {unknownWords} />
			<div class="bar">
				<p class="sum">
					{#if stale}<span class="muted">Before your ticks: </span>{/if}<b class:muted={stale}>Adds {plan.pieces ? [plan.added > plan.pieces ? n(plan.added - plan.pieces, spec.one, spec.many) : '', `${n(plan.pieces, 'counted piece')}`].filter(Boolean).join(' and ') : n(plan.added, spec.one, spec.many)}, changes {plan.changed.toLocaleString('en-US')}</b>{#if total}{' '}<span class="left">• {n(total, 'problem')} on {rowsText(plan.problems.map((p) => p.line), !!plan.list) || 'the file'}, left out</span><span class="left-short">{' '}• <a href="#prob-h">{total <= 5 ? `${rowsText(plan.problems.map((p) => p.line), !!plan.list) || 'the file'} left out` : `${total.toLocaleString('en-US')} left out`}</a></span>{/if}
				</p>
				<form method="POST" action={`?sheet=${data.sheet}&/apply`} use:enhance={busy} class="go">
					<input type="hidden" name="sheet" value={data.sheet} />
					{#if plan.check}<input type="hidden" name="check" value={plan.check} />{/if}
					<!-- With a question on the page, Apply sends its ticks too: what is ticked is what happens. -->
					{#if plan.check}<button class="btn" data-busy="Applying…" class:quiet={mostlyOut || !!unknownWords.length} form={asks ? 'ticks' : undefined} formaction={asks ? '?sheet=items&/apply' : undefined}><Icon name="check" />Apply</button>{/if}
					<a class="btn quiet over" href="/admin/sheets?sheet={data.sheet}">Start over</a>
				</form>
			</div>
			{#if plan.same || adds.length || plan.sets?.length}<p>{#if plan.same}{n(plan.same, 'row')} {plan.same === 1 ? 'is' : 'are'} here already as {plan.same === 1 ? 'it is' : 'they are'}.{' '}{/if}{#if adds.length}On the way it adds {adds.join(', ')}.{/if}{#if plan.sets?.length}{' '}It sets {plan.sets.join(' and ')}.{/if}</p>{/if}
		{/if}
		{#if !f?.looksLike}
			{#if countCol}<Notice tone="warn" title="One row per {spec.one}"><p>The file’s <b>{countCol}</b> column is left out: this sheet has one row for each {spec.one}, so “12 sandbags” on one row comes in as one. Give each its own row.</p></Notice>{/if}
			{#if plan.noKey && !plan.again && !plan.list}<p class="hint">{n(plan.noKey, 'new row')} {plan.noKey === 1 ? 'has' : 'have'} no code and no serial number. Nothing can tell {plan.noKey === 1 ? 'it' : 'them'} apart from {plan.noKey === 1 ? 'an item' : 'items'} already here, so importing this file again would add {plan.noKey === 1 ? 'it' : 'them'} again.</p>{/if}
			{#if !plan.list}<p class="hint">Columns read: {plan.columns.read.map(readAs).join(', ') || 'none'}.{#if plan.columns.ignored.length}{' '}Left out (not on this sheet): {plan.columns.ignored.join(', ')}.{/if}</p>{/if}
			{#if plan.keptOnModel?.length}
				<Notice tone="info" title="{plan.keptOnModel.length === 1 ? 'A model here keeps' : 'Models here keep'} what {plan.keptOnModel.length === 1 ? 'it has' : 'they have'}">
					<ul class="kept-on">{#each plan.keptOnModel.slice(0, 20) as k, i (i)}<li>{k.model}: {k.label.toLowerCase()} {k.here}, the file says {k.said}</li>{/each}{#if plan.keptOnModel.length > 20}<li>and {plan.keptOnModel.length - 20} more</li>{/if}</ul>
					<p>To change {plan.keptOnModel.length === 1 ? 'it' : 'them'}, use the <a href="/admin/sheets?sheet=models">Models sheet</a> or the model’s page.</p>
				</Notice>
			{/if}
			<Pictures {data} {plan} {up} />
			<Match {data} {plan} {doable} />
			{#if total}
				<h3 class="sub-h" id="prob-h">{n(total, 'problem')}</h3>
				<ul class="problems">
					{#each plan.problems.slice(0, FIRST) as pr, i (i)}<li><b>{where(pr.line)}:</b> {pr.message}</li>{/each}
				</ul>
				{#if plan.problems.length > FIRST}
					<Fold title="The other {n(total - FIRST, 'problem')}" level={3} tone="quiet">
						<ul class="problems">{#each plan.problems.slice(FIRST) as pr, i (i)}<li><b>{where(pr.line)}:</b> {pr.message}</li>{/each}</ul>
						{#if total > plan.problems.length}<p class="hint">And {n(total - plan.problems.length, 'more')}.</p>{/if}
					</Fold>
				{/if}
				{#if doable}<p class="hint">Apply brings in the rest. It then offers the rows left out as a file, to fix and bring in on their own.</p>{/if}
			{/if}
			<Rows {data} {plan} {up} />
			{#if doable}<p class="next over-end"><a class="btn quiet" href="/admin/sheets?sheet={data.sheet}">Start over</a></p>{/if}
		{/if}
	</section>
{/if}

{#if !data.isAdmin}
	<Notice tone="info">Only an administrator can import a spreadsheet{data.people.includes(spec.key) ? ` or export ${spec.many}` : ''}. Ask one to bring your file in.</Notice>
	{#if !data.people.includes(spec.key)}<p class="next"><a class="btn quiet" href="/admin/sheets/{spec.key}/export.csv" download>Export all {spec.many}</a> <a class="btn quiet" href="/admin/sheets/{spec.key}/export.xlsx" download>As an Excel file</a></p>{/if}
{:else if !plan}
	<Bring {data} />
{/if}

{#if data.isAdmin && (data.matches.length || data.forgot)}
	<Card title="Matched before" headingId="matches-h">
		{#if data.forgot}<Notice tone="ok" focus><p>Forgotten. The next file asks again.</p></Notice>{/if}
		{#if data.matches.length}
			<p class="hint">Earlier files on this sheet had these, so files from the same place read them this way.</p>
			<ul class="matches">
				{#each data.matches as m, i (i)}<li>{m.kind === 'column' ? 'Column' : `${m.col.replace(/_/g, ' ')} word`} “{m.said}”: {m.to}</li>{/each}
			</ul>
			<form method="POST" action={`?sheet=${data.sheet}&/forget`} use:enhance={busy}>
				<input type="hidden" name="sheet" value={data.sheet} />
				<button class="btn quiet small">Forget them</button>
			</form>
		{/if}
	</Card>
{/if}

<Columns {data} />
<Recent {data} />
<style>
	.problems { margin: 0 0 var(--space-3); padding-left: var(--space-5); }
	.matches { margin: 0 0 var(--space-3); padding-left: var(--space-5); }
	.next { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	/* The phone's top bar scrolls away, so the bar sticks to the very top and the heading lands near it. */
	@media (max-width: 63.99rem) { .result :global(#prev-h) { scroll-margin-top: calc(var(--topbar-h, 0px) + var(--space-3)); } }
	.bar { position: sticky; top: var(--topbar-h, 0px); z-index: 5; display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; padding: var(--space-3) 0; margin-bottom: var(--space-3); background: var(--panel); border-bottom: 1px solid var(--line); }
	/* On a phone the stuck bar is one line: the counts and Apply. The problems are named in the card below it. */
	@media (max-width: 40rem) {
		.bar { flex-wrap: nowrap; padding: var(--space-2) 0; }
		.bar .left, .bar .over { display: none; }
	}
	.left-short { display: none; }
	@media (max-width: 40rem) {
		.bar .left-short { display: inline; }
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	@media (min-width: 40.01rem) { .over-end { display: none; } }
	/* A phone on its side (a short screen): the counts and Apply on one line, so Apply is on the first screen after a
	   check, and the header's line dropped as on an upright phone. */
	@media (max-height: 30rem) {
		.bar { flex-wrap: nowrap; padding: var(--space-2) 0; }
		.bar .left { display: none; }
		.bar .left-short { display: inline; }
		:global(.page-head.sheets-head + .sub) { display: none; }
	}
	.sum { margin: 0; }
	.left { color: var(--muted); }
	.go { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: 0; }
	.sub-h { margin: var(--space-4) 0 var(--space-2); }
</style>
