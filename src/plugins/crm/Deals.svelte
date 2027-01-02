<script lang="ts">
	// Deals as a kanban: a column for each stage and a card for each deal, or the same deals as a list. A card is dragged to
	// another column, or moved with its own menu of stages, which works by keyboard, on a phone and without JavaScript.
	import { enhance } from '$lib/enhance';
	import { at } from '$lib/addresses';
	import Blocks from '$lib/components/Blocks.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import type { Block } from '$lib/plugin-api';
	type Card = { id: number; name: string; who: string; owner: string; value: string; close: string; late: boolean; days: number; reason: string };
	type Column = { id: number; name: string; kind: 'open' | 'won' | 'lost'; count: number; value: string; deals: Card[] };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			up: { label: string; href: string }; columns: Column[]; stages: Array<{ id: number; name: string; kind: string }>; who: string; view: 'board' | 'list';
			open: { count: number; value: string }; owners: Array<{ id: number; name: string }>; any: boolean; admin: boolean; most: number; saved: string; tables: Block[]
		}
	);
	let held = $state<{ id: number; from: number } | null>(null), over = $state(0), box: HTMLFormElement | undefined = $state();
	/** A card just dropped stands in its new column at once; the answer then says where it really is. */
	let gone = $state<{ id: number; to: number } | null>(null);
	const columns = $derived.by(() => {
		const from = gone && d.columns.find((c) => c.deals.some((x) => x.id === gone!.id)), it = from?.deals.find((x) => x.id === gone!.id);
		if (!gone || !from || !it || from.id === gone.to) return d.columns;
		return d.columns.map((c) => c.id === from.id
			? { ...c, count: c.count - 1, deals: c.deals.filter((x) => x.id !== it.id) }
			: c.id === gone!.to ? { ...c, count: c.count + 1, deals: [...c.deals, { ...it, days: 0 }] } : c);
	});
	const here = (o: { who?: string; view?: string }) => {
		const who = o.who ?? d.who, view = o.view ?? d.view, q = new URLSearchParams([...(who ? [['who', who]] : []), ...(view === 'board' ? [['view', 'board']] : [])]).toString();
		return at(`/p/crm/deals${q ? `?${q}` : ''}`) ?? '';
	};
	const move = $derived(`?/move&view=board${d.who ? `&who=${d.who}` : ''}`);
	const tabs = $derived([
		{ href: here({ who: '' }), label: 'Everybody’s', current: !d.who }, { href: here({ who: 'mine' }), label: 'Mine', current: d.who === 'mine' },
		...d.owners.map((o) => ({ href: here({ who: String(o.id) }), label: o.name, current: d.who === String(o.id) }))
	]);
	const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
	function drop(to: number) {
		if (held && box && held.from !== to) {
			(box.elements.namedItem('id') as HTMLInputElement).value = String(held.id);
			(box.elements.namedItem('stage') as HTMLInputElement).value = String(to);
			gone = { id: held.id, to };
			box.requestSubmit();
		}
		held = null; over = 0;
	}
</script>

