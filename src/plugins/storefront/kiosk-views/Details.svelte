<script lang="ts">
	// Who is renting, insurance and the terms, then booking it. Gear that went while they typed is put right here, so what they
	// typed stays.
	import { formAnswer } from '$lib/form-answer';
	import FormName from '$lib/components/FormName.svelte';
	import { described } from '$lib/text';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import type { RentData } from '../kiosk.ts';
	import type { FormAnswer } from '$lib/form-answer';
	let { d, f, act, shortLines }: { d: Extract<RentData, { view: 'details' }>; f: FormAnswer | null; act: string; shortLines: Extract<RentData, { view: 'details' }>['lines'] } = $props();
	const { errs, val } = formAnswer(() => f);
	const ce = $derived(errs('checkout') ?? {});
	const LABELS: Record<string, string> = {
		name: 'Your name', email: 'Email address', phone: 'Phone', company: 'Company',
		insurance: 'Insurance', terms: 'Rental terms'
	};
</script>

<ErrorSummary errors={errs('checkout')} labels={LABELS} />
{#if f?._form === 'checkout' && !f.errors && f.message && !shortLines.length}<Notice tone={f.ok ? 'ok' : 'error'} focus>{f.message}</Notice>{/if}
<form method="POST" action={act} class="checkout" novalidate>
	<FormName action="checkout" of="checkout" />
	{#if shortLines.length}
		<fieldset class="card fix">
			<legend>Change your gear</legend>
			{#each shortLines as l (l.key)}
				<div class="field qty">
					<label for="fix-{l.key}">How many {l.name}</label>
					<p class="hint" id="fix-{l.key}-hint">{!l.free ? 'None free now. ' : d.counts ? `${l.free} free now. ` : 'Not that many are free now. '}0 takes it off your list.</p>
					<input id="fix-{l.key}" name="fix_{l.key}" type="number" inputmode="numeric" min="0" max={d.counts || !l.free ? (l.free ?? 0) : l.qty - 1} value={d.counts || !l.free ? (l.free ?? 0) : l.qty - 1} aria-describedby="fix-{l.key}-hint" />
				</div>
			{/each}
		</fieldset>
	{/if}
	<fieldset class="card">
		<legend>About you</legend>
		{#each [{ k: 'name', label: 'Your name', type: 'text', auto: 'name', hint: null, optional: false }, { k: 'email', label: 'Email address', type: 'email', auto: 'email', hint: d.emailed ? 'Your booking and the invoice go here.' : 'With your booking number, it finds your booking here later.', optional: false }, { k: 'phone', label: 'Phone', type: 'tel', auto: 'tel', hint: 'In case we need to reach you about pick-up.', optional: true }, { k: 'company', label: 'Company', type: 'text', auto: 'organization', hint: 'If you rent for a company or production.', optional: true }] as b (b.k)}
			<div class="field">
				<label for={b.k}>{b.label}{#if b.optional}{' '}<span class="muted">(optional)</span>{/if}</label>
				{#if b.hint}<p class="hint" id="{b.k}-hint">{b.hint}</p>{/if}
				<input id={b.k} name={b.k} type={b.type} autocomplete="off" defaultValue={val('checkout', b.k)} required={!b.optional || undefined} aria-invalid={ce[b.k] ? 'true' : undefined} aria-describedby={described(b.hint && `${b.k}-hint`, ce[b.k] && `${b.k}-error`)} />
				{#if ce[b.k]}<p class="error-text" id="{b.k}-error">{ce[b.k]}</p>{/if}
			</div>
		{/each}
	</fieldset>
	<fieldset class="card" id="insurance" tabindex="-1" aria-describedby={ce.insurance ? 'insurance-error' : undefined}>
		<legend>Insurance</legend>
		<label class="check choice" for="ins-waiver">
			<input id="ins-waiver" type="radio" name="insurance" value="waiver" checked={val('checkout', 'insurance', 'waiver') === 'waiver'} />
			<span>{#if d.waiver.pct > 0}<strong>{d.waiver.label}</strong>: {d.priceWaiver?.waiver ?? ''} ({d.waiver.pct}% of the rental). We cover accidental damage.{:else}<strong>No {d.waiver.label.toLowerCase()}</strong>: you pay for any accidental damage.{/if}</span>
		</label>
		<label class="check choice" for="ins-own">
			<input id="ins-own" type="radio" name="insurance" value="own" checked={val('checkout', 'insurance') === 'own'} />
			<span><strong>My own insurance</strong>: I’ll show my certificate of insurance at the counter when I pick up.</span>
		</label>
		{#if ce.insurance}<p class="error-text" id="insurance-error">{ce.insurance}</p>{/if}
	</fieldset>
	{#if d.terms}
		<fieldset class="card" id="terms-box">
			<legend>Rental terms</legend>
			<div class="terms" role="region" aria-label="Rental terms text" tabindex="-1">
				{#each d.terms.docs as doc, i (i)}
					<h2 class="term-h">{doc.heading}</h2>
					{#each doc.paras as p, j (j)}<p>{p.replace(/^##\s*/, '').replace(/^-\s+/, '• ')}</p>{/each}
				{/each}
			</div>
			<input type="hidden" name="terms_print" value={d.terms.print} />
			<label class="check choice" for="terms">
				<input id="terms" type="checkbox" name="terms" value="yes" required aria-invalid={ce.terms ? 'true' : undefined} aria-describedby={ce.terms ? 'terms-error' : undefined} />
				<span>I have read the rental terms and I agree to them.</span>
			</label>
			{#if ce.terms}<p class="error-text" id="terms-error">{ce.terms}</p>{/if}
		</fieldset>
	{/if}
	{#if d.signLater}<p class="hint">You sign for the gear itself when you pick it up.</p>{/if}
	<p class="hint" id="book-hint">{shortLines.length ? 'Next you see the new total, then book.' : d.approval ? 'Staff check your request, then confirm it.' : 'Next you see your booking number and how to pay the deposit.'}</p>
	<button class="btn primary big" aria-describedby="book-hint">{shortLines.length ? 'Change my list' : d.approval ? 'Send my booking request' : 'Book now'}</button>
</form>

<style>
	.big { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
	.qty input { width: 6rem; }
	/* Each part is a card of its own, its name inside it as its heading. */
	fieldset { min-width: 0; max-width: 46rem; }
	legend { float: left; width: 100%; margin-bottom: var(--space-3); padding: 0; font-size: var(--text-h3); font-weight: var(--weight-semibold); }
	legend + :global(*) { clear: both; }
	.checkout input:not([type='radio']):not([type='checkbox']) { width: 100%; max-width: 28rem; }
	.choice { align-items: flex-start; padding: var(--space-2) 0; min-height: var(--target); }
	.choice input { margin-top: 0.2em; }
	.terms { max-height: 18rem; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--radius-sm); padding: var(--space-3); margin-bottom: var(--space-3); background: var(--canvas); }
	.term-h { font-size: var(--text-md); margin: var(--space-3) 0 var(--space-1); }
	.term-h:first-child { margin-top: 0; }
</style>
