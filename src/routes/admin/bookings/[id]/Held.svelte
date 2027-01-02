<script lang="ts">
	// Labels scanned that wait to go out, or gear set aside before the pickup, handed over in one press.
	import { can } from '$lib/permissions';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import { whenText } from '$lib/format';
	import type { PageProps } from './$types';
	let { data, left, heldReady, charged }: Pick<PageProps, 'data'> & { left: number; heldReady: PageProps['data']['held']; charged: boolean } = $props();
	const b = $derived(data.booking);
	/** Everything on the list was got ready before the pickup: it is a list of what is on the shelf, not of what waits. */
	const allAside = $derived(data.held.length > 0 && data.held.every((h) => h.ready));
	const heldUnits = $derived(heldReady.reduce((n, h) => n + (h.qty ?? 1), 0));
</script>

{#if data.held.length}
	<Card title={allAside ? (left ? `Set aside: ${data.aside?.ready} of ${data.aside?.toGo}` : 'Everything is ready') : 'Waiting to go out'} headingId="held-h" class="held">
		{#if allAside}
			<p class="muted">Set aside for {b.borrower}, {whenText(b.pickup_at)}. {data.laterDay ? 'Hand it over in one press when they come.' : 'Hand it over in one press: each one is checked again as if scanned now.'}</p>
		{:else if heldReady.length === data.held.length}
			<p class="muted">These labels were scanned and wait to be checked out. Check them out together: each one is checked again as if scanned now.</p>
		{:else}
			<p class="muted">These labels were scanned and wait for what’s said beside each. Once that’s done, check them out together: each one is checked again as if scanned now.</p>
		{/if}
		<ul class="held-list">
			{#each data.held as h (h.id)}
				<li>
					<span>{#if h.qty}{h.qty} × {h.label}{:else}<span class="code">{h.code}</span> {h.label.replace(` (${h.code})`, '')}{/if}{#if h.waits}<span class="held-why">{h.ready ? 'At the pickup' : 'Waits'}: {h.waits}</span>{:else if !allAside}<span class="held-why ok">Ready to go out.</span>{/if}</span>
					<form method="POST" action="?/dropHeld" use:enhance={busy}>
						<input type="hidden" name="held" value={h.id} />
						<button class="btn quiet small" aria-label="Remove {h.code || h.label} from the {allAside ? 'list' : 'waiting list'}">Remove</button>
					</form>
				</li>
			{/each}
		</ul>
		{#if data.laterDay}
			{#if can(data.staff, 'bookings')}<form method="POST" action="?/handover&now=1" use:enhance={busy} class="pickup-now">
				<button class="btn quiet"><Icon name="checkout" />They’re here early: {heldUnits === 1 ? 'hand it over' : `hand over all ${heldUnits}`} now</button>
				<span class="hint">Moves the pickup to now if the gear is free from now.{#if charged}{' '}The price stays as booked.{/if}</span>
			</form>{/if}
		{:else if allAside}
			<form method="POST" action="?/handover" use:enhance={busy}><button class="btn" disabled={!heldReady.length}><Icon name="checkout" />{left ? `Hand over the ${heldUnits} ready` : heldUnits === 1 ? 'Hand it over' : `Hand over all ${heldUnits}`}</button></form>
		{:else}<form method="POST" action="?/handover" use:enhance={busy}>
			<button class="btn" disabled={!heldReady.length}><Icon name="checkout" />Check out {heldReady.length && heldReady.length < data.held.length ? `the ${heldReady.length} ready` : data.held.length === 1 ? 'the waiting item' : `all ${data.held.length} waiting`}</button>
			{#if !heldReady.length}<p class="hint">Do what’s said beside each first.</p>{/if}
		</form>{/if}
	</Card>
{/if}

<style>
	.held-list { list-style: none; margin: 0 0 var(--space-4); padding: 0; }
	.held-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-2) 0; border-bottom: 1px solid var(--line); }
	.held-list li:last-child { border-bottom: 0; }
	.held-why { display: block; color: var(--muted); font-size: var(--text-sm); }
	.held-why.ok { color: var(--ok); }
	.pickup-now { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; margin-top: var(--space-3); }
</style>
