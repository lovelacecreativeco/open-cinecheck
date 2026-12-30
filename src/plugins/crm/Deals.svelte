<script lang="ts">
	// The board of deals: a column for each stage. A card is dragged to another one, or moved with its own list of stages,
	// which works by keyboard, on a phone and without JavaScript.
	import { enhance } from '$app/forms';
	import { at } from '$lib/addresses';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	type Card = { id: number; name: string; who: string; owner: string; value: string; close: string; late: boolean; days: number; reason: string };
	type Column = { id: number; name: string; kind: 'open' | 'won' | 'lost'; count: number; value: string; deals: Card[] };
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(
		data as {
			up: { label: string; href: string }; columns: Column[]; stages: Array<{ id: number; name: string; kind: string }>; who: string;
			owners: Array<{ id: number; name: string }>; any: boolean; admin: boolean; most: number; saved: string
		}
	);
	let held = $state<{ id: number; from: number } | null>(null), over = $state(0), box: HTMLFormElement | undefined = $state();
	const see = (who: string) => at(`/p/crm/deals${who ? `?who=${who}` : ''}`) ?? '';
	const tabs = $derived([
		{ href: see(''), label: 'Everybody’s', current: !d.who }, { href: see('mine'), label: 'Mine', current: d.who === 'mine' },
		...d.owners.map((o) => ({ href: see(String(o.id)), label: o.name, current: d.who === String(o.id) }))
	]);
	function drop(to: number) {
		if (held && box && held.from !== to) {
			(box.elements.namedItem('id') as HTMLInputElement).value = String(held.id);
			(box.elements.namedItem('stage') as HTMLInputElement).value = String(to);
			box.requestSubmit();
		}
		held = null; over = 0;
	}
</script>

<PageHeader title="Deals" subtitle="Work somebody may give you, from the first word to won or lost." back={d.up}>
	{#snippet actions()}{#if d.admin}<a class="btn quiet" href={at('/p/crm/stages')}>Stages</a>{/if}<a class="btn" href={at('/p/crm/deal')}>Add a deal</a>{/snippet}
</PageHeader>
{#if form?.message}<Notice tone={form.ok === false ? 'error' : 'ok'} focus>{form.message}</Notice>{:else if d.saved}<Notice tone="ok">{d.saved}</Notice>{/if}
{#if d.any}
	<Tabs label="Whose deals" variant="chips" {tabs} />
	<form method="POST" action="?/move{d.who ? `&who=${d.who}` : ''}" bind:this={box} use:enhance hidden><input name="id" /><input name="stage" /></form>
	<div class="board" class:held={!!held}>{#each d.columns as c (c.id)}
		<section class="col" class:over={over === c.id && held?.from !== c.id} aria-labelledby="col-{c.id}" ondragover={(e) => { if (held) { e.preventDefault(); over = c.id; } }} ondragleave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) over = 0; }} ondrop={(e) => { e.preventDefault(); drop(c.id); }} role="group">
			<header><h2 id="col-{c.id}">{c.name}</h2><span class="muted">{c.count}{c.value ? `, ${c.value}` : ''}</span>{#if c.kind !== 'open'}<span class="muted when">Last 30 days</span>{/if}</header>
			<ul>{#each c.deals as x (x.id)}<li draggable="true" ondragstart={(e) => { held = { id: x.id, from: c.id }; e.dataTransfer?.setData('text/plain', x.name); }} ondragend={() => { held = null; over = 0; }}>
				<a href={at(`/p/crm/deal?id=${x.id}`)}>{x.name}</a>
				{#if x.who}<span>{x.who}</span>{/if}
				<span class="muted line">{#if x.value}<span class="value">{x.value}</span>{/if}{#if c.kind === 'open' && x.close}<span class:late={x.late}>{x.late ? 'Was to be decided by' : 'By'} {x.close}</span>{/if}{#if x.owner}<span>{x.owner}</span>{/if}{#if c.kind === 'open' && x.days > 0}<span>{x.days} {x.days === 1 ? 'day' : 'days'} here</span>{/if}{#if x.reason}<span>{x.reason}</span>{/if}</span>
				<form method="POST" action="?/move{d.who ? `&who=${d.who}` : ''}" use:enhance><input type="hidden" name="id" value={x.id} /><label class="sr-only" for="to-{x.id}">Move {x.name} to</label><select id="to-{x.id}" name="stage">{#each d.stages as s (s.id)}<option value={s.id} selected={s.id === c.id}>{s.name}</option>{/each}</select><button class="btn quiet small">Move<span class="sr-only"> {x.name}</span></button></form>
			</li>{/each}</ul>
			{#if c.count > c.deals.length}<p class="muted">{c.count - c.deals.length} more: open them from their company, or move these on first.</p>{/if}
			{#if !c.deals.length}<p class="muted none">None</p>{/if}
		</section>{/each}</div>
{:else}<EmptyState title="No deals yet">Add one when somebody asks for a price, or make one from an email.{#snippet action()}<a class="btn" href={at('/p/crm/deal')}>Add a deal</a>{/snippet}</EmptyState>{/if}

<style>
	:global(main:has(.board)) { max-width: none; }
	.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(10.75rem, 1fr); gap: var(--space-4); overflow-x: auto; margin-top: var(--space-4); padding-bottom: var(--space-3); align-items: start; }
	.col { min-width: 0; min-height: 12rem; border-top: 2px solid var(--line-strong); padding: var(--space-2) 0; }
	.col.over { border-top-color: var(--accent); background: var(--hover); }
	header { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: baseline; min-height: 2.75rem; }
	h2 { margin: 0; font-size: var(--text-page); }
	.when { flex-basis: 100%; font-size: var(--text-xs); }
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: grid; gap: 2px; padding: var(--space-3) 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
	:global(.js) li { cursor: grab; }
	.col li > a:first-child { margin: 0; padding: 0; font-weight: var(--weight-semibold); }
	.line { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); font-size: var(--text-sm); }
	.value { color: var(--text); font-variant-numeric: tabular-nums; }
	.late { color: var(--err); }
	li form { display: flex; gap: var(--space-2); margin-top: var(--space-1); }
	li select { flex: 1; min-width: 0; width: auto; }
	.none { padding-top: var(--space-2); border-top: 1px solid var(--line); }
	@media (max-width: 47.99rem) { .board { grid-auto-flow: row; grid-auto-columns: auto; grid-template-columns: minmax(0, 1fr); } .col { min-height: 0; } }
</style>