<PageHeader title="Deals" subtitle={d.any ? `${d.open.count} open${d.open.value ? `, worth ${d.open.value}` : ''}.` : 'Work somebody may give you, from the first word to won or lost.'} back={d.up}>
	{#snippet actions()}{#if d.admin}<a class="btn quiet" href={at('/p/crm/stages')}>Stages</a>{/if}<a class="btn" href={at('/p/crm/deal')}><Icon name="plus" />Add a deal</a>{/snippet}
</PageHeader>
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{:else if d.saved}<Notice tone="ok">{d.saved}</Notice>{/if}
{#if d.any}
	<div class="over">
		<Tabs label="Whose deals" variant="filter" {tabs} />
		<Tabs label="How to see them" variant="bar" tabs={[{ href: here({ view: 'list' }), label: 'List', current: d.view === 'list' }, { href: here({ view: 'board' }), label: 'Board', current: d.view === 'board' }]} />
	</div>
	{#if d.view === 'list'}
		{#if d.tables.length}<Blocks blocks={d.tables} nested boxed within="Deals" />{:else}<EmptyState title="None here">Look under Everybody’s.</EmptyState>{/if}
	{:else}
		<form method="POST" action={move} bind:this={box} use:enhance={() => async ({ update }) => { await update(); gone = null; }} hidden><input name="id" /><input name="stage" /></form>
		<div class="board" class:held={!!held}>{#each columns as c (c.id)}
			<section class="col {c.kind}" class:over={over === c.id && held?.from !== c.id} aria-labelledby="col-{c.id}" ondragover={(e) => { if (held) { e.preventDefault(); over = c.id; } }} ondragleave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) over = 0; }} ondrop={(e) => { e.preventDefault(); drop(c.id); }} role="group">
				<header>
					<h2 id="col-{c.id}">{c.name}</h2><span class="n" title={c.kind === 'open' ? 'Deals here' : 'Closed in the last 30 days'}>{c.count}</span>
					{#if c.value}<span class="sum">{c.value}</span>{/if}
				</header>
				<ul>{#each c.deals as x (x.id)}<li class:going={held?.id === x.id} draggable="true" ondragstart={(e) => { held = { id: x.id, from: c.id }; e.dataTransfer?.setData('text/plain', x.name); }} ondragend={() => { held = null; over = 0; }}>
					<a href={at(`/p/crm/deal?id=${x.id}`)} draggable="false">{x.name}</a>
					{#if x.who}<span class="muted">{x.who}</span>{/if}
					{#if x.value}<span class="value">{x.value}</span>{/if}
					{#if x.reason}<span class="muted">{x.reason}</span>{/if}
					<div class="foot">
						{#if x.owner}<span class="who" title={x.owner} aria-label="{x.owner} looks after it" role="img">{initials(x.owner)}</span>{/if}
						<span class="when">{#if c.kind === 'open' && x.close}<span class:late={x.late}>{x.late ? 'Was due' : 'By'} {x.close}</span>{:else if c.kind === 'open' && x.days > 0}<span class="muted">{x.days} {x.days === 1 ? 'day' : 'days'} here</span>{/if}</span>
						<details class="to">
							<summary aria-label="Move {x.name}" title="Move"><Icon name="swap" /></summary>
							<form method="POST" action={move} use:enhance><input type="hidden" name="id" value={x.id} />
								{#each d.stages.filter((s) => s.id !== c.id) as s (s.id)}<button class="btn quiet small" name="stage" value={s.id}>{s.name}</button>{/each}
							</form>
						</details>
					</div>
				</li>{/each}</ul>
				{#if !c.deals.length}<p class="none">{held ? 'Drop it here' : c.kind === 'open' ? 'None here' : 'None in 30 days'}</p>{/if}
				{#if c.count > c.deals.length}<p class="none"><a href={here({ view: 'list' })}>{c.count - c.deals.length} more in the list</a></p>{/if}
				{#if c.kind === 'open'}<a class="add" href={at(`/p/crm/deal?stage=${c.id}`)}><Icon name="plus" />Add{' '}<span class="sr-only">a deal to {c.name}</span></a>{/if}
			</section>{/each}</div>
	{/if}
{:else}<EmptyState title="No deals yet">Add one when somebody asks for a price, or make one from an email.{#snippet action()}<a class="btn" href={at('/p/crm/deal')}>Add a deal</a>{/snippet}</EmptyState>{/if}

<style>
	:global(main:has(.board)) { max-width: none; }
	.over { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); margin-bottom: var(--space-4); }
	/* A column is a trough in the page with its cards lifted in it, as wide as a card reads well, however many stages there are. */
	.board { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(13.5rem, 1fr); gap: var(--space-3); overflow-x: auto; padding-bottom: var(--space-3); align-items: stretch; scroll-snap-type: x proximity; }
	.col { display: flex; flex-direction: column; min-width: 0; min-height: 20rem; padding: var(--space-2); border: 1px solid transparent; border-radius: var(--radius-card); background: var(--sidebar); scroll-snap-align: start; }
	.col.over { border-color: var(--accent-ink); background: var(--selected); }
	header { display: flex; align-items: center; gap: var(--space-2); min-height: 2.5rem; padding: 0 var(--space-2); }
	h2 { margin: 0; font-size: var(--text-body); overflow-wrap: anywhere; }
	.n { min-width: 1.5rem; padding: 0 var(--space-2); border-radius: var(--radius-pill); background: var(--panel); color: var(--muted); font-size: var(--text-meta); line-height: 1.5rem; text-align: center; font-variant-numeric: tabular-nums; }
	.won .n { background: var(--ok-bg); color: var(--ok); }
	.sum { margin-left: auto; color: var(--muted); font-size: var(--text-meta); font-variant-numeric: tabular-nums; }
	ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
	li { position: relative; display: grid; gap: var(--space-1); padding: var(--space-3); border: 1px solid var(--card-line); border-radius: var(--radius-menu); background: var(--panel); box-shadow: var(--card-shadow); font-size: var(--text-sm); overflow-wrap: anywhere; }
	:global(.js) li { cursor: grab; }
	li:hover { border-color: var(--line-strong); }
	li.going { opacity: 0.45; }
	/* A press anywhere on the card opens it. */
	.col li > a { margin: 0; padding: 0; min-height: 0; color: var(--text); font-size: var(--text-body); font-weight: var(--weight-semibold); text-decoration: none; }
	.col li > a::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
	.value { font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
	.foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-height: 2rem; margin-top: var(--space-1); }
	.who { display: grid; place-items: center; width: 1.5rem; height: 1.5rem; flex: none; border-radius: 50%; background: var(--st-blue-fill); color: var(--st-blue); font-size: var(--text-xs); font-weight: var(--weight-semibold); }
	.when { flex: 1 1 0; min-width: 0; color: var(--muted); font-size: var(--text-meta); }
	.late { color: var(--err); }
	/* The menu of stages is over the card's own link, and opens inside the card so the column can't cut it off. */
	.to { position: relative; z-index: 1; margin: calc(var(--space-1) * -1) calc(var(--space-1) * -1) calc(var(--space-1) * -1) 0; }
	.to summary { display: grid; place-items: center; width: 2rem; height: 2rem; min-height: 0; padding: 0; border-radius: var(--radius-sm); color: var(--muted); list-style: none; cursor: pointer; }
	.board .foot .to > summary::before, .board .foot .to > summary::after { content: none; }
	.to summary::-webkit-details-marker { display: none; }
	.to summary:hover { background: var(--hover); color: var(--text); }
	.to[open] { flex: 1 1 100%; margin-right: 0; }
	.to[open] summary { margin-left: auto; }
	.to form { display: flex; flex-wrap: wrap; gap: var(--space-1); }
	.none { margin: 0; padding: var(--space-3); border: 1px dashed var(--line-strong); border-radius: var(--radius-menu); color: var(--muted); font-size: var(--text-sm); text-align: center; }
	ul:not(:empty) + .none { margin-top: var(--space-2); }
	.add { display: flex; align-items: center; gap: var(--space-2); min-height: 2.25rem; margin-top: var(--space-2); padding: 0 var(--space-2); border-radius: var(--radius-sm); color: var(--muted); font-size: var(--text-sm); text-decoration: none; }
	.add:hover { background: var(--hover); color: var(--text); }
	@media (pointer: coarse), (max-width: 40rem) { .to summary { width: var(--target); height: var(--target); } .add { min-height: var(--target); } }
	/* On a phone one column fills the screen and the next shows at its edge: swipe along the stages. */
	@media (max-width: 40rem) { .board { grid-auto-columns: 84%; scroll-snap-type: x mandatory; } .col { min-height: 0; } }
</style>
