<script lang="ts">
	// Asks before the sample goes: what goes, what stays and why, then a tick and one button. Works without JavaScript.
	import { plural as n } from '$lib/format';
	import { enhance } from '$lib/enhance';
	import { busy } from '$lib/busy';
	import Icon from '$lib/components/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { formatMoney } from '$lib/money';
	let { data, form } = $props();
	const p = $derived(data.plan);
	const t = $derived(data.terms);
	const f = $derived(form as { done?: string; problem?: string; sure?: string } | null);
	const money = (c: number) => formatMoney(c, p?.currency ?? 'USD');
	const goingModels = $derived(p ? p.models.filter((m) => m.going.length || m.rate?.going) : []);
	const keptModels = $derived(p ? p.models.filter((m) => m.kept.length || (m.rate && !m.rate.going)) : []);
	const nothingGoes = $derived(!!p && !goingModels.length && !p.invoices.going.length && !(p.booking && !p.bookingKept) && !p.customer?.going && !p.company?.going);
</script>

<svelte:head><title>Remove the sample • {data.program.name}</title></svelte:head>

<PageHeader title="Remove the sample" crumbs={[{ href: '/admin', label: 'Home' }]}>
	{#snippet sub()}What the sample made when you set up, and what pressing the button takes away. Anything in use since stays.{/snippet}
</PageHeader>

{#if f?.done}
	<Notice tone="ok" focus title="Done.">
		<p>{f.done}</p>
		<p><a class="btn small" href="/admin">Back to Home</a></p>
	</Notice>
{:else if !p}
	<Card>
		<p>There is no sample to remove: it was never made, or it is already gone.</p>
		<p><a href="/admin">Back to Home</a></p>
	</Card>
{:else}
	{#if f?.problem}<Notice tone="error" focus title="The sample is still here.">{f.problem}</Notice>{/if}

	<Card title="What goes" headingId="goes-h">
		{#if nothingGoes}
			<p>Nothing: everything the sample made is in use now. You can still press the button to stop seeing the sample on Home.</p>
		{:else}
			<ul class="rows">
				{#each p.invoices.going as x (x.number)}
					<li>Invoice <strong>{x.number}</strong>, {money(x.totalCents)} <span class="muted">• nothing paid on it</span></li>
				{/each}
				{#if p.booking && !p.bookingKept}<li>{t.booking} <a href="/admin/bookings/{p.booking}">#{p.booking}</a>, with anything handed over on it</li>{/if}
				{#if p.customer?.going}<li>The {t.borrower.toLowerCase()} {p.customer.name}</li>{/if}
				{#if p.company?.going}<li>The company {p.company.name} and its contact</li>{/if}
				{#each goingModels as m (m.id)}
					<li>
						<strong>{m.name}</strong>:
						{#if m.going.length}{n(m.going.length, 'item', 'items')} <span class="codes mono">({m.going.join(', ')})</span>{/if}{#if m.going.length && m.rate?.going}{' '}and{' '}{/if}{#if m.rate?.going}its day rate of {money(m.rate.cents)}{/if}{#if m.shop}, and its place on the shop{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</Card>

	<Card title="What stays" headingId="stays-h">
		<ul class="rows">
			{#each p.invoices.kept as x (x.number)}
				<li>Invoice <strong>{x.number}</strong>: {money(x.paidCents)} was paid on it ({n(x.payments, 'payment', 'payments')}). Money was taken, so it stays, with {t.booking.toLowerCase()} #{p.booking}{p.customer ? `, ${p.customer.name}` : ''}{p.company ? ` and ${p.company.name}` : ''}, which it bills.</li>
			{/each}
			{#each keptModels as m (m.id)}
				<li>
					<strong>{m.name}</strong>:
					{[m.kept.length ? n(m.kept.length, 'item', 'items') : '', m.rate && !m.rate.going ? `its day rate of ${money(m.rate.cents)}` : ''].filter(Boolean).join(' and ')}
					<span class="muted">• {m.why.join('; ')}</span>
				</li>
			{/each}
			{#if p.customer && !p.customer.going && !p.bookingKept}<li>The {t.borrower.toLowerCase()} {p.customer.name} <span class="muted">• they have other {t.bookings.toLowerCase()}</span></li>{/if}
			<li class="muted">The models themselves, your own items, {t.borrowers.toLowerCase()} and {t.bookings.toLowerCase()}{data.shop ? ', and the plugins (Pricing, CRM and Storefront stay installed)' : ''}.</li>
		</ul>
	</Card>

	<form method="POST" action="?/remove" use:enhance={busy} class="card confirm" aria-labelledby="confirm-h">
		<h2 id="confirm-h">Remove it</h2>
		<!-- A tick first, so a stray press removes nothing. -->
		<label class="check" for="sure"><input type="checkbox" id="sure" name="sure" value="yes" aria-invalid={f?.sure ? 'true' : undefined} aria-describedby={f?.sure ? 'sure-error' : undefined} /> Yes, remove the sample. It can’t be undone.</label>
		{#if f?.sure}<p class="error-text" id="sure-error">{f.sure}</p>{/if}
		<div class="actions">
			<button class="btn danger"><Icon name="trash" />Remove the sample</button>
			<a class="btn quiet" href="/admin">Keep it</a>
		</div>
	</form>
{/if}

<style>
	.codes { overflow-wrap: anywhere; }
	.confirm .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-4); }
</style>
