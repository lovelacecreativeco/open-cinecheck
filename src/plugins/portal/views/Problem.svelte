<script lang="ts">
	// Reporting a problem with a piece of a rental that is out.
	import FormName from '$lib/components/FormName.svelte';
	import Answer from './Answer.svelte';
	import PictureInput from '$lib/components/PictureInput.svelte';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { described } from '$lib/text';
	import { formAnswer } from '$lib/form-answer';
	import type { PortalAnswer, PortalRental } from '../index.ts';
	let { r, told, form }: { r: PortalRental; told: NonNullable<PortalRental['problem']>; form: PortalAnswer } = $props();
	const { errs, val } = formAnswer(() => form);
	const id = $derived(`problem-${r.id}`), e = $derived(errs(id));
</script>

{#if form?._form === id && (form.message || e)}<div class="answer">{#if !e}<Answer {form} of={id} />{:else}<Notice tone="error" focus title="Not sent yet">Check the marked field below.</Notice>{/if}</div>{/if}
{#if told.told.length}<div class="more-said"><p>You told us:</p><ul>{#each told.told as t (t)}<li>{t}</li>{/each}</ul></div>{/if}
<details class="ask" open={!!e || undefined}>
	<summary>Report a problem<span class="visually-hidden">, rental {r.id}</span></summary>
	<form method="POST" action="?/act" enctype="multipart/form-data" class="narrow" novalidate>
		<FormName action="problem" of={id} extra={{ booking: r.id }} />
		<div class="field">
			<label for="piece-{r.id}">Which piece</label>
			<select id="piece-{r.id}" name="piece" required value={val(id, 'piece')} aria-invalid={e?.piece ? 'true' : undefined} aria-describedby={e?.piece ? `piece-${r.id}-error` : undefined}>
				<option value="">Choose one</option>
				{#each told.pieces as p (p.value)}<option value={p.value}>{p.label}</option>{/each}
			</select>
			{#if e?.piece}<p class="error-text" id="piece-{r.id}-error">{e.piece}</p>{/if}
		</div>
		<div class="field">
			<label for="kind-{r.id}">What is wrong</label>
			<select id="kind-{r.id}" name="kind" required value={val(id, 'kind')} aria-invalid={e?.kind ? 'true' : undefined} aria-describedby={e?.kind ? `kind-${r.id}-error` : undefined}>
				<option value="">Choose one</option>
				<option value="damage">It is broken or damaged</option>
				<option value="problem">It doesn’t work right</option>
				<option value="loss">It is lost or stolen</option>
			</select>
			{#if e?.kind}<p class="error-text" id="kind-{r.id}-error">{e.kind}</p>{/if}
		</div>
		<div class="field">
			<label for="words-{r.id}">What happened</label>
			<input id="words-{r.id}" name="words" type="text" maxlength="300" required autocomplete="off" value={val(id, 'words')} aria-invalid={e?.words ? 'true' : undefined} aria-describedby={e?.words ? `words-${r.id}-error` : undefined} />
			{#if e?.words}<p class="error-text" id="words-{r.id}-error">{e.words}</p>{/if}
		</div>
		<div class="field">
			<label for="photo-{r.id}">A picture <span class="muted">(optional)</span></label>
			<p class="hint" id="photo-{r.id}-hint">{told.photo}</p>
			<PictureInput id="photo-{r.id}" name="photo" accept="image/jpeg,image/png,image/webp" aria-invalid={e?.photo ? 'true' : undefined} aria-describedby={described(`photo-${r.id}-hint`, e?.photo && `photo-${r.id}-error`)} />
			{#if e?.photo}<p class="error-text" id="photo-{r.id}-error">{e.photo}</p>{/if}
		</div>
		<button class="btn quiet">Send{' '}<span class="visually-hidden">the problem, rental {r.id}</span></button>
	</form>
</details>
