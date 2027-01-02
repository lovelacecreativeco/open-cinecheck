<script lang="ts">
	// One report: the days and filters, its figures (press one to draw it), the chart with the days before behind it, every
	// number by day, week or month, who and what it is made of, and its lists. All of it is asked by the address.
	import SortHead from '$lib/components/SortHead.svelte';
	import { sortedAs } from '$lib/narrow';
	import { capital } from '$lib/text';
	import { enhance } from '$lib/enhance';
	import { page } from '$app/state';
	import { at } from '$lib/addresses';
	import { changeWords, written } from '$lib/figures';
	import type { FigureNow, ReportNow } from '$lib/plugin-api';
	import type { More as Shown } from '$lib/more';
	import { moreId } from '$lib/more';
	import { lower } from '$lib/terms';
	import Chart from '$lib/components/Chart.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import type { Asking } from './asking.ts';
	import type { GoalNow } from './goals.ts';
	import Bar from './Bar.svelte';
	import More from './More.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			barred: boolean; name: string; report: ReportNow; more: Shown[]; listMore: Shown[]; asking: Asking; spans: []; currency: string;
			near: Array<{ key: string; title: string }>; star: boolean; goals: GoalNow[];
			boards: Array<{ id: number; name: string; shared: boolean }>; admin: boolean
		}
	);
	const r = $derived(d.report), days = $derived(r?.days);
	const drawn = $derived(r?.figures.find((f) => f.key === r.drawn));
	const kind = (f: { unit: FigureNow['unit'] }) => ({ unit: f.unit });
	const say = (f: FigureNow, v: number | null, short?: boolean) => written(v, kind(f), d.currency, short);
	const over = $derived((r?.figures ?? []).filter((f) => !f.now && f.series.length > 1));
	/** Rows of a figure that is about right now have nothing before to be held against. */
	const compared = (p: ReportNow['parts'][number]) => !!days.was && p.rows.some((x) => x.was !== null);
	/** This page with one thing in its address changed. */
	const here = (set: Record<string, string>) => {
		const q = new URLSearchParams({ name: d.name, ...Object.fromEntries(new URLSearchParams(d.asking.query)), ...set });
		for (const [k, v] of [...q]) if (!v) q.delete(k);
		return `?${q}`;
	};
	const act = (name: string) => `?/${name}&${here({}).slice(1)}`;
	const file = (ext: string) => at(`/p/dashboards/files/report.${ext}`) + here({});
	const goal = $derived(new Map((d.goals ?? []).map((g) => [g.figure, g])));
	const to = $derived(form?.to as { label: string; href: string } | undefined);
	let copied = $state(false);
	async function copy() { await navigator.clipboard.writeText(new URL(here({}), page.url.href).href); copied = true; setTimeout(() => (copied = false), 4000); }
	const most = (rows: Array<{ value: number | null }>) => Math.max(1e-9, ...rows.map((x) => Math.abs(x.value ?? 0)));
</script>

