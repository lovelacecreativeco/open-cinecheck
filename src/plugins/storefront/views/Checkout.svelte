<script lang="ts">
	// Checking out: who you are, insurance, and what you pay.
	import Notice from '$lib/components/ui/Notice.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import PictureInput from '$lib/components/PictureInput.svelte';
	import { described } from '$lib/text';
	import FormName from '$lib/components/FormName.svelte';
	import type { FullAutoFill } from 'svelte/elements';
	import { formAnswer } from '$lib/form-answer';
	import { sideways } from '$lib/side-page';
	import type { ShopAnswer, ShopData } from '../pages.ts';
	let { d, form }: { d: Extract<ShopData, { view: 'cart' | 'checkout' }>; form: ShopAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
	const CHECKOUT_LABELS: Record<string, string> = {
		name: 'Your name', email: 'Email address', phone: 'Phone', company: 'Company', insurance: 'Insurance', insurer: 'Insurance company',
		policy: 'Policy number', coverage: 'Equipment coverage', expires: 'Certificate expires on', certificate: 'Your certificate'
	};
	/** What we know of somebody signed in, by box. */
	const account = $derived<Record<string, string>>(d.account ? { ...d.account } : {});
	const own = $derived(val('checkout', 'insurance') === 'own');
	const ce = $derived(errs('checkout') ?? {});
</script>

{#snippet box(k: string, label: string, type: string, hint: string | null, auto: FullAutoFill, optional = false)}
	<div class="field">
		<label for={k}>{label}{#if optional}{' '}<span class="muted">(optional)</span>{/if}</label>
		{#if hint}<p class="hint" id="{k}-hint">{hint}</p>{/if}
		<input id={k} name={k} {type} autocomplete={auto} value={val('checkout', k, account[k] ?? '')} required={!optional || undefined} aria-invalid={ce[k] ? 'true' : undefined} aria-describedby={described(hint && `${k}-hint`, ce[k] && `${k}-error`)} />
		{#if ce[k]}<p class="error-text" id="{k}-error">{ce[k]}</p>{/if}
	</div>
{/snippet}

<p class="crumbs"><a href="{d.shop.cart}" onclick={sideways('Cart')}>Back to your cart</a></p>
<h1>Check out</h1>
{#if !d.canCheckout}
	<Notice tone="warn" focus>Your cart needs a change before you can check out. <a href="{d.shop.cart}" onclick={sideways('Cart')}>Go to your cart</a>.</Notice>
{:else}
	<section class="card summary" aria-labelledby="sum-h">
		<h2 id="sum-h">Your booking</h2>
		{#if d.chosen}<p>Pick up {d.chosen.from} from {d.times.pickup}. Bring it back {d.chosen.to} by {d.times.ret}.</p>{/if}
		<ul>{#each d.lines as l (l.key)}<li>{l.qty} × {l.name}{#if l.amountText}: {l.amountText}{/if}</li>{/each}</ul>
	</section>
	<ErrorSummary errors={errs('checkout')} labels={CHECKOUT_LABELS} />
	{#if form?._form === 'checkout' && !form.errors && form.message}<Notice tone="error" focus>{form.message}{#if form.dates} <a href="{d.shop.cart}" onclick={sideways('Cart')}>Change your dates</a>{/if}</Notice>{/if}
	{#if d.account}<Notice tone="info">You are signed in to your account as {d.account.name}, so this order books straight away under your account.</Notice>{/if}
	<form method="POST" action="?/act" enctype="multipart/form-data" class="checkout" novalidate>
		<FormName action="checkout" of="checkout" />
		<fieldset class="card">
			<legend>Your details</legend>
			{@render box('name', 'Your name', 'text', null, 'name')}
			{@render box('email', 'Email address', 'email', d.mails ? 'We send your confirmation and the link to pay here.' : 'So we can reach you about your booking.', 'email')}
			{@render box('phone', 'Phone', 'tel', 'In case we need to reach you about pick-up.', 'tel', true)}
			{@render box('company', 'Company', 'text', 'If you are renting for a company or production.', 'organization', true)}
		</fieldset>
		<fieldset class="card" aria-describedby={ce.insurance ? 'insurance-error' : 'insurance-hint'} id="insurance" tabindex="-1">
			<legend>Insurance</legend>
			<p class="hint" id="insurance-hint">The gear needs cover while you have it. Choose one.</p>
			<label class="check choice" for="ins-waiver">
				<input id="ins-waiver" type="radio" name="insurance" value="waiver" checked={val('checkout', 'insurance', 'waiver') === 'waiver'} />
				<span>{#if d.waiver.pct > 0}<strong>{d.waiver.label}</strong>: {d.priceWaiver?.waiver ?? ''} ({d.waiver.pct}% of the rental). We cover accidental damage.{:else}<strong>No {d.waiver.label.toLowerCase()}</strong>: you pay for any accidental damage.{/if}</span>
			</label>
			<label class="check choice" for="ins-own">
				<input id="ins-own" type="radio" name="insurance" value="own" checked={own} disabled={!d.ownCert} aria-describedby={d.ownCert ? undefined : 'own-off'} />
				<span><strong>I have my own certificate of insurance</strong>{#if !d.ownCert}<span id="own-off">: not taken online right now; call us</span>{/if}</span>
			</label>
			{#if ce.insurance}<p class="error-text" id="insurance-error">{ce.insurance}</p>{/if}
		</fieldset>
		{#if d.ownCert}
			<fieldset class="card own">
				<legend>Your certificate <span class="muted">(only with your own insurance)</span></legend>
				{@render box('insurer', 'Insurance company', 'text', null, 'off', true)}
				{@render box('policy', 'Policy number', 'text', null, 'off', true)}
				{@render box('coverage', 'Equipment coverage', 'text', 'The amount it covers for rented equipment, like 250,000.00.', 'off', true)}
				{@render box('expires', 'Certificate expires on', 'date', null, 'off', true)}
				<div class="field">
					<label for="certificate">Your certificate <span class="muted">(only with your own insurance)</span></label>
					<p class="hint" id="certificate-hint">A PDF, JPEG or PNG, up to 5 MB.{#if form?._form === 'checkout' && own}{' '}Choose the file again: files aren’t kept after a form is sent back.{/if}</p>
					<PictureInput id="certificate" name="certificate" accept="application/pdf,image/jpeg,image/png" aria-invalid={ce.certificate ? 'true' : undefined} aria-describedby={described('certificate-hint', ce.certificate && 'certificate-error')} />
					{#if ce.certificate}<p class="error-text" id="certificate-error">{ce.certificate}</p>{/if}
				</div>
			</fieldset>
		{/if}
		<div class="trap" aria-hidden="true">
			<label for="website">Leave this empty</label>
			<input id="website" name="website" type="text" tabindex="-1" autocomplete="off" />
		</div>
		{#if d.price && d.priceWaiver}
			<section class="card total" aria-label="What you pay">
			<table class="money compare">
				<caption>What you pay</caption>
				<thead><tr><td></td><th scope="col">With the {d.waiver.label.toLowerCase()}</th><th scope="col">With your own insurance</th></tr></thead>
				<tbody>
					<tr><th scope="row">Rental ({d.price.days})</th><td>{d.priceWaiver.rental}</td><td>{d.price.rental}</td></tr>
					{#if d.waiver.pct > 0}<tr><th scope="row">{d.waiver.label}</th><td>{d.priceWaiver.waiver || 'None'}</td><td>None</td></tr>{/if}
					{#if d.price.taxPct}<tr><th scope="row">Tax ({d.price.taxPct}%)</th><td>{d.priceWaiver.tax}</td><td>{d.price.tax}</td></tr>{/if}
					<tr class="strong"><th scope="row">Total</th><td>{d.priceWaiver.total}</td><td>{d.price.total}</td></tr>
					{#if d.depositPct}
						<tr class="strong"><th scope="row">Deposit due now ({d.depositPct}%)</th><td>{d.priceWaiver.deposit}</td><td>{d.price.deposit}</td></tr>
						<tr><th scope="row">Balance later</th><td>{d.priceWaiver.later}</td><td>{d.price.later}</td></tr>
					{/if}
				</tbody>
			</table>
			</section>
		{/if}
		<p class="hint" id="submit-hint">{d.way === 'link' ? `We email you a link. Open it and press “Confirm my booking”: nothing is booked until you do.` : d.way === 'ask' ? 'We check your request, then get in touch. Nothing is booked until we say so.' : d.approval ? d.mails ? 'We check your request and email you to confirm it, with the link to pay the deposit.' : 'We check your request, then get in touch to confirm it.' : d.depositPct ? `Next you see your booking with a button to pay the deposit.${d.holdMinutes ? ` We keep the gear ${d.holdMinutes >= 120 ? `${Math.round(d.holdMinutes / 60)} hours` : `${d.holdMinutes} minutes`} for you while you pay.` : ''}` : 'Next you see your booking with a button to pay.'}</p>
		<button class="btn primary" aria-describedby="submit-hint">{d.approval || d.way === 'ask' ? 'Send my booking request' : d.way === 'link' ? 'Email me the link' : 'Book now'}</button>
	</form>
{/if}
