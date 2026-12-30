<script lang="ts">
	// Step one: the dates.
	import { formAnswer } from '$lib/form-answer';
	import FormName from '$lib/components/FormName.svelte';
	import Steps from './Steps.svelte';
	import { described } from '$lib/text';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import type { RentData } from '../kiosk.ts';
	import type { FormAnswer } from '$lib/form-answer';
	let { d, f, act }: { d: Extract<RentData, { view: 'dates' }>; f: FormAnswer | null; act: string } = $props();
	const { errs, val } = formAnswer(() => f);
</script>

<Steps current="dates" />
<h1>Rent gear from {d.shop.name}</h1>
{#if d.gone}<Notice tone="info" focus>Your list was cleared after a quiet while. Choose your dates to start again.</Notice>{/if}
<ErrorSummary errors={errs('start') ?? d.dateErrors} labels={{ from: 'Pick-up date', to: 'Return date' }} />
<form method="POST" action={act} class="card dates" aria-labelledby="dates-h">
	<FormName action="start" of="start" />
	<h2 id="dates-h">When do you need it?</h2>
	<p class="hint" id="times">Pick up from {d.times.pickup} on the first day and bring it back by {d.times.ret} on the last. Up to {d.maxDays} days.</p>
	<div class="row">
		{#each [{ k: 'from' as const, label: 'Pick-up date', min: d.today }, { k: 'to' as const, label: 'Return date', min: d.dates.from || d.today }] as b (b.k)}
			{@const e = errs('start')?.[b.k] ?? d.dateErrors?.[b.k]}
			<div class="field">
				<label for={b.k}>{b.label}</label>
				<input id={b.k} name={b.k} type="date" min={b.min} defaultValue={val('start', b.k, d.dates[b.k])} required aria-invalid={e ? 'true' : undefined} aria-describedby={described('times', e && `${b.k}-error`)} />
				{#if e}<p class="error-text" id="{b.k}-error">{e}</p>{/if}
			</div>
		{/each}
	</div>
	<button class="btn primary big">Next: choose your gear</button>
</form>

<style>
	/* A kiosk is a touch screen: every link (Change dates, Add more gear, Your list) is a whole finger's target. */
	.big { min-height: calc(var(--target) * 1.25); padding-inline: var(--space-6); font-size: var(--text-md); }
	.dates .row { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); }
	.dates .field { flex: 1 1 12rem; max-width: 18rem; }
	.dates input { width: 100%; }
</style>
