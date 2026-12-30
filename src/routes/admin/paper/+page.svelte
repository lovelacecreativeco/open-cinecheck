<script lang="ts">
	// Today on paper: the day's list and two blank forms, for a counter that has to keep going while the app is down.
	// Prints as it stands on screen, each part on its own sheet. The browser's own Print works without JavaScript.
	import { js } from '$lib/js-on.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import PaperLink from '$lib/components/PaperLink.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import { dayText, whenText } from '$lib/format';
	import { lower } from '$lib/terms';
	import { keepWords } from '$lib/keep';
	let { data } = $props();
	const t = $derived(data.terms);
	const parts = $derived([
		{ id: 'late', title: 'Late', rows: data.late, when: 'Was due', at: (r: { return_at: string }) => r.return_at, none: 'Nothing is late.' },
		...(data.dropped.length
			? [{ id: 'dropped', title: 'Dropped off, to scan in', rows: data.dropped, when: 'Dropped off', at: (r: { return_at: string; dropped_at?: string }) => r.dropped_at ?? r.return_at, none: '' }]
			: []),
		{ id: 'back', title: 'Due back', rows: data.back, when: 'Due', at: (r: { return_at: string }) => r.return_at, none: 'Nothing else is due back.' },
		{ id: 'pick', title: 'Picking up', rows: data.pickups, when: 'Pickup', at: (r: { pickup_at: string }) => r.pickup_at, none: 'Nobody is picking up.' }
	]);
	/** Lines of gear shown on screen, then a link to the rest. Paper has them all: it is for when the app is down. */
	const FEW = 5;
	// Twelve lines on screen; the paper has room for more.
	const blank = Array.from({ length: 20 }, (_, i) => i);
</script>

<svelte:head><title>On paper, {dayText(data.day)} • {data.program.name}</title></svelte:head>

