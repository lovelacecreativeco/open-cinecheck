<script lang="ts">
	// The plan: a row for each person, a column for each day, and the places nobody is on yet. A place is dragged onto a
	// person, or a person onto a place. By keyboard and on a phone it is "Choose somebody", then a press beside the name;
	// without JavaScript each place has a page of its own.
	import { enhance } from '$lib/enhance';
	import { at } from '$lib/addresses';
	import type { More } from '$lib/more';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import type { Chip, Open } from './plan';
	type Row = { id: number; name: string; does: string; kind: string; many: boolean; cells: Chip[][]; taken: Array<[number, number, number]>; away: Array<[number, number]> };
	type Tab = { label: string; href: string; current: boolean };
	type Plan = {
		rows: Row[]; more: More; any: boolean; role: string; words: string; from: string; days: number; plan: boolean; open: Open[]; openMany: number; bookingOf: Record<string, number>;
		heads: Array<{ word: string; n: number; full: string; today: boolean }>; title: string; go: { back: string; today: string; on: string }; longs: Tab[]; does: Tab[]
	};
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as unknown as Plan), away = $derived(form?.away ? { place: Number(form.place), person: Number(form.person) } : null);
	let place = $state<number | null>(null), person = $state<number | null>(null), over = $state(''), box: HTMLFormElement | undefined = $state(), chosen = $state(false);
	const held = $derived(d.open.find((o) => o.id === place) ?? null), who = $derived(d.rows.find((r) => r.id === person) ?? null);
	/** Whether somebody could take a place, as far as this page knows: the server has the last word. */
	function free(r: Row, o: Open): 'free' | 'taken' | 'away' {
		if (r.many) return 'free';
		if (r.taken.some(([a, b, job]) => a < o.end && o.start < b && job !== d.bookingOf[o.id])) return 'taken';
		return r.away.some(([a, b]) => a < o.end && o.start < b) ? 'away' : 'free';
	}
	const STATE = { free: 'Free then', taken: 'On another job then', away: 'Away then' };
	function put(p: number, x: number) {
		if (!box) return;
		(box.elements.namedItem('place') as HTMLInputElement).value = String(p);
		(box.elements.namedItem('person') as HTMLInputElement).value = String(x);
		box.requestSubmit();
		let_go();
	}
	function let_go() { place = null; person = null; over = ''; chosen = false; }
	const tabs = (t: Tab[]) => t.map((x) => ({ ...x, href: at(x.href) ?? '' }));
	const action = $derived(`?/on${[d.from && `from=${d.from}`, d.days !== 7 && `days=${d.days}`, d.role && `does=${encodeURIComponent(d.role)}`, d.words && `q=${encodeURIComponent(d.words)}`].filter(Boolean).map((x) => `&${x}`).join('')}`);
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && place) let_go(); }} />
<PageHeader title="Crew" subtitle="Who is where, and what still needs somebody.">
	{#snippet actions()}<a class="btn quiet" href={at('/p/crew/mine')}>Your jobs</a>{#if d.plan}<a class="btn quiet" href={at('/p/crew/people')}>Crew list</a><a class="btn" href={at('/p/crew/add')}>Add somebody</a>{/if}{/snippet}
</PageHeader>
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}{#if away}<form method="POST" {action} use:enhance class="anyway"><input type="hidden" name="place" value={away.place} /><input type="hidden" name="person" value={away.person} /><input type="hidden" name="anyway" value="yes" /><button class="btn quiet small">Put them on anyway</button></form>{/if}</Notice>{/if}
{#if d.any}
	<div class="tools">
		<nav class="go" aria-label="Days"><a class="btn quiet small" href={at(d.go.back)} data-sveltekit-reset="false">Earlier</a><a class="btn quiet small" href={at(d.go.today)} data-sveltekit-reset="false">Today</a><a class="btn quiet small" href={at(d.go.on)} data-sveltekit-reset="false">Later</a><h2>{d.title}</h2></nav>
		<Tabs label="How many days" variant="chips" tabs={tabs(d.longs)} />
	</div>
	{#if d.plan}<form method="POST" {action} bind:this={box} use:enhance hidden><input name="place" /><input name="person" /></form>{/if}
	<div class="plan" class:held={!!held || !!who}>
		<section class="card wide open" aria-labelledby="open-h">
			<h3 id="open-h">Nobody yet{d.openMany ? ` (${d.openMany})` : ''}</h3>
			{#if d.open.length}<ul>{#each d.open as o (o.id)}<li class="job" class:up={place === o.id} class:over={over === `p${o.id}` && !!who} class:no={!!who && free(who, o) === 'taken'} draggable={d.plan}
				ondragstart={(e) => { place = o.id; e.dataTransfer?.setData('text/plain', `${o.role}, ${o.when}`); }} ondragend={let_go}
				ondragover={(e) => { if (person) { e.preventDefault(); over = `p${o.id}`; } }} ondragleave={() => { if (over === `p${o.id}`) over = ''; }} ondrop={(e) => { e.preventDefault(); if (person) put(o.id, person); }}>
				{#if d.plan}<a class="what" href={at(o.href)}>{o.role}{' '}<span class="sr-only">for {o.who}, {o.when}: find somebody</span></a>{:else}<b class="what">{o.role}</b>{/if}
				<span>{o.who} {o.booking}</span><span class="muted">{o.when}{o.where ? `, ${o.where}` : ''}</span>{#if o.asked}<span class="asked">Asked {o.asked}, no answer yet</span>{/if}
				{#if d.plan}<button type="button" class="btn quiet small js" aria-pressed={chosen && place === o.id} onclick={() => { if (chosen && place === o.id) let_go(); else { place = o.id; chosen = true; } }}>{chosen && place === o.id ? 'Never mind' : 'Choose somebody'}{' '}<span class="sr-only">for {o.role}, {o.when}</span></button>{/if}
			</li>{/each}</ul>{#if d.openMany > d.open.length}<p class="muted">{d.openMany - d.open.length} more later on.</p>{/if}
			{:else}<p class="muted">Every place in these days has somebody. Add places on a booking’s page, under “Add crew”.</p>{/if}
		</section>
		<section class="card who" aria-label="The crew, day by day">
			<div class="narrow">{#if d.does.length}<Tabs label="What they do" variant="chips" tabs={tabs(d.does)} />{/if}
				<form method="GET" class="find" role="search">{#if d.from}<input type="hidden" name="from" value={d.from} />{/if}{#if d.days !== 7}<input type="hidden" name="days" value={d.days} />{/if}{#if d.role}<input type="hidden" name="does" value={d.role} />{/if}<label class="sr-only" for="crew-q">Find somebody</label><input id="crew-q" type="search" name="q" value={d.words} placeholder="Find somebody" /><button class="btn quiet small">Find</button></form></div>
			<p class="picked" role="status">{#if chosen && held}<span>Choose who does <b>{held.role}</b>, {held.when}.</span>{/if}</p>
			{#if d.rows.length}<div class="scroll" tabindex="-1"><table class:long={d.days > 7} class:longest={d.days > 14}>
				<caption class="sr-only">Who is where, {d.title}</caption>
				<thead><tr><th scope="col">Who</th>{#each d.heads as h (h.full)}<th scope="col" class:today={h.today}><span aria-hidden="true">{h.word} <b>{h.n}</b></span><span class="sr-only">{h.full}{h.today ? ', today' : ''}</span></th>{/each}</tr></thead>
				<tbody>{#each d.rows as r, i (r.id)}{@const f = held ? free(r, held) : null}<tr id="more-{i}" class:over={over === `r${r.id}`} class:free={f === 'free'} class:no={f === 'taken'}
					ondragover={(e) => { if (place && !chosen) { e.preventDefault(); over = `r${r.id}`; } }} ondragleave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) over = ''; }} ondrop={(e) => { e.preventDefault(); if (place) put(place, r.id); }}>
					<th scope="row" draggable={d.plan} ondragstart={(e) => { person = r.id; e.dataTransfer?.setData('text/plain', r.name); }} ondragend={let_go}>
						{#if d.plan}<a href={at(`/p/crew/person?id=${r.id}`)} draggable="false">{r.name}</a>{:else}{r.name}{/if}{#if r.does || r.kind}<span class="muted">{[r.does, r.kind].filter(Boolean).join(', ')}</span>{/if}
						{#if chosen && held && f}<span class="then {f}">{STATE[f]}</span>{#if f !== 'taken'}<button type="button" class="btn small" onclick={() => put(held.id, r.id)}>Put on{' '}<span class="sr-only">{r.name}</span></button>{/if}{/if}
					</th>
					{#each r.cells as c, day (day)}<td class:today={d.heads[day].today} class:none={!c.length}>{#if c.length}<span class="day" aria-hidden="true">{d.heads[day].word} {d.heads[day].n}</span>{/if}{#each c as x, n (n)}
						{#if x.href}<a class="chip {x.tone}" href={at(x.href)} title={x.full} draggable="false">{x.text}{#if x.time}<small>{x.time}</small>{/if}{#if x.tone === 'changed'}<span class="sr-only">, said yes to other times</span>{/if}</a>
						{:else}<span class="chip {x.tone}" title={x.full}>{x.text}{#if x.time}<small>{x.time}</small>{/if}</span>{/if}{/each}</td>{/each}
				</tr>{/each}</tbody>
			</table></div><ShowMore more={d.more} many="people" />
			<ul class="key" aria-label="What the colors mean"><li><i class="on"></i>On a job</li><li><i class="changed"></i>Said yes to other times</li><li><i class="busy"></i>Something else that day</li><li><i class="off"></i>Away</li></ul>
			{:else}<p class="muted">Nobody fits. <a href={at('/p/crew')}>Show everybody</a></p>{/if}
		</section>
	</div>
{:else}<EmptyState title="Nobody on the crew list yet">Add your own staff first, then the freelancers you call. Then put them on a booking: each place says what somebody does, from when to when.{#snippet action()}{#if d.plan}<a class="btn" href={at('/p/crew/add')}>Add somebody</a>{/if}{/snippet}</EmptyState>{/if}

<style>
	:global(main:has(.plan)) { max-width: none; }
	ul { list-style: none; margin: 0; padding: 0; }
	h2, h3 { margin: 0; font-size: var(--text-page); }
	.anyway { margin-top: var(--space-2); }
	.tools, .go, .narrow { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; }
	.tools :global(.ui-tabs ul), .narrow :global(.ui-tabs ul) { margin: 0; }
	.tools { justify-content: space-between; margin-top: var(--space-4); }
	.go h2 { margin-left: var(--space-2); }
	.plan { display: grid; gap: var(--space-5); margin-top: var(--space-4); grid-template-columns: minmax(0, 1fr); align-items: start; }
	.plan > .card { margin: 0; min-width: 0; }
	.open h3 { padding-bottom: var(--space-2); }
	.job { display: grid; gap: 2px; justify-items: start; padding: var(--space-3) 0; border-top: 1px solid var(--line); font-size: var(--text-sm); overflow-wrap: anywhere; }
	.job .what { margin: 0; padding: 0; font-size: var(--text-md); font-weight: var(--weight-semibold); }
	.job .btn { margin-top: var(--space-1); }
	:global(html:not(.js)) .js { display: none; }
	:global(.js) .job[draggable='true'], :global(.js) th[draggable='true'] { cursor: grab; }
	.asked { color: var(--info); }
	.then.free { color: var(--ok); }
	.job.up, .job.over, tr.over > * { background: var(--hover); }
	.job.up { box-shadow: inset 2px 0 0 var(--accent); padding-left: var(--space-3); }
	/* Said in words and in a quieter ground, never by fading: the names stay readable. */
	.no, .no th { background: var(--quiet); }
	.narrow { justify-content: space-between; margin-bottom: var(--space-3); }
	.find { display: flex; gap: var(--space-2); }
	.find input { width: 11rem; }
	.picked { margin: 0; }
	.picked:not(:empty) { padding: var(--space-2) 0; }
	table { width: 100%; border-collapse: collapse; }
	thead th { padding: var(--space-1) var(--space-2); text-align: left; font-size: var(--text-xs); font-weight: 400; color: var(--muted); white-space: nowrap; }
	thead b { color: var(--text); font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
	tbody th { padding: var(--space-2); text-align: left; font-weight: var(--weight-semibold); white-space: normal; overflow-wrap: anywhere; }
	tbody th a { margin: 0; padding: 0; }
	tbody th span { display: block; font-size: var(--text-sm); font-weight: 400; }
	td { padding: 2px; vertical-align: top; }
	.chip { display: block; margin: 0 0 2px; padding: 2px var(--space-1); border-left: 3px solid; border-radius: var(--radius-xs); font-size: var(--text-xs); line-height: 1.35; color: var(--text); text-decoration: none; overflow-wrap: break-word; hyphens: auto; }
	a.chip:hover { text-decoration: underline; }
	.chip small { display: block; color: var(--muted); font-size: inherit; }
	.on { background: var(--ok-bg); border-color: var(--ok); }
	.changed { background: var(--st-gold-fill); border-color: var(--warn); }
	.busy { background: var(--st-blue-fill); border-color: var(--info); }
	.off { background: var(--quiet); border-color: var(--line-strong); }
	.key { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin-top: var(--space-3); font-size: var(--text-sm); color: var(--muted); }
	.key li { display: flex; gap: var(--space-2); align-items: center; }
	.key i { width: 1rem; height: .75rem; border-left-width: 3px; border-left-style: solid; border-radius: 2px; }
	@media (pointer: coarse), (max-width: 47.99rem) {
		.job .what, tbody th a { display: inline-flex; align-items: center; min-height: var(--target); }
		a.chip { min-height: var(--target); padding-block: var(--space-2); }
	}
	/* On a phone each person is a short list of the days something is on. */
	@media (max-width: 47.99rem) {
		table, tbody, tr, th[scope='row'], td { display: block; }
		thead, td.none { display: none; }
		tr { padding: var(--space-2) 0; border-top: 1px solid var(--line); }
		tbody th, td { border: 0; }
		tbody th { padding: 0 0 var(--space-1); }
		td { display: grid; grid-template-columns: 4rem minmax(0, 1fr); gap: 0 var(--space-2); padding: 2px 0; }
		td .day { align-self: center; font-size: var(--text-sm); color: var(--muted); }
		td .chip { grid-column: 2; font-size: var(--text-sm); }
	}
	@media (min-width: 48rem) {
		.day { display: none; }
		.scroll { overflow-x: auto; }
		table { table-layout: fixed; min-width: 38rem; }
		table.long { min-width: 74rem; }
		table.longest { min-width: 132rem; }
		thead th:first-child { width: 10rem; }
		thead th:first-child, tbody th { position: sticky; left: 0; z-index: 1; background: var(--panel); }
		tr.over > th { background: var(--hover); }
		tbody tr > * { border-top: 1px solid var(--line); }
		td, thead th:not(:first-child) { border-left: 1px solid var(--line); }
		thead .today { box-shadow: inset 0 -2px 0 var(--accent); }
	}
	@media (min-width: 80rem) { .plan { grid-template-columns: 15rem minmax(0, 1fr); } }
</style>
