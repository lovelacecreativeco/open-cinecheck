<script lang="ts">
	// Every labeled piece that went out: when, and when it came back.
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import { can } from '$lib/permissions';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Card from '$lib/components/ui/Card.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { whenText } from '$lib/format';
	import { problemHref } from '$lib/stock';
	import type { PageProps } from './$types';
	let { data, form, late, fresh, scanNow }: Pick<PageProps, 'data' | 'form'> & { late: string; fresh: string | null; scanNow: boolean } = $props();
	const b = $derived(data.booking);
	type Hand = { assignment?: number | null; assignments?: number[]; reason?: string; byhand?: { ok: boolean; message: string } } | null;
	const answer = $derived(form as Hand);
	const ticked = $derived(answer?.byhand && !answer.byhand.ok ? (answer.assignments ?? []) : []);
	// The first ones, and any a press was just answered on.
	const handed = $derived(data.assigned.filter((a, i) => i < data.handedMore.shown || ticked.includes(a.id)));
	const mayBack = $derived(can(data.staff, 'checkin'));
	const open = $derived(data.assigned.filter((a) => !a.in_at));
	/** What is true of every piece is said once, over the list: when they went out, and that they are all still out. */
	const sameOut = $derived(data.assigned.length > 1 && new Set(data.assigned.map((a) => whenText(a.out_at))).size === 1);
	const noneBack = $derived(open.length === data.assigned.length);
	const tick = $derived(mayBack && open.length > 1);
</script>

