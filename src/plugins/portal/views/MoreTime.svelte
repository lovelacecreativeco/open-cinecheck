<script lang="ts">
	// Asking to keep a rental longer, and what was answered.
	import FormName from '$lib/components/FormName.svelte';
	import Answer from './Answer.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalRental } from '../index.ts';
	let { r, m, form }: { r: PortalRental; m: NonNullable<PortalRental['more']>; form: PortalAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
	const id = $derived(`more-${r.id}`), e = $derived(errs(id));
</script>

<Answer {form} of={id} />
{#if e}<Notice tone="error" focus title="Not asked yet">Check the marked field below.</Notice>{/if}
{#if m.ask}
	<div class="more">
		<p><strong>You asked to keep it until {m.ask.until}.</strong> We haven’t answered yet. Until we say yes, it is due back {r.ret}.</p>
		<form method="POST" action="?/act">
			<FormName action="moreTimeBack" of={id} extra={{ booking: r.id }} />
			<button class="btn quiet">Take it back<span class="visually-hidden">: asking for more time, rental {r.id}</span></button>
		</form>
	</div>
{:else if m.said}
	<p class="more-said">{#if m.said.yes}We gave you more time: until {m.said.until}.{:else}We couldn’t give you until {m.said.until}. Please bring it back by {r.ret}.{/if}{#if m.said.words}{' '}“{m.said.words}”{/if}</p>
{/if}
{#if m.can}
	<details class="ask" open={!!e || undefined}>
		<summary>{m.ask ? 'Ask for another time' : 'Ask for more time'}<span class="visually-hidden">, rental {r.id}</span></summary>
		<form method="POST" action="?/act" class="narrow" novalidate>
			<FormName action="moreTime" of={id} extra={{ booking: r.id }} />
			<div class="field">
				<label for="until-{r.id}">Keep it until</label>
				<input id="until-{r.id}" name="until" type="datetime-local" value={val(id, 'until', m.suggest)} required aria-invalid={e?.until ? 'true' : undefined} aria-describedby={e?.until ? `until-${r.id}-error` : undefined} />
				{#if e?.until}<p class="error-text" id="until-{r.id}-error">{e.until}</p>{/if}
			</div>
			<div class="field">
				<label for="why-{r.id}">Anything we should know? <span class="muted">(optional)</span></label>
				<input id="why-{r.id}" name="why" type="text" maxlength="300" autocomplete="off" value={val(id, 'why')} aria-invalid={e?.why ? 'true' : undefined} aria-describedby={e?.why ? `why-${r.id}-error` : undefined} />
				{#if e?.why}<p class="error-text" id="why-{r.id}-error">{e.why}</p>{/if}
			</div>
			<button class="btn quiet">Ask{' '}<span class="visually-hidden">for more time, rental {r.id}</span></button>
			<p class="hint">Asking isn’t getting: it is due back {r.ret} until we say yes.{#if m.costs}{' '}A longer rental may cost more.{/if}</p>
		</form>
	</details>
{/if}
