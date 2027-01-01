<script lang="ts">
	// A strike, and asking about it.
	import FormName from '$lib/components/FormName.svelte';
	import Answer from './Answer.svelte';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalHome } from '../index.ts';
	let { x, form }: { x: NonNullable<PortalHome['strikes']>['strikes'][number]; form: PortalAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
	const id = $derived(`strike-${x.id}`), e = $derived(errs(id));
</script>

<li class="card">
	<div class="row-head"><h3>{x.what}{#if x.booking}{' '}(rental #{x.booking}){/if}</h3><span class="muted">{x.points} {x.points === 1 ? 'point' : 'points'}</span></div>
	<p class="muted">{x.when}{#if x.until}. It counts until {x.until}{/if}</p>
	<Answer {form} of={id} />
	{#if x.asked === 'waiting'}<p>You asked about it. We haven’t answered yet.</p>
	{:else if x.asked === 'kept'}<p>You asked about it. We looked at it again, and it stays.</p>
	{:else}
		<details class="ask" open={!!e || undefined}>
			<summary>Ask about it<span class="visually-hidden">: {x.what}, {x.when}</span></summary>
			<form method="POST" action="?/act" class="narrow" novalidate>
				<FormName action="aboutStrike" of={id} extra={{ strike: x.id }} />
				<div class="field">
					<label for="why-{id}">What happened?</label>
					<input id="why-{id}" name="why" type="text" maxlength="500" required autocomplete="off" value={val(id, 'why')} aria-invalid={e?.why ? 'true' : undefined} aria-describedby={e?.why ? `why-${id}-error` : undefined} />
					{#if e?.why}<p class="error-text" id="why-{id}-error">{e.why}</p>{/if}
				</div>
				<button class="btn quiet">Ask{' '}<span class="visually-hidden">about it: {x.what}, {x.when}</span></button>
			</form>
		</details>
	{/if}
</li>
