<script lang="ts">
	import { readOut } from '$lib/activity';
	// Who did what, newest first: the audit log in words. Two pickers and older/newer links; works without JavaScript.
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Field from '$lib/components/ui/Field.svelte';
	import { whenText } from '$lib/format';
	import { lower, siteWords } from '$lib/terms';
	let { data } = $props();
	/** A record by its name ("Ada Park", "Camcorder 2GX92M"); a booking by its number and whose it is; else its kind and number. */
	const record = (r: { entity: string; entityId: number | null; about: string | null; name: string | null }) => {
		if (r.about) return r.about;
		if (r.name) return r.entity === 'booking' ? `#${r.entityId} ${r.name}` : r.name;
		if (!r.entityId) return '';
		const word = r.entity === 'booking' ? data.terms.booking : r.entity === 'borrower' ? data.terms.borrower : readOut(r.entity);
		return `${word} #${r.entityId}`;
	};
	const filtered = $derived(!!data.kind || !!data.ask.who || !!data.ask.booking);
</script>

<svelte:head><title>Activity • {data.program.name}</title></svelte:head>

<PageHeader title="Activity" crumbs={[{ href: '/admin/settings', label: 'Settings' }]} subtitle="Who did what, newest first. Nothing here can be changed or removed." />

<form method="GET"><div class="log-pick">
	<Field id="kind" label="About">{#snippet control(a)}<select name="kind" {...a}><option value="">Everything but sign-ins</option>{#each data.kinds as k (k.key)}<option value={k.key} selected={k.key === data.kind}>{siteWords(k.label, data.terms)}</option>{/each}</select>{/snippet}</Field>
	<Field id="who" label="By">{#snippet control(a)}<select name="who" {...a}><option value="">Anyone</option>{#each data.staffList as p (p.id)}<option value={p.id} selected={p.id === data.ask.who}>{p.name}</option>{/each}</select>{/snippet}</Field>
	<Field id="booking" label="{data.terms.booking} number">{#snippet control(a)}<input name="booking" inputmode="numeric" maxlength="12" defaultValue={data.ask.booking ?? ''} {...a} />{/snippet}</Field>
	<div class="go"><button class="btn quiet">Show</button>{#if filtered}<a href="/admin/settings/activity">Show everything</a>{/if}</div>
</div></form>

{#if data.rows.length}
	<!-- A scrolling table must take keyboard focus (WCAG 2.1.1). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table-wrap" role="group" aria-label="Activity" tabindex="0">
		<table class="stack">
			<thead><tr><th>What</th><th>Who</th><th>When</th></tr></thead>
			<tbody>
				{#each data.rows as r (r.id)}
					<tr>
						<td class="lead">{siteWords(r.what, data.terms)}{#if r.gear}: {r.gear}{/if}{#if record(r)}{' • '}{#if r.href}<a href={r.href}>{record(r)}</a>{:else}<span class="muted">{record(r)}</span>{/if}{/if}{#if r.detail}<br /><span class="muted">{r.detail}</span>{/if}</td>
						<td data-label="Who">{r.who ?? 'The app, or someone outside the counter'}</td>
						<td data-label="When">{whenText(r.at)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if data.newest || data.older}
		<nav class="turn" aria-label="Pages">{#if data.newest}<a class="btn quiet" href={data.newest}>Newest</a>{/if}{#if data.older}<a class="btn quiet" href={data.older}>Older</a>{/if}</nav>
	{/if}
{:else}
	<EmptyState title="Nothing here">{filtered ? `Nothing matches. Try everything, or another ${lower(data.terms.booking)} number.` : 'What people do at the counter shows here.'}</EmptyState>
{/if}

<style>
	.log-pick { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); align-items: end; margin-bottom: var(--space-4); }
	.log-pick :global(.field) { margin-bottom: 0; }
	.go .btn { min-height: max(2.75rem, var(--target)); }
	.go { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; }
	/* On a phone a row is two lines: what happened, then who and when. */
	@media (max-width: 40rem) {
		.lead { line-height: var(--leading-tight); }
		.lead a { padding-block: 0.875rem; }
		td:not(.lead) { display: inline; padding: 0; color: var(--muted); font-size: var(--text-sm); }
		td:not(.lead)::before { content: none; }
		td:last-child::before { content: ' • '; float: none; margin: 0; }
		.log-pick { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.log-pick > :global(:first-child), .go { grid-column: 1 / -1; }
	}
	.turn { display: flex; gap: var(--space-3); margin-top: var(--space-4); }
</style>
