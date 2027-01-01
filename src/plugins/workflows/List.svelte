<script lang="ts">
	// The list of workflows: what is on, what starts each, how it went. Questions that wait for you stand first.
	import { at } from '$lib/addresses';
	import SortHead from '$lib/components/SortHead.svelte';
	import { sortedAs } from '$lib/narrow';
	import Icon from '$lib/components/Icon.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import { whenText } from '$lib/format';
	import { moreId, type More } from '$lib/more';
	type Row = {
		id: number; name: string; about: string; status: string; star: boolean; changed: boolean; why: string; icon: string; starts: string;
		steps: number; runs: number; failed: number; last: { word: string; tone: string; at: string } | null; hand: boolean
	};
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			gone: boolean; may: boolean; show: string; q: string; sort: string; more: More; any: boolean; templates: number;
			tabs: Array<{ key: string; label: string; count: number }>; flows: Row[];
			starters: Array<{ id: string; title: string; now: string; does: boolean; icon: string }>;
			asked: Array<{ run: number; step: number; name: string; title: string; more: string; at: string; until: string | null }>
		}
	);
	const STATE: Record<string, [string, string]> = { active: ['On', 'ok'], paused: ['Off', ''], draft: ['Draft', ''], archived: ['Archived', ''] };
	const here = (more: Record<string, string>) => `?${new URLSearchParams(Object.entries({ show: d.show, q: d.q, ...more }).filter(([, v]) => v))}`;
</script>

