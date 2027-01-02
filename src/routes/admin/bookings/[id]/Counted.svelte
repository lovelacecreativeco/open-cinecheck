<script lang="ts">
	// Gear that is counted, not labeled: numbers out and back.
	import { lower } from '$lib/terms';
	import { can } from '$lib/permissions';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import EarlierReturn from '$lib/components/EarlierReturn.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import { whenText } from '$lib/format';
	import type { PageProps } from './$types';
	let { data, form, late, live, scanNow, asideOn }: Pick<PageProps, 'data' | 'form'> & { late: string; live: boolean; scanNow: boolean; asideOn: (line: number) => number } = $props();
	const t = $derived(data.terms);
	const b = $derived(data.booking);
	const countedLines = $derived(data.lines.filter((l) => l.counted));
	const count = $derived((form as { count?: { ok: boolean; line: number; held: boolean; message: string } } | null)?.count ?? null);
</script>

{#if countedLines.length && (live || data.moves.length)}
	<Card title="Counted {lower(t.gear)}" headingId="counted-h" icon="sum" area="resources">
		<p class="muted">These aren’t labeled one by one. {data.getsReady ? 'Set the number aside here, or scan the model’s label above' : scanNow ? 'Scan the model’s label above to hand over all that is booked, or count some out here' : 'Count them out here, or scan the model’s label at pickup'}; count them back with what is missing or damaged.</p>
		{#if !data.assigned.some((a) => !a.in_at) && data.lines.some((l) => l.outNow)}<EarlierReturn view={data.earlier} part="on" to="/admin/bookings/{b.id}#counted-h" /><EarlierReturn view={data.earlier} part="form" to="/admin/bookings/{b.id}#counted-h" />{/if}
		<ul class="lines">
			{#each countedLines as l (l.id)}
				{@const toGoHere = Math.max(0, l.qty - l.outNow - l.back)}
				<li>
					<b>{l.name}</b>
					<span class="line-state muted">{l.outNow} out • {l.back} back or counted • {toGoHere} still to go{#if asideOn(l.id)} • {asideOn(l.id)} set aside{/if}</span>
					{#if l.outBy.length > 1 || (l.outBy.length === 1 && l.outBy[0].option !== null && l.choices.length)}<span class="line-state muted">Out: {l.outBy.map((x) => `${x.n} ${x.name}`).join(', ')}</span>{/if}
					{#if count && count.line === l.id}<Notice tone={count.ok ? 'ok' : count.held ? 'warn' : 'error'} focus>{count.message}</Notice>{/if}
					{#if live && (scanNow || data.getsReady) && toGoHere > 0 && can(data.staff, 'checkout')}
						<form method="POST" action={data.getsReady ? '?/countReady&ready=1' : '?/countOut'} use:enhance={busy} class="row count-row">
							<input type="hidden" name="line" value={l.id} />
							<Field id="out-{l.id}" label={data.getsReady ? 'Set aside' : 'Count out'}>{#snippet control(a)}<input type="number" name="qty" min="1" max={toGoHere} defaultValue={toGoHere} {...a} />{/snippet}</Field>
							{#if l.choices.length}
								<Field id="out-opt-{l.id}" label={l.group}>{#snippet control(a)}<select name="option" {...a}>{#each l.choices as c (c.id)}<option value={c.id}>{c.name}</option>{/each}<option value="none">No {l.group.toLowerCase()}</option></select>{/snippet}</Field>
							{/if}
							<button class="btn quiet">{data.getsReady ? 'Set aside' : 'Count out'}</button>
						</form>
					{/if}
					{#each l.outBy as o (o.option ?? 0)}
						<form method="POST" action="?/countBack{late}" use:enhance={busy} class="row count-row">
							<input type="hidden" name="line" value={l.id} />
							<input type="hidden" name="option" value={o.option ?? 'none'} />
							<Field id="back-{l.id}-{o.option ?? 0}" label="Back{l.outBy.length > 1 || l.choices.length ? ` (${o.name})` : ''}">{#snippet control(a)}<input type="number" name="back" min="0" max={o.n} defaultValue={o.n} {...a} />{/snippet}</Field>
							<Field id="missing-{l.id}-{o.option ?? 0}" label="Missing">{#snippet control(a)}<input type="number" name="missing" min="0" max={o.n} defaultValue="0" {...a} />{/snippet}</Field>
							<Field id="damaged-{l.id}-{o.option ?? 0}" label="Damaged">{#snippet control(a)}<input type="number" name="damaged" min="0" max={o.n} defaultValue="0" {...a} />{/snippet}</Field>
							<Field id="note-{l.id}-{o.option ?? 0}" label="Note" optional>{#snippet control(a)}<input type="text" name="note" maxlength="300" {...a} />{/snippet}</Field>
							<button class="btn quiet">Count back</button>
						</form>
					{/each}
				</li>
			{/each}
		</ul>
		{#if data.moves.length}
			<details class="moves">
				<summary>What was counted ({data.moves.length})</summary>
				<ul>
					{#each data.moves as mv (mv.id)}
						<li>{whenText(mv.at)}: {mv.qty} {mv.kind === 'out' ? 'out' : mv.kind === 'back' ? 'back' : mv.kind}{#if mv.option}{' '}({mv.option}){/if}{#if mv.note}{' '}<span class="muted">• {mv.note}</span>{/if}</li>
					{/each}
				</ul>
			</details>
		{/if}
	</Card>
{/if}

<style>
	.lines { list-style: none; margin: 0; padding: 0; }
	.count-row { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: end; margin-top: var(--space-2); }
	.count-row :global(.field) { margin-bottom: 0; }
	.count-row :global(input[type='number']) { width: 6rem; }
	.moves ul { margin: var(--space-2) 0 0; padding-left: var(--space-4); }
	.lines > li { padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
	.lines > li:first-child { padding-top: 0; }
	.lines > li:last-child { border-bottom: 0; padding-bottom: 0; }
	.line-state { display: block; margin-top: var(--space-1); }
</style>
