<script lang="ts">
	// Invoices and quotes.
	import FormName from '$lib/components/FormName.svelte';
	import Answer from './Answer.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import type { PortalAnswer, PortalData } from '../index.ts';
	let { d, form }: { d: Extract<PortalData, { tab: 'invoices' }>; form: PortalAnswer } = $props();
</script>

<section aria-labelledby="inv-h">
	<h2 id="inv-h">Invoices <span class="count">({d.invoices.length})</span></h2>
	{#if d.invoices.length}
		<ul class="list">
			{#each d.invoices as i (i.id)}
				<li class="card invoice">
					<div class="row-head">
						<h3>{i.number}</h3>
						<StatusBadge tone={i.tone}>{i.status}</StatusBadge>
					</div>
					<p class="muted">{#if i.booking}For rental {i.booking}.{' '}{/if}{#if i.issued}Sent {i.issued}.{' '}{/if}{#if i.due && i.owes}Due {i.due}.{' '}{/if}{#if i.billedTo}For {i.billedTo}.{/if}</p>
					<table class="money">
						<caption class="visually-hidden">What {i.number} adds up to</caption>
						<tbody>
							{#each i.lines as l, k (k)}<tr><th scope="row">{l.qty > 1 ? `${l.qty} × ` : ''}{l.label}</th><td>{l.amount}</td></tr>{/each}
							{#if i.tax}<tr><th scope="row">Tax</th><td>{i.tax}</td></tr>{/if}
							<tr class="strong"><th scope="row">Total</th><td>{i.total}</td></tr>
							{#if i.deposit}<tr><th scope="row">Deposit</th><td>{i.deposit}</td></tr>{/if}
							<tr><th scope="row">Paid so far</th><td>{i.paid}</td></tr>
							<tr class="strong"><th scope="row">Balance</th><td>{i.owed}</td></tr>
						</tbody>
					</table>
					<div class="actions">
						{#if i.pay}<a class="btn primary" href={i.pay.href}>{i.pay.text}{' '}<span class="visually-hidden">on {i.number}</span></a>{/if}
						<a class="btn quiet" href={i.pdf}>Download the invoice (PDF)<span class="visually-hidden">, {i.number}</span></a>
						{#each i.credits as c (c.number)}<a class="btn quiet" href={c.pdf}>Download credit note {c.number}, {c.amount} (PDF)</a>{/each}
					</div>
				</li>
			{/each}
		</ul>
	{:else}<p class="muted">No invoices yet.</p>{/if}
</section>
<section aria-labelledby="quotes-h">
	<h2 id="quotes-h">Quotes <span class="count">({d.quotes.length})</span></h2>
	{#if d.quotes.length}
		<ul class="list">
			{#each d.quotes as q (q.id)}
				<li class="card">
					<div class="row-head">
						<h3>{q.number}</h3>
						<StatusBadge tone={q.state === 'accepted' ? 'ok' : q.state === 'sent' ? 'warn' : 'info'}>{q.status}</StatusBadge>
					</div>
					<p>Total {q.total}{#if q.deposit}, deposit {q.deposit}{/if}. {q.state === 'sent' ? `Good until ${q.validUntil}.` : ''}{#if q.forName}{' '}For {q.forName}.{/if}</p>
					<Answer {form} of={`quote-${q.id}`} />
					<div class="actions">
						{#if q.canAccept}
							<form method="POST" action="?/act">
								<FormName action="accept" of={`quote-${q.id}`} extra={{ quote: q.id }} />
								<button class="btn primary">Accept quote {q.number}</button>
							</form>
						{/if}
						<a class="btn quiet" href={q.page}>See the quote{' '}<span class="visually-hidden">{q.number}</span></a>
						<a class="btn quiet" href={q.pdf}>Download the quote (PDF)<span class="visually-hidden">, {q.number}</span></a>
					</div>
				</li>
			{/each}
		</ul>
	{:else}<p class="muted">No quotes.</p>{/if}
</section>