<PageHeader title="Workflows" subtitle="When something happens, do something: put together from steps, with nothing to write in code.">
	{#snippet actions()}<a class="btn quiet" href={at('/p/workflows/templates')}>Ready to use</a><a class="btn quiet" href={at('/p/workflows/runs')}>Runs</a><a class="btn" href={at('/p/workflows/new')}><Icon name="plus" />New workflow</a>{/snippet}
</PageHeader>

{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{/if}
{#if d.gone && !form}<Notice tone="info">That workflow isn’t here any more, or it is off.</Notice>{/if}

{#if d.asked.length}
	<section class="asked" aria-labelledby="asked"><h2 id="asked">Waiting for your answer</h2>
		<ul>{#each d.asked as q (q.step)}<li>
			<div><strong>{q.title}</strong>{#if q.more}<p>{q.more}</p>{/if}<p class="muted small">{q.name}, asked {whenText(q.at)}{q.until ? `. It stops waiting ${whenText(q.until)}` : ''}. <a href={at(`/p/workflows/run?id=${q.run}`)}>See the run</a></p></div>
			<form method="POST" action="?/answer"><input type="hidden" name="run" value={q.run} /><input type="hidden" name="step" value={q.step} /><label class="sr-only" for="note-{q.step}">A note (optional)</label><input type="text" id="note-{q.step}" name="note" placeholder="A note (optional)" maxlength="500" /><button class="btn" name="how" value="yes">Yes</button><button class="btn quiet" name="how" value="no">No</button></form>
		</li>{/each}</ul></section>
{/if}

{#if d.starters.length}
	<section class="card starters" aria-labelledby="starters"><h2 id="starters">Ready to use, tried just now</h2>
		<ul>{#each d.starters as s (s.id)}<li><a href={at(`/p/workflows/templates?see=${s.id}&try=1#tried`)}><strong>{s.title}</strong><span class="now" class:does={s.does}>{s.now}</span></a></li>{/each}</ul>
		<p class="small"><a href={at('/p/workflows/templates')}>All {d.templates} that are ready to use</a></p></section>
{/if}

{#if !d.any}
	<EmptyState title="No workflows yet">Begin with one that is ready to use, look it over and change what you like. Or draw your own.
		{#snippet action()}<a class="btn" href={at('/p/workflows/templates')}>See {d.templates} that are ready to use</a>{/snippet}</EmptyState>
{:else}
	<div class="over"><Tabs label="Workflows" variant="filter" tabs={d.tabs.map((t) => ({ href: `?${new URLSearchParams(Object.entries({ show: t.key, q: d.q, sort: d.sort }).filter(([, v]) => v))}`, label: t.label, count: t.count, current: t.key === d.show }))} />
		<form method="GET" role="search">{#if d.show}<input type="hidden" name="show" value={d.show} />{/if}{#if d.sort}<input type="hidden" name="sort" value={d.sort} />{/if}<label for="q" class="sr-only">Find a workflow</label><input type="search" id="q" name="q" value={d.q} placeholder="Find a workflow" /></form></div>
	{#if d.flows.length}
		<div class="table-wrap"><table class="flows"><caption class="sr-only">Workflows</caption>
			<thead><tr><th scope="col" aria-sort={sortedAs(d.sort, 'name')}><SortHead by="name" sort={d.sort}>Workflow</SortHead></th><th scope="col" aria-sort={sortedAs(d.sort, 'state')}><SortHead by="state" sort={d.sort}>State</SortHead></th><th scope="col" aria-sort={sortedAs(d.sort, 'last')}><SortHead by="last" sort={d.sort}>Last run</SortHead></th><th scope="col" class="num" aria-sort={sortedAs(d.sort, 'runs')}><SortHead by="runs" sort={d.sort}>30 days</SortHead></th><th scope="col"><span class="sr-only">Do</span></th></tr></thead>
			<tbody>{#each d.flows as f, i (f.id)}<tr id={moreId(i, d.more)}>
				<th scope="row"><div class="what"><span class="sign"><Icon name={f.icon as 'bolt'} /></span><div><a href={at(`/p/workflows/edit?id=${f.id}`)}>{f.name}</a><span class="muted small line">{f.starts}. {f.steps} {f.steps === 1 ? 'step' : 'steps'}</span></div></div></th>
				<td data-label="State"><span class="pill {STATE[f.status][1]}">{STATE[f.status][0]}</span>{#if f.changed}<span class="muted small line">Has changes that aren’t on</span>{/if}{#if f.why}<span class="small line warn">{f.why}</span>{/if}</td>
				<td data-label="Last run">{#if f.last}<span class="pill {f.last.tone}">{f.last.word}</span><span class="muted small line">{whenText(f.last.at)}</span>{:else}<span class="muted">Never</span>{/if}</td>
				<td data-label="30 days" class="num"><a href={at(`/p/workflows/runs?w=${f.id}`)}>{f.runs} {f.runs === 1 ? 'run' : 'runs'}{' '}<span class="sr-only">of {f.name}</span></a>{#if f.failed}<span class="small line bad">{f.failed} failed</span>{/if}</td>
				<td class="do"><div>
					{#if f.hand}<a class="btn small" href={at(`/p/workflows/start?id=${f.id}`)}>Start{' '}<span class="sr-only">{f.name}</span></a>{/if}
					{#if d.may && f.status === 'active'}<form method="POST" action="?/pause&{here({}).slice(1)}"><input type="hidden" name="id" value={f.id} /><button class="btn quiet small">Turn off{' '}<span class="sr-only">{f.name}</span></button></form>{:else if d.may && f.status === 'paused'}<form method="POST" action="?/resume&{here({}).slice(1)}"><input type="hidden" name="id" value={f.id} /><button class="btn quiet small">Turn on{' '}<span class="sr-only">{f.name}</span></button></form>{/if}
					<form class="starred" method="POST" action="?/star&{here({}).slice(1)}"><input type="hidden" name="id" value={f.id} /><input type="hidden" name="on" value={f.star ? 'no' : 'yes'} /><button class="star" class:lit={f.star} aria-pressed={f.star} title={f.star ? 'Take the star off' : 'Star it, to keep it on top'}><Icon name="star" /><span class="sr-only">Star {f.name}</span></button></form>
				</div></td></tr>{/each}</tbody></table></div>
		<ShowMore more={d.more} many="workflows" />
	{:else}<EmptyState title={d.q ? 'Nothing by that name' : 'None here'}>{d.q ? 'Try fewer words.' : 'Look under All.'}</EmptyState>{/if}
{/if}

<style>
	.asked { margin-bottom: var(--stack-gap); padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--warn-bg); }
	.asked h2 { font-size: var(--text-md); }
	.asked ul { list-style: none; margin: 0; padding: 0; }
	.asked li { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-5); align-items: center; justify-content: space-between; padding: var(--space-3) 0; border-top: 1px solid var(--line); }
	.asked li > div { flex: 1 1 20rem; min-width: 0; }
	.asked p { margin: 0; white-space: pre-line; }
	.asked form { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
	.asked input[type='text'] { width: 14rem; }
	.starters h2 { font-size: var(--text-md); }
	.starters ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: var(--space-3); list-style: none; margin: 0 0 var(--space-2); padding: 0; }
	.starters li { display: flex; }
	.starters li a { display: flex; flex-direction: column; gap: var(--space-1); flex: 1; min-width: 0; padding: var(--space-3) var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--canvas); color: var(--text); text-decoration: none; }
	.starters li a:hover { border-color: var(--line-strong); background: var(--hover); }
	.now { color: var(--muted); font-size: var(--text-sm); font-weight: var(--weight-regular); }
	.now.does { color: var(--accent-ink); }
	.starters p { margin: 0; }
	.over { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; justify-content: space-between; margin-bottom: var(--space-3); }
	.over form { flex: 0 1 16rem; }
	.what { display: flex; gap: var(--space-3); align-items: flex-start; }
	.what > div { min-width: 0; }
	.what a { font-weight: var(--weight-semibold); overflow-wrap: anywhere; }
	.sign { display: grid; place-items: center; flex: none; width: 2rem; height: 2rem; border-radius: var(--radius); background: var(--quiet); }
	.small { font-size: var(--text-sm); }
	.line { display: block; font-weight: var(--weight-regular); }
	.bad { color: var(--err); }
	.warn { color: var(--warn); }
	.do > div { display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: flex-end; align-items: center; }
	.star { display: inline-grid; place-items: center; width: var(--control-h); height: var(--control-h); min-width: 24px; border: 0; background: none; color: var(--muted); border-radius: var(--radius); cursor: pointer; }
	.star:hover { background: var(--quiet); }
	.star.lit { color: var(--warn); }
	@media (max-width: 63.99rem) { .do > div { justify-content: flex-start; } .star { width: var(--target); height: var(--target); } }
	@media (max-width: 47.99rem) {
		.flows, .flows tbody, .flows tr, .flows td, .flows th[scope='row'] { display: block; width: 100%; }
		.flows thead { display: none; }
		.flows tr { padding: var(--space-3) var(--space-4); border-top: 1px solid var(--line); }
		.flows td, .flows th[scope='row'] { padding: var(--space-1) 0; border: 0; text-align: left; }
		.flows td[data-label] { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); column-gap: var(--space-3); }
		.flows td[data-label]::before { content: attr(data-label); grid-row: 1 / span 2; color: var(--muted); font-size: var(--text-sm); }
		.flows td[data-label] > * { grid-column: 2; justify-self: start; }
		/* The star stands beside the name; a row's buttons keep a line of their own, only when there are any. */
		.flows tr { position: relative; }
		.flows th[scope='row'] { padding-right: var(--target); white-space: normal; overflow-wrap: anywhere; }
		.flows td.do { padding: 0; }
		.flows form.starred { position: absolute; top: var(--space-2); right: var(--space-2); margin: 0; }
		.over form { flex: 1 1 100%; }
		.over input { max-width: none; }
	}
</style>
