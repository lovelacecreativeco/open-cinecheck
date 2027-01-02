<script lang="ts">
	// Today on paper: the day's list and two blank forms, for a counter that has to keep going while the app is down. What
	// is printed is a PDF (counter-papers.ts); this page shows what is on it.
	import PaperLink from '$lib/components/PaperLink.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import { dayText, whenText } from '$lib/format';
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
	const pdf = (only = '') => `/admin/paper/day.pdf?day=${data.dayInput}${only ? `&only=${only}` : ''}`;
</script>

<svelte:head><title>On paper, {dayText(data.day)} • {data.program.name}</title></svelte:head>

<PageHeader title="On paper" crumbs={[{ href: '/admin', label: 'Home' }]} subtitle="The day’s list and two blank forms. Print them each morning, and the counter can keep going if the app is down.">
	{#snippet actions()}{#if data.pickups.length}<PaperLink href="/admin/paper/pull.pdf?day={data.dayInput}" label="Pull lists" />{/if}<PaperLink href={pdf()} label="Print the day" class="btn" />{/snippet}
</PageHeader>
<form method="GET" class="card day-pick">
	<Field id="day" label="Day">{#snippet control(a)}<input type="date" name="day" defaultValue={data.dayInput} {...a} />{/snippet}</Field>
	<div class="go"><button class="btn quiet">Show that day</button><a href="?day={data.tomorrow}">Tomorrow</a></div>
</form>

<section class="card sheet" aria-labelledby="day-h">
	<div class="sheet-head"><h2 id="day-h">{dayText(data.day)}</h2><PaperLink href={pdf('list')} label="Only the list" /></div>
	{#each parts as p (p.id)}
		<h3 id="{p.id}-h">{p.title} ({p.rows.length})</h3>
		{#if p.rows.length}
			<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="table-wrap" role="group" aria-labelledby="{p.id}-h" tabindex="0">
				<table class="stack">
					<thead><tr><th>{p.when}</th><th>{t.booking}</th><th>{t.gear}</th></tr></thead>
					<tbody>
						{#each p.rows as r (r.id)}
							<tr>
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

<Card title="Blank forms" headingId="forms-h" icon="doc">
	<ul class="forms">
		<li><div><h3>Going out, by hand</h3><p class="muted">One sheet a person: who it is, when it is due back, a line to sign and the codes.</p></div><PaperLink href={pdf('out')} label="Print this form" of="going out" /></li>
		<li><div><h3>Coming back, by hand</h3><p class="muted">One line for each label that comes back, with the time and any damage.</p></div><PaperLink href={pdf('back')} label="Print this form" of="coming back" /></li>
	</ul>
</Card>

<style>
	.day-pick { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: end; margin-bottom: var(--space-4); }
	.day-pick :global(.field) { flex: 0 1 14rem; margin: 0; }
	.go { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	.go a { display: inline-flex; align-items: center; min-height: var(--target); }
	/* The three lists share their columns, so a hand runs down them. */
	.sheet h3 { margin-top: var(--space-5); }
	.sheet .stack { table-layout: fixed; }
	.sheet .stack th:nth-child(1) { width: 12rem; }
	.sheet .stack th:nth-child(2) { width: 16rem; }
	.sheet { margin-bottom: var(--stack-gap); }
	.sheet h2 { margin-top: 0; }
	.gear, .keep { display: block; }
	.gear + .gear { margin-top: var(--space-1); }
	.rest { display: none; }
	.all { display: inline-flex; align-items: center; min-height: var(--target); }
	.sheet-head, .forms li { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; }
	.forms { list-style: none; margin: 0; padding: 0; }
	.forms li { padding-block: var(--space-3); }
	.forms li + li { border-top: 1px solid var(--line); }
	.forms li > div { flex: 1 1 16rem; }
	.forms h3, .forms p { margin: 0; }
</style>
