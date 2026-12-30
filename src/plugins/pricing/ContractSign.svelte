<script lang="ts">
	// The customer's contract page (/pub/pricing/contract/<token>): what they sign (the parties, the gear, the totals,
	// the terms as printed), then a typed name, the agreement tick and the shared signature pad. A plain form that works
	// without JavaScript (the pad's "I can't draw" box shows instead); every answer lands focused (an error summary
	// linked to each field, or a notice); real labels, 44 px targets, status in words, fits 320 px, light and dark.
	import type { ContractPage } from './contracts.ts';
	import { described } from '$lib/text';
	import Blocks from '$lib/components/Blocks.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import SignaturePad from '../agreement-ui/SignaturePad.svelte';
	let { data, form }: { data: Record<string, unknown>; form: Record<string, unknown> | null } = $props();
	const d = $derived(data as unknown as ContractPage);
	const f = $derived((form ?? null) as { ok?: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, string> } | null);
	const errs = $derived(f?.errors ?? null);
</script>

<div class="contract">
	<h1>Rental contract {d.number}</h1>
	<p class="state"><StatusBadge tone={d.status.tone}>{d.status.text}</StatusBadge></p>
	{#if f?.ok}<Notice tone="ok" focus title="Signed">{f.message}</Notice>{/if}
	{#if f && !f.ok && !errs}<Notice tone="error" focus>{f.message}</Notice>{/if}

	<section aria-labelledby="parties-h">
		<h2 id="parties-h">Who it is between</h2>
		<div class="parties">
			<div><p class="muted">From</p>{#each d.from as l, i (i)}<p class={i === 0 ? 'strong' : ''}>{l}</p>{/each}</div>
			<div><p class="muted">To</p>{#each d.to as l, i (i)}<p class={i === 0 ? 'strong' : ''}>{l}</p>{/each}</div>
			{#if d.dates.length}<div><p class="muted">Dates</p>{#each d.dates as l, i (i)}<p>{l}</p>{/each}</div>{/if}
		</div>
		{#if d.quote}<p>From quote {d.quote}.</p>{/if}
	</section>

	<section aria-labelledby="gear-h">
		<h2 id="gear-h">Gear and charges</h2>
		<Blocks nested blocks={[d.gear]} within="Gear and charges" />
	</section>

	{#if d.terms}
		<section aria-labelledby="terms-h">
			<h2 id="terms-h">{d.terms.title}</h2>
			<div class="terms">{#each d.terms.paragraphs as p, i (i)}<p>{p}</p>{/each}</div>
		</section>
	{/if}

	{#if d.signed.length}
		<section aria-labelledby="signed-h">
			<h2 id="signed-h">Signatures</h2>
			<ul class="signed">{#each d.signed as s, i (i)}<li>{s.who}: {s.name}, {s.at}</li>{/each}</ul>
			{#if d.fingerprint}<p>Fingerprint of the signed contract: <span class="mono">{d.fingerprint}</span></p>{/if}
		</section>
	{/if}

	{#if d.canSign}
		<section aria-labelledby="sign-h" class="sign">
			<h2 id="sign-h">Sign the contract</h2>
			<ErrorSummary errors={errs} labels={{ name: 'Your full name', agree: 'Agreement', drawing: 'Signature' }} />
			<form method="POST" action="?/act">
				<input type="hidden" name="_action" value="sign" />
				<input type="hidden" name="_form" value="sign" />
				<div class="field">
					<label for="name">Your full name</label>
					<p class="hint" id="name-hint">Typed, it is your signature.</p>
					<input id="name" name="name" type="text" autocomplete="name" required value={f?.values?.name ?? ''} aria-invalid={errs?.name ? 'true' : undefined} aria-describedby={described('name-hint', errs?.name && 'name-error')} />
					{#if errs?.name}<p class="error-text" id="name-error">{errs.name}</p>{/if}
				</div>
				<div class="field">
					<label class="check" for="agree"><input type="checkbox" id="agree" name="agree" value="yes" required aria-invalid={errs?.agree ? 'true' : undefined} aria-describedby={errs?.agree ? 'agree-error' : undefined} /> I have read this contract and its terms, and I agree to them</label>
					{#if errs?.agree}<p class="error-text" id="agree-error">{errs.agree}</p>{/if}
				</div>
				<SignaturePad error={errs?.drawing} />
				<button class="btn">Sign the contract</button>
			</form>
		</section>
	{/if}

	{#if d.instead?.length}<Blocks nested blocks={d.instead} {form} within="Something else" />{/if}

	<p><a class="btn quiet" href={d.pdf} download>Download the contract (PDF)</a></p>
	<p class="muted">{d.contact}</p>
</div>

<style>
	.contract {
		display: grid;
		gap: var(--space-4);
		max-width: 48rem;
	}
	.state {
		margin: 0;
	}
	.parties {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: var(--space-3);
	}
	.parties p {
		margin: 0;
	}
	.strong {
		font-weight: var(--weight-bold, 700);
	}
	.terms p {
		white-space: pre-line;
	}
	.signed {
		padding-left: var(--space-4);
	}
	.mono {
		font-family: var(--font-mono, monospace);
	}
	.check {
		display: flex;
		gap: var(--space-2);
		align-items: center;
		min-height: var(--target);
	}
	.check input {
		width: 20px;
		height: 20px;
		flex: none;
	}
	.btn {
		min-height: var(--target);
		margin-top: var(--space-3);
	}
</style>
