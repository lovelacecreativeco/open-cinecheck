<script lang="ts">
	// Every labeled piece that went out: when, and when it came back.
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { moreId } from '$lib/more';
	import { can } from '$lib/permissions';
	import { enhance } from '$app/forms';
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
	// The first ones, and any a press was just answered on (its answer stands on its row).
	const handed = $derived(data.assigned.filter((a, i) => i < data.handedMore.shown || form?.assignment === a.id));
</script>

<Card title="Items handed over" headingId="items-h">
	{#if data.assigned.length}
		<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="table-wrap plain handed-in" role="group" aria-labelledby="items-h" tabindex="0">
			<table class="stack handed">
				<thead><tr><th>Code</th><th>Item</th><th>Out</th><th>Back</th></tr></thead>
				<tbody>
					{#each handed as a, i (a.id)}
						<tr class:fresh={fresh === a.out_at} id={moreId(i, data.handedMore)}>
							<td class="code lead">{a.code}{#if fresh === a.out_at}<span class="pill new just">Just now</span>{/if}</td>
							<td data-label="Item"><span>{a.model}{#if a.option}{' '}({a.option}){/if}{#if a.kit}{' '}<span class="muted">in {a.kit}</span>{/if}</span></td>
							<td data-label="Out">{whenText(a.out_at)}</td>
							<td data-label="Back">
								{#if a.in_at}{whenText(a.in_at)}{#if a.in_how === 'by_hand'}{' '}<span class="muted">by hand: {a.in_note}</span>{:else if a.in_recorded_at && a.in_note}{' '}<span class="muted">{a.in_note}</span>{/if}{#if a.in_recorded_at}{' '}<span class="muted">(typed in {whenText(a.in_recorded_at)})</span>{/if}
								{:else}
									<StatusBadge tone="warn">Still out</StatusBadge>
									<details>
										<summary>Label won’t scan?</summary>
										<form method="POST" action="?/byhand{late}" use:enhance={busy}>
											<input type="hidden" name="assignment" value={a.id} />
											<Field id="reason-{a.id}" label="Why it’s marked back without a scan" error={form?.assignment === a.id && !form?.byhand?.ok ? form?.byhand?.message : null}>
												{#snippet control(x)}<input type="text" name="reason" maxlength="300" {...x} required minlength="3" />{/snippet}
											</Field>
											<button class="btn quiet small">Mark back by hand</button>
										</form>
									</details>
									{#if can(data.staff, 'checkin')}<a class="trouble" href={problemHref(a.item_id, b.id, null)}>Missing or damaged?</a>{/if}
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<ShowMore more={data.handedMore} many="items handed over" />
	{:else}<EmptyState inline>Nothing has gone out yet. {#if scanNow}Scan the first label above.{/if}</EmptyState>{/if}
</Card>

<style>
	.just { display: table; margin-top: var(--space-1); }
	/* Out and back stay narrow, so the last column's words don't push the table out of its card. */
	.handed :global(td), .handed :global(th) { padding-inline: var(--space-2); }
	.handed :global(td[data-label='Back']) { min-width: 9rem; }
	/* A code is copied and read out whole, and a word keeps its letters together: the table scrolls before either breaks. */
	@media (min-width: 40.01rem) { .handed .code { white-space: nowrap; } .handed :global(td[data-label='Item']) { min-width: 8rem; overflow-wrap: normal; word-break: normal; } .handed :global(td[data-label='Out']) { min-width: 9rem; } }
	.trouble { display: inline-block; text-decoration: underline; text-underline-offset: 0.18em; margin-top: var(--space-1); font-size: var(--text-sm); }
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
		.handed :global(td:is([data-label='Out'], [data-label='Back'])) { flex: 1 1 100%; padding-block: 0; }
		.handed :global(td::before) { content: attr(data-label) ': '; display: inline; float: none; width: auto; margin: 0 var(--space-1) 0 0; }
		.handed :global(td.lead::before) { content: none; }
		.handed :global(td[data-label='Item']::before) { content: none; }
		/* Out, back and what to do about it on as few lines as they need. */
		.handed :global(td[data-label='Back']) { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--space-3); font-size: var(--text-sm); }
		/* Still out: its badge stands after when it went, and the two things to do about it share the line under that. */
		.handed :global(td[data-label='Back']:has(.pill)) { display: contents; font-size: var(--text-sm); }
		.handed :global(td[data-label='Back']:has(.pill)::before) { content: none; }
		.handed :global(tr:has(td[data-label='Back'] .pill) td[data-label='Out']) { flex: 0 1 auto; }
		.handed :global(tr:has(td[data-label='Back'] .pill) td[data-label='Item']) { flex: 1 1 60%; }
		.handed :global(td details[open]) { flex: 1 1 100%; }
		.handed .trouble { display: inline-flex; align-items: center; min-height: var(--target); margin: 0; }
	}
</style>
