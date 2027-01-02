<script lang="ts">
	// What somebody waits for, and waiting for more.
	import FormName from '$lib/components/FormName.svelte';
	import Field from './Field.svelte';
	import Answer from './Answer.svelte';
	import ErrorSummary from '$lib/components/ErrorSummary.svelte';
	import StatusBadge from '$lib/components/ui/StatusBadge.svelte';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalData } from '../index.ts';
	let { d, form }: { d: Extract<PortalData, { tab: 'waiting' }>; form: PortalAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
</script>

<Answer {form} of="stop" />
<section aria-labelledby="waits-h">
	<h2 id="waits-h">You are waiting for <span class="count">({d.entries.length})</span></h2>
	{#if d.entries.length}
		<ul class="list">
			{#each d.entries as w (w.id)}
				<li class="card">
					<div class="row-head"><h3>{w.gear}</h3><StatusBadge tone={w.free ? 'ok' : 'info'}>{w.free ? 'Free now' : 'Waiting'}</StatusBadge></div>
					<p>{w.dates}</p>
					<p class="muted">{w.says}</p>
					<form method="POST" action="?/act" class="actions">
						<FormName action="stopWaiting" of="stop" extra={{ entry: w.id }} />
						<button class="btn quiet">Stop waiting<span class="visually-hidden">{' '}for {w.gear}, {w.dates}</span></button>
					</form>
				</li>
			{/each}
		</ul>
	{:else}<p class="muted">Nothing right now.</p>{/if}
</section>
{#if d.join}
	<section aria-labelledby="wait-h" class="card">
		<h2 id="wait-h">Wait for something</h2>
		<p class="muted">Not free when you need it? Say what and when, and {d.emails ? 'we email you if it frees up' : 'this page says when it frees up'}. It isn’t booked until you hear from us.</p>
		{#if errs('wait')}<ErrorSummary errors={errs('wait') ?? {}} labels={{ gear: 'What', qty: 'How many', from: 'Pick up', to: 'Bring back' }} />{/if}
		<Answer {form} of="wait" />
		<form method="POST" action="?/act" novalidate>
			<FormName action="wait" of="wait" />
			<div class="field">
				<label for="gear">What</label>
				<select id="gear" name="gear" aria-invalid={errs('wait')?.gear ? 'true' : undefined} aria-describedby={errs('wait')?.gear ? 'gear-error' : undefined}>
					<option value="">Choose…</option>
					{#each d.join.gear as g (g.key)}<option value={g.key} selected={val('wait', 'gear', d.join.values.gear) === g.key}>{g.name}</option>{/each}
				</select>
				{#if errs('wait')?.gear}<p class="error-text" id="gear-error">{errs('wait')?.gear}</p>{/if}
			</div>
			<Field {form} of="wait" name="qty" label="How many" type="number" value={d.join.values.qty} />
			<Field {form} of="wait" name="from" label="Pick up" type="datetime-local" value={d.join.values.from} />
			<Field {form} of="wait" name="to" label="Bring back" type="datetime-local" value={d.join.values.to} />
			<button class="btn primary">Tell me when it is free</button>
		</form>
	</section>
{/if}
