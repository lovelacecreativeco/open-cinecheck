<script lang="ts">
	// Every time a workflow ran, newest first: what set it off, how it went, how long it took.
	import { at } from '$lib/addresses';
	import SortHead from '$lib/components/SortHead.svelte';
	import { sortedAs } from '$lib/narrow';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import { whenText } from '$lib/format';
	import { moreId, type More } from '$lib/more';
	let { data }: { data: Record<string, unknown> } = $props();
	const d = $derived(
		data as {
			next: string; title: string; flow: { id: number; name: string } | null; show: string; mine: boolean; sort: string; more: More;
			tabs: Array<{ key: string; label: string; count: number }>;
			runs: Array<{
				id: number; flow: number; name: string; word: string; tone: string; started: string; about: { text: string; href: string } | null;
				by: string; at: string; took: string; error: string; wake: string | null
			}>
		}
	);
	const here = (more: Record<string, string>) => `?${new URLSearchParams(Object.entries({ w: d.flow ? String(d.flow.id) : '', show: d.show, mine: d.mine ? '1' : '', sort: d.sort, ...more }).filter(([, v]) => v))}`;
</script>

<PageHeader title={d.title} back={{ href: at('/p/workflows'), label: 'Workflows' }} subtitle="Kept for 90 days. Each keeps the version of the workflow it began with.">
	{#snippet actions()}{#if d.flow}<a class="btn quiet" href={at(`/p/workflows/edit?id=${d.flow.id}`)}>Open the editor</a>{/if}{/snippet}
</PageHeader>
<div class="over">
	<Tabs label="Runs" variant="filter" tabs={d.tabs.map((t) => ({ href: here({ show: t.key }), label: t.label, count: t.count, current: t.key === d.show }))} />
	<p class="mine"><a class="btn quiet small" href={here({ mine: d.mine ? '' : '1' })} aria-current={d.mine ? 'true' : undefined}>{d.mine ? 'Show everybody’s' : 'Only those I started'}</a>{#if d.flow}<a class="btn quiet small" href={at('/p/workflows/runs')}>Runs of all workflows</a>{/if}</p>
</div>
{#if d.runs.length}
	<div class="table-wrap"><table class="runs"><caption class="sr-only">Runs</caption>
		<thead><tr><th scope="col" aria-sort={sortedAs(d.sort, 'name')}><SortHead by="name" sort={d.sort}>Run</SortHead></th><th scope="col" aria-sort={sortedAs(d.sort, 'state')}><SortHead by="state" sort={d.sort}>How it went</SortHead></th><th scope="col" aria-sort={sortedAs(d.sort, 'about')}><SortHead by="about" sort={d.sort}>About</SortHead></th><th scope="col" aria-sort={sortedAs(d.sort, 'at')}><SortHead by="at" sort={d.sort}>Started</SortHead></th><th scope="col" class="num" aria-sort={sortedAs(d.sort, 'took')}><SortHead by="took" sort={d.sort}>Took</SortHead></th></tr></thead>
		<tbody>{#each d.runs as r, i (r.id)}<tr id={moreId(i, d.more)}>
			<th scope="row"><a href={at(`/p/workflows/run?id=${r.id}`)}>{d.flow ? `Run ${r.id}` : r.name}<span class="sr-only">, run {r.id}</span></a>{#if !d.flow}<span class="muted small line">Run {r.id}</span>{/if}</th>
			<td data-label="How it went"><span class="pill {r.tone}">{r.word}</span>{#if r.error}<span class="small line wrong">{r.error}</span>{:else if r.wake}<span class="muted small line">until {whenText(r.wake)}</span>{/if}</td>
			<td data-label="About">{#if r.about}{#if r.about.href}<a href={at(r.about.href)}>{r.about.text}</a>{:else}{r.about.text}{/if}{:else}<span class="muted">Nothing in particular</span>{/if}</td>
			<td data-label="Started">{whenText(r.at)}<span class="muted small line">{r.by ? `By ${r.by}` : r.started}</span></td>
			<td data-label="Took" class="num"><span>{r.took}</span></td></tr>{/each}</tbody></table></div>
	<ShowMore more={d.more} many="runs" />
{:else}<EmptyState title="No runs here">{d.show || d.mine ? 'Look under All.' : `${d.flow ? 'It hasn’t run yet.' : 'A run appears here each time a workflow starts.'} ${d.next ?? ''}`}</EmptyState>{/if}

<style>
	.over { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; margin-bottom: var(--space-3); }
	.mine { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin: 0; font-size: var(--text-sm); }
	.small { font-size: var(--text-sm); }
	.line { display: block; font-weight: var(--weight-regular); overflow-wrap: anywhere; }
	.wrong { color: var(--err); max-width: 32rem; }
	@media (max-width: 47.99rem) {
		.runs, .runs tbody, .runs tr, .runs td, .runs th[scope='row'] { display: block; width: 100%; }
		.runs thead { display: none; }
		.runs tr { padding: var(--space-3) var(--space-4); border-top: 1px solid var(--line); }
		.runs td, .runs th[scope='row'] { padding: var(--space-1) 0; border: 0; text-align: left; }
		.runs td[data-label] { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); column-gap: var(--space-3); }
		.runs td[data-label]::before { content: attr(data-label); grid-row: 1 / span 2; color: var(--muted); font-size: var(--text-sm); }
		.runs td[data-label] > * { grid-column: 2; justify-self: start; }
	}
</style>