{#snippet moved(change: number | null, good: boolean | null, was: string | null)}
	{#if change !== null}<span class="moved" class:good={good === true} class:bad={good === false}>{#if change}<Icon name={change > 0 ? 'up' : 'down'} /><span class="visually-hidden">{change > 0 ? 'Up' : 'Down'}</span>{' '}{/if}{#if change}{changeWords(change)}{:else}<span class="muted same">The same</span>{/if}</span>{#if was}{' '}<span class="muted">from {was}</span>{/if}
	{:else if was !== null}<span class="muted">{was} before</span>{/if}
{/snippet}

{#if d.barred}
	<PageHeader title="Report" back={{ href: at('/p/dashboards/all'), label: 'Reports' }} />
	<EmptyState title="Reports aren’t open to your role">An administrator can allow them under Settings → Staff, on your role.</EmptyState>
{:else}
<PageHeader title={r.title} subtitle={r.about} back={{ href: at('/p/dashboards/all'), label: 'Reports' }}>
	{#snippet status()}<form method="POST" action={act('star')} class="star-form" use:enhance><input type="hidden" name="report" value={d.name} /><input type="hidden" name="on" value={d.star ? 'no' : 'yes'} /><button class="star" class:lit={d.star} aria-pressed={d.star} title={d.star ? 'Take the star off' : 'Star it, to keep it on top of the reports'}><Icon name="star" /><span class="visually-hidden">Star this report</span></button></form>{/snippet}
	{#snippet actions()}
		<a class="btn quiet" href={file('pdf')} download data-sveltekit-reload>PDF</a><a class="btn quiet" href={file('csv')} download data-sveltekit-reload>CSV</a>
		<More>
			<li class="js"><button type="button" onclick={copy}><Icon name="copy" />{copied ? 'Copied' : 'Copy the link to this view'}</button></li>
			{#if drawn}
				<li><form method="POST" action={act('home')} use:enhance><input type="hidden" name="figure" value={drawn.key} /><button><Icon name="home" />Put {lower(drawn.label)} on my Home</button></form></li>
				{#each [...d.boards.slice(0, 8), { id: 0, name: 'a new dashboard' }] as b (b.id)}
					<li><form method="POST" action={act('put')} use:enhance><input type="hidden" name="board" value={b.id || 'new'} /><input type="hidden" name="key" value="{drawn.now ? 'number' : 'over'}.{drawn.key.replace('.', '--')}" /><button><Icon name="chart" />Put it on {b.name}</button></form></li>
				{/each}
				<li><a href={at(`/p/dashboards/tracking?figure=${drawn.key}#new-alert`)}><Icon name="bell" />Tell me when it crosses a line</a></li>
				{#if d.admin && !drawn.now}<li><a href={at(`/p/dashboards/tracking?figure=${drawn.key}#new-goal`)}><Icon name="star" />Set a goal for it</a></li>{/if}
			{/if}
			{#if d.admin}<li><a href={at(`/p/dashboards/tracking?report=report/${d.name}#new-send`)}><Icon name="mail" />Send this report regularly</a></li>{/if}
		</More>
	{/snippet}
</PageHeader>

{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}{#if to}{' '}<a href={to.href.startsWith('/p/') ? at(to.href) : to.href}>{to.label}</a>{/if}</Notice>{/if}

{#if d.near.length > 1}<nav class="near" aria-label={r.section_label}><ul>{#each d.near as n (n.key)}<li><a href={here({ name: n.key, figure: '', ...Object.fromEntries(Object.keys(d.asking.only).map((k) => [`only.${k}`, ''])) })} aria-current={n.key === d.name ? 'page' : undefined}>{n.title}</a></li>{/each}</ul></nav>{/if}

{#key `${d.name}/${d.asking.query}`}<Bar asking={d.asking} spans={d.spans} keep={{ name: d.name, ...(d.asking.ask.figure ? { figure: d.asking.ask.figure } : {}) }} report every={days.every} filters={r.filters} />{/key}

{#if r.unfinished}<Notice tone="info">{r.unfinished}</Notice>{/if}

<ul class="keys" aria-label="The figures">
	{#each r.figures as f (f.key)}
		{@const g = goal.get(f.key)}
		<li class:drawn={f.key === r.drawn}>
			<svelte:element this={f.now || !over.includes(f) ? 'div' : 'a'} class="key-figure" href={f.now || !over.includes(f) ? undefined : here({ figure: f.key })} data-sveltekit-reset={f.now ? undefined : 'false'} aria-current={f.key === r.drawn ? 'true' : undefined}>
				<span class="label">{f.label}{#if f.now && !/\bnow$/i.test(f.label)}{' '}<span class="muted">(now)</span>{/if}</span>
				<strong class:long={f.shown.length > 8}>{f.shown}</strong>
				<span class="line">{@render moved(f.change, f.good, f.was_shown)}</span>
				{#if g}<span class="goal {g.state}"><svg aria-hidden="true"><rect class="track" width="100%" height="100%" rx="3" /><rect width="{Math.min(100, Math.max(0, g.share * 100))}%" height="100%" rx="3" /></svg><span>{g.words}</span></span>{/if}
			</svelte:element>
		</li>
	{/each}
</ul>

{#if drawn && over.includes(drawn)}
	<Card title="{drawn.label}, {days.words}" headingId="drawn">
		<p class="muted about">{drawn.about}</p>
		<Chart title="{drawn.label}, {days.words}" items={days.stretches.map((s, i) => ({ label: s.label, say: s.say, value: drawn.series[i] ?? null }))} was={days.was ? { now: capital(days.words), name: capital(days.was.words), items: days.was.stretches.slice(0, days.stretches.length).map((s, i) => ({ say: s.say, value: drawn.was_series[i] ?? null })) } : undefined} view={d.asking.view || undefined} write={(v, short) => say(drawn, v, short)} straight={drawn.unit === 'percent'} />
	</Card>
{/if}

{#if over.length}
	<details class="all">
		<summary>Every number by {days.every}</summary>
		<div class="table-wrap across"><table><caption class="visually-hidden">Every number by {days.every}</caption>
			<thead><tr><th scope="col">Figure</th>{#each days.stretches as s (s.from)}<th scope="col" class="num">{s.label}</th>{/each}<th scope="col" class="num">All of it</th></tr></thead>
			<tbody>{#each over as f (f.key)}<tr><th scope="row">{f.label}</th>{#each f.series as v, i (i)}<td class="num">{v === null ? '' : say(f, v)}</td>{/each}<td class="num"><strong>{f.shown}</strong></td></tr>{/each}</tbody>
		</table></div>
	</details>
{/if}

<div class="parts">
	{#each r.parts as p, i (p.title)}
		<Card title={p.title} headingId="part-{i}">
			{#if p.rows.length}
				{@const top = most(p.rows)}
				<div class="table-wrap"><table class="part"><caption class="visually-hidden">{p.title}</caption>
					<thead class="visually-hidden"><tr><th scope="col">{p.by_label}</th><th scope="col">Value</th>{#if compared(p)}<th scope="col">Change</th>{/if}</tr></thead>
					<tbody>{#each p.rows as x, n (n)}<tr id={moreId(n, d.more[i])}>
						<th scope="row"><span class="who">{#if x.href}<a href={at(x.href)}>{x.label}</a>{:else}{x.label}{/if}</span><svg class="bar" aria-hidden="true"><rect class="track" width="100%" height="100%" rx="3" /><rect class:loss={(x.value ?? 0) < 0} width="{(Math.abs(x.value ?? 0) / top) * 100}%" height="100%" rx="3" /></svg></th>
						<td class="num"><strong>{x.shown}</strong>{#if x.share !== null}<span class="muted share">{(x.share * 100).toLocaleString('en-US', { maximumFractionDigits: x.share < 0.1 ? 1 : 0 })}%</span>{/if}</td>
						{#if compared(p)}<td class="num ch">{#if x.change !== null}{@render moved(x.change, x.good, null)}{:else if x.was === 0 || x.was === null}<span class="muted">New</span>{/if}</td>{/if}
					</tr>{/each}</tbody>
				</table></div>
				<ShowMore more={d.more[i]} many="rows of {lower(p.title)}" />
			{:else}<EmptyState inline>Nothing in these days.</EmptyState>{/if}
		</Card>
	{/each}
</div>

{#each r.lists as l, i (l.key)}
	<Card title={l.count ? `${l.title} (${l.count.toLocaleString('en-US')})` : l.title} headingId="list-{i}">
		{#if l.about}<p class="muted about">{l.about}</p>{/if}
		{#if l.rows.length}
			<div class="table-wrap"><table class="stack"><caption class="visually-hidden">{l.title}</caption>
				<thead><tr>{#each l.columns as c, n (c)}{@const by = l as unknown as { sort: string; sorts: boolean }}<th scope="col" class:num={l.rows[0][n]?.figure} aria-sort={by.sorts ? sortedAs(by.sort, `c${n}`) : undefined}>{#if by.sorts}<SortHead by="c{n}" sort={by.sort} name="sort-l{i}">{c}</SortHead>{:else}{c}{/if}</th>{/each}</tr></thead>
				<tbody>{#each l.rows as row, n (n)}<tr id={moreId(n, d.listMore[i])}>{#each row as c, k (k)}{#if k === 0}<th scope="row" class="lead">{#if c.href}<a href={at(c.href)}>{c.text}</a>{:else}{c.text}{/if}</th>{:else}<td class:num={c.figure} data-label={l.columns[k]}>{#if c.href}<a href={at(c.href)}>{c.text}</a>{:else}{c.text}{/if}</td>{/if}{/each}</tr>{/each}</tbody>
			</table></div>
			<ShowMore more={d.listMore[i]} many="rows of {lower(l.title)}" />
		{:else}<EmptyState inline>{l.empty}</EmptyState>{/if}
	</Card>
{/each}

<p class="muted counted">Counted {new Date(r.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: (page.data.timeZone as string) ?? undefined })}: {capital(days.words)}{days.words === days.dates ? '' : `, ${days.dates}`}{days.was ? `, held against ${days.was.words}` : ''}.{over.length ? ' Press a figure to draw it and read what it counts.' : ' These figures are about right now, whatever days are chosen.'}</p>
{/if}

<style>
	/* On a phone a press anywhere on a row opens what it names. */
	@media (pointer: coarse), (max-width: 40rem) {
		tbody tr:has(> th a) { position: relative; }
		tbody tr > th a::after { content: ''; position: absolute; inset: 0; }
		tbody tr > td a { position: relative; z-index: 1; display: inline-flex; align-items: center; min-height: var(--target); margin-block: calc((1lh - var(--target)) / 2); }
	}
	.star-form { display: inline-block; margin: 0; vertical-align: middle; }
	.star { display: inline-grid; place-items: center; width: var(--control-h); height: var(--control-h); padding: 0; border: 0; border-radius: var(--radius); background: none; color: var(--muted); font-size: 1rem; cursor: pointer; }
	.star:hover { background: var(--hover); }
	.star.lit { color: var(--warn); }
	@media (scripting: none) { .js { display: none; } }
	.near ul { display: flex; gap: var(--space-1); margin: 0 0 var(--space-4); padding: 0; overflow-x: auto; list-style: none; }
	.near li { flex: none; }
	.near a { display: inline-flex; align-items: center; min-height: 2rem; padding: 0 var(--space-3); border-radius: var(--radius-pill); color: var(--text); text-decoration: none; }
	.near a:hover { background: var(--hover); }
	.near a[aria-current] { background: var(--selected); color: var(--selected-text); font-weight: var(--weight-semibold); }
	.keys { display: grid; grid-template-columns: repeat(auto-fit, minmax(10.25rem, 1fr)); margin: 0 0 var(--stack-gap); padding: 0; list-style: none; border: 1px solid var(--card-line); border-radius: var(--radius-card); background: var(--panel); box-shadow: var(--card-shadow); overflow: hidden; }
	.keys li { display: flex; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); margin: 0 -1px -1px 0; }
	.key-figure { flex: 1; display: grid; grid-template-rows: auto auto 1fr; gap: var(--space-1); min-width: 0; padding: var(--space-3) var(--space-4); color: var(--text); text-decoration: none; }
	a.key-figure:hover { background: var(--hover); text-decoration: none; }
	.drawn { box-shadow: inset 0 2px 0 var(--accent); }
	.label { color: var(--muted); font-size: var(--text-sm); }
	.key-figure > strong { font-size: var(--text-2xl); line-height: 1.15; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
	.key-figure > strong.long { font-size: var(--text-xl); line-height: 1.65; }
	.same { font-weight: var(--weight-regular); }
	.line { min-height: 1.3em; font-size: var(--text-sm); }
	.moved { display: inline-flex; align-items: center; gap: 0.15em; font-weight: var(--weight-semibold); white-space: nowrap; }
	.moved :global(.icon) { width: 0.85em; height: 0.85em; }
	.moved.good { color: var(--ok); }
	.moved.bad { color: var(--err); }
	.goal { display: grid; gap: var(--space-1); font-size: var(--text-xs); color: var(--muted); }
	.goal svg { width: 100%; height: 6px; }
	.goal rect { fill: var(--accent); }
	.goal.reached rect { fill: var(--ok); }
	.goal.over rect { fill: var(--err); }
	.goal .track, .bar .track { fill: var(--quiet) !important; }
	.about { margin: 0 0 var(--space-3); font-size: var(--text-sm); }
	.all { margin-bottom: var(--stack-gap); }
	.all summary { width: fit-content; min-height: var(--target); display: flex; align-items: center; color: var(--accent-ink); cursor: pointer; }
	.across { overflow-x: auto; }
	.across :is(th, td) { white-space: nowrap; }
	.across tbody th { position: sticky; left: 0; background: var(--panel); }
	.parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: var(--stack-gap); margin-bottom: var(--stack-gap); align-items: start; }
	.parts :global(.card) { margin: 0; }
	.part { width: 100%; }
	.part th { width: 100%; font-weight: var(--weight-regular); }
	.who { display: block; overflow-wrap: anywhere; }
	.bar { display: block; width: 100%; height: 6px; margin-top: var(--space-1); }
	.bar rect { fill: var(--series-1); }
	.bar .loss { fill: var(--err); }
	.part td { white-space: nowrap; vertical-align: top; }
	.share { display: block; font-size: var(--text-sm); }
	.ch { font-size: var(--text-sm); }
	.counted { font-size: var(--text-sm); }
	@media (max-width: 40rem) {
		.keys { grid-template-columns: 1fr 1fr; }
		.key-figure { padding-inline: var(--space-3); }
		.near a { min-height: var(--target); }
		.star { width: var(--target); height: var(--target); }
		/* What changed stands under the figure, not past the edge. */
		.part tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--space-3); padding: var(--space-2) var(--space-3); border-top: 1px solid var(--line); }
		.part tr:first-child { border-top: 0; }
		.part :is(th, td) { padding: 0; border: 0; }
		.part th { grid-row: 1 / span 2; }
		.part .ch { grid-column: 2; }
		.part .ch:empty { display: none; }
	}
</style>