{#snippet said()}<p class="said">{#if open.length}<StatusBadge tone="warn">{open.length === 1 ? 'Still out' : `${open.length} still out`}</StatusBadge>{/if}{#if sameOut}<span class="muted">{noneBack ? 'since' : 'Out'} {whenText(data.assigned[0].out_at)}</span>{/if}</p>{/snippet}

{#snippet list()}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap plain handed-in" role="group" aria-labelledby="items-h" tabindex="0">
		<table class="stack handed">
			<thead><tr>{#if tick}<th class="tick"><span class="sr-only">Tick</span></th>{/if}<th>Code</th><th>Item</th>{#if !sameOut}<th>Out</th>{/if}{#if !noneBack}<th>Back</th>{/if}</tr></thead>
			<tbody>
				{#each handed as a, i (a.id)}
					<tr class:fresh={fresh === a.out_at} id={moreId(i, data.handedMore)}>
						{#if tick}<td class="tick">{#if !a.in_at}<input type="checkbox" name="assignment" value={a.id} id="out-{a.id}" aria-label="{a.model} ({a.code})" checked={ticked.includes(a.id)} />{/if}</td>{/if}
						<td class="code lead">{a.code}{#if fresh === a.out_at}<span class="pill new just">Just now</span>{/if}</td>
						<td data-label="Item"><span>{a.model}{#if a.option}{' '}({a.option}){/if}{#if a.kit}{' '}<span class="muted">in {a.kit}</span>{/if}</span></td>
						{#if !sameOut}<td data-label="Out">{whenText(a.out_at)}</td>{/if}
						{#if !noneBack}<td data-label="Back">
							{#if a.in_at}{whenText(a.in_at)}{#if a.in_how === 'by_hand'}{' '}<span class="muted">by hand: {a.in_note}</span>{:else if a.in_recorded_at && a.in_note}{' '}<span class="muted">{a.in_note}</span>{/if}{#if a.in_recorded_at}{' '}<span class="muted">(typed in {whenText(a.in_recorded_at)})</span>{/if}
							{:else}<StatusBadge tone="warn">Still out</StatusBadge>{/if}
						</td>{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<ShowMore more={data.handedMore} many="items handed over" />
{/snippet}

<Card title="Items handed over" headingId="items-h" icon="checkout" area="operations" action={data.assigned.length ? said : undefined}>
	{#if !data.assigned.length}<EmptyState inline>Nothing has gone out yet. {#if scanNow}Scan the first label above.{/if}</EmptyState>
	{:else if open.length && mayBack}
		<!-- What can go wrong with a piece is asked once, under the list, for the ones ticked in it. -->
		<form method="POST" action="?/byhand{late}" use:enhance={busy}>
			{@render list()}
			{#if !tick}<input type="hidden" name="assignment" value={open[0].id} />{/if}
			<div class="wrong">
				<details open={ticked.length > 0 || undefined}>
					<summary>Label won’t scan?</summary>
					{#if tick}<p class="hint">Tick what came back in the list, then say why it wasn’t scanned.</p>{/if}
					<div class="row">
						<Field id="reason" label="Why it’s marked back without a scan" error={answer?.byhand && !answer.byhand.ok ? answer.byhand.message : null}>
							{#snippet control(x)}<input type="text" name="reason" maxlength="300" defaultValue={answer?.reason ?? ''} {...x} />{/snippet}
						</Field>
						<button class="btn quiet">Mark back by hand</button>
					</div>
				</details>
				{#if tick}<button class="as-link" formmethod="GET" formaction="/admin/checkin/problem" name="booking" value={b.id}>Missing or damaged?</button>
				{:else}<a class="trouble" href={problemHref(open[0].item_id, b.id, null)}>Missing or damaged?</a>{/if}
			</div>
		</form>
	{:else}{@render list()}{/if}
</Card>

<style>
	.just { display: table; margin-top: var(--space-1); }
	/* Out and back stay narrow, so the last column's words don't push the table out of its card. */
	.handed :global(td), .handed :global(th) { padding-inline: var(--space-2); }
	.handed :global(td[data-label='Back']) { min-width: 9rem; }
	/* A code is copied and read out whole, and a word keeps its letters together: the table scrolls before either breaks. */
	@media (min-width: 40.01rem) { .handed .code { white-space: nowrap; } .handed :global(td[data-label='Item']) { min-width: 8rem; overflow-wrap: normal; word-break: normal; } .handed :global(td[data-label='Out']) { min-width: 9rem; } }
	.said { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--space-1) var(--space-2); margin: 0; font-size: var(--text-sm); }
	.tick { width: 2.25rem; }
	.tick input { margin: 0; }
	.handed tr:has(.tick :checked) { background: var(--selected); }
	.wrong { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0 var(--space-6); padding-top: var(--space-2); }
	.wrong details { min-width: 0; }
	.wrong details[open] { flex: 1 1 100%; }
	.wrong :global(.field) { flex: 1 1 18rem; max-width: 28rem; }
	.wrong .row { align-items: end; }
	.trouble, .as-link { display: inline-flex; align-items: center; min-height: var(--target); padding: 0; border: 0; background: none; color: var(--link, var(--accent-ink)); font: inherit; text-decoration: underline; text-underline-offset: 0.18em; cursor: pointer; }
	.plain { box-shadow: none; }
	/* Items handed over where there is little room, on a phone or in a narrow column of a wider screen: the code and name
	   lead, then one short line each for out and back, and the by-hand fold takes the whole width. */
	.handed-in { container: handed / inline-size; }
	@container handed (max-width: 38rem) {
		.handed thead { display: none; }
		.handed, .handed tbody { display: block; width: 100%; }
		.handed tr { padding-inline: var(--space-4); border-bottom: 1px solid var(--line); }
		.handed tr:last-child { border-bottom: 0; }
		.handed :global(td) { border: 0; }
		.handed :global(td:is([data-label='Item'], [data-label='Out'], [data-label='Back'])) { min-width: 0; }
		.handed :global(tr) { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: var(--space-3); padding-block: var(--space-2); }
		.handed :global(td) { display: block; width: auto; padding: var(--space-1) 0; }
		.handed :global(td.lead) { padding-block: var(--space-1); }
		/* The tick keeps a column of its own, beside the name. */
		.handed :global(tr:has(> td.tick)) { position: relative; padding-left: calc(var(--space-4) + var(--target) - var(--space-2)); }
		.handed :global(td.tick) { position: absolute; top: calc(var(--space-2) + 2px); right: auto; left: var(--space-1); display: block; width: auto; padding: 0; }
		.handed :global(td:is([data-label='Out'], [data-label='Back'])) { flex: 1 1 100%; padding-block: 0; }
		.handed :global(td::before) { content: attr(data-label) ': '; display: inline; float: none; width: auto; margin: 0 var(--space-1) 0 0; }
		.handed :global(td.lead::before) { content: none; }
		.handed :global(td[data-label='Item']::before) { content: none; }
		/* Out, back and what to do about it on as few lines as they need. */
		.handed :global(td[data-label='Back']) { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-3); font-size: var(--text-sm); }
		/* Still out: its badge stands after when it went. */
		.handed :global(td[data-label='Back']:has(.pill)) { flex: 0 1 auto; }
		.handed :global(td[data-label='Back']:has(.pill)::before) { content: none; }
		.handed :global(tr:has(td[data-label='Back'] .pill) td[data-label='Out']) { flex: 0 1 auto; }
	}
</style>