<div class="screen-only">
	<PageHeader title="On paper" crumbs={[{ href: '/admin', label: 'Home' }]} subtitle="The day’s list and two blank forms. Print it each morning, and the counter can keep going if the app is down.">
		{#snippet actions()}{#if data.pickups.length}<PaperLink href="/admin/paper/pull.pdf?day={data.dayInput}" label="Pull lists" />{/if}{#if js.on}<button type="button" class="btn" onclick={() => print()}><Icon name="print" />Print</button>{/if}{/snippet}
	</PageHeader>
	<form method="GET" class="day-pick">
		<Field id="day" label="Day">{#snippet control(a)}<input type="date" name="day" defaultValue={data.dayInput} {...a} />{/snippet}</Field>
		<div class="go"><button class="btn quiet">Show that day</button><a href="?day={data.tomorrow}">Tomorrow</a></div>
	</form>
</div>

<section class="sheet" aria-labelledby="day-h">
	<h2 id="day-h">{data.program.name}: {dayText(data.day)}</h2>
	<p class="muted">Printed {whenText(data.printed)}. Anything done after that isn’t on it.</p>
	{#each parts as p (p.id)}
		<h3 id="{p.id}-h">{p.title} ({p.rows.length})</h3>
		{#if p.rows.length}
			<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="table-wrap" role="group" aria-labelledby="{p.id}-h" tabindex="0">
				<table class="stack">
					<thead><tr><th>Done</th><th>{p.when}</th><th>{t.booking}</th><th>{t.gear}</th></tr></thead>
					<tbody>
						{#each p.rows as r (r.id)}
							<tr>
								<td class="tick-cell" data-label="Done"><span class="box" role="img" aria-label="Box to tick by hand"></span></td>
								<td data-label={p.when}>{whenText(p.at(r))}</td>
								<td data-label={t.booking}><a href="/admin/bookings/{r.id}"><span class="mono">#{r.id}</span> {r.borrower}</a>{#if r.phone}<br /><span class="muted">{r.phone}</span>{/if}</td>
								<td data-label={t.gear}>{#if p.id !== 'pick'}{#each data.keep.filter((k) => k.from === r.id) as k (k.name + k.code + k.to)}<b class="keep">{keepWords(k)}.</b>{/each}{/if}{#if r.partly}<span class="gear muted">Partly picked up. Still to hand over:</span>{/if}{#each r.gear as g, i (i)}<span class="gear" class:rest={i >= FEW && r.gear.length > FEW + 1}>{g}</span>{:else}<span class="muted">None listed</span>{/each}{#if r.gear.length > FEW + 1}<a class="all" href="/admin/bookings/{r.id}">and {r.gear.length - FEW} more</a>{/if}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}<p class="muted">{p.none}</p>{/if}
	{/each}
</section>

{#snippet form(title: string, id: string, lines: string[], heads: string[], note: string)}
	<section class="sheet form" aria-labelledby={id}>
		<h2 {id}>{title}</h2>
		<p>{note}</p>
		<div class="fill">{#each lines as l (l)}<span class="write"><span class="write-label">{l}</span><span class="line"></span></span>{/each}</div>
		<table class="blank">
			<thead><tr>{#each heads as h (h)}<th>{h}</th>{/each}</tr></thead>
			<tbody>{#each blank as i (i)}<tr class:more={i >= 12}>{#each heads as h (h)}<td></td>{/each}</tr>{/each}</tbody>
		</table>
	</section>
{/snippet}

{@render form('Going out, by hand', 'out-h', ['Name', 'Phone or email', 'Date and time out', 'Due back', 'Handed over by', 'Signature'], ['Label code', 'What it is'], `One sheet a person. Copy the code from every label. When the app is back, make the ${lower(t.booking)} and scan or type each code out.`)}
{@render form('Coming back, by hand', 'in-h', ['Date', 'Taken in by'], ['Time back', 'Label code', 'From', 'Damage'], `Write the time on every line. When the app is back, open Scan, press “It came back earlier?”, give the time and scan.${data.mayBackdate ? '' : ' An administrator can do that part.'} Nobody is late for a day the app was down.`)}

<style>
	.day-pick { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: end; margin-bottom: var(--space-4); }
	.day-pick :global(.field) { flex: 0 1 14rem; margin: 0; }
	.go { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.go .btn { min-height: max(2.75rem, var(--target)); }
	.go a { display: inline-flex; align-items: center; min-height: var(--target); }
	/* The three lists share their columns, so a hand runs down them. */
	.sheet h3 { margin-top: var(--space-5); }
	.sheet .stack { table-layout: fixed; }
	.sheet .stack th:nth-child(1) { width: 4.5rem; }
	.sheet .stack th:nth-child(2) { width: 12rem; }
	.sheet .stack th:nth-child(3) { width: 16rem; }
	.sheet { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--panel-pad, var(--space-4)); margin-bottom: var(--stack-gap); }
	.sheet h2 { margin-top: 0; }
	.box { display: inline-block; width: 1.1rem; height: 1.1rem; border: 1.5px solid var(--text); border-radius: var(--radius-xs); vertical-align: middle; }
	.gear, .keep { display: block; }
	.gear + .gear { margin-top: var(--space-1); }
	.rest { display: none; }
	.all { display: inline-flex; align-items: center; min-height: var(--target); }
	.fill { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--space-4); margin: var(--space-4) 0; }
	.write { display: flex; gap: var(--space-2); align-items: end; }
	.write-label { white-space: nowrap; }
	.line { flex: 1; border-bottom: 1px solid var(--text); min-width: 3rem; height: 1.6rem; }
	.blank { width: 100%; table-layout: fixed; border-collapse: collapse; }
	.blank th, .blank td { border: 1px solid var(--line-strong); text-align: left; white-space: normal; overflow-wrap: anywhere; }
	.blank td { height: 2.1rem; }
	.more { display: none; }
	/* Whole words in the headings of a narrow sheet. */
	@media (max-width: 40rem) { .blank th { padding-inline: var(--space-1); overflow-wrap: normal; } }
	@media print {
		.screen-only { display: none; }
		.sheet { border: 0; padding: 0; margin: 0; }
		.sheet.form { break-before: page; }
		.table-wrap { overflow: visible; }
		.more { display: table-row; }
		.rest { display: block; }
		.all { display: none; }
		/* A long list runs on across the line, so one big job doesn't take the whole sheet. */
		td:has(.rest) .gear { display: inline; }
		td:has(.rest) .gear:not(:nth-last-child(2))::after { content: ', '; }
		tr { break-inside: avoid; }
		.box, .line, .blank th, .blank td { border-color: black; }
	}
</style>